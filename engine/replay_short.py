"""Freeze past days late in the period, score only the hours left, and check what happened after that.

Live, the first tab shrinks as the day goes on. This uses what the app would have had at each time: the HRRR run
from two hours earlier, the newest SPC outlook, and for winter the ensemble run from six hours earlier.
Usage, any number of days: python replay_short.py DAY... out/      Days from November 3, 2026 on are winter days.
"""
import datetime as dt
import io
import json
import os
import sys
import traceback

import h5py
import numpy as np
from scipy.spatial import cKDTree

import hrrr
import science as sci
import targets as tg
from replay import reports

H = lambda n: dt.timedelta(hours=n)


def outlook(cut, day):
    """Newest Day 1 outlook out by this time."""
    late = day + dt.timedelta(days=1)
    want = [(late, "0100", 25)] if cut >= day + H(25 - 12) else []
    want += [(day, "2000", 20), (day, "1630", 17), (day, "1300", 13)]
    for d, t, _ in want:
        L = {m: tg.spc_layer(1, k, f"{d:%Y%m%d}_{t}") for m, k in tg.SPC_KIND.items()}
        if all(v is not None for v in L.values()):
            return t, L
    raise RuntimeError("no outlook")


def severe(day):
    out = []
    obs, n = reports(day, day + H(24))
    for z in (21, 24, 27):
        cut = day - H(12) + H(z)
        run = cut - H(2)
        g = tg.scores(run, 3, int((day + H(24) - run).total_seconds() // 3600), names=NAMES)
        stamp, L = outlook(cut, day)
        odds = {m: tg.spc_grid(v, g["lat"], g["lon"]) for m, v in L.items()}
        for m in tg.SEVERE:
            o = obs[m][obs[m][:, 2] >= cut.timestamp()] if len(obs[m]) else obs[m]
            ts = tg.find_targets(m, g["S"][m], g["hours"], g["extra"], g["valid"], g["lat"], g["lon"], MASK(g), PL, odds[m])
            rows = []
            for t in ts:
                a, b = (dt.datetime.fromisoformat(t[k]).timestamp() for k in ("start", "end"))
                d = sci.miles(t["lat"], t["lon"], o[:, 0], o[:, 1]) if len(o) else np.array([])
                near = d <= 50
                on = near & (o[:, 2] >= a - 3600) & (o[:, 2] <= b + 3600) if len(o) else near
                rows.append([t["score"], t["model"], t["lat"], t["lon"], int(near.sum()), int(on.sum()), t["start"], t["end"]])
            out.append(dict(day=f"{day:%Y-%m-%d}", z=z, mode=m, spc=stamp, top=float(odds[m].max()), later=len(o), all=len(obs[m]), t=rows))
        print(day.date(), z, stamp, {r["mode"]: (r["later"], r["t"][:1]) for r in out[-3:]}, flush=True)
    return out


def snow6(end, lat, lon):
    raw = hrrr.http(f"https://www.nohrsc.noaa.gov/snowfall/data/{end:%Y%m}/sfav2_CONUS_6h_{end:%Y%m%d%H}.nc")
    with h5py.File(io.BytesIO(raw)) as f:
        la, lo, v = f["lat"][:], f["lon"][:], f["Data"][:].astype(float)
    return la, lo, np.where((v < 0) | (v > 10), np.nan, v) * 39.37


def winter(day):
    out = []
    for z in (18, 24, 30):
        cut = day - H(12) + H(z)
        run, end = cut - H(2), day + H(24)
        last = int((end - run).total_seconds() // 3600)
        g = tg.scores(run, 3, min(last, 18))
        if last > 18:
            big = cut - H(6)
            f = int((run + H(18) - big).total_seconds() // 3600)
            g = tg.join(g, tg.scores(big, f, int((end - big).total_seconds() // 3600)))
        tot = 0
        for k in range(z + 6, 37, 6):
            la, lo, v = snow6(day - H(12) + H(k), None, None)
            tot = tot + np.nan_to_num(v)
        jj, ii = np.nonzero(tot >= 0.5)
        k = np.cos(np.radians(41))
        pts, val = np.c_[la[jj], lo[ii] * k], tot[jj, ii]
        tree = cKDTree(pts) if len(pts) else None
        snow = tg.ensemble_snow(cut - H(6), g["valid"][0] - H(1), g["valid"][-1])
        for name, s in (("mix", snow), ("alone", None)):
            ts = tg.find_targets("winter", g["S"]["winter"], g["hours"], g["extra"], g["valid"], g["lat"], g["lon"], MASK(g), PL, None, s)
            rows = []
            for t in ts:
                near = tree.query_ball_point([t["lat"], t["lon"] * k], 30 / 69.05) if tree else []
                rows.append([t["score"], t["kind"], t["lat"], t["lon"], round(float(val[near].max()), 1) if len(near) else 0.0, t["values"]["blizzard"]])
            out.append(dict(day=f"{day:%Y-%m-%d}", z=z, mode="winter", how=name, ens=snow is not None, most=round(float(tot.max()), 1), t=rows))
        print(day.date(), z, "ens", snow is not None, "most", out[-1]["most"], out[-2]["t"][:2], flush=True)
    return out


NAMES = [n for n in hrrr.FIELDS if n not in ("asnow", "frzr", "vis", "gust")]
PL, _m = tg.Places(), {}


def MASK(g):
    return _m.setdefault(g["lat"].shape, tg.land_mask(g["lat"], g["lon"]))


if __name__ == "__main__":
    folder = sys.argv.pop()
    os.makedirs(folder, exist_ok=True)
    rows = []
    for d in sys.argv[1:]:
        day = dt.datetime.strptime(d, "%Y-%m-%d").replace(hour=12, tzinfo=tg.UTC)
        try:
            rows += (winter if d >= "2026-11-03" else severe)(day)
        except Exception as e:
            print(d, "FAILED", type(e).__name__, e, flush=True)
            traceback.print_exc()
    json.dump(rows, open(f"{folder}/short-{sys.argv[1]}.json", "w"))
    print(len(rows), "rows")
# full run
