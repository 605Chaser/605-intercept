# 605 Intercept

Storm chase targets for the 605 Chaser team: tornado, hail, wind and winter.

**Pick a target with this. Do not work a storm with it.** Scores come from a forecast model and will bust.
Near storms, go by live radar and National Weather Service warnings.

## How it works

1. `score.yml` runs every hour on GitHub. It reads NOAA's HRRR model and scores the lower 48 in blocks of about 30 km.
2. For tornado, hail and wind, SPC's outlook odds pick the area and HRRR picks the spot and timing inside it. For winter, the RRFS ensemble's snow chances pick the area (65%) and HRRR adds timing, wind, snow rate and ice (35%). HRRR alone is the fallback.
3. Results go to the `data` branch as `targets.json`.
4. The phone app in `app/` reads that file, ranks targets by your location, and hands off to your maps app.

Shear, helicity, CAPE and updraft helicity are HRRR's own values, not estimates.

**Storm history.** Tornado, hail and wind cards say how often that hazard has happened nearby on that date, from SPC's
Severe Weather Database (tornadoes, hail and damaging wind since 1990, public domain). `engine/climo.py` counts, for each 80 km box and each day of the year, how often a tornado,
1 inch hail, 2 inch hail or damaging wind was reported, smoothed over about 15 days and 120 km. History does not change scores. A nudge of up to
10% either way was tried and turned off (`CLIMO_WEIGHT` in `engine/science.py` is 0), because it did not raise hits on past
days (see Replay results). Wind reports lean toward wooded and populated areas, since most come from downed trees.
The file is built in GitHub Actions once a year and kept in its cache. If SPC's files can't be read, scoring runs as before.
Check: the "Check storm history" workflow.
The scoring rules are in `engine/science.py`.

## Alerts

`worker/` runs on Cloudflare. While anyone is watching a target it checks NWS storm warnings every minute,
watches and winter products every five minutes, and new model scoring every ten. It makes and keeps its own keys,
and the only location it ever receives is the route of a drive you ask it to watch.
Test: `node worker/tests/alerts.test.mjs`.

**Along a drive.** "Leaving now? Warn me on the way" works out a highway route on the phone (`app/roads.js`, Natural Earth
roads, public domain), looks up the NWS zone about every 10 miles, and sends that to the alert service. The car is not
tracked. Where it could be comes from the time since it left, with room for stops and fast roads, so a warning only
counts if you could reach it before it ends. Tornado warnings count within 20 miles of the road, severe, snow squall and
dust storm within 12, flash flood within 5, and blizzard, ice, winter storm, lake effect and high wind by zone. The route
is deleted on Stop, or at 1.3 times the drive time plus 1.5 hours, with a notice. Against 2,500 real road routes the
drive time was off by about 3% on average. Test: `node worker/tests/drive.test.mjs`.

## Helper and your own target

Each card says what to do now (Go now, Get closer, Hold, Stay home and so on), from the score, the timing and how far away you are. It also shows how far the target has moved since a run at least three hours older, and tornado cards show whether a tornado watch is out. This is a suggestion. It does not see radar or roads.

You can lock any target, or any town, as your own. The app then only suggests a switch, and alerts for a locked target stay with that spot. A town with no app target within 60 miles gets warnings but no score.

## Quick start screen

The first time a phone opens the app, four swipeable cards explain it: pick a hazard and day, set the Within range, read the target cards, and go (Navigate, Radar (test), Watch this target). Skip or Got it closes it, and the phone remembers that. The ? button at the top opens it again. To show a rewritten quick start to everyone once more, raise `INTRO` in `app/app.js`.

## Practice

30 past days (22 storm days, 8 winter days, `app/practice/`) picked to include outbreaks, days near home and busts. Each has
three stops with the targets, watches and warnings from that time, built only from data that was out then
(`engine/practice.py` on the `practice` branch). The app sets its clock back (`nowMs`) and runs the normal screens on it.
You start driving when you pick, so the next stop starts from part of the way there. Picks are graded like the track
record. Live data, alerts, location and a locked target are not touched, and practice ends by itself if the phone sits for
20 minutes. These days are for learning the app. They are hand picked, so do not read a hit rate from them.

## Keeping targets fresh

GitHub's own timer has been unreliable, so the Cloudflare Worker checks every 15 minutes and starts `score.yml`
when targets are over 50 minutes old. It needs a secret named `GITHUB_KEY` in Cloudflare: a fine-grained GitHub token
for this repo only, with Actions set to read and write. Never put it in this repo. Status: `/api/health`.

## Replay results

Past days scored from the 12Z HRRR run and SPC's 13Z outlook, checked against local storm reports.
Days are every 9th day from April through July, 2022 to 2025, so quiet days count too (55 days; one was lost to a download error).
"Hit" is a report of that type within 50 miles, from an hour before the target window to an hour after.

