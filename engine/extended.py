"""Days 3 to 7: general areas from NOAA's National Blend of Models and SPC's outlooks. No town, no score."""
import datetime as dt
import json
from concurrent.futures import ThreadPoolExecutor

import numpy as np
from scipy.ndimage import gaussian_filter, label, maximum_filter
from scipy.spatial import cKDTree
from shapely import contains_xy as contains, make_valid
from shapely.geometry import MultiPoint, shape
from shapely.ops import unary_union

import hrrr
import science as sci

NBM = "https://noaa-nbm-grib2-pds.s3.amazonaws.com"
SPC = "https://www.spc.noaa.gov/products"
UTC = dt.timezone.utc
FIELDS = dict(snow=("ASNOW", "surface"), ice=("FICEAC", "surface"), gust=("GUST", "10 m above ground"), t2=("TMP", "2 m above ground"))
_near = {}


def nbm_url(run, fh):
    return f"{NBM}/blend.{run:%Y%m%d}/{run:%H}/core/blend.t{run:%H}z.core.f{fh:03d}.co.grib2"


def to_blocks(a, la, lo, lat, lon):
    """Average of the blend's 2.5 km points in each scoring block."""
    if "b" not in _near:
        k = np.cos(np.radians(39))
        d, b = cKDTree(np.c_[lat.ravel(), lon.ravel() * k]).query(np.c_[la.ravel(), lo.ravel() * k], distance_upper_bound=0.25)
        _near["b"], _near["ok"] = b, np.isfinite(d)
    ok = _near["ok"] & np.isfinite(a.ravel())
    b = _near["b"][ok]
    n = np.bincount(b, minlength=lat.size)
    return (np.bincount(b, a.ravel()[ok], minlength=lat.size) / np.maximum(n, 1)).reshape(lat.shape)


def blend(run, first, lat, lon):
    """24 hours starting at forecast hour first, in four 6-hour steps: inches of snow and ice, gust in mph, deg F."""
    def one(a):
        fh, n = a
        url = nbm_url(run, fh)
        rows = hrrr.parse_idx(idx[fh])
        var, lev = FIELDS[n]
        want = [r for r, line in zip(rows, idx[fh].strip().splitlines())
                if r["var"] == var and r["lev"] == lev and "prob" not in line and "level" not in line and "std dev" not in line
                and (n in ("gust", "t2") or r["desc"].startswith(f"{fh - 6}-{fh} hour acc"))]
        if not want:
            raise ValueError(f"no {n} at {fh}")
        r = want[0]
        v, la, lo = hrrr.decode(hrrr.http(url, (r["off"], r["end"] or r["off"] + 8_000_000)), r["sub"], coords=True)
        return n, fh, to_blocks(v, la, np.where(lo > 180, lo - 360, lo), lat, lon)
    hours = [first + 6 * i for i in (1, 2, 3, 4)]
    idx = {f: hrrr.http(nbm_url(run, f) + ".idx").decode() for f in hours}
    res = [one((hours[0], "snow"))]                          # sets up the grid match once
    with ThreadPoolExecutor(4) as ex:
        res += list(ex.map(one, [(f, n) for f in hours for n in FIELDS if (f, n) != (hours[0], "snow")]))
    d = {(n, f): v for n, f, v in res}
    out = {n: np.stack([d[n, f] for f in hours]) for n in FIELDS}
    out["snow"], out["ice"] = np.maximum(out["snow"], 0) * 39.37, np.maximum(out["ice"], 0) / 25.4
    out["gust"], out["t2"] = out["gust"] * 2.237, (out["t2"] - 273.15) * 1.8 + 32
    return out


# ---------- what the blend's numbers mean ----------

def winter_fields(b):
    """Blend steps -> smoothed 24-hour snow and ice in inches, and a 0-100 blizzard index."""
    s, g, cold = b["snow"], b["gust"], 1 - sci.ramp(b["t2"], 30, 34)
    gust = np.maximum(g, np.concatenate([g[:1], g[:-1]]))
    fresh = s + np.concatenate([0 * s[:1], s[:-1]])
    blow = cold * sci.ramp(gust, 22, 38) * sci.ramp(fresh, 0.2, 1.5)
    smooth = lambda a: gaussian_filter(np.nan_to_num(a), 0.7)
    return dict(snow=smooth(s.sum(0)), ice=smooth(b["ice"].sum(0)), blizzard=100 * smooth(np.sort(blow, axis=0)[-2:].mean(0)))


