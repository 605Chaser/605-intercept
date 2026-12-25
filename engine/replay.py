"""Score a past day from its 12Z HRRR run, then compare with local storm reports.

Usage: python replay.py 2024-04-26 out/
"""
import datetime as dt
import json
import os
import sys

import numpy as np

import hrrr
import science as sci
import targets as tg

VARIANTS = {
    "base": dict(spc=False, blend=False),
    "spc": dict(spc=True, blend=False),
}
KINDS = {
    "tornado": ("TORNADO",),
    "hail": ("HAIL",),
    "wind": ("TSTM WND GST", "TSTM WND DMG"),
    "winter": ("SNOW", "HEAVY SNOW", "BLIZZARD", "FREEZING RAIN", "ICE STORM", "SNOW SQUALL"),
}


def reports(start, end):
    url = ("https://mesonet.agron.iastate.edu/geojson/lsr.geojson"
           f"?sts={start:%Y-%m-%dT%H:%MZ}&ets={end:%Y-%m-%dT%H:%MZ}")
    feats = json.loads(hrrr.http(url))["features"]
    out = {m: set() for m in KINDS}
    for f in feats:
        p = f["properties"]
        kind = (p.get("typetext") or "").upper().strip()
        lo, la = f["geometry"]["coordinates"][:2]
        for m, names in KINDS.items():
            if kind not in names:
                continue
            mag = float(p.get("magf") or p.get("magnitude") or 0)
            if m == "hail" and mag < 1.0 or kind == "SNOW" and mag < 4:
                continue
            out[m].add((round(la, 2), round(lo, 2), dt.datetime.fromisoformat(p["valid"].replace("Z", "+00:00")).timestamp()))
    return {m: np.array(sorted(v)) if v else np.zeros((0, 3)) for m, v in out.items()}, len(feats)


def check(t, o):
    """Reports near this target, ignoring time and then within an hour of its window."""
    if not len(o):
        return dict(nearest_mi=None, within50=0, on_time=0)
    d = sci.miles(t["lat"], t["lon"], o[:, 0], o[:, 1])
    a, b = (dt.datetime.fromisoformat(t[k]).timestamp() for k in ("start", "end"))
    near = d <= 50
    return dict(nearest_mi=round(float(d.min())), within50=int(near.sum()),
                on_time=int((near & (o[:, 2] >= a - 3600) & (o[:, 2] <= b + 3600)).sum()))


def main(day, outdir):
    H = lambda n: dt.timedelta(hours=n)
    run = dt.datetime.strptime(day, "%Y-%m-%d").replace(hour=12, tzinfo=tg.UTC)
    g = tg.scores(run, 1, 24)
    older = []                               # run blending did not help, so older runs are skipped
    odds = {}
    for m, k in tg.SPC_KIND.items():
        layer = tg.spc_layer(1, k, f"{run:%Y%m%d}_1300")
        if layer is None:
            raise RuntimeError("No archived SPC outlook for " + day)
        odds[m] = tg.spc_grid(layer, g["lat"], g["lon"])
    picks = {n: tg.targets_from(g, tg.combine(g, older, odds, o)) for n, o in VARIANTS.items()}
    # Yardstick: no model at all, just the middle of SPC's highest odds.
    only = {m: np.repeat(np.where(p > 0, 20 + tg.gaussian_filter(p, 4), 0)[None], 24, 0).astype("float32")
            for m, p in odds.items()}
    picks["spc_only"] = tg.targets_from(g, {**only, "winter": g["S"]["winter"] * 0})

    obs, total = reports(run, run + H(24))
    summary = dict(day=day, all_reports=total, counts={m: len(o) for m, o in obs.items()},
                   spc_max={m: float(p.max()) for m, p in odds.items()}, missing=g["missing"], variants={})
    for name, modes in picks.items():
        summary["variants"][name] = {m: [dict(
            near=t["near"], score=t["score"], start=t["start"][11:16], end=t["end"][11:16],
            spc=round(float(odds[m][np.unravel_index(int(np.argmin(sci.miles(t["lat"], t["lon"], g["lat"], g["lon"]))),
                                                     g["lat"].shape)])) if m in odds else None,
            **check(t, obs[m])) for t in modes[m][:5]] for m in tg.MODES}
    os.makedirs(outdir, exist_ok=True)
    np.savez_compressed(f"{outdir}/{day}.npz", lat=g["lat"].astype("float32"), lon=g["lon"].astype("float32"),
                        **{f"S_{m}": np.round(g["S"][m]).astype("uint8") for m in tg.MODES},
                        **{f"P_{m}": p.astype("uint8") for m, p in odds.items()},
                        **{f"R_{m}": o for m, o in obs.items()})
    with open(f"{outdir}/{day}.json", "w") as fp:
        json.dump(summary, fp, separators=(",", ":"))
    print(json.dumps(summary, indent=1))


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2] if len(sys.argv) > 2 else "out")