Top target hits, before and after letting SPC pick the area:

| Type | Days with reports | Model alone | Now |
|---|---|---|---|
| Tornado | 44 | 11 | 11 |
| Hail | 49 | 20 | 22 |
| Wind | 55 | 22 | 38 |

The setting was chosen on 2023 and 2024, then checked once on 2022 and 2025. On those fresh days alone:
tornado 9 to 8, hail 8 to 10, wind 11 to 21. Tornado hits did not improve, but it issued fewer targets with nothing nearby (37 to 29).

### All seasons, by score

157 more days (every 9th day, August to March 2021 to 2025, and new spring days) were run with the scoring fixed. With the first 55, that is 212.

| Score | Tornado | Hail | Wind |
|---|---|---|---|
| 60 or more | 12 of 19 | 30 of 43 | 33 of 41 |
| 35 to 59 | 9 of 44 | 26 of 78 | 50 of 83 |
| Under 35 | 7 of 62 | 9 of 29 | 10 of 38 |

- Agreement between model runs did not separate hits from misses, because the runs nearly always agreed. The Confidence line was removed.
- A learned tornado formula (12 versions, trained on 2021 to 2023) only tied the current one on 2024 and 2025: 9 hits in 32 days each.

### Second model and afternoon update

- Adding GFS to HRRR for tornado targets did not hold up: better by 2 hits on 68 days through 2023, worse by 6 on 55 days in 2024 and 2025.
- The 18Z HRRR run with SPC's 16:30Z outlook beat the 12Z run with the 13Z outlook, judged on the same late reports:
  top tornado target within 50 miles on 35 of 86 days against 26, and 17 of 22 against 11 of 21 at a score of 60 or more.
  Hail 68 against 60 of 109, wind 80 against 79 of 116. These counts do not check the target's time window.

### Current conditions check (RAP and stations)

RAP analyses at 19Z and 21Z were nudged toward about 2,400 station readings, like SPC's mesoanalysis, on 123 past days
(code in the `replay` branch, `engine/reality.py`). Judged on reports after that hour:

- Dewpoint or CAPE falling short of the 12Z forecast did not sort busts from hits.
- Using current conditions to move the afternoon tornado target did worse on the check days: 12 hits against 18 in 41 days at 19Z.
- A weak signal: afternoon targets scoring 35 to 59 hit 13 of 55 with a current tornado parameter of 0.5 or less, and 7 of 16 above 1.5.

Not used for targets or alerts.

### Winter, HRRR alone (now the fallback)

65 days (every 9th day, December to March, five winters) checked against NOAA's national snowfall analysis.
Hit means 6 inches or more fell within about 30 miles of the top target.

| Score | Top target in the country | Top target within 600 road miles of Sioux Falls |
|---|---|---|
| 60 or more | 23 of 26 | 7 of 7 |
| 35 to 59 | 16 of 27 | 9 of 17 |
| Under 35 | 4 of 10 | 4 of 20 |

All three misses at 60 or more were ice storms, which this measure does not count.
Not adopted yet: ranking by total snow alone hit more often (51 of 65 days against 43 of 63), but it ignores wind and ice,
and it was only a clear winner on the final check days. It needs new days before a switch.

### RRFS and its ensemble against HRRR

Every day from August 13 to December 23, 2026 (133 days, 12Z runs, same scoring). Snow used the 75 days from October 10 on.

| Snow top pick, 75 days | 6 in or more nearby | Median |
|---|---|---|
| HRRR alone | 45 of 64 picks | 10.9 in |
| RRFS, same scoring | 49 of 66 picks | 12.1 in |
| Ensemble snow chances, 06Z | 58 of 69 picks | 13.1 in |
| **65% ensemble, 35% HRRR (what the app uses)** | **58 of 69 picks** | **13.1 in** |

The ensemble hit on 14 days when HRRR missed. HRRR hit on 1 day when the ensemble missed. Within 500 straight miles of Sioux Falls it was much closer: 14 of 30 against 12 of 32. The ensemble was no better at landing near a winter storm report (17 of 69 against 18 of 64), and it does not cover ice or blizzard conditions.

By score, the version in the app hit on 42 of 44 at 60 or more, 15 of 20 at 35 to 59, and 1 of 5 below 35. The mix was chosen on these same days, so expect somewhat worse on new ones. An 80% mix scored the same and a 50% mix hit 55 of 69.

RRFS did not beat HRRR for severe weather with SPC odds: tornado 12 against 15 of 66, hail 31 against 34 of 71, wind 47 against 52 of 87. These are fall days, so spring still needs its own test.

