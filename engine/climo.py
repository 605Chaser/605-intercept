"""How often each place sees a tornado or big hail on each day of the year, from SPC's storm records.

Built once from SPC's Severe Weather Database (public domain CSV files at spc.noaa.gov/wcm)
and kept in the GitHub Actions cache, so the hourly scoring never downloads it again.

The method follows Brooks and others' daily tornado climatology: mark each grid box that had a
report on a day, count the years, then smooth over about 15 days and 120 km.
The boxes here are 0.75 degrees (about 80 km), so a value is roughly the chance of a
report within 25 miles on that date in a given year.

Run `python engine/climo.py build [path]` to make the file. Scoring works the same without it.
"""
import csv
import datetime as dt
import io
import os
import re
import sys
import zipfile

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
PATH = os.path.join(HERE, "data", "climo.npz")
BASE = "https://www.spc.noaa.gov/wcm/"
FIRST_YEAR = 1990            # earlier reporting is much thinner and would skew the map toward old habits
LAT0, LAT1, LON0, LON1, STEP = 24.0, 50.0, -125.0, -66.0, 0.75
LAYERS = ("tornado", "hail", "sighail", "wind")   # sighail: 2 inches or larger. wind: damaging thunderstorm wind
DAY_SIGMA, KM_SIGMA = 15.0, 120.0

NY = int(round((LAT1 - LAT0) / STEP))
NX = int(round((LON1 - LON0) / STEP))


def cell(lat, lon):
    """Grid box indexes, or None outside the lower 48 box."""
    j, i = int((lat - LAT0) // STEP), int((lon - LON0) // STEP)
    return (j, i) if 0 <= j < NY and 0 <= i < NX else None


def day_of_year(y, m, d):
    """1 to 366 on a leap-year calendar, so a date lands on the same slot every year."""
    last = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1]
    return dt.date(2000, m, min(d, last)).timetuple().tm_yday   # 2000 is a leap year


def track_cells(slat, slon, elat, elon):
    """Every box a tornado path crosses. A missing end point means a one-point path."""
    if not elat or not elon or abs(elat) < 1 or abs(elon) < 1:
        elat, elon = slat, slon
    n = int(max(abs(elat - slat), abs(elon - slon)) / (STEP / 3)) + 1
    out = set()
    for f in np.linspace(0, 1, n + 1):
        c = cell(slat + f * (elat - slat), slon + f * (elon - slon))
        if c:
            out.add(c)
    return out


def num(row, *names):
    for n in names:
        v = row.get(n)
        if v not in (None, ""):
            try:
                return float(v)
            except ValueError:
                pass
    return None


def events(rows, kind):
    """(year, day of year, box) for each report, from SPC's CSV rows (header names as SPC writes them)."""
    for r in rows:
        y, m, d = num(r, "yr"), num(r, "mo"), num(r, "dy")
        slat, slon = num(r, "slat"), num(r, "slon")
        if None in (y, m, d, slat, slon) or y < FIRST_YEAR or not 1 <= m <= 12 or not 1 <= d <= 31:
            continue
        if slon > 0:                 # a few old rows drop the minus sign on longitude
            slon = -slon
        doy = day_of_year(int(y), int(m), int(d))
        if kind == "tornado":
            for c in track_cells(slat, slon, num(r, "elat") or 0, -abs(num(r, "elon") or 0)):
                yield "tornado", int(y), doy, c
        elif kind == "wind":         # every row in SPC's wind file is a damaging wind report
            yield "wind", int(y), doy, cell(slat, slon)
        else:
            size = num(r, "mag")
            if size is None:
                continue
            if size >= 1.0:
                yield "hail", int(y), doy, cell(slat, slon)
            if size >= 2.0:
                yield "sighail", int(y), doy, cell(slat, slon)


def grid(marks, years):
    """marks: set of (year, doy, (j, i)) -> smoothed yearly chance, shape (366, NY, NX)."""
    from scipy.ndimage import gaussian_filter, gaussian_filter1d
    a = np.zeros((366, NY, NX), "float32")
    for _, doy, (j, i) in marks:
        a[doy - 1, j, i] += 1
    a /= max(years, 1)
    a = gaussian_filter1d(a, DAY_SIGMA, axis=0, mode="wrap")
    km = 111.2 * STEP
    mid = np.cos(np.radians((LAT0 + LAT1) / 2))
    sig = KM_SIGMA / km
    for k in range(366):
        a[k] = gaussian_filter(a[k], (sig, sig / mid), mode="constant")
    return a


