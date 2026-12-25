"""Download only the HRRR fields we need, using byte ranges from NOAA's free archive."""
import datetime as dt
import re
import time
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor

import numpy as np

BASE = "https://noaa-hrrr-bdp-pds.s3.amazonaws.com"
MB = "mb above ground"
AG = "m above ground"

# name: (variable, level, kind). kind: inst, max (hourly maximum), acc (run total)
FIELDS = {
    "mlcape": ("CAPE", f"90-0 {MB}", "inst"),
    "mlcin": ("CIN", f"90-0 {MB}", "inst"),
    "mucape": ("CAPE", f"255-0 {MB}", "inst"),
    "srh1": ("HLCY", f"1000-0 {AG}", "inst"),
    "su6": ("VUCSH", f"0-6000 {AG}", "inst"),
    "sv6": ("VVCSH", f"0-6000 {AG}", "inst"),
    "uh25": ("MXUPHL", f"5000-2000 {AG}", "max"),
    "uh02": ("MXUPHL", f"2000-0 {AG}", "max"),
    "refc": ("REFC", "entire atmosphere", "inst"),
    "t500": ("TMP", "500 mb", "inst"),
    "t700": ("TMP", "700 mb", "inst"),
    "z500": ("HGT", "500 mb", "inst"),
    "z700": ("HGT", "700 mb", "inst"),
    "t2": ("TMP", f"2 {AG}", "inst"),
    "td2": ("DPT", f"2 {AG}", "inst"),
    "psfc": ("PRES", "surface", "inst"),
    "hail": ("HAIL", "entire atmosphere", "max"),
    "wind10": ("WIND", f"10 {AG}", "max"),
    "gust": ("GUST", "surface", "inst"),
    "vis": ("VIS", "surface", "inst"),
    "asnow": ("ASNOW", "surface", "acc"),
    "snod": ("SNOD", "surface", "inst"),
    "frzr": ("FRZR", "surface", "acc"),
    "ustm": ("USTM", f"0-6000 {AG}", "inst"),
    "vstm": ("VSTM", f"0-6000 {AG}", "inst"),
}


def file_url(run, fh):
    return f"{BASE}/hrrr.{run:%Y%m%d}/conus/hrrr.t{run:%H}z.wrfsfcf{fh:02d}.grib2"


def http(url, rng=None, tries=4):
    hdr = {"User-Agent": "605-intercept (github.com/605Chaser/605-intercept)"}
    if rng:
        hdr["Range"] = f"bytes={rng[0]}-{rng[1]}"
    for i in range(tries):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=hdr), timeout=60) as r:
                return r.read()
        except urllib.error.HTTPError as e:
            if e.code in (403, 404):
                raise
            err = e
        except Exception as e:  # network hiccup: wait and retry
            err = e
        time.sleep(1.5 * (i + 1))
    raise err


def exists(run, fh):
    try:
        http(file_url(run, fh) + ".idx", tries=2)
        return True
    except Exception:
        return False


def parse_idx(text):
    rows = []
    for line in text.strip().splitlines():
        p = line.split(":")
        if len(p) >= 6:
            rows.append((int(p[1]), p[3], p[4], p[5]))
    starts = sorted({r[0] for r in rows})
    nxt = {a: b - 1 for a, b in zip(starts, starts[1:])}
    out, count = [], {}
    for off, var, lev, desc in rows:
        k = count.get(off, 0)
        count[off] = k + 1
        out.append(dict(off=off, end=nxt.get(off), sub=k, var=var, lev=lev, desc=desc))
    return out


def pick(rows, var, lev, kind):
    hits = [r for r in rows if r["var"] == var and r["lev"] == lev]
    if kind == "max":
        hits = [r for r in hits if "max" in r["desc"]] or hits
    elif kind == "acc":
        # run total starts at 0: "0-7 hour acc fcst" or "0-1 day acc fcst"
        hits = [r for r in hits if re.match(r"0-\d+ (hour|day) acc", r["desc"])]
    return hits[0] if hits else None


def decode(buf, sub=0, coords=False):
    import eccodes as ec
    ec.codes_grib_multi_support_on()
    k = 0
    # A byte range normally holds one message; walk on for packed U/V pairs.
    import tempfile
    with tempfile.TemporaryFile() as f:
        f.write(buf)
        f.seek(0)
        while True:
            h = ec.codes_grib_new_from_file(f)
            if h is None:
                raise ValueError("field not found in GRIB data")
            if k == sub:
                break
            ec.codes_release(h)
            k += 1
    try:
        ec.codes_set(h, "missingValue", 1e20)
        nx, ny = ec.codes_get(h, "Nx"), ec.codes_get(h, "Ny")
        v = ec.codes_get_values(h).astype("float32").reshape(ny, nx)
        v[v > 1e19] = np.nan
        if ec.codes_get(h, "alternativeRowScanning", int):    # some files store every other row backwards
            v[1::2] = v[1::2, ::-1].copy()
        if not coords:
            return v
        lat = ec.codes_get_array(h, "latitudes").reshape(ny, nx)
        lon = ec.codes_get_array(h, "longitudes").reshape(ny, nx)
        return v, lat, np.where(lon > 180, lon - 360, lon)
    finally:
        ec.codes_release(h)


def fetch_hour(run, fh, names=None):
    """Returns ({name: 2-D array}, [names that were missing])."""
    url = file_url(run, fh)
    rows = parse_idx(http(url + ".idx").decode())
    want = {n: pick(rows, *FIELDS[n]) for n in (names or FIELDS)}
    missing = [n for n, r in want.items() if r is None]

    def get(item):
        n, r = item
        end = r["end"] if r["end"] is not None else r["off"] + 8_000_000
        return n, r["sub"], http(url, (r["off"], end))

    with ThreadPoolExecutor(8) as ex:
        bufs = list(ex.map(get, [(n, r) for n, r in want.items() if r]))
    return {n: decode(b, s) for n, s, b in bufs}, missing


def grid(run, fh=1):
    url = file_url(run, fh)
    r = pick(parse_idx(http(url + ".idx").decode()), *FIELDS["t2"])
    _, lat, lon = decode(http(url, (r["off"], r["end"])), r["sub"], coords=True)
    return lat, lon


def latest_run(now, need_fh=18, extended=False):
    """Newest run whose last needed hour has been posted."""
    t = now.replace(minute=0, second=0, microsecond=0)
    for back in range(0, 16):
        run = t - dt.timedelta(hours=back)
        if extended and run.hour % 6:
            continue
        if exists(run, need_fh):
            return run
    raise RuntimeError("No complete HRRR run found in the last 16 hours")