### Watches, discussions and later updates (tornado)

129 days from 2021 to 2025, frozen at three times of day with only what was out by then. Counts tornado days with a report at least an hour later, and a hit is a report within 50 miles of the top pick. The code is on the `replay` branch.

| | 1 PM CDT | 3 PM | 5 PM |
|---|---|---|---|
| Keep the 1 PM pick | 35 of 90 | 33 of 82 | 23 of 74 |
| Live method, updated | 35 of 90 | 39 of 82 | 33 of 74 |
| Best watch or discussion blend | 34 of 90 | 40 of 82 | 35 of 74 |

- Pulling targets toward watches and discussions did not hold up. The best blend was no better through 2023 and gained only in 2024 and 2025, so it was left out.
- Later updates helped. At 3 PM, targets that had moved 50 miles or more hit on 16 of 42 days, against 8 of 42 for the old spot.
- A watch does show how far to trust a target. At 3 PM, picks scoring 35 or more hit on 19 of 33 days inside a tornado watch, and 7 of 33 when no tornado watch was out anywhere (all days with SPC odds).

### Blizzards and ice storms

321 winter days from December 2020 to December 2026: every day with 5 or more zones under a blizzard or ice storm warning (196), 65 calendar days, and every day from October 10 to December 23, 2026. Truth is what airports measured. The code is `engine/replay_blizzard.py` on the `replay` branch.

- The old winter score was under 35 at 54% of the airports that had 3 or more hours of blizzard conditions (35 mph and a quarter mile). With under 4 inches of forecast snow the median was 8.
- The blizzard score is the worst four hours of strong, cold wind over falling or loose snow. On 74 blizzard warning days from winters not used for tuning, the top pick within 500 miles of Sioux Falls had blizzard or near-blizzard conditions within 50 miles on 44 days, against 34 before. For the Plains and Midwest it was 48 against 35.
- It counts at 80% next to snow. This fall the top national pick still got 6 inches or more on 57 days, against 58 of 69 without it.
- By score, weighting ordinary days up to their real share, Plains targets hit about 8 in 10 at 60 or more, 6 in 10 at 35 to 59, and 2 in 10 below. Almost no ordinary day scored 60 or more. Nationally it was 4, 3 and 1 in 10, partly because few mountain airports can confirm a hit.
- Ice was left alone. On ice storm warning days, 24 of 26 top picks at 60 or more had at least a tenth of an inch nearby, and 20 of 26 a quarter inch.

### Days 3 to 7 (the Ahead tab)

Areas only, with no town and no score. `engine/extended.py` builds them. Test code is on the `replay` branch.

**Severe** uses SPC's day 3 to 8 outlooks, which do not split tornado, hail and wind. Tested on 700 days, every third day from March 2021. An area counts as a hit when at least one report fell in it or within about 25 miles.

| Area | Tornado | Hail | Wind |
|---|---|---|---|
| Day 3, 5% | 218 of 394 | 309 of 394 | 353 of 394 |
| Day 3, 15% | 112 of 167 | 146 of 167 | 160 of 167 |
| Day 3, 30% | 19 of 22 | 20 of 22 | 22 of 22 |
| Day 4, 15% | 79 of 120 | 96 of 120 | 111 of 120 |
| Day 5, 15% | 52 of 69 | 55 of 69 | 65 of 69 |
| Day 6, 15% | 29 of 36 | 27 of 36 | 34 of 36 |
| Day 7, 15% | 10 of 12 | 10 of 12 | 11 of 12 |

SPC moved the day 4 to 8 files on December 1, 2026. The old address still serves the December 2 outlook, so every file's valid date is checked.

**Winter** uses NOAA's National Blend of Models on 288 days since January 2022 (248 for ice), with ordinary days weighted up to their real share. A hit is anywhere in the area or within about 40 miles, which is generous. Snow areas peaking at 5 inches or more had 6 inches 8 to 9 times in 10 on every day from 3 to 7. Ice areas peaking at 0.1 inch had a quarter inch 7 to 8 times in 10, from few cases. Blizzard areas east of the Rockies had blizzard or near-blizzard conditions 5 times in 10 at an index of 60 and 7 to 8 at 80. In the mountains it was 3 to 5. The numbers in the app are rounded and smoothed across days.

### Short periods (late in the day)

The first tab shrinks until 12Z. 220 severe days (2021 to 2025) and 51 winter days (November 3 to December 23, 2026) were
frozen at a set time, scored with what was out then (HRRR from two hours earlier, newest SPC outlook, ensemble from six
hours earlier), and judged only on what came after. Hits of the top national target by score:

