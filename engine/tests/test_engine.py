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


def test_spc_picks_the_area_and_the_model_picks_the_spot():
    from shapely.geometry import box
    lat, lon = np.meshgrid(np.linspace(30, 45, 60), np.linspace(-105, -85, 80), indexing="ij")
    p = tg.spc_grid([("0.02", box(-100, 33, -90, 42)), ("0.10", box(-98, 35, -92, 41)), ("SIGN", box(-105, 30, -85, 45))], lat, lon)
    assert p.max() == 10 and p[0, 0] == 0
    model = np.zeros(p.shape)
    model[2, 2] = 100                     # big model storm outside the outlook: ignored
    model[36:39, 44:47] = 40              # smaller one inside the 10%: chosen
    r = sci.anchored_rank("tornado", model, p)
    j, i = np.unravel_index(r.argmax(), r.shape)
    assert r[2, 2] == 0 and 36 <= j <= 38 and 44 <= i <= 46 and 50 < r.max() <= 75
    assert sci.anchored_rank("tornado", model, p * 0).max() == 0


def test_ensemble_spans_stay_inside_the_window():
    import rrfs
    assert rrfs.spans(6, 30) == [(6, 30)]
    assert rrfs.spans(3, 21) == [(3, 15), (9, 21)]
    assert rrfs.spans(10, 15) == []
    assert rrfs.spans(7, 24) == [(9, 21), (12, 24)]


def test_every_window_asks_for_hours_the_ensemble_has():
    """Snow odds only end on every third forecast hour. Asking for others failed on December 25, 2026."""
    import rrfs
    for first in range(0, 55):
        for last in range(first + 6, 61):
            got = rrfs.spans(first, last)
            assert got, (first, last)
            for a, b in got:
                assert b % 3 == 0 and b - a in (6, 12, 24) and 0 <= a and b <= 60
                assert a >= first - 2 and b <= last + 2, (first, last, a, b)


def test_winter_rank_keeps_ice_and_follows_the_ensemble():
    model, chance, ice = (np.zeros((20, 20)) for _ in range(3))
    chance[3:8, 3:8], model[3:8, 3:8] = 90, 40        # the ensemble is sure, HRRR less so
    model[12:16, 12:16] = 60                          # HRRR alone
    r = np.maximum(*sci.winter_rank(model, chance, ice))
    assert r[5, 5] > 65 and r[14, 14] < 25
    ice[12:16, 12:16] = 0.4
    assert np.maximum(*sci.winter_rank(model, chance, ice))[14, 14] > 50


def test_ensemble_snow_covers_the_same_hours(monkeypatch):
    import rrfs
    seen = set()
    monkeypatch.setattr(rrfs, "snow_chance", lambda run, a, b, m: seen.add((a, b)) or np.full((1059, 1799), 50.0))
    run = dt.datetime(2026, 12, 25, 6, tzinfo=dt.timezone.utc)
    rank, six = rrfs.snow_grid(run, run + dt.timedelta(hours=6), run + dt.timedelta(hours=30), lambda a: tg.blocks(a, "mean"))
    assert rank.shape == (105, 179) and np.allclose(rank, 50) and np.allclose(six, 50) and seen == {(6, 30)}


def test_since_compares_with_a_run_three_hours_older():
    hist = [dict(date="2027-05-01", run=f"2027-05-01T{h:02d}:00:00+00:00", modes=dict(tornado=[[38.0, -98.0, s]])) for h, s in ((12, 40), (15, 50), (17, 60))]
    modes = dict(tornado=[dict(lat=37.4, lon=-97.2, score=66), dict(lat=45.0, lon=-90.0, score=20)], hail=[dict(lat=38.0, lon=-98.0, score=20)])
    tg.add_since(modes, "2027-05-01", "2027-05-01T18:00:00+00:00", hist)
    a, b = modes["tornado"]
    assert a["since"]["dir"] == "southeast" and 55 < a["since"]["mi"] < 65 and a["since"]["score"] == 50
    assert b["since"]["fresh"] and modes["hail"][0]["since"]["fresh"]
    fresh = dict(tornado=[dict(lat=37.4, lon=-97.2, score=66)])
    tg.add_since(fresh, "2027-05-02", "2027-05-01T18:00:00+00:00", hist)
    assert "since" not in fresh["tornado"][0]


