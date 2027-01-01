"""Turn HRRR hours into ranked chase targets for tornado, hail, wind and winter."""
import datetime as dt
import json
import os
import sys
import warnings
from concurrent.futures import ProcessPoolExecutor

import numpy as np
from scipy.ndimage import gaussian_filter, maximum_filter, uniform_filter
from shapely import contains_xy, make_valid
from shapely.geometry import shape

import climo
import extended
import hrrr
import rrfs
import science as sci

HERE = os.path.dirname(os.path.abspath(__file__))
B = 10                       # block size in 3 km cells, so about 30 km
MODES = ["tornado", "hail", "wind", "winter"]
SEVERE = ("tornado", "hail", "wind")
MIN_SCORE = {"tornado": 12, "hail": 15, "wind": 15, "winter": 15}
SEPARATION_MI = 80
MAX_TARGETS = 12
VERSION = 8                  # raise when scoring changes, so saved results are not mixed
UTC = dt.timezone.utc
warnings.filterwarnings("ignore", message="All-NaN")
warnings.filterwarnings("ignore", message="Mean of empty")


def blocks(a, how):
    ny, nx = a.shape[0] // B, a.shape[1] // B
    v = a[:ny * B, :nx * B].reshape(ny, B, nx, B).swapaxes(1, 2).reshape(ny, nx, B * B)
    if how == "max":
        return np.nanmax(v, axis=2)
    if how == "mean":
        return np.nanmean(v, axis=2)
    return np.nanpercentile(v, how, axis=2)


def reduce_hour(f):
    """Full-resolution fields for one hour -> block diagnostics."""
    any_f = next(iter(f.values()))
    g = lambda n: f.get(n, np.full(any_f.shape, np.nan, "float32"))
    shear6 = np.hypot(g("su6"), g("sv6"))
    lcl = sci.lcl_height(g("t2"), g("td2"))
    stp = sci.stp_fixed(g("mlcape"), g("mlcin"), lcl, g("srh1"), shear6)
    lr = sci.lapse_rate(g("t700"), g("t500"), g("z700"), g("z500"))
    shp = sci.ship(g("mucape"), sci.mixing_ratio(g("td2"), g("psfc")), lr, g("t500"), shear6)
    o = {n: blocks(a, 75) for n, a in dict(
        stp=stp, ship=shp, mlcape=g("mlcape"), mucape=g("mucape"), srh1=g("srh1"),
        shear6=shear6, gust=g("gust")).items()}
    o.update({n: blocks(a, "mean") for n, a in dict(
        mlcin=g("mlcin"), lcl=lcl, lr=lr, t2=g("t2"), vis=g("vis"), asnow=g("asnow"),
        frzr=g("frzr"), snod=g("snod"), vis10=np.minimum(g("vis"), 16093), ustm=g("ustm"), vstm=g("vstm")).items()})
    o.update({n: blocks(g(n), "max") for n in ("uh25", "uh02", "refc", "hail", "wind10")})
    length = sci.storm_length(g("refc"))
    o["echo"], o["echolen"] = blocks(length > 0, "mean"), blocks(length, "mean")
    return {k: v.astype("float32") for k, v in o.items()}


def _job(a):
    run, fh, names, model = a
    f, missing = (rrfs if model == "rrfs" else hrrr).fetch_hour(run, fh, names)
    return fh, reduce_hour(f), missing


def near(a):
    """Largest value within about 45 km."""
    return maximum_filter(np.nan_to_num(a), size=3)


def echo_length(h):
    """Typical length in km of the storms within about 45 km. NaN where there are none."""
    n, t = uniform_filter(h["echo"], 3), uniform_filter(h["echolen"], 3)
    return np.where(n > 0.005, t / np.maximum(n, 1e-6), np.nan)