# lowest value that belongs to an area, then the peak an area needs to be shown
SHOW = dict(snow=(3.0, 3.0), ice=(0.05, 0.05), blizzard=(25.0, 60.0))
DIVIDE = -104                # mountains west of here get snow most days, so each side has its own list
KEEP = 2


def find_areas(x, kind, mask, lat, lon):
    """[(peak, mask)] of the strongest areas, up to two on each side of the Rockies.

    An area reaches down to 40% of its peak, so one big storm does not swallow the light snow around it.
    """
    low, need = SHOW[kind]
    left, out, count = np.where(mask, x, 0), [], [0, 0]
    for _ in range(12):
        k = np.unravel_index(int(left.argmax()), left.shape)
        peak = float(left[k])
        if peak < need or min(count) >= KEEP:
            break
        lab, _n = label(left >= max(low, 0.4 * peak), structure=np.ones((3, 3)))
        m = lab == lab[k]
        side = int(lon[k] >= DIVIDE)
        if m.sum() >= 4 and count[side] < KEEP:
            out.append((peak, m))
            count[side] += 1
        left = np.where(maximum_filter(m, size=3), 0, left)
    return out


# ---------- plain place names ----------

STATES = dict(zip(
    "AL AZ AR CA CO CT DE FL GA ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY DC".split(),
    ("Alabama,Arizona,Arkansas,California,Colorado,Connecticut,Delaware,Florida,Georgia,Idaho,Illinois,Indiana,Iowa,Kansas,Kentucky,"
     "Louisiana,Maine,Maryland,Massachusetts,Michigan,Minnesota,Mississippi,Missouri,Montana,Nebraska,Nevada,New Hampshire,New Jersey,"
     "New Mexico,New York,North Carolina,North Dakota,Ohio,Oklahoma,Oregon,Pennsylvania,Rhode Island,South Carolina,South Dakota,"
     "Tennessee,Texas,Utah,Vermont,Virginia,Washington,West Virginia,Wisconsin,Wyoming,D.C.").split(",")))


class Regions:
    """Which state each block is in, to describe an area in words."""

    def __init__(self, lat, lon, land, places):
        k = np.cos(np.radians(39))
        st = np.array([n[-2:] for n in places.name])
        _, i = cKDTree(np.c_[places.lat, places.lon * k]).query(np.c_[lat.ravel(), lon.ravel() * k])
        self.state = np.where(land, st[i].reshape(lat.shape), "")
        self.lat, self.lon = lat, lon

    def part(self, st, mask):
        whole = self.state == st
        here = whole & mask
        if here.sum() >= 0.6 * whole.sum():
            return STATES.get(st, st)
        y = self.lat[whole]
        x = self.lon[whole]
        v = (self.lat[here].mean() - (y.min() + y.max()) / 2) / max((y.max() - y.min()) / 2, 0.1)
        h = (self.lon[here].mean() - (x.min() + x.max()) / 2) / max((x.max() - x.min()) / 2, 0.1)
        ns = "north" if v > 0.28 else "south" if v < -0.28 else ""
        ew = "east" if h > 0.28 else "west" if h < -0.28 else ""
        return f"{ns}{ew}ern {STATES.get(st, st)}" if ns or ew else f"central {STATES.get(st, st)}"

    def name(self, mask):
        st, n = np.unique(self.state[mask & (self.state != "")], return_counts=True)
        if not len(st):
            return None
        o = np.argsort(-n)
        pick = [st[i] for i in o if n[i] >= max(0.15 * n.sum(), 2)][:3] or [st[o[0]]]
        words = [self.part(s, mask) for s in pick]
        if n[[list(st).index(p) for p in pick]].sum() < 0.7 * n.sum():
            words.append("nearby states")
        return words[0] if len(words) == 1 else ", ".join(words[:-1]) + " and " + words[-1]


def ring(g):
    """Rounded outlines of a shape for the app's map."""
    g = g.simplify(0.15)
    parts = getattr(g, "geoms", [g])
    return [[[round(x, 1), round(y, 1)] for x, y in p.exterior.coords] for p in parts if p.geom_type == "Polygon" and p.area > 0.3]


