# 605 Intercept

Storm chase targets for the 605 Chaser team: tornado, hail, wind and winter.

**Pick a target with this. Do not work a storm with it.** Scores come from a forecast model and will bust.
Near storms, go by live radar and National Weather Service warnings.

## How it works

1. `score.yml` runs every hour on GitHub. It reads NOAA's HRRR model and scores the lower 48 in blocks of about 30 km.
2. Results go to the `data` branch as `targets.json`.
3. The phone app in `app/` reads that file, ranks targets by your location, and hands off to your maps app.

Shear, helicity, CAPE and updraft helicity are HRRR's own values, not estimates.
The scoring rules are in `engine/science.py`.

## Alerts

`worker/` runs on Cloudflare. While anyone is watching a target it checks NWS storm warnings every minute,
watches and winter products every five minutes, and new model scoring every ten. It makes and keeps its own keys,
and it never receives a phone's location. Test: `node worker/tests/alerts.test.mjs`.

## Replay results

Each day was scored from its 12Z run and checked against local storm reports.
Each cell shows the top target, its score, and the distance to the nearest report of that type.

| Day | Tornado | Hail | Wind | Winter |
|---|---|---|---|---|
| 2022-07-05 | East Dundee, IL (28): 182 mi | Hot Springs, SD (79): 98 mi | Salem, SD (74): 5 mi | no target / 0 reports |
| 2022-12-13 | McKinney, TX (60): 17 mi | Jewett, TX (65): 100 mi | Caldwell, TX (24): 126 mi | Sidney, NE (99): 16 mi |
| 2023-03-31 | Virginia, IL (77): 16 mi | Winfield, IA (88): 12 mi | Berryville, TX (37): 12 mi | Olivia, MN (100): 5 mi |
| 2024-01-12 | Atmore, AL (44): no reports | Camden, AL (52): no reports | The Acreage, FL (23): 585 mi | Atlanta, MI (94): 25 mi |
| 2024-04-26 | Gholson, TX (88): 4 mi | Clifton, TX (94): 63 mi | Wortham, TX (55): 40 mi | Breckenridge, CO (53): 321 mi |
| 2024-05-06 | Geary, OK (88): 28 mi | Kingfisher, OK (91): 17 mi | Watonga, OK (74): 17 mi | Glenrock, WY (67): 11 mi |
| 2024-05-21 | Durand, WI (82): 32 mi | Harlan, IA (89): 30 mi | Monticello, IA (64): 10 mi | Leadville North, CO (46): 361 mi |
| 2024-10-15 | no target / 0 reports | Pinecrest, FL (27): no reports | Pinecrest, FL (15): no reports | no target / 2 reports |

These are mostly major outbreak days, so they flatter the scores. Timing was not checked.
To replay other days: Actions tab, "Replay past storm days", Run workflow.

## Not built yet

- Alerts along the drive (only the target and staging town are watched)
- Frontogenesis and downdraft CAPE in the scoring
- Road closures

No license is granted. All rights reserved by 605 Chaser.
