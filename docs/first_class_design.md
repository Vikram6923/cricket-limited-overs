# Domestic first-class cricket: County Championship, Sheffield Shield, Plunket Shield (2026-12-05)

Status: **built.** All three play in the game (Seasons & careers -> First-class season), rated from Cricsheet's
ball-by-ball data and calibrated against every real match on Cricsheet. India's Ranji Trophy is not on Cricsheet, so
it can't be rated from data and is not included.

## 1. The data

Cricsheet's men's first-class competitions (downloaded 2026-12-05 to `data/raw/first_class/`):

| Code | Competition | Matches | Seasons | Complete seasons on Cricsheet |
|---|---|---:|---|---|
| `cch` | County Championship (18 counties, Division One and Two) | 1,483 | 2014-2019, 2021-2026 | Division One and Two 2022, 2025, 2026; Division One 2023 |
| `ssh` | Sheffield Shield (6 states) | 224 | 2016-17 to 2026-27 | 2022-23 to 2025-26 (30 matches and the final) |
| `pks` | Plunket Shield (6 associations) | 349 | 2012-13 to 2026-27 | 2014-15, 2017-18, 2022-23 to 2025-26 |

Every match is a four-day game (a Shield final five) with six-ball overs. Cricsheet records each County
Championship match's division (its `group`), so the divisions of every season come straight from the data.

## 2. Ratings

The domestic matches join the Test ratings (`scripts/build_ratings.py`, model `test`) the way the T20 leagues join
the T20 ratings: each competition has its own conditions per year, and the players they share with the Tests link
their level to the Tests'. Counties and states are side tiers (`league:cch:Surrey`), as the Mushtaq Ali Trophy's
states are: a county-only player is shrunk toward his county's level, not toward one Championship-wide level.

One change for Tests only (`ANCHOR_INTL`): the indexes are scaled so the *Test* players average 1.0. Without it the
1,156 county and state players (most of the pool) would set the scale, every Test player's readable figures would
move (Joe Root's batting average 49.3 -> 51.9, Jimmy Anderson's bowling average 24.9 -> 22.0) although no product
in a match changes. With it Root is 48.5 and Anderson 25.0.

Results:

- Test ratings: 3,268 -> **4,421 players**; 383 of the 1,539 first-class players have played Tests.
- **Out of sample** (fitted on data to 2023, scored on every Test ball since; players who had played Tests before;
  skill = how much better than rating everyone average):

  | | bat runs | bat dismissals | bowl runs | bowl wickets |
  |---|---:|---:|---:|---:|
  | Tests only | 38.4% | 33.5% | 18.6% | 24.0% |
  | **with the first-class competitions** | **42.1%** | **42.6%** | **21.0%** | **25.3%** |

  Fours and sixes improve too; batters' dot balls improve, bowlers' get a little worse (48.3% -> 45.1%). Of the 122
  Test debutants since 2024, 30 had first-class data before; their batting predictions improve (dismissals 53.5% ->
  61.2%), bowlers' wickets improve (10.5% -> 23.4%), their runs conceded get worse (a small sample).
- Some Test players' ratings move because their county record now counts: Harry Brook's batting average 51.5 ->
  39.8, Ben Duckett's 38.4 -> 34.7; Devon Conway's 38.0 -> 41.4. The out-of-sample result says the blend predicts
  better than the Test record alone.
- **Tests replayed** (473 Tests 2015-26, 4 replays each, same engine before and after): 29 of 32 gates both times;
  runs per wicket 31.2 -> 30.6 (real 30.8), chases of 200-299 won 35.6% -> 33.2% (real 28.2%), spin's share of
  wickets 35.3% -> 34.2% (real 37.0%). The Test fits that read ratings (selection, captain, situation) were not
  refitted, since the replay shows no change.

## 3. Points and formats (`engine/first_class.py`)

| | County Championship | Sheffield Shield | Plunket Shield |
|---|---|---|---|
| Win / draw / tie | 16 / 5 (to 2019, and 2023), 8 (2021-22 and from 2024) / 8 | 6 / 1 / 3 | 12 / 0 / 6 |
| Bonus points | first 110 overs of each first innings: a batting point at 200, 250, 300, 350, 400 runs (from 2023: 250 to 450); a bowling point at 3, 6, 9 wickets | first 100 overs: 0.01 a run over 200; 0.1 a wicket | first 110 overs: a batting point at 200, 250, 300, 350 runs; a bowling point at 3, 5, 7, 9 wickets |
| Format | two divisions (9 + 9 to 2016, 8 + 10 to 2019, 10 + 8 from 2022), 16 or 14 games a side | 10 games a side, a five-day final at the home of the side on top | 10 games a side to 2019-20, 8 since; no final |
| After the season | the top of Division One are champions; the real number of sides go up and down | a drawn final: more first-innings bonus points in the final (from 2018-19), else the side on top | top of the table |

