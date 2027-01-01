"""Re-pick past targets from saved replay grids, with and without storm history.

usage: history_replay.py ENGINE_DIR CLIMO_NPZ_OR_NONE DIR [DIR...]
"""
import datetime as dt, glob, json, os, sys
import numpy as np
sys.path.insert(0, sys.argv[1])
from scipy.ndimage import maximum_filter
import climo, science as sci, targets as tg

CL = None if sys.argv[2] == "none" else sys.argv[2]
if CL:
    climo.load.__defaults__ = (CL,)
SEV = ("tornado", "hail", "wind")


def pick(mode, S, odds, lat, lon, mask, valid, hist_on):
    comb = tg.day_score(S.astype("float32"))
    floor = tg.MIN_SCORE[mode]
    if odds is not None and odds.max() > 0:
        comb = sci.anchored_rank(mode, comb, odds)
        floor = max(0.25 * comb[mask].max(), 1)
    elif odds is not None:
        return []
    if hist_on:
        h = tg.history(mode, valid, lat, lon)
        if h is not None:
            comb = comb * sci.climo_boost(h[0], mask)
    comb = np.where(mask, comb, 0)
    local = np.stack([maximum_filter(s.astype("float32"), size=3) for s in S])
    out = []
    while len(out) < 5:
        j, i = np.unravel_index(int(np.argmax(comb)), comb.shape)
        sc = float(comb[j, i])
        if sc < floor:
            break
        series = local[:, j, i]
        k = int(np.argmax(series)); cut = 0.5 * series[k]; a = b = k
        if series[k] <= 0:
            a, b = 0, len(series) - 1
        while a > 0 and series[a - 1] >= cut: a -= 1
        while b < len(series) - 1 and series[b + 1] >= cut: b += 1
        la, lo = float(lat[j, i]), float(lon[j, i])
        out.append(dict(lat=la, lon=lo, score=round(min(sc, 100)),
                        start=(valid[a] - dt.timedelta(hours=1)).timestamp(), end=valid[b].timestamp()))
        comb = np.where(sci.miles(la, lo, lat, lon) < tg.SEPARATION_MI, 0, comb)
    return out


def hit(t, R):
    if not len(R):
        return False
    d = sci.miles(t["lat"], t["lon"], R[:, 0], R[:, 1])
    return bool(((d <= 50) & (R[:, 2] >= t["start"] - 3600) & (R[:, 2] <= t["end"] + 3600)).any())


res = {v: {m: dict(days=0, top=0, issued=0, empty=0, bands=[[0, 0], [0, 0], [0, 0]]) for m in SEV} for v in ("before", "after")}
check = [0, 0]
files = sorted(f for d in sys.argv[3:] for f in glob.glob(os.path.join(d, "*.npz")))
mask = None
for f in files:
    day = os.path.basename(f)[:10]
    z = np.load(f)
    if "P_tornado" not in z.files:
        continue
    lat, lon = z["lat"].astype(float), z["lon"].astype(float)
    if mask is None or mask.shape != lat.shape:
        mask = tg.land_mask(lat, lon)
    run = dt.datetime.strptime(day, "%Y-%m-%d").replace(hour=12, tzinfo=tg.UTC)
    valid = [run + dt.timedelta(hours=h) for h in range(1, z["S_tornado"].shape[0] + 1)]
    js = f[:-4] + ".json"
    saved = json.load(open(js))["variants"]["live"] if os.path.exists(js) else None
    for m in SEV:
        S, P, R = z[f"S_{m}"], z[f"P_{m}"].astype(float), z[f"R_{m}"]
        for v in ("before", "after"):
            ts = pick(m, S, P, lat, lon, mask, valid, v == "after")
            r = res[v][m]
            if len(R):
                r["days"] += 1
                r["top"] += bool(ts) and hit(ts[0], R)
            if ts:
                r["issued"] += 1
                r["empty"] += not hit(ts[0], R)
            for t in ts:
                band = 0 if t["score"] >= 60 else 1 if t["score"] >= 35 else 2
                r["bands"][band][1] += 1
                r["bands"][band][0] += hit(t, R)
            if v == "before" and saved is not None and saved[m]:
                check[1] += 1
                check[0] += bool(ts) and ts[0]["score"] == saved[m][0]["score"]
print("days", len(files), "replica check (top score matches saved run):", check)
print(json.dumps(res, indent=0))

# Top 3: does any of the first three targets get a hit? (all saved days, nudge off vs on)
t3 = {v: {m: [0, 0] for m in SEV} for v in ("before", "after")}
for f in files:
    z = np.load(f)
    if "P_tornado" not in z.files:
        continue
    day = os.path.basename(f)[:10]
    lat, lon = z["lat"].astype(float), z["lon"].astype(float)
    run = dt.datetime.strptime(day, "%Y-%m-%d").replace(hour=12, tzinfo=tg.UTC)
    valid = [run + dt.timedelta(hours=h) for h in range(1, 25)]
    for m in SEV:
        R = z[f"R_{m}"]
        if not len(R):
            continue
        for v in ("before", "after"):
            ts = pick(m, z[f"S_{m}"], z[f"P_{m}"].astype(float), lat, lon, mask, valid, v == "after")[:3]
            t3[v][m][1] += 1
            t3[v][m][0] += any(hit(t, R) for t in ts)
print("TOP3", json.dumps(t3))