| | 60+ | 35 to 59 | under 35 |
|---|---|---|---|
| Tornado 21Z / 00Z / 03Z | 17/25, 11/20, 7/11 | 13/54, 12/52, 5/46 | 8/58, 6/65, 2/63 |
| Hail 21Z / 00Z / 03Z | 40/52, 35/56, 12/31 | 39/81, 21/69, 19/86 | 11/28, 9/36, 3/40 |
| Wind 21Z / 00Z / 03Z | 47/61, 38/49, 27/37 | 32/70, 39/76, 21/82 | 17/39, 14/45, 5/40 |
| Snow 6 in+ 18Z / 00Z / 06Z | 26/27, 25/27, 6/7 | 11/13, 6/9, 11/19 | 2/5, 2/6, 1/11 |

Hail fades most: a 60+ target at 03Z hit 39%, against 70% for the full day. Middle wind scores fade too. So from 00Z the
app shows the evening record and takes its label from that. Scores themselves did not change. With under 6 hours left
there is no record, and the app says so. Too few blizzards landed in the winter days to check those late.
Script: `engine/replay_short.py` on the `replay` branch.

### Tried and left out

- Blending with runs 6 and 12 hours older: fewer hits.
- Storm mode for tornado and hail: no help. Hail got worse. Still used for wind.
- Boundaries: the detector fired near most targets, so it could not tell good spots from bad.

## Not built yet

- Frontogenesis and downdraft CAPE in the scoring
- Road closures

No license is granted. All rights reserved by 605 Chaser.

## Radar test (not part of the app yet)

`app/radar.html` is a separate test page. It downloads NOAA's public NEXRAD Level III super-resolution scans straight to the phone and draws them there with WebGL, on an OpenFreeMap / OpenStreetMap base map (USGS as the backup). No map key and no paid service. MapLibre GL JS is included under its BSD license (`app/vendor/maplibre-LICENSE.txt`). Radar pictures are drawn by this app from NOAA data and are not official NOAA products. Highway number positions come from Natural Earth and county lines from the U.S. Census Bureau (via us-atlas), both public data.

Press and hold the live radar to set your own target at that spot. The nearest town is where directions go. The page leaves the pick in the phone's storage and the app page saves it (`takePick` in `app/chase.js`) under the hazard and day the radar was opened from. Stopping a live loop returns to the newest scan, and the location arrow switches to the radar nearest you unless you picked a radar yourself.

### View spot (test only)

Hidden unless the page is opened with `?spot=1`.

`app/radar-spot.js` holds the rules and `app/radar-place.js` the card and map shapes. For tornado-warned storms with a stated track, it looks for a highway spot ahead and to the right of the storm, no more than 60 minutes out, and checks every warned storm along the whole drive. It answers View spot, Move now or No good spot, and never says a place is safe. With old warnings, an old location or a nearby warning that has no storm track, it gives no advice.

The rules were set on half of 154 tornado days (2019 to 2025) and graded on the other half (graded twice, after one rule change), driving real highways at usual speeds with advice every two minutes (5,397 chases): a tornado within 1.5 to 10 miles for three minutes or more on 12.9% of chases against 11.6% for staying put; within 1 mile, 0.65% against 0.69%; within 2 miles, 1.35% against 1.45%; within 3 miles, 2.0% against 2.6%. The close-range differences are small, so it is not shown to be safer. It does not plan a new spot when a warned storm is already within 12 miles, because new storms often form beside it. If reflectivity is on screen, it also warns when the drive crosses 50 dBZ or more; that check was not part of the grading. It does not know about closed or flooded roads, traffic, hail, wind, darkness, trees or tornadoes with no warning. Past-storm practice uses National Weather Service warnings and NOAA Storm Events tornado tracks (`app/practice-storms.json`).

### Storm history and tuning tests (Jan 1, 2027)

Targets were picked again from the saved grids of all 220 replay days (`replays` and `more-replays` branches), with and
without the storm history nudge. A hit is a report of that type within 50 miles, from an hour before the target window to
an hour after. Days with reports of that type:

| Type | Days | Top target hit, no history | With history | Hit in top 3, no history | With history |
|---|---|---|---|---|---|
| Tornado | 118 | 33 | 30 | 48 | 47 |
| Hail | 157 | 70 | 69 | 112 | 110 |
| Wind | 182 | 98 | 100 | 132 | 133 |

The differences are about what chance would give, so the nudge is off. One of the top 3 targets hits far more often than
the first one alone, so it pays to look at all three cards.

Retuning the STP, SHIP and storm thresholds and the model weight was also tried on 157 days (each day's peak values):
tuned on 2022 and 2024 and checked on 2021, 2023 and 2025, then the other way round. It did not hold up on the days it
was not tuned on (hail 20 to 17 and wind 29 to 25 of the held-out days in the second split), so the thresholds are unchanged.