def build_from(tornado_rows, hail_rows, wind_rows=()):
    """Both arguments are iterables of dict rows. Returns the layers and the years used."""
    tornado_rows, hail_rows, wind_rows = list(tornado_rows), list(hail_rows), list(wind_rows)
    yrs = {int(y) for r in tornado_rows + hail_rows + wind_rows for y in [num(r, "yr")] if y and y >= FIRST_YEAR}
    tor, hail, sig, wind = set(), set(), set(), set()
    for _, y, doy, c in events(tornado_rows, "tornado"):
        tor.add((y, doy, c))
    for kind, y, doy, c in events(hail_rows, "hail"):
        if c is not None:
            (hail if kind == "hail" else sig).add((y, doy, c))
    for _, y, doy, c in events(wind_rows, "wind"):
        if c is not None:
            wind.add((y, doy, c))
    if not yrs or not tor or not hail:
        raise RuntimeError("No storm reports found in SPC's files")
    n = max(yrs) - FIRST_YEAR + 1
    out = {"tornado": grid(tor, n), "hail": grid(hail, n), "sighail": grid(sig, n)}
    if wind:
        out["wind"] = grid(wind, n)
    return out, (FIRST_YEAR, max(yrs))


# ---------- download ----------

def _files(index_html):
    """Newest whole-record tornado and hail file links on SPC's page."""
    links = set(re.findall(r'href="([^"]+\.(?:csv|zip))"', index_html, re.I))

    def newest(pattern):
        best = None
        for l in links:
            m = re.search(pattern, l, re.I)
            if m and (best is None or int(m.group(2)) > best[0]):
                best = (int(m.group(2)), l)
        return best and best[1]

    tor = (newest(r"(19\d\d)-(20\d\d)_actual_tornadoes\.csv(\.zip)?") or newest(r"(19\d\d)-(20\d\d)_all_tornadoes\.csv(\.zip)?")
           or newest(r"(19\d\d)-(20\d\d)_torn?\.csv(\.zip)?"))
    hail = newest(r"(19\d\d)-(20\d\d)_hail\.csv(\.zip)?")
    wind = newest(r"(19\d\d)-(20\d\d)_wind\.csv(\.zip)?")
    if not tor or not hail:
        raise RuntimeError(f"Could not find SPC's tornado and hail files (found {sorted(links)[:20]})")
    full = lambda l: l and (l if l.startswith("http") else BASE + l.lstrip("/"))
    return full(tor), full(hail), full(wind)


def _rows(raw):
    if raw[:2] == b"PK":
        with zipfile.ZipFile(io.BytesIO(raw)) as z:
            name = next(n for n in z.namelist() if n.lower().endswith(".csv"))
            raw = z.read(name)
    text = raw.decode("utf-8", "replace")
    return list(csv.DictReader(io.StringIO(text)))


def build(path=PATH):
    import hrrr
    index = hrrr.http(BASE).decode("utf-8", "replace")
    tor_url, hail_url, wind_url = _files(index)
    print("SPC files:", tor_url, hail_url, wind_url)
    wind_rows = []
    if wind_url:
        try:
            wind_rows = _rows(hrrr.http(wind_url))
        except Exception as e:       # tornado and hail history still help without wind
            print("SPC wind file unavailable:", e)
    layers, years = build_from(_rows(hrrr.http(tor_url)), _rows(hrrr.http(hail_url)), wind_rows)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    np.savez_compressed(path, years=np.array(years), **{k: (v * 1e4).round().astype("uint16") for k, v in layers.items()})
    for k, v in layers.items():
        j, i = np.unravel_index(int(np.argmax(v.max(axis=0))), v.shape[1:])
        print(f"  {k}: highest yearly chance {v.max():.3f} near {LAT0 + (j + .5) * STEP:.1f}, {LON0 + (i + .5) * STEP:.1f}")
    print("Saved", path, f"({years[0]} to {years[1]})")


# ---------- use ----------

_cache = {}


def load(path=PATH):
    """The saved layers, or None when there is no file (scoring then carries on without history)."""
    if path in _cache:
        return _cache[path]
    try:
        z = np.load(path)
        d = {k: z[k].astype("float32") / 1e4 for k in LAYERS if k in z.files}
        d["years"] = tuple(int(x) for x in z["years"])
        _cache[path] = d
    except Exception as e:
        print("Storm history unavailable, scoring without it:", type(e).__name__, e)
        _cache[path] = None
    return _cache[path]


def chance(layer, when, lat, lon):
    """Yearly chance of a report within about 25 miles on this date, sampled at lat and lon (arrays)."""
    doy = day_of_year(when.year, when.month, when.day)
    j = np.clip(((np.asarray(lat) - LAT0) / STEP - 0.5), 0, NY - 1)
    i = np.clip(((np.asarray(lon) - LON0) / STEP - 0.5), 0, NX - 1)
    from scipy.ndimage import map_coordinates
    return map_coordinates(layer[doy - 1], [j.ravel(), i.ravel()], order=1, mode="nearest").reshape(np.shape(lat))


if __name__ == "__main__":
    if len(sys.argv) > 1 and sys.argv[1] == "build":
        sys.path.insert(0, HERE)
        build(sys.argv[2] if len(sys.argv) > 2 else PATH)
    else:
        print(__doc__)