def score_hours(hours, valid, lat, lon):
    """hours: list of block dicts in time order -> {mode: (H, ny, nx)}, extras."""
    H = len(hours)
    out = {m: np.zeros((H,) + lat.shape, "float32") for m in MODES}
    get = lambda n: np.stack([h[n] for h in hours])
    snow_in = np.nan_to_num(get("asnow")) * 39.37
    ice_in = np.nan_to_num(get("frzr")) / 25.4
    ex = dict(snow6=np.zeros_like(out["winter"]), ice6=np.zeros_like(out["winter"]),
              rate=np.zeros_like(out["winter"]), bliz=np.zeros_like(out["winter"]), loose=np.zeros_like(out["winter"]))
    for i, h in enumerate(hours):
        uh25, uh02, refc = near(h["uh25"]), near(h["uh02"]), near(h["refc"])
        hail_mm, gust = near(h["hail"]) * 1000.0, near(h["wind10"])
        out["tornado"][i] = sci.tornado_score(h["stp"], uh25, uh02, refc)
        out["hail"][i] = sci.hail_score(h["ship"], uh25, hail_mm, refc)
        out["wind"][i] = sci.wind_score(h["mucape"], h["shear6"], gust, refc)
        day = 0.55 + 0.45 * sci.ramp(sci.solar_elevation(lat, lon, valid[i]), -6, 0)
        # A line of storms favors wind; separate storms do not.
        ln = echo_length(h)
        lone = np.where(np.isfinite(ln), 1 - sci.ramp(ln, 60, 180), 0.5)
        out["wind"][i] = np.minimum(out["wind"][i] * (1.1 - 0.3 * lone), 100)
        for m in SEVERE:
            out[m][i] *= day
        # accumulation centred on this hour, clipped to the hours we have
        a, b = max(0, i - 3), min(H - 1, i + 3)
        if b - a < 6:
            a, b = (0, min(H - 1, 6)) if a == 0 else (max(0, H - 7), b)
        ex["snow6"][i] = np.maximum(snow_in[b] - snow_in[a], 0)
        ex["ice6"][i] = np.maximum(ice_in[b] - ice_in[a], 0)
        ex["rate"][i] = np.maximum(snow_in[i] - snow_in[i - 1], 0) if i else 0
        out["winter"][i] = sci.winter_score(
            ex["snow6"][i], ex["rate"][i], h["gust"] * 2.237, h["vis"] / 1609.34,
            ex["ice6"][i], (h["t2"] - 273.15) * 1.8 + 32)
        ex["loose"][i] = np.maximum(snow_in[i] - snow_in[0], 0)
        ex["bliz"][i] = sci.blizzard_hour(h["gust"] * 2.237, h.get("vis10", h["vis"]) / 1609.34, (h["t2"] - 273.15) * 1.8 + 32,
                                          ex["loose"][i], np.nan_to_num(h.get("snod", 0 * h["gust"])) * 39.37)
    for m in MODES:
        out[m] = np.nan_to_num(out[m])
    return out, ex


def spc_grid(layer, lat, lon):
    """Outlook odds in percent on the block grid, 0 outside every contour."""
    p = np.zeros(lat.shape)
    for label, geom in layer:
        if label.replace(".", "", 1).isdigit():
            p = np.where(contains_xy(geom, lon, lat), np.maximum(p, float(label) * 100), p)
    return p


def land_mask(lat, lon):
    with open(f"{HERE}/data/conus.geojson") as fp:
        return contains_xy(shape(json.load(fp)), lon, lat)


class Places:
    def __init__(self):
        with open(f"{HERE}/data/places.json") as fp:
            p = json.load(fp)
        self.name = [f"{x[0]}, {x[1]}" for x in p]
        self.lat, self.lon, self.pop = (np.array([x[i] for x in p], float) for i in (2, 3, 4))

    def best(self, lat, lon, min_pop, reach_km):
        d = sci.miles(lat, lon, self.lat, self.lon) * 1.609
        cost = d + 14 * (self.pop < min_pop) + 12 * (self.pop > 120000)
        i = int(np.argmin(np.where(d <= reach_km, cost, 9e9 + d)))
        return dict(name=self.name[i], lat=self.lat[i], lon=self.lon[i])

    def nearest(self, lat, lon):
        d = sci.miles(lat, lon, self.lat, self.lon)
        i = int(np.argmin(d + 6 * (self.pop < 1000)))
        return self.name[i], float(d[i])