def mask_shape(mask, lat, lon):
    return MultiPoint(np.c_[lon[mask], lat[mask]]).buffer(0.24)


# ---------- SPC ----------

def severe_areas(lead, start):
    """[(probability, shape)] for the day starting at `start`, or None when SPC's file is for another day."""
    kinds = ("torn", "hail", "wind") if lead == 2 else ("prob",)   # SPC splits day 2, so take the highest of the three
    fs = [f for k in kinds for f in json.loads(hrrr.http(f"{SPC}/outlook/day{lead}otlk_{k}.nolyr.geojson", tries=3))["features"]]
    if not fs or any(f["properties"].get("VALID") != f"{start:%Y%m%d%H%M}" for f in fs):
        return None
    by = {}
    for f in fs:
        lab = f["properties"].get("LABEL", "")
        if f.get("geometry") and lab.replace(".", "", 1).isdigit():
            by.setdefault(float(lab), []).append(make_valid(shape(f["geometry"])))
    out = []
    for v in sorted(by, reverse=True):
        g = unary_union([p for w in by if w >= v for p in by[w]])
        for part in getattr(g, "geoms", [g]):
            if part.geom_type == "Polygon" and part.area > 0.5 and not any(o.intersects(part) for _, o in out):
                out.append((v, part))
    return out


# ---------- all together ----------

def latest_blend(now, need):
    t = now.replace(minute=0, second=0, microsecond=0)
    for back in range(30):
        run = t - dt.timedelta(hours=back)
        if run.hour % 6 == 0:
            f = int((need - run).total_seconds() // 3600)
            try:
                hrrr.http(nbm_url(run, f) + ".idx", tries=1)
                return run
            except Exception:
                continue
    raise RuntimeError("No blend run found")


def outlook(now, end1, lat, lon, land, places, old=None):
    """Areas for days 3 to 7. end1 is when the current day ends (12Z)."""
    starts = {lead: end1 + dt.timedelta(days=lead - 2) for lead in range(3, 8)}
    reg = Regions(lat, lon, land, places)
    center = lambda m: (round(float(lat[m].mean()), 2), round(float(lon[m].mean()), 2))
    spc = {}                                                 # by valid date, whatever SPC calls that day right now
    for lead in range(2, 9):
        for start in starts.values():
            try:
                a = severe_areas(lead, start)
            except Exception as e:
                print("SPC day", lead, "unavailable:", e)
                break
            if a is not None:
                spc.setdefault(start, (lead, a))
                break
    try:
        run = latest_blend(now, starts[7] + dt.timedelta(hours=24))
    except Exception as e:
        print("Winter days 3 to 7 unavailable:", e)
        run = None
    keep = {d["date"]: d for d in (old or {}).get("days", [])} if run and (old or {}).get("blend") == run.isoformat() else {}
    days = []
    for lead, start in starts.items():
        d = dict(date=f"{start:%Y-%m-%d}", lead=lead, severe=None, winter=None)
        if start in spc:
            d["severe"] = []
            for p, g in spc[start][1]:
                m = np.asarray(contains(g, lon, lat)) & land
                if m.any():
                    la, lo = center(m)
                    d["severe"].append(dict(prob=round(p * 100), where=reg.name(m), lat=la, lon=lo, shape=ring(g)))
        if d["date"] in keep and keep[d["date"]].get("winter") is not None:
            d["winter"] = keep[d["date"]]["winter"]
        elif run:
            try:
                x = winter_fields(blend(run, int((start - run).total_seconds() // 3600), lat, lon))
                d["winter"] = []
                for kind in SHOW:
                    for peak, m in find_areas(x[kind], kind, land, lat, lon):
                        la, lo = center(m & (x[kind] >= 0.6 * peak))
                        d["winter"].append(dict(kind=kind, peak=round(peak, 2 if kind == "ice" else 0), where=reg.name(m), lat=la, lon=lo,
                                                shape=ring(mask_shape(m, lat, lon))))
            except Exception as e:
                print("Blend unavailable for", d["date"], type(e).__name__, e)
        days.append(d)
    return dict(made=now.isoformat(), blend=run and run.isoformat(), days=days)
