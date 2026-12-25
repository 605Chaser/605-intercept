"""Build past storm days for the app's practice mode.

Each day has three stops (9 AM, 3 PM and 6 PM Central daylight time). A stop holds what the app would have shown then: the HRRR run
from two hours earlier, the SPC outlook and snow ensemble that were out, and the watches and warnings in effect. The end
of the file holds what happened: storm reports, or measured snowfall.
Usage, any number of days: python practice.py DAY... out/
"""
import datetime as dt
import io
import json
import os
import sys
import traceback

import h5py
import numpy as np

import hrrr
import targets as tg
from replay import reports

H = lambda n: dt.timedelta(hours=n)
STOPS = ((14, 1, 0, ((0, "1300"),)), (20, 1, 0, ((0, "1630"), (0, "1300"))), (23, 1, 0, ((0, "2000"), (0, "1630"))))
IEM = "https://mesonet.agron.iastate.edu"


def rings(g):
    polys = [g["coordinates"]] if g["type"] == "Polygon" else g["coordinates"]
    return [[[round(x, 2), round(y, 2)] for x, y in p[0]] for p in polys]


def in_effect(at):
    """Tornado and severe watches, and storm warnings, at this moment."""
    W, S = [], []
    raw = json.loads(hrrr.http(f"{IEM}/json/spcwatch.py?ts={at:%Y%m%d%H%M}"))
    for f in raw.get("features", []):
        p = f["properties"]
        W.append(dict(event="Tornado Watch" if p.get("type") == "TOR" else "Severe Thunderstorm Watch", rings=rings(f["geometry"])))
    raw = json.loads(hrrr.http(f"{IEM}/geojson/sbw.geojson?ts={at:%Y-%m-%dT%H:%M}:00Z"))
    names = {"TO": "Tornado Warning", "SV": "Severe Thunderstorm Warning", "FF": "Flash Flood Warning", "SQ": "Snow Squall Warning"}
    for f in raw.get("features", []):
        p = f["properties"]
        if p.get("phenomena") in names and p.get("significance") == "W" and f.get("geometry"):
            S.append(dict(event=names[p["phenomena"]], rings=rings(f["geometry"])))
    return W, S


def snowfall(end):
    raw = hrrr.http(f"https://www.nohrsc.noaa.gov/snowfall/data/{end:%Y%m}/sfav2_CONUS_24h_{end:%Y%m%d}12.nc")
    with h5py.File(io.BytesIO(raw)) as f:
        la, lo, v = f["lat"][:], f["lon"][:], f["Data"][:].astype(float)
    v = np.where((v < 0) | (v > 10), 0, np.nan_to_num(v)) * 39.37
    out, k = [], 5                                             # most snow in each 0.2 degree box
    for j in range(0, len(la) - k, k):
        for i in range(0, len(lo) - k, k):
            m = v[j:j + k, i:i + k].max()
            if m >= 3:
                out.append([round(float(la[j + k // 2]), 2), round(float(lo[i + k // 2]), 2), round(float(m))])
    return out


def main(day, outdir):
    d0 = dt.datetime.strptime(day, "%Y-%m-%d").replace(hour=12, tzinfo=tg.UTC)
    winter = d0 >= dt.datetime(2026, 11, 3, tzinfo=tg.UTC)
    history, stops = [], []
    for z, _, _, outlooks in STOPS:
        at = d0 - H(12) + H(z)
        run, end = at - H(2), d0 + H(24)
        last = int((end - run).total_seconds() // 3600)
        g = tg.scores(run, 3, min(last, 48 if run.hour % 6 == 0 else 18))
        used = None
        for _, t in outlooks:
            L = {m: tg.spc_layer(1, k, f"{d0:%Y%m%d}_{t}") for m, k in tg.SPC_KIND.items()}
            cat = tg.spc_layer(1, "cat", f"{d0:%Y%m%d}_{t}")
            if cat is not None and all(v is not None for v in L.values()):
                used = t
                break
        if not used:
            raise RuntimeError("no outlook")
        odds = {m: tg.spc_grid(v, g["lat"], g["lon"]) for m, v in L.items()}
        ens = at - H(8 if z == 14 else 8 if z == 20 else 11)   # 06Z, 12Z, 12Z
        snow = tg.ensemble_snow(ens, g["valid"][0] - H(1), g["valid"][-1]) if winter else None
        modes = tg.targets_from(g, odds, snow)
        tg.add_spc(modes, cat, L)
        tg.add_since(modes, day, run.isoformat(), history)
        history.append(dict(date=day, run=run.isoformat(), modes={m: [[t["lat"], t["lon"], t["score"]] for t in ts] for m, ts in modes.items()}))
        keep = ("winter",) if winter else tg.SEVERE
        W, S = in_effect(at)
        stops.append(dict(at=at.isoformat(), watches=W, warnings=S, day=dict(
            date=day, run=run.isoformat(), fill=None, ens_run=ens.isoformat() if winter else None, ensemble=snow is not None,
            start=g["valid"][0].isoformat(), end=g["valid"][-1].isoformat(),
            spc_top={m: float(p.max()) for m, p in odds.items()}, modes={m: modes[m] if m in keep else [] for m in tg.MODES})))
        print(day, z, used, "watches", len(W), "warnings", len(S), "snow", snow is not None,
              {m: [(t["near"], t["score"]) for t in modes[m][:2]] for m in keep}, flush=True)
    truth = {}
    if winter:
        truth["snow"] = snowfall(d0 + H(24))
    else:
        obs, _ = reports(d0, d0 + H(24))
        for m in tg.SEVERE:                                    # minutes after 12Z; the same spot and minute only once
            truth[m] = sorted({(round(a, 2), round(b, 2), round((t - d0.timestamp()) / 60)) for a, b, t in obs[m].tolist()}, key=lambda r: r[2])
    print(day, "truth", {m: len(v) for m, v in truth.items()}, flush=True)
    with open(f"{outdir}/{day}.json", "w") as fp:
        json.dump(dict(date=day, stops=stops, truth=truth), fp, separators=(",", ":"))


if __name__ == "__main__":
    folder = sys.argv.pop()
    os.makedirs(folder, exist_ok=True)
    for d in sys.argv[1:]:
        try:
            main(d, folder)
        except Exception as e:
            print(d, "FAILED", type(e).__name__, e, flush=True)
            traceback.print_exc()
# all days