def compass(dx, dy):
    return ["N", "NE", "E", "SE", "S", "SW", "W", "NW"][int((np.degrees(np.arctan2(dx, dy)) + 382.5) // 45) % 8]


def staging(mode, lat, lon, u, v, places):
    """A town ahead of and to the right of the storm track, or in the snow band for winter."""
    if mode == "winter":
        return places.best(lat, lon, 2500, 60)
    sp = float(np.hypot(u, v))
    if not np.isfinite(sp) or sp < 2:
        u, v, sp = 0.8, 0.6, 1.0
    a, b = u / sp, v / sp
    tl, to = sci.offset(lat, lon, 20 * a + 20 * b, 20 * b - 20 * a)
    return places.best(tl, to, 800, 45)


def describe(mode, x):
    w = []
    if mode == "tornado":
        w.append(f"Significant tornado parameter {x['stp']:.1f}, with {x['srh1']:.0f} m²/s² of 0–1 km helicity.")
        w.append(f"{x['mlcape']:.0f} J/kg of mixed-layer CAPE and {x['shear_kt']:.0f} kt of 0–6 km shear.")
        w.append(f"Cloud bases near {x['lcl_ft']:.0f} ft.")
        if x["uh25"] >= 75:
            w.append(f"HRRR builds a strong rotating storm nearby (updraft helicity {x['uh25']:.0f}).")
        elif x["refc"] >= 40:
            w.append("HRRR builds storms nearby, but with little rotation.")
        else:
            w.append("HRRR does not build a storm here. Bust risk is high.")
    elif mode == "hail":
        w.append(f"Significant hail parameter {x['ship']:.1f}, with {x['mucape']:.0f} J/kg of CAPE.")
        w.append(f"Mid-level lapse rate {x['lr']:.1f} °C/km and {x['shear_kt']:.0f} kt of 0–6 km shear.")
        if x["hail_in"] >= 0.75:
            w.append(f"HRRR's own hail estimate reaches about {x['hail_in']:.1f} in.")
        if x["refc"] < 40:
            w.append("HRRR does not build a storm here. Bust risk is high.")
    elif mode == "wind":
        w.append(f"HRRR peaks at {x['wind_mph']:.0f} mph surface wind near storms.")
        w.append(f"{x['mucape']:.0f} J/kg of CAPE and {x['shear_kt']:.0f} kt of 0–6 km shear to keep a line going.")
    else:
        if x["snow6_in"] >= 0.5:
            w.append(f"About {x['snow6_in']:.0f} in of snow in 6 hours, peaking near {x['rate_in']:.1f} in per hour.")
        if x["ice6_in"] >= 0.05:
            w.append(f"About {x['ice6_in']:.2f} in of freezing rain in 6 hours.")
        w.append(f"Gusts near {x['gust_mph']:.0f} mph, visibility near {x['vis_mi']:.1f} mi, {x['t2f']:.0f} °F.")
    return w


def setup_words(ln):
    if not np.isfinite(ln):
        return []
    return ["HRRR shows separate storms." if ln < 70 else "HRRR shows clustered storms." if ln < 150 else
            "HRRR shows a line of storms, which favors wind over tornadoes."]


def spc_words(mode, odds, j, i):
    if odds is None:
        return []
    return [f"SPC gives {odds[j, i]:.0f}% {mode} odds here. The highest in the country is {odds.max():.0f}%."]


def blizzard_words(x):
    return [f"Strong wind over about {x['loose_in']:.0f} in of fresh or existing snow. "
            "That can cause whiteouts even with little new snow."]


def snow_words(x):
    w = [f"{x['snow_chance']:.0f}% chance of 6 inches or more nearby, from NOAA's 14-forecast ensemble."]
    if x["snow6_in"] < 0.5 and x["ice6_in"] < 0.05:
        w.append("HRRR shows little snow here, so the forecasts disagree.")
    return w


def history(mode, valid, lat, lon):
    """Storm history for this date: (yearly chance of a report nearby, first and last year), or None."""
    h = climo.load() if mode in ("tornado", "hail") else None
    if h is None:
        return None
    when = valid[len(valid) // 2] - dt.timedelta(hours=6)       # about the local date
    if mode == "tornado":
        c = climo.chance(h["tornado"], when, lat, lon)
    else:                                                      # 1 inch hail, with extra weight on 2 inch
        c = 0.5 * climo.chance(h["hail"], when, lat, lon) + 0.5 * climo.chance(h["sighail"], when, lat, lon)
    return c, climo.chance(h["sighail" if mode == "hail" else "tornado"], when, lat, lon), h["years"]


def history_words(mode, hist, j, i):
    if hist is None:
        return []
    c, first, last = hist[1], hist[2][0], hist[2][1]
    p, top = float(c[j, i]), float(c.max())
    what = "tornadoes" if mode == "tornado" else "2 inch hail"
    if top <= 0 or p < 0.0005:
        return [f"Storm history: {what} {"are" if mode == "tornado" else "is"} rare near here this time of year (SPC records {first} to {last})."]
    rel = p / top
    area = ("one of the most active areas in the country" if rel >= 0.6 else "an active area" if rel >= 0.3 else
            "a less common area" if rel >= 0.1 else "a rare area")
    return [f"Storm history: {area} for {what} this time of year. A report within about 25 miles on this date "
            f"happens about 1 year in {max(1, round(1 / p))} (SPC records {first} to {last})."]


def day_score(S):
    """One model score per place for the whole period: mostly the best hour, partly the best three."""
    top = np.sort(S, axis=0)[-3:]
    return gaussian_filter(0.6 * top[-1] + 0.4 * top.mean(axis=0), 0.7)


def find_targets(mode, S, hours, ex, valid, lat, lon, mask, places, odds=None, snow=None):
    """Pick well-separated maxima and describe each one.

    With SPC odds, places are ranked inside the outlook. Without them, by the model alone.
    snow: (ranking, chance of 6 inches) from the ensemble, for winter.
    """
    comb, floor = day_score(S), MIN_SCORE[mode]
    if odds is not None:
        comb = sci.anchored_rank(mode, comb, odds)
        floor = max(0.25 * comb[mask].max(), 1)
    hist = history(mode, valid, lat, lon)
    if hist is not None:
        comb = comb * sci.climo_boost(hist[0], mask)
    if mode == "winter":
        ice_in = np.nan_to_num(hours[-1]["frzr"] - hours[0]["frzr"]) / 25.4
        ice = np.where(ice_in >= 0.1, comb, 0)
        if snow is not None:
            (comb, ice), floor = sci.winter_rank(comb, snow[0], ice_in), 12
        whiteout = gaussian_filter(sci.blizzard_score(ex["bliz"]), 0.7)
        kinds = np.stack([comb, ice, sci.BLIZZARD_WEIGHT * whiteout])     # snow, ice, blizzard
        comb = kinds.max(axis=0)
    comb = np.where(mask, comb, 0)
    local = np.stack([maximum_filter(s, size=3) for s in S])
    if mode == "winter":
        blowing = np.stack([maximum_filter(100 * s, size=3) for s in ex["bliz"]])
    out = []
    while len(out) < MAX_TARGETS:
        j, i = np.unravel_index(int(np.argmax(comb)), comb.shape)
        sc = float(comb[j, i])
        if sc < floor:
            break
        la, lo = float(lat[j, i]), float(lon[j, i])
        kind = None
        if mode == "winter":
            # HRRR's own snow score counts ice too, so call it ice when freezing rain is what drives it.
            kind = ("snow", "ice", "blizzard")[int(np.argmax(kinds[:, j, i]))]
            if kind == "snow" and ice_in[j, i] >= 0.1 and float(ex["snow6"][:, j, i].max()) < 1:
                kind = "ice"
        series = blowing[:, j, i] if kind == "blizzard" else local[:, j, i]
        k = int(np.argmax(series))
        cut = 0.5 * series[k]
        a = b = k
        if series[k] <= 0:                 # SPC or the ensemble likes it, but the model shows nothing
            a, b = 0, len(series) - 1
        while a > 0 and series[a - 1] >= cut:
            a -= 1
        while b < len(series) - 1 and series[b + 1] >= cut:
            b += 1
        h = hours[k]
        sl = (slice(max(j - 1, 0), j + 2), slice(max(i - 1, 0), i + 2))
        mx = lambda n: float(np.nanmax(h[n][sl]))
        md = lambda n: float(np.nanmedian(h[n][sl]))
        x = dict(stp=mx("stp"), ship=mx("ship"), mlcape=mx("mlcape"), mucape=mx("mucape"),
                 srh1=mx("srh1"), shear_kt=mx("shear6") * 1.944, lcl_ft=md("lcl") * 3.281,
                 cin=md("mlcin"), lr=md("lr"), uh25=mx("uh25"), refc=mx("refc"),
                 hail_in=mx("hail") * 39.37, wind_mph=mx("wind10") * 2.237,
                 gust_mph=mx("gust") * 2.237, vis_mi=md("vis") / 1609.34,
                 t2f=(md("t2") - 273.15) * 1.8 + 32,
                 snow6_in=float(ex["snow6"][k][sl].max()), ice6_in=float(ex["ice6"][k][sl].max()),
                 snow_chance=float(snow[1][sl].max()) if snow is not None else 0.0,
                 rate_in=float(ex["rate"][max(k - 3, 0):k + 4, sl[0], sl[1]].max()))
        x = {n: (round(v, 2) if np.isfinite(v) else 0.0) for n, v in x.items()}
        if mode == "winter":
            x["blizzard"] = round(float(whiteout[j, i]))
            x["loose_in"] = round(max(float(np.nanmax(ex["loose"][k][sl])), float(np.mean(np.nan_to_num(h.get("snod", 0 * h["gust"])[sl]))) * 39.37), 1)
        ln = float(echo_length(h)[j, i])
        x["storm_km"] = round(ln) if np.isfinite(ln) else 0
        u, v = md("ustm"), md("vstm")
        town, dist = places.nearest(la, lo)
        st = staging(mode, la, lo, u, v, places)
        motion = None
        if mode != "winter" and np.isfinite(u) and np.hypot(u, v) >= 2:
            motion = dict(toward=compass(u, v), mph=round(float(np.hypot(u, v)) * 2.237))
        sun = float(sci.solar_elevation(np.array(la), np.array(lo), valid[k]))
        out.append(dict(
            lat=round(la, 3), lon=round(lo, 3), near=town, score=round(min(sc, 100)), model=round(float(day_score(S)[j, i])),
            start=(valid[a] - dt.timedelta(hours=1)).isoformat(), peak=valid[k].isoformat(),
            end=valid[b].isoformat(), dark=bool(sun < -4), staging=st, motion=motion,
            kind=kind,
            why=spc_words(mode, odds, j, i) + (blizzard_words(x) if kind == "blizzard" else []) + (snow_words(x) if snow is not None else []) + describe(mode, x) + (setup_words(ln) if mode in SEVERE else []) + history_words(mode, hist, j, i), values=x))
        comb = np.where(sci.miles(la, lo, lat, lon) < SEPARATION_MI, 0, comb)
    return out


def scores(run, f_first, f_last, workers=4, log=print, names=None, model="hrrr"):
    """Download and score one stretch of one model run. RRFS shares HRRR's grid."""
    lat, lon = hrrr.grid(run, f_first)
    rot = np.sin(np.radians(38.5)) * np.radians(lon + 97.5)   # grid wind -> true wind
    blat, blon, brot = (blocks(a, "mean") for a in (lat, lon, rot))
    fhs = list(range(f_first, f_last + 1))
    names = names or list(hrrr.FIELDS)
    with ProcessPoolExecutor(workers) as ex:
        res = sorted(ex.map(_job, [(run, f, names, model) for f in fhs]), key=lambda r: r[0])
    miss = sorted({m for r in res for m in r[2]})
    if miss:
        log(f"Fields missing from {model.upper()}:", miss)
    hours = [r[1] for r in res]
    if model == "rrfs":                                      # hourly freezing rain -> running total
        for a, b in zip(hours, hours[1:]):
            b["frzr"] = np.nan_to_num(a["frzr"]) + np.nan_to_num(b["frzr"])
    for h in hours:
        u, v = h["ustm"], h["vstm"]
        h["ustm"] = u * np.cos(brot) + v * np.sin(brot)
        h["vstm"] = -u * np.sin(brot) + v * np.cos(brot)
    valid = [run + dt.timedelta(hours=f) for f in fhs]
    S, extra = score_hours(hours, valid, blat, blon)
    return dict(run=run, hours=hours, valid=valid, S=S, extra=extra, lat=blat, lon=blon, missing=miss)


def join(g, later):
    """Add hours from a second run onto the end of g. later starts one hour early, to line up the running totals."""
    base, last = later["hours"][0], g["hours"][-1]
    more = later["hours"][1:]
    for h in more:
        for n in ("asnow", "frzr"):
            h[n] = np.nan_to_num(last[n]) + np.maximum(np.nan_to_num(h[n]) - np.nan_to_num(base[n]), 0)
    hours, valid = g["hours"] + more, g["valid"] + later["valid"][1:]
    S, extra = score_hours(hours, valid, g["lat"], g["lon"])
    return dict(g, hours=hours, valid=valid, S=S, extra=extra)


def targets_from(g, odds=None, snow=None):
    """odds: {mode: grid or None}, for severe. snow: ensemble grids, for winter."""
    mask, places, odds = land_mask(g["lat"], g["lon"]), Places(), odds or {}
    return {m: find_targets(m, g["S"][m], g["hours"], g["extra"], g["valid"], g["lat"], g["lon"],
                            mask, places, odds.get(m), snow if m == "winter" else None)
            for m in MODES}


def ensemble_snow(run, begin, end):
    try:
        return rrfs.snow_grid(run, begin, end, lambda a: blocks(a, "mean"))
    except Exception as e:
        print("Ensemble snow chances unavailable:", e)
        return None


def analyse(run, f_first, f_last, spc_day, ens=None, fill=None):
    """Score one stretch of a run, using SPC's outlook and the snow ensemble when there are any.

    fill: (run, first hour, last hour) of a longer run that covers the time after this one ends.
    """
    g = scores(run, f_first, f_last)
    filled = None
    if fill:
        try:
            g = join(g, scores(fill[0], fill[1] - 1, fill[2]))
            filled = dict(run=fill[0].isoformat(), start=(run + dt.timedelta(hours=f_last)).isoformat())
        except Exception as e:
            print("Could not add the later hours:", e)
    cat, layers = None, {}
    if spc_day:
        cat = spc_layer(spc_day, "cat")
        layers = {m: spc_layer(spc_day, k) for m, k in SPC_KIND.items()}
    odds = {m: None if l is None else spc_grid(l, g["lat"], g["lon"]) for m, l in layers.items()}
    snow = ensemble_snow(ens, g["valid"][0] - dt.timedelta(hours=1), g["valid"][-1]) if ens else None
    modes = targets_from(g, odds, snow)
    add_spc(modes, cat, layers)
    return dict(run=run.isoformat(), fill=filled, ens_run=ens and ens.isoformat(), ensemble=snow is not None,
                start=g["valid"][0].isoformat(), end=g["valid"][-1].isoformat(),
                spc_top={m: float(p.max()) for m, p in odds.items() if p is not None}, modes=modes)


# ---------- live run ----------

SPC_KIND = {"tornado": "torn", "hail": "hail", "wind": "wind"}
SPC_RANK = {"TSTM": 1, "MRGL": 2, "SLGT": 3, "ENH": 4, "MDT": 5, "HIGH": 6}


def spc_layer(day, kind, stamp=None):
    """Current outlook, or an archived one when stamp is given (such as 20240426_1300)."""
    base = "https://www.spc.noaa.gov/products/outlook"
    url = (f"{base}/archive/{stamp[:4]}/day{day}otlk_{stamp}_{kind}.nolyr.geojson" if stamp
           else f"{base}/day{day}otlk_{kind}.nolyr.geojson")
    try:
        raw = hrrr.http(url, tries=3)
        return [(f["properties"].get("LABEL", ""), make_valid(shape(f["geometry"])))
                for f in json.loads(raw)["features"] if f.get("geometry")]
    except Exception as e:
        print("SPC layer unavailable:", url, e)
        return None


def add_spc(modes, cat, probs):
    for m in SEVERE:
        for t in modes[m]:
            if cat is None:
                t["spc"] = None
                continue
            c = [l for l, g in cat if contains_xy(g, t["lon"], t["lat"]) and l in SPC_RANK]
            p = [float(l) for l, g in (probs[m] or [])
                 if l.replace(".", "", 1).isdigit() and contains_xy(g, t["lon"], t["lat"])]
            t["spc"] = dict(cat=max(c, key=SPC_RANK.get) if c else "NONE",
                            prob=round(max(p) * 100) if p else 0)


def add_confidence(modes, date, run, history):
    """Compare with earlier runs for the same day, then with the SPC outlook."""
    prior = [h for h in history if h["date"] == date and h["run"] != run]
    prior = sorted(prior, key=lambda h: h["run"])[-4:]
    for m, ts in modes.items():
        for t in ts:
            hit = sum(any(sci.miles(t["lat"], t["lon"], a, b) <= 75 and s >= 0.5 * t["score"]
                          for a, b, s in h["modes"].get(m, [])) for h in prior)
            t["runs"] = [hit, len(prior)]
            frac = hit / len(prior) if prior else 0
            rank = SPC_RANK.get((t.get("spc") or {}).get("cat", ""), 0)
            if len(prior) < 2:
                c = "low"
            elif m == "winter":
                c = "high" if frac >= 0.75 and len(prior) >= 3 else "medium" if frac >= 0.5 else "low"
            else:
                c = ("high" if frac >= 0.75 and rank >= 3 else
                     "medium" if frac >= 0.5 and rank >= 2 else "low")
            t["confidence"] = c


def add_since(modes, date, run, history):
    """How each target compares with the newest earlier run that is at least three hours older."""
    cut = (dt.datetime.fromisoformat(run) - dt.timedelta(hours=3)).isoformat()
    prior = max((h for h in history if h["date"] == date and h["run"] <= cut), key=lambda h: h["run"], default=None)
    if prior is None:
        return
    words = dict(N="north", NE="northeast", E="east", SE="southeast", S="south", SW="southwest", W="west", NW="northwest")
    for m, ts in modes.items():
        for t in ts:
            d, a, b, s = min(((float(sci.miles(t["lat"], t["lon"], a, b)), a, b, s) for a, b, s in prior["modes"].get(m, [])),
                             default=(9e9, 0, 0, 0))
            if d > 150:
                t["since"] = dict(run=prior["run"], fresh=True)
            else:
                way = compass((t["lon"] - b) * np.cos(np.radians(t["lat"])), t["lat"] - a)
                t["since"] = dict(run=prior["run"], mi=round(d), dir=words[way], score=s)


def load(path, default):
    try:
        with open(path) as fp:
            return json.load(fp)
    except Exception:
        return default


def ahead_days(now, end1, run, fh, old):
    """Areas for days 3 to 7. A problem here must never stop today's targets."""
    try:
        lat, lon = (blocks(a, "mean") for a in hrrr.grid(run, fh))
        return extended.outlook(now, end1, lat, lon, land_mask(lat, lon), Places(), old)
    except Exception as e:
        print("Days 3 to 7 unavailable:", type(e).__name__, e)
        good = old and old["days"][0]["date"] == f"{end1 + dt.timedelta(days=1):%Y-%m-%d}"
        return old if good else None


def live(outdir):
    now = dt.datetime.now(UTC)
    old = load(f"{outdir}/targets.json", {})
    history = load(f"{outdir}/history.json", [])
    end1 = now.replace(hour=12, minute=0, second=0, microsecond=0)
    if now >= end1:
        end1 += dt.timedelta(days=1)
    try:
        ens = rrfs.latest_ensemble(now)
    except Exception as e:
        print("Winter will use HRRR alone:", e)
        ens = None
    ens_run = ens and ens.isoformat()
    span = lambda a, b: int((b - a).total_seconds() // 3600)
    done = {(d["date"], d["run"], d.get("ens_run")): d for d in old.get("days", []) if old.get("version") == VERSION}
    today, days, fresh = f"{now:%Y-%m-%d}", [], False

    def spc_day(date):
        """Which SPC outlook covers this convective day right now. A new Day 1 comes out at 06Z."""
        if date < today:
            return 1 if now.hour < 6 else None
        return 1 if date == today and now.hour >= 6 else 2

    r1 = hrrr.latest_run(now, 18)
    first = max(1, span(r1, now.replace(minute=0, second=0, microsecond=0)) + 1)
    r2 = hrrr.latest_run(now, 48, extended=True)
    f2 = span(r2, end1) + 1
    for run, a, b, start in ((r1, first, min(18, span(r1, end1)), end1 - dt.timedelta(days=1)),
                             (r2, f2, min(48, f2 + 23), end1)):
        date = f"{start:%Y-%m-%d}"
        if (date, run.isoformat(), ens_run) in done:
            days.append(done[date, run.isoformat(), ens_run])
        elif b >= a:
            # Hourly runs stop at 18 hours. Use the newest 48-hour run for the rest of the period.
            c = span(r2, run + dt.timedelta(hours=b)) + 1
            fill = (r2, c, span(r2, end1)) if start < end1 and c <= span(r2, end1) else None
            d = analyse(run, a, b, spc_day(date), ens, fill)
            d["date"] = date
            add_confidence(d["modes"], date, d["run"], history)
            add_since(d["modes"], date, d["run"], history)
            history = [h for h in history if (h["date"], h["run"]) != (date, d["run"])]
            history.append(dict(date=date, run=d["run"], modes={
                m: [[t["lat"], t["lon"], t["score"]] for t in ts] for m, ts in d["modes"].items()}))
            days.append(d)
            fresh = True
    ahead = ahead_days(now, end1, r1, first, old.get("ahead"))
    if not fresh and (ahead or {}).get("days") == (old.get("ahead") or {}).get("days"):
        print("No new HRRR run since the last scoring. Nothing to do.")
        return
    keep = f"{now - dt.timedelta(days=2):%Y-%m-%d}"
    history = [h for h in history if h["date"] >= keep][-80:]
    os.makedirs(outdir, exist_ok=True)
    with open(f"{outdir}/targets.json", "w") as fp:
        json.dump(dict(version=VERSION, generated=now.isoformat(), days=days, ahead=ahead), fp, separators=(",", ":"))
    with open(f"{outdir}/history.json", "w") as fp:
        json.dump(history, fp, separators=(",", ":"))
    for d in days:
        print(d["date"], d["run"], {m: [(t["near"], t["score"]) for t in ts[:3]] for m, ts in d["modes"].items()})
        print("  highest SPC odds:", d["spc_top"], "snow ensemble:", d["ens_run"] if d["ensemble"] else "not used")


if __name__ == "__main__":
    live(sys.argv[1] if len(sys.argv) > 1 else "out")
