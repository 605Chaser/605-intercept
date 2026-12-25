import datetime as dt
import os
import sys

import numpy as np

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
import hrrr
import science as sci
import targets as tg

A = np.array


def test_stp_reference_value():
    # Every term equals 1 by definition here, so STP must be 1.
    assert np.isclose(sci.stp_fixed(A(1500.), A(0.), A(1000.), A(150.), A(20.)), 1.0)


def test_stp_zero_without_shear_or_with_strong_cap():
    assert sci.stp_fixed(A(3000.), A(0.), A(800.), A(300.), A(10.)) == 0
    assert sci.stp_fixed(A(3000.), A(-250.), A(800.), A(300.), A(25.)) == 0


def test_tornado_needs_environment():
    assert sci.tornado_score(A(0.), A(300.), A(100.), A(60.)) == 0
    assert sci.tornado_score(A(5.), A(200.), A(80.), A(60.)) > 85
    assert sci.tornado_score(A(5.), A(0.), A(0.), A(0.)) < 30      # no storm: bust risk


def test_plain_windy_day_is_not_thunderstorm_wind():
    assert sci.wind_score(A(0.), A(30.), A(30.), A(20.)) == 0


def test_winter():
    big = sci.winter_score(A(10.), A(2.), A(45.), A(.2), A(0.), A(20.))
    dry = sci.winter_score(A(0.), A(0.), A(50.), A(10.), A(0.), A(20.))
    rain = sci.winter_score(A(6.), A(1.), A(20.), A(1.), A(0.), A(40.))
    ice = sci.winter_score(A(0.), A(0.), A(10.), A(5.), A(.5), A(30.))
    assert big > 85 and dry < 1 and rain == 0 and ice > 70


def test_sun():
    la, lo = A(43.55), A(-96.7)
    assert sci.solar_elevation(la, lo, dt.datetime(2024, 6, 21, 18, 30)) > 68
    assert sci.solar_elevation(la, lo, dt.datetime(2024, 6, 21, 6, 0)) < -15


def test_idx_picks_run_total_and_hourly_max():
    rows = hrrr.parse_idx("""1:0:d=2024042612:REFC:entire atmosphere:24 hour fcst:
2:100:d=2024042612:ASNOW:surface:23-24 hour acc fcst:
3:200:d=2024042612:ASNOW:surface:0-1 day acc fcst:
4:300:d=2024042612:VUCSH:0-6000 m above ground:24 hour fcst:
4.1:300:d=2024042612:VVCSH:0-6000 m above ground:24 hour fcst:
5:400:d=2024042612:TMP:2 m above ground:24 hour fcst:""")
    assert hrrr.pick(rows, "ASNOW", "surface", "acc")["off"] == 200
    v = hrrr.pick(rows, "VVCSH", "0-6000 m above ground", "inst")
    assert (v["off"], v["end"], v["sub"]) == (300, 399, 1)


def test_staging_is_southeast_of_a_storm_moving_northeast():
    st = tg.staging("tornado", 41.3, -96.2, 12.0, 9.0, tg.Places())
    assert st["lon"] > -96.2 and sci.miles(41.3, -96.2, st["lat"], st["lon"]) < 45


def test_end_to_end_on_made_up_supercell():
    ny, nx = 105, 179
    lat = np.linspace(22, 49, ny)[:, None] * np.ones((1, nx))
    lon = np.linspace(-122, -72, nx)[None, :] * np.ones((ny, 1))
    run = dt.datetime(2024, 5, 20, 12, tzinfo=tg.UTC)
    valid = [run + dt.timedelta(hours=h) for h in range(1, 19)]
    blob = np.exp(-(((lat - 41) / 1.2) ** 2 + ((lon + 97) / 1.5) ** 2))
    hours = []
    for i in range(18):
        w = blob * np.exp(-((i - 10) / 2.0) ** 2)
        z = np.zeros((ny, nx))
        hours.append(dict(stp=4 * w, ship=2 * w, mlcape=3000 * w, mucape=3500 * w, srh1=250 * w,
                          shear6=25 * blob, gust=z + 8, mlcin=z - 10, lcl=z + 900, lr=z + 7, t2=z + 298,
                          vis=z + 16000, asnow=z, frzr=z, ustm=z + 12, vstm=z + 8, uh25=180 * w,
                          uh02=60 * w, refc=60 * w, hail=0.04 * w, wind10=10 + 5 * w, echo=(w > .5) * .3, echolen=(w > .5) * 9.0))
    S, ex = tg.score_hours(hours, valid, lat, lon)
    t = tg.find_targets("tornado", S["tornado"], hours, ex, valid, lat, lon,
                        tg.land_mask(lat, lon), tg.Places())
    assert sci.miles(t[0]["lat"], t[0]["lon"], 41, -97) < 35 and t[0]["score"] > 60
    assert t[0]["peak"].startswith("2024-05-20T23")
    assert not tg.find_targets("winter", S["winter"], hours, ex, valid, lat, lon,
                               tg.land_mask(lat, lon), tg.Places())


def test_storm_length_tells_a_line_from_a_cell():
    r = np.zeros((200, 200))
    r[20:26, 20:26] = 55                      # one storm, 18 km across
    for k in range(80):
        r[100 + k // 2:104 + k // 2, 60 + k] = 50   # a line about 270 km long
    ln = sci.storm_length(r)
    assert 10 < ln[22, 22] < 35 and 220 < ln[120, 100] < 320 and ln[0, 0] == 0


def test_blend_steadies_a_shifted_storm():
    t = [dt.datetime(2024, 5, 1, h) for h in (20, 21)]
    grid = lambda j: {m: np.pad(np.full((2, 1, 1), 90.0), ((0, 0), (j, 20 - j), (10, 10))) for m in tg.MODES}
    out = tg.blend(grid(5), t, [(t, grid(12)), (t, grid(12))])["tornado"][0]
    assert out[5].max() == 45 and 0 < out[12].max() < 45
    assert tg.blend(grid(5), t, [])["tornado"].max() == 90       # nothing older: unchanged
    late = [x + dt.timedelta(days=1) for x in t]
    assert tg.blend(grid(5), t, [(late, grid(12))])["tornado"].max() == 90


def test_spc_odds_raise_and_lower_scores():
    from shapely.geometry import box
    lat, lon = np.meshgrid(np.linspace(30, 45, 60), np.linspace(-105, -85, 80), indexing="ij")
    p = tg.spc_grid([("0.02", box(-100, 33, -90, 42)), ("0.15", box(-97, 36, -93, 40)), ("SIGN", box(-105, 30, -85, 45))], lat, lon)
    assert p.max() == 15 and p[0, 0] == 0
    S = {m: np.full((1, 60, 80), 60.0, "float32") for m in tg.MODES}
    out = tg.apply_spc(S, dict(tornado=p, hail=None))
    assert out["tornado"].max() > 63 and out["tornado"].min() < 16 and out["hail"].max() == 60 and out["winter"].max() == 60
