"""Same fields from RRFS, NOAA's newer 3 km model. It shares HRRR's grid and units.

Two differences: rotation near the ground covers 0-3 km instead of 0-2 km, and freezing
rain has to be built from hourly rain where the model says it is freezing.
"""
import datetime as dt
import re
from concurrent.futures import ThreadPoolExecutor

import numpy as np

import hrrr

BASE = "https://noaa-rrfs-ops-pds.s3.amazonaws.com"
AG = hrrr.AG
ALL = "entire atmosphere (considered as a single layer)"
FIELDS = dict(hrrr.FIELDS,
              uh02=("MXUPHL", f"3000-0 {AG}", "max"),
              refc=("REFC", ALL, "inst"),
              hail=("HAIL", "surface", "max"),
              ustm=("USTM", f"6000-0 {AG}", "inst"),
              vstm=("VSTM", f"6000-0 {AG}", "inst"))
PRESSURE = ("t500", "t700", "z500", "z700")


def file_url(run, fh, kind="2dfld"):
    return f"{BASE}/rrfs.{run:%Y%m%d}/{run:%H}/rrfs.t{run:%H}z.{kind}.3km.f{fh:03d}.conus.grib2"


def ensemble_url(run, fh):
    return f"{BASE}/refs.{run:%Y%m%d}/{run:%H}/ensprod/refs.t{run:%H}z.prob.f{fh:02d}.conus.grib2"


def get(url, r):
    return hrrr.decode(hrrr.http(url, (r["off"], r["end"] or r["off"] + 8_000_000)), r["sub"])


def fetch_hour(run, fh, names=None):
    """Like hrrr.fetch_hour, but "frzr" is the freezing rain of this one hour."""
    names = list(names or FIELDS)
    jobs, missing = [], []
    for kind in ("2dfld", "prslev"):
        want = [n for n in names if (n in PRESSURE) == (kind == "prslev")]
        if not want:
            continue
        url = file_url(run, fh, kind)
        rows = hrrr.parse_idx(hrrr.http(url + ".idx").decode())
        for n in want:
            if n == "frzr":
                rain = [r for r in rows if r["var"] == "APCP" and re.match(rf"{fh - 1}-{fh} hour acc", r["desc"])]
                ice = hrrr.pick(rows, "CFRZR", "surface", "inst")
                if rain and ice:
                    jobs += [("_rain", url, rain[0]), ("_ice", url, ice)]
                else:
                    missing.append(n)
                continue
            r = hrrr.pick(rows, *FIELDS[n])
            jobs.append((n, url, r)) if r else missing.append(n)
    with ThreadPoolExecutor(8) as ex:
        out = dict(zip([j[0] for j in jobs], ex.map(lambda j: get(j[1], j[2]), jobs)))
    if "_rain" in out:
        out["frzr"] = np.nan_to_num(out.pop("_rain")) * (np.nan_to_num(out.pop("_ice")) > 0.5)
    return out, missing


def snow_chance(run, first, last, metres):
    """Ensemble chance in percent of at least this much snow between two hours, near each point."""
    url = ensemble_url(run, last)
    span = f"{first}-{last} hour acc" if (first % 24 or last % 24) else f"{first // 24}-{last // 24} day acc"
    text = hrrr.http(url + ".idx").decode()
    rows = hrrr.parse_idx(text)
    for r, line in zip(rows, text.strip().splitlines()):
        if r["var"] == "ASNOW" and r["desc"].startswith(span) and f"prob >{metres}" in line:
            return get(url, r)
    raise ValueError(f"no {span} snow chance over {metres}")


INCHES = (("0.076", 0.3), ("0.152", 0.5), ("0.304", 0.2))     # 3, 6 and 12 inches, and their weights


def latest_ensemble(now):
    """Newest ensemble run posted out to 60 hours, which is as far as it goes."""
    t = now.replace(minute=0, second=0, microsecond=0)
    for back in range(25):
        run = t - dt.timedelta(hours=back)
        if run.hour % 6 == 0:
            try:
                hrrr.http(ensemble_url(run, 60) + ".idx", tries=2)
                return run
            except Exception:
                continue
    raise RuntimeError("No ensemble run found in the last 24 hours")


def spans(first, last):
    """Forecast-hour spans the ensemble offers for hours first..last. Empty under 6 hours.

    Snow odds only exist for 6, 12 and 24 hour spans ending on every third forecast hour, so round to those:
    inward when 6 hours still fit, otherwise outward by an hour or two.
    """
    if last - first < 6:
        return []
    a, b = -(-first // 3) * 3, last // 3 * 3
    if b - a < 6:
        a, b = first // 3 * 3, min(-(-last // 3) * 3, 60)
    for length in (24, 12, 6):
        if b - a >= length:
            return sorted({(a, a + length), (b - length, b)})
    return []


def snow_grid(run, begin, end, reduce):
    """(ranking 0-100, chance of 6 inches) for a stretch of time, or None if it is too short."""
    hours = lambda t: int(round((t - run).total_seconds() / 3600))
    rank, six = [], []
    for a, b in spans(max(hours(begin), 0), min(hours(end), 60)):
        p = {m: np.nan_to_num(reduce(snow_chance(run, a, b, m))) for m, _ in INCHES}
        rank.append(sum(w * p[m] for m, w in INCHES))
        six.append(p["0.152"])
    return (np.max(rank, axis=0), np.max(six, axis=0)) if rank else None
