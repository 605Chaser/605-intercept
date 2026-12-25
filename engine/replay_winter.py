"""Score a past winter day from its 12Z HRRR run and compare with what fell.

Truth: NOAA's national snowfall analysis for the same 24 hours, plus ice, blizzard and
snow reports. Also saves the NWS winter warnings that were already out that morning.
Usage: python replay_winter.py 2022-12-13 out/
"""
import datetime as dt
import glob
import io
import os
import sys
import tempfile
import zipfile

import h5py
import numpy as np
import shapefile
from shapely import contains_xy, make_valid
from shapely.geometry import shape

import hrrr
import targets as tg
from replay import reports

NAMES = ["asnow", "frzr", "gust", "vis", "t2"]


def snowfall(day_end, lat, lon):
    """Observed 24-hour snowfall in inches: (largest, average) in each block."""
    raw = hrrr.http(f"https://www.nohrsc.noaa.gov/snowfall/data/{day_end:%Y%m}/sfav2_CONUS_24h_{day_end:%Y%m%d}12.nc")
    with h5py.File(io.BytesIO(raw)) as f:
        la, lo, v = f["lat"][:], f["lon"][:], f["Data"][:].astype(float)
    if abs(v).max() > 0 and la[0] > la[-1]:
        la, v = la[::-1], v[::-1]
    v = np.where((v < 0) | (v > 10), np.nan, v) * 39.37
    from scipy.spatial import cKDTree
    k = np.cos(np.radians(39))
    jj, ii = np.nonzero(np.isfinite(v))
    dist, b = cKDTree(np.c_[lat.ravel(), lon.ravel() * k]).query(np.c_[la[jj], lo[ii] * k])
    ok = dist < 0.25
    b, x = b[ok], v[jj, ii][ok]
    top, tot, n = np.zeros(lat.size), np.zeros(lat.size), np.zeros(lat.size)
    np.maximum.at(top, b, x)
    np.add.at(tot, b, x)
    np.add.at(n, b, 1)
    return top.reshape(lat.shape), (tot / np.maximum(n, 1)).reshape(lat.shape)


def warnings_out(day, lat, lon):
    """3 where a winter storm, blizzard, ice or lake effect warning was already issued by 13Z, 1 for an advisory."""
    cut = f"{day:%Y%m%d}1300"
    out = np.zeros(lat.shape)
    for at in (day + dt.timedelta(hours=1), day + dt.timedelta(hours=13)):
        raw = hrrr.http("https://mesonet.agron.iastate.edu/cgi-bin/request/gis/watchwarn.py?accept=shapefile&timeopt=2"
                        f"&year3={at:%Y}&month3={at:%m}&day3={at:%d}&hour3={at:%H}&minute3=0&limitps=yes"
                        "&phenomena=WS&significance=W&phenomena=BZ&significance=W&phenomena=IS&significance=W"
                        "&phenomena=LE&significance=W&phenomena=WW&significance=Y")
        if raw[:2] != b"PK":
            continue
        with tempfile.TemporaryDirectory() as d:
            zipfile.ZipFile(io.BytesIO(raw)).extractall(d)
            for r in shapefile.Reader(glob.glob(d + "/*.shp")[0]).shapeRecords():
                if str(r.record["INIT_ISS"])[:12] > cut or not r.shape.points:
                    continue
                w, s, e, n = r.shape.bbox
                near = (lat > s - .2) & (lat < n + .2) & (lon > w - .2) & (lon < e + .2)
                g = make_valid(shape(r.shape.__geo_interface__)).buffer(0.08)
                hit = near.copy()
                hit[near] = contains_xy(g, lon[near], lat[near])
                out = np.where(hit, np.maximum(out, 3 if r.record["SIG"] == "W" else 1), out)
    return out


def main(day, outdir):
    run = dt.datetime.strptime(day, "%Y-%m-%d").replace(hour=12, tzinfo=tg.UTC)
    g = tg.scores(run, 1, 24, names=NAMES)
    lat, lon = g["lat"], g["lon"]
    top, avg = snowfall(run + dt.timedelta(days=1), lat, lon)
    obs, _ = reports(run, run + dt.timedelta(hours=30))
    acc = lambda n, k: (np.nan_to_num(g["hours"][-1][n]) * k).astype("float32")
    os.makedirs(outdir, exist_ok=True)
    np.savez_compressed(
        f"{outdir}/{day}.npz", lat=lat.astype("float32"), lon=lon.astype("float32"),
        S=np.round(g["S"]["winter"]).astype("uint8"), snow=acc("asnow", 39.37), ice=acc("frzr", 1 / 25.4),
        gust=np.nanmax([h["gust"] for h in g["hours"]], axis=0) * 2.237,
        vis=np.nanmin([h["vis"] for h in g["hours"]], axis=0) / 1609.34,
        obs=top.astype("float32"), obs_avg=avg.astype("float32"),
        warn=warnings_out(run, lat, lon).astype("uint8"), R=obs["winter"])
    t = tg.targets_from(g)["winter"][:3]
    print(day, "missing", g["missing"], "most observed", round(top.max(), 1), "warned blocks",
          [(x["near"], x["score"]) for x in t])


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2] if len(sys.argv) > 2 else "out")