The points come from each season's year (`rules(comp, year)`). With them, a table computed from the real matches
gives the real champions in every season where the data is complete (County Championship 2022, 2023, 2025, 2026;
Sheffield Shield 2022-23 to 2024-25, where the table's top side won the final or the title; Plunket Shield 2014-15,
2017-18, 2022-23 to 2025-26). Points deductions (Yorkshire's 48 in 2023, for example) are not modelled.

Fixtures: the real ones where Cricsheet has every match of a division (home side: the side whose ground it is,
the side that plays there most often); otherwise a round robin of the real number of games a side (everyone
once, then return matches round by round). Each side plays its home matches at its own grounds that season in
rotation, in its country's weather. There is **no home edge** (see the gaps below).

## 4. Seasons (`scripts/build_first_class_presets.py` -> `data/first_class_seasons.json`)

- County Championship: 2014-2019 and 2022-2026 (11 seasons). 2020 was the Bob Willis Trophy and 2021 was played
  in three conference groups, so neither is offered.
- Sheffield Shield: 2017-18 to 2025-26 (9). Plunket Shield: 2012-13 to 2025-26 (14). The 2026-27 seasons are
  still being played.
- Squads: every rated player who played for the side that season, most appearances first (11-29 players; the
  thinnest is Victoria 2017-18 with 11, from the 10 matches Cricsheet has of that season).
- Up and down: from the next season's divisions (2014-2018, 2022-2025, all as Wikipedia lists them); 2019: three
  up, one down (the ten-side Division One planned for 2020); 2026: two and two, as in 2025.
- The real champions and runners-up are from Wikipedia (the competitions' pages, read 2026-12-05).

## 5. Calibration (`python -m engine.calibrate --suite fc`)

Every first-class match on Cricsheet (2,056, 2012-2026) replayed twice with its real XIs, batting orders and toss,
four days of 96 overs (five for a Shield final), the competition's conditions and the home country's weather.
First run, with no first-class tuning at all: **27 of 32 gates.**

| | Real | Sim |
|---|---|---|
| Runs per wicket / run rate | 31.4 / 3.34 | 31.3 / 3.34 |
| First-innings total, mean / SD | 309 / 127 | 322 / 123 |
| Draws | 37.0% | 36.2% |
| Won by an innings / runs / wickets | 12.7 / 23.2 / 27.0% | 12.5 / 22.4 / 28.8% |
| Home side wins (the side whose ground it is) | 36.6% | 32.7% |
| Over in 3 days or fewer / on day 4 | 21.9 / 77.9% | 23.9 / 76.0% |
| Declarations / hundreds / five-fors per match | 0.54 / 1.51 / 0.98 | 0.56 / 1.46 / 0.83 |
| Spin's share of overs / wickets | 25.7 / 21.2% | 25.5 / 21.3% |

Misses: the first-innings mean (+4%), home wins (no home edge is modelled), chases of 200-299 (won 26% v 42%),
five-fors (-15%) and pace spell length (-10%).

## 6. In the game

- Seasons & careers -> **First-class season**: competition, season, a side to captain (or none), the usual
  captaincy options with the Test decisions (declarations, the follow-on at a 150-run lead in a four-day game, the
  new ball, the nightwatchman, the bars). Server run mode `firstclass` (`/api/run`; `/api/meta` "first_class").
- Results: a table per division with batting and bowling bonus points, the Shield final as the knockouts, the
  rules under the table, the champions card with the sides going up and down and the real champions; promoted
  sides are marked like qualifiers and relegated ones in red.
- The three competitions' conditions are also in the Test conditions list (Match / Series, Tournament).
- `tests/test_first_class.py` (8 tests).

## 7. Gaps and ideas

- **Home edge.** Real home sides win 36.6% of matches and away sides 26.4%; the simulation has none (32.7%). The
  Test home edge (fitted on Tests between countries) is the wrong size for county cricket; a domestic one could be
  fitted from these 2,056 matches.
- **Chasing.** Fourth-innings chases of 200-299 are won 26% of the time against 42% real (the Tests miss the other
  way: 33% v 28%). The win / draw / loss model behind the captain's chances is fitted on five-day Tests.
- **Overseas players and the Kolpak era** are not limited (the squads are the real ones, so they are as real
  sides had them, but a captain could pick more overseas players than the rules allowed).
- **Careers.** A county career (promotion and relegation over the years, as the state career does for the
  Mushtaq Ali Trophy) would reuse `engine/state_career.py`'s machinery.
- **Ranji Trophy.** Not on Cricsheet. A rough version could play the Mushtaq Ali Trophy's state squads as
  four-day sides with ratings estimated from T20 and Wikipedia first-class records (`engine/stand_in.py`).

## Sources

- Cricsheet downloads: https://cricsheet.org/downloads/ (cch, ssh, pks; 2026-12-05)
- https://www.ecb.co.uk/news/846404/how-does-the-county-championship-scoring-system-work
- https://wisden.com/series/county-championship-2025/cricket-news/explained-how-does-the-county-championship-points-system-work
- https://www.cricket.com.au/news/3295450 (bonus points decide a drawn Shield final, from 2018-19)
- https://www.cricket.com.au/news/ca-confirms-shield-shake-up/2014-05-30 (Shield points from 2014-15)
- https://en.wikipedia.org/wiki/Plunket_Shield (points system, winners)
- https://en.wikipedia.org/wiki/Sheffield_Shield (winners)
- https://en.wikipedia.org/wiki/County_Championship (promotion and relegation)
