"""RRFS against HRRR on the same past day, scored the same way, plus the 14-forecast ensemble's snow chances.

Usage: python replay_rrfs.py 2026-12-15 out/
"""
import datetime as dt
import os
import sys

import numpy as np

import rrfs
import targets as tg
from replay import reports
from replay_winter import snowfall


def main(day, outdir):
    H = lambda n: dt.timedelta(hours=n)
    run = dt.datetime.strptime(day, "%Y-%m-%d").replace(hour=12, tzinfo=tg.UTC)
    winter = run.month in (11, 12) or (run.month == 10 and run.day >= 10)
    data = {}
    for model in ("hrrr", "rrfs"):
        g = tg.scores(run, 1, 24, model=model)
        for m in tg.MODES:
            data[f"{model}_{m}"] = np.round(g["S"][m]).astype("uint8")
        for n in ("uh25", "uh02", "refc", "wind10", "gust", "hail", "stp", "ship"):
            data[f"{model}_x_{n}"] = np.nanmax([np.nan_to_num(h[n]) for h in g["hours"]], axis=0).astype("float32")
        data[f"{model}_vis"] = np.nanmin([h["vis"] for h in g["hours"]], axis=0).astype("float32") / 1609.34
        data[f"{model}_snow"] = np.nan_to_num(g["hours"][-1]["asnow"]) * 39.37
        data[f"{model}_ice"] = np.nan_to_num(g["hours"][-1]["frzr"]) / 25.4
        print(day, model, "missing", g["missing"], {m: int(data[f"{model}_{m}"].max()) for m in tg.MODES},
              "snow", round(float(data[f"{model}_snow"].max()), 1), "ice", round(float(data[f"{model}_ice"].max()), 2))
    lat, lon = g["lat"], g["lon"]
    data.update(lat=lat.astype("float32"), lon=lon.astype("float32"))
    for m, k in tg.SPC_KIND.items():
        layer = tg.spc_layer(1, k, f"{run:%Y%m%d}_1300")
        data[f"P_{m}"] = tg.spc_grid(layer or [], lat, lon).astype("uint8")
    obs, _ = reports(run, run + H(24))
    data.update({f"R_{m}": obs[m] for m in tg.MODES})
    if winter:
        top, avg = snowfall(run + H(24), lat, lon)
        data.update(obs=top.astype("float32"), obs_avg=avg.astype("float32"))
        for back in (0, 6):                                  # this run, and the one ready before breakfast
            for name, metres in (("3in", 0.076), ("6in", 0.152), ("12in", 0.304)):
                try:
                    p = rrfs.snow_chance(run - H(back), back, 24 + back, metres)
                    data[f"E{back}_{name}"] = tg.blocks(p, "mean").astype("float32")
                except Exception as e:
                    print("ensemble", back, name, e)
    os.makedirs(outdir, exist_ok=True)
    np.savez_compressed(f"{outdir}/{day}.npz", **data)
    print(day, "done", {k: (round(float(v.max()), 1) if v.size else 0) for k, v in data.items() if k[0] in "EPo"})


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
