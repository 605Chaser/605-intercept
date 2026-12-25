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
            out[m].add((round(la, 2), round(lo, 2)))
    return {m: np.array(sorted(v)) if v else np.zeros((0, 2)) for m, v in out.items()}, len(feats)


def main(day, outdir):
    run = dt.datetime.strptime(day, "%Y-%m-%d").replace(hour=12, tzinfo=tg.UTC)
    res = tg.analyse(run, 1, 24)
    obs, total = reports(run, run + dt.timedelta(hours=24))
    summary = dict(day=day, all_reports=total, modes={})
    for m in tg.MODES:
        o, rows = obs[m], []
        for t in res["modes"][m]:
            d = sci.miles(t["lat"], t["lon"], o[:, 0], o[:, 1]) if len(o) else np.array([np.inf])
            t["check"] = dict(nearest_mi=None if not len(o) else round(float(d.min())),
                              within50=int((d <= 50).sum()))
            rows.append([t["near"], t["score"], t["check"]["nearest_mi"], t["check"]["within50"],
                         t["start"][11:16] + "-" + t["end"][11:16], t["staging"]["name"]])
        summary["modes"][m] = dict(reports=len(o), targets=rows)
    summary["peaks"], summary["missing"] = res["peaks"], res["missing"]
    os.makedirs(outdir, exist_ok=True)
    with open(f"{outdir}/{day}.json", "w") as fp:
        json.dump(dict(summary=summary, result=res), fp, separators=(",", ":"))
    print(json.dumps(summary, indent=1))


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2] if len(sys.argv) > 2 else "out")
