# Cricket simulator review at 580f8ba

The first changes I would ship protect saved squads and previous results. The next changes correct match scoring and tournament winners. Keep these changes separate so that any change to a seeded scorecard is easy to explain.

## Evidence and scope

On Windows with Python 3.10.11 and Node 24.18.1, `python -u tests/run_all.py` passed 36 of 36 scripts in 287 seconds, including the limited-overs golden fixtures, Test matches, careers, multiplayer, auction, draft, physics and bowling. All 33 top-level JavaScript files in webui parsed with Node's vm.Script. The six reproductions below were separate probes. They were not added to the passing test count.

I reviewed selected paths through the match engines, shared scoring, tournament progression, Flask jobs and storage, captaincy and browser results. This review did not replay a live two-device session, visually inspect WebGL, run the container, rebuild historical data or independently validate the statistical fit of the ratings. The isolated probes use synthetic inputs where indicated. No production behavior or golden fixtures were changed.

## Reproduced defects

### 1. Creating a team can silently overwrite another squad · High

[Team Builder](../webui/builder.js#L72) sends a null replacement on a new team. [The save handler](../server/runs.py#L430) removes the submitted name when the replacement is empty, then checks for duplicates in the remaining list. In a Flask request context with mocked reads and writes, creating an existing name with 11 distinct players returned 200 and called the writer.

Only exclude the original team on explicit edits. Reject an existing name on create, an edit into another team's name and an edit whose original has disappeared. Test that these failures leave storage untouched. Keep the existing same-name edit working. Serialize the read, check and write per visitor so simultaneous edits cannot erase each other.

### 2. A chase can credit runs after the winning run · High

Using the first 11 players from the golden test presets, seed 7 produced a target of 146 and a final score of 147. The batting side was on 145 and the last delivery recorded two ordinary runs. The second run should never count. This affects batter and bowler figures and can change net run rate.

```python
# Run from the repository root
import sys
sys.path.insert(0, "tests")
from test_golden import _presets, simulate_match
presets = _presets()
teams = [{"name": n, "players": presets[n][:11]}
         for n in ("India T20 2024", "Australia T20 2024")]
innings = simulate_match(*teams, fmt="t20", comp="t20i_full",
                         year=2024, seed=7)["innings"][1]
print(innings["target"], innings["runs"], innings["deliveries"][-1])
```

[Limited overs](../engine/match.py#L315) and [Tests](../engine/test_match.py#L269) both apply the full outcome before checking the target. [The scorebook](../engine/scorebook.py#L178) updates several records from that outcome. Resolve the winning delivery once before logging or booking it. Preserve a winning boundary in full, stop ordinary running at the target, and handle a winning penalty before later play. Test one needed with a two, a four, a no-ball and a run-out attempted after the decisive run. Check all figures and replay events. See [MCC Law 16.6](https://www.lords.org/getattachment/8c96a135-beff-4a46-b5c6-2a02a7245386/Laws-of-Cricket-2017-Code-4th-Edition-%282026#page=47).

### 3. A knockout can award the title to the lower-ranked finalist · High

I ran [the real semifinal bracket](../engine/tournament.py#L617) with scripted match results. In a single group ranked A, B, C, D, let D beat A and B beat C. Leave the final tied without a super-over winner. The engine names D champion and calls D the higher-placed side. B finished second and D fourth.

[The fallback](../engine/tournament.py#L173) equates first argument with higher rank. The bracket passes semifinal winners in match order. Carry the qualification ranking separately and use it only when the fallback is needed. Changing argument order for ordinary matches could change seeded outcomes. Test the same bracket with two washouts in the final and with an outright D victory. Cover IPL playoffs and define how to compare qualifiers across groups.

### 4. A second captaincy answer can replace the first · Medium

[WaitingController](../engine/control.py#L101) leaves the question open until the simulation thread wakes. This deterministic example captures the interval between accepting an answer and consuming it.

```python
from engine.control import WaitingController
c = WaitingController("A")
c.post({"kind": "toss"})
print(c.answer(1, "bat"), c.answer(1, "bowl"), c.wait())
# Observed True True bowl. Expected True False bat.
```

Make acceptance, expiration and cancellation mutually exclusive under a controller lock. Close the question on acceptance and avoid holding the lock while waiting. A duplicate should return the existing stale-decision response without changing automatic choices or skip settings. Exercise both [single-player](../server/runs.py#L652) and [multiplayer](../server/rooms.py#L723) callers.

### 5. An overstep can be scored as a wide · Medium

I forced the wide probability to one in [BallModel.delivery](../engine/ballmodel.py#L232) with a hand-bowled delivery flagged as an overstep. The outcome was a wide. The code suppresses the no-ball if the line is wide, which also loses the next free hit in [limited overs](../engine/match.py#L317). [MCC Law 21.12](https://www.lords.org/getmedia/a4ef9f77-2a25-4f5b-a286-4601f08e6334/Laws-of-Cricket-2017-Code-4th-Edition-%282026#page=38) gives the no-ball priority.

Resolve the overstep first. Test all four combinations of overstep and wide line. Check the extras breakdown, legal delivery count, free hit and 3D call together.

### 6. A temporary fetch error disables a scorecard until results reload · Medium

I ran [showMatch](../webui/results.js#L245) in Node with a stubbed DOM and a rejecting API. Two attempts produced two rejections and only one request. The rejected promise remains in MCACHE and the loading message stays visible.

Evict a failed promise only if it is still the current entry. Offer a retry and check both run identity and match index before rendering. Test failure followed by success, and a delayed match 1 response after opening match 1 of another run.

## Additional risks found by inspection

| Priority | Failure scenario | Recommended check and change |
| --- | --- | --- |
| High | [The job](../server/runs.py#L234) deletes the previous results before [writing the replacement](../engine/tournament.py#L819). A write failure can leave neither run usable. | Stage the full run in a sibling directory and publish it through a replaceable pointer or a recoverable swap. Inject a failure on the second scorecard and verify that the previous summary and all cards still open. |
| High | [Save this run](../webui/run.js#L5) submits only a name. [The server](../server/saved.py#L14) copies the current last run. Tab A can display one series while tab B finishes another, and saving A then copies B. | Give each completed run an immutable ID. Save the displayed ID or report that it has expired. Test two tabs with distinct winners. |
| Medium | [Career rename and delete](../server/careers.py#L57) can run while [a season](../server/runs.py#L161) holds an older copy and [saves it back](../server/runs.py#L264). A rename can disappear or a deleted career can reappear. | Coordinate mutations per career and check the revision before committing. Pause a season after load, attempt both mutations separately, then resume. |
| Medium | [Run](../server/runs.py#L106), [draft](../server/draft.py#L38), [auction](../server/auction.py#L54) and [career](../server/careers.py#L28) parsing treat numeric seed 0 as blank. The UI usually sends strings, so this mainly affects JSON clients. | Share one parser. Verify that 0 and "0" reproduce the same result, blanks generate a seed and invalid text gets a helpful response before a job starts. |

## Engineering improvements

1. Keep the golden suite and add independent rule assertions. A snapshot can preserve an incorrect score. Review individual scorecard differences before regenerating any expected data.
2. Give the [test runner](../tests/run_all.py#L21) a configurable per-script timeout and report completions as they happen. Ordered collection hid later results behind the 243-second aggression test in this run. Keep subprocess isolation. Set up Node explicitly in CI and surface skipped checks.
3. Replace the per-fixture scan in [results augmentation](../server/runs.py#L41) with a single match-number lookup table. This changes winner lookup from quadratic to linear across a tournament. Profile a large league before spending time on deeper optimizations.
4. Reduce [server wildcard exports](../server/saved.py#L4) incrementally. Start by extracting run storage and seed parsing with explicit imports. Keep format-specific rules in their respective engines and share only the scoring invariants.
5. Track model accuracy separately from regression stability. Evaluate held-out seasons by format and era, including score distributions, wicket rates, chase success by target and Test draws. Record sample counts, data revision and uncertainty so a change can be evaluated against the same baseline.