def test_join_continues_the_snow_total_from_another_run():
    t0 = dt.datetime(2026, 12, 25, 12, tzinfo=dt.timezone.utc)
    lat, lon = np.full((4, 4), 43.5), np.full((4, 4), -96.7)
    names = ("stp ship mlcape mucape srh1 shear6 gust mlcin lcl lr t2 vis asnow frzr ustm vstm uh25 uh02 refc hail wind10 echo echolen snod vis10").split()

    def part(first, n, total):
        hours = []
        for i in range(n):
            h = {k: np.zeros((4, 4), "float32") for k in names}
            h["asnow"] += total + 0.02 * i
            h["t2"] += 263
            h["vis"] += 800
            h["gust"] += 15
            hours.append(h)
        return dict(hours=hours, valid=[t0 + dt.timedelta(hours=first + i) for i in range(n)], lat=lat, lon=lon, run=t0)
    g = tg.join(part(1, 12, 0.0), part(12, 7, 5.0))       # the second run has its own, larger total
    snow = [float(h["asnow"][0, 0]) for h in g["hours"]]
    assert len(g["valid"]) == 18 and all((b - a).total_seconds() == 3600 for a, b in zip(g["valid"], g["valid"][1:]))
    assert np.allclose(np.diff(snow), 0.02, atol=1e-5)
    assert g["S"]["winter"].shape[0] == 18 and g["S"]["winter"][-1].max() > 0


def test_blizzard_needs_wind_cold_and_snow_to_blow():
    one = lambda *a: float(sci.blizzard_score(np.full((6, 1, 1), sci.blizzard_hour(*map(np.float64, a))))[0, 0])
    assert one(50, 0.3, 15, 3, 3) > 95          # 3 inches and 50 mph
    assert 35 < one(50, 6, 5, 0, 10) < 50       # ground blizzard: clear sky, old snow on the ground
    assert one(50, 6, 15, 0, 0) == 0            # bare ground
    assert one(20, 0.3, 15, 6, 6) == 0          # heavy snow, light wind
    assert one(50, 0.3, 38, 3, 3) == 0          # too warm
    short = np.zeros((10, 1, 1))
    short[4] = 1
    assert sci.blizzard_score(short)[0, 0] == 25  # one bad hour is not a blizzard


def test_areas_split_storms_and_sides():
    import extended
    lat, lon = np.meshgrid(np.linspace(26, 49, 60), np.linspace(-124, -67, 90), indexing="ij")
    x = np.zeros(lat.shape)
    x[30:34, 10:14], x[40:44, 50:55], x[42:43, 55:60], x[10:14, 60:64] = 20, 12, 3.5, 6     # west, Plains with a light tail, South
    a = extended.find_areas(x, "snow", np.ones(lat.shape, bool), lat, lon)
    assert [p for p, _ in a] == [20, 12, 6]
    assert not a[1][1][42, 58]                               # the light tail is not part of the big storm
    assert extended.find_areas(x * 0.1, "snow", np.ones(lat.shape, bool), lat, lon) == []


def test_old_spc_file_is_not_shown_as_current(monkeypatch):
    import extended, json
    f = dict(features=[dict(properties=dict(LABEL="0.15", VALID="202612061200"),
                            geometry=dict(type="Polygon", coordinates=[[[-98, 32], [-94, 32], [-94, 36], [-98, 36], [-98, 32]]]))])
    monkeypatch.setattr(extended.hrrr, "http", lambda *a, **k: json.dumps(f).encode())
    day = lambda d: dt.datetime(2026, 12, d, 12, tzinfo=dt.timezone.utc)
    assert extended.severe_areas(5, day(29)) is None
    assert [p for p, _ in extended.severe_areas(5, day(6))] == [0.15]


def test_region_names_read_plainly():
    import extended
    lat, lon = np.meshgrid(np.arange(25, 49, 0.27), np.arange(-124, -67, 0.35), indexing="ij")
    land = tg.land_mask(lat, lon)
    r = extended.Regions(lat, lon, land, tg.Places())
    near = lambda a, o: (np.hypot(lat - a, (lon - o) * 0.78) < 1.2) & land
    assert r.name(near(41.5, -99.7)) == "central Nebraska"
    assert r.name(near(43.5, -97.0)).startswith("southeastern South Dakota")


