"""Bigger severe replay: saves score and ingredient grids so scoring ideas can be compared offline.

Usage: python replay_more.py 2023-10-04 out/ [older]     older: also score the 06Z and 00Z runs
"""
import datetime as dt
import os
import sys

import numpy as np

import targets as tg
from replay import reports

KEEP = ("stp", "ship", "mlcape", "mucape", "srh1", "shear6", "uh25", "uh02", "refc", "hail", "wind10")
NAMES = [n for n in tg.hrrr.FIELDS if n not in ("asnow", "frzr", "vis", "gust")]


def main(day, outdir, older):
    H = lambda n: dt.timedelta(hours=n)
    run = dt.datetime.strptime(day, "%Y-%m-%d").replace(hour=12, tzinfo=tg.UTC)
    stamp = f"{run:%Y%m%d}_1300"
    g = tg.scores(run, 1, 24, names=NAMES)
    lat, lon = g["lat"], g["lon"]
    layers = {m: tg.spc_layer(1, k, stamp) for m, k in tg.SPC_KIND.items()}
    cat = tg.spc_layer(1, "cat", stamp)
    if cat is None or any(v is None for v in layers.values()):
        raise RuntimeError("No archived SPC outlook for " + day)
    odds = {m: tg.spc_grid(v, lat, lon) for m, v in layers.items()}
    C = np.zeros(lat.shape)
    for label, geom in cat:
        C = np.where(tg.contains_xy(geom, lon, lat), np.maximum(C, tg.SPC_RANK.get(label, 0)), C)
    obs, _ = reports(run, run + H(24))
    data = dict(lat=lat.astype("float32"), lon=lon.astype("float32"), C=C.astype("uint8"))
    for m in tg.SEVERE:
        data[f"S_{m}"] = np.round(g["S"][m]).astype("uint8")
        data[f"P_{m}"] = odds[m].astype("uint8")
        data[f"R_{m}"] = obs[m]
    for n in KEEP:
        data[f"X_{n}"] = np.nanmax([np.nan_to_num(h[n]) for h in g["hours"]], axis=0).astype("float16")
    if older:
        for back in (6, 12):
            o = tg.scores(run - H(back), 1 + back, 24 + back, names=NAMES)
            t = tg.targets_from(o, odds)
            for m in tg.SEVERE:
                data[f"T{back}_{m}"] = np.array([[x["lat"], x["lon"], x["score"]] for x in t[m]]).reshape(-1, 3)
    os.makedirs(outdir, exist_ok=True)
    np.savez_compressed(f"{outdir}/{day}.npz", **data)
    print(day, {m: (len(obs[m]), float(odds[m].max())) for m in tg.SEVERE}, "missing", g["missing"])


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2], "older" in sys.argv[3:])
