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

36 past days, each scored from its 12Z run and checked against local storm reports.
28 were picked by the calendar (every 9th day, April to July 2023 and 2024). 8 were hand picked, mostly major outbreaks.
"Hit" means a report of that type within 50 miles, from an hour before the target window to an hour after.

Calendar days only:

| Type | Days with reports | A top 3 target hit |
|---|---|---|
| Tornado | 21 | 5 |
| Hail | 24 | 15 |
| Wind | 28 | 20 |

Tornado, top target by score, all 36 days: 60 or more hit 6 of 10. 35 to 59 hit 1 of 8. Under 35 hit 0 of 14.
The hand-picked outbreaks make the 60 and up figure look better than it is. On calendar days it was 1 of 5.

### What was tried

Storm mode and boundaries were tested in tornado and hail scoring and did not help. Hail got worse.
Boundary detection fires near about two thirds of targets, so it does not separate good spots from bad ones yet.
Storm mode is used for wind only, where hits were about the same (18 against 17) with fewer high-scoring misses.

## Not built yet

- Alerts along the drive (only the target and staging town are watched)
- Frontogenesis and downdraft CAPE in the scoring
- Road closures

No license is granted. All rights reserved by 605 Chaser.