def test_storm_history_marks_paths_and_dates():
    import climo
    tor = [dict(yr="2010", mo="5", dy="24", slat="44.0", slon="-97.0", elat="44.3", elon="-96.2"),
           dict(yr="1970", mo="5", dy="24", slat="35.0", slon="-97.0", elat="0", elon="0")]       # too old
    hail = [dict(yr="2011", mo="6", dy="10", slat="44.0", slon="-97.0", mag="2.5"),
            dict(yr="2012", mo="6", dy="10", slat="33.0", slon="-90.0", mag="0.75")]             # not severe
    layers, years = climo.build_from(tor, hail)
    assert years == (climo.FIRST_YEAR, 2012)
    when = dt.datetime(2026, 5, 24)
    near, far = climo.chance(layers["tornado"], when, A([44.1, 35.0]), A([-96.6, -97.0]))
    assert near > 0 and far == 0
    assert climo.chance(layers["tornado"], dt.datetime(2026, 5, 24), A(44.1), A(-96.6)) > \
        climo.chance(layers["tornado"], dt.datetime(2026, 11, 24), A(44.1), A(-96.6))
    assert climo.chance(layers["sighail"], dt.datetime(2026, 6, 10), A(44.0), A(-97.0)) > 0
    assert climo.chance(layers["hail"], dt.datetime(2026, 6, 10), A(33.0), A(-90.0)) == 0


def test_storm_history_only_nudges():
    b = sci.climo_boost(A([[0.0, 0.02, 0.08]]), weight=0.2)
    assert np.isclose(b.max(), 1.1) and np.isclose(b.min(), 0.9) and b[0, 1] < b[0, 2]
    assert np.all(sci.climo_boost(np.zeros((2, 2))) == 1)
    assert np.all(sci.climo_boost(A([[0.0, 0.02, 0.08]])) == 1)      # off by default: scores are not changed


def test_spc_file_links_are_found():
    import climo
    page = ('<a href="data/1950-2022_actual_tornadoes.csv">x</a><a href="data/1950-2023_actual_tornadoes.csv">x</a>'
            '<a href="data/1955-2023_hail.csv.zip">x</a><a href="data/2000-2004_hail.csv">x</a>')
    t, h, w = climo._files(page)
    assert t.endswith("1950-2023_actual_tornadoes.csv") and h.endswith("1955-2023_hail.csv.zip") and w is None
    t, h, w = climo._files(page + '<a href="data/1955-2025_wind.csv.zip">x</a>')
    assert w == climo.BASE + "data/1955-2025_wind.csv.zip"


def test_wind_history_and_old_files_without_it(tmp_path, monkeypatch):
    import climo
    tor = [dict(yr="2010", mo="5", dy="24", slat="44.0", slon="-97.0", elat="0", elon="0")]
    hail = [dict(yr="2011", mo="6", dy="10", slat="44.0", slon="-97.0", mag="1.5")]
    wind = [dict(yr="2015", mo="7", dy="4", slat="41.0", slon="-96.0", mag="60")]
    layers, years = climo.build_from(tor, hail, wind)
    assert years == (climo.FIRST_YEAR, 2015)
    assert climo.chance(layers["wind"], dt.datetime(2026, 7, 4), A(41.0), A(-96.0)) > 0
    assert "wind" not in climo.build_from(tor, hail)[0]
    # A file saved before wind was added still gives tornado and hail history, and wind simply has none.
    path = str(tmp_path / "old.npz")
    old = {k: (v * 1e4).round().astype("uint16") for k, v in layers.items() if k != "wind"}
    np.savez_compressed(path, years=np.array(years), **old)
    monkeypatch.setattr(climo, "load", lambda p=path, _l=climo.load: _l(p))
    lat, lon = A([[41.0]]), A([[-96.0]])
    when = [dt.datetime(2026, 7, 4, 21)]
    assert tg.history("wind", when, lat, lon) is None and tg.history("tornado", when, lat, lon) is not None
    words = tg.history_words("wind", (None, A([[0.02]]), (1990, 2025)), 0, 0)[0]
    assert "damaging thunderstorm wind" in words
