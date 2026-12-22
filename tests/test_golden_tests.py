"""Golden regression test for Test cricket: Tests must play exactly as before for the same seed.

    python tests/test_golden_tests.py            check today's engine against tests/golden/tests.json
    python tests/test_golden_tests.py --write    regenerate that file

The Test counterpart of tests/test_golden.py (which covers limited overs): regenerate the file ONLY in a commit that
changes how Tests play on purpose, and say so in the commit message. The fixed Tests cover XIs and squads, grounds and
hosts, weather, the follow-on, day-night, timeless and early Tests, weaker computer captains, injuries with a bench,
short matches and every switch off. As there, only whole-number facts are stored, so the file holds on any system. The
Rust engine must play the same cases (tests/test_golden_rust.py, scripts/rust_tests.py).
"""
from __future__ import annotations

import hashlib
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from engine import simulate_match  # noqa: E402
from engine.history import historical_team  # noqa: E402
from tests.test_golden import _presets  # noqa: E402

GOLDEN = Path(__file__).resolve().parent / "golden" / "tests.json"


def facts(card: dict) -> dict:
    """The whole-number facts of a Test's scorecard."""
    def inn(i):
        return {"team": i["team"], "runs": i["runs"], "wkts": i["wickets"], "balls": i["balls"],
                "target": i["target"], "ended": i["ended"], "follow_on": i["follow_on"], "extras": i["extras"],
                "bat": [[b["id"], b["runs"], b["balls"], b["fours"], b["sixes"], b["dismissal"]]
                        for b in i["batting"]],
                "bowl": [[w["id"], w["balls"], w["maidens"], w["runs"], w["wickets"], w["wides"], w["noballs"]]
                         for w in i["bowling"]],
                "fow": [[f["wkt"], f["runs"], f["over"]] for f in i["fall_of_wickets"]]}
    return {"toss": card["toss"], "xi": {t: [p["id"] for p in xi] for t, xi in card["xi"].items()},
            "result": card["result"]["text"], "days": [[d["overs"], d["lost"], d["close"]] for d in card["days"]],
            "events": [[e["kind"], e["over"], e["day"]] for e in card["events"]],
            "replacements": card.get("replacements"), "innings": [inn(i) for i in card["innings"]]}


def digest(cards: list[dict]) -> dict:
    """What is stored per case: a readable line per match and a hash of all its facts."""
    f = [facts(c) for c in cards]
    blob = json.dumps(f, sort_keys=True, ensure_ascii=True, separators=(",", ":")).encode()
    return {"results": [x["result"] + " | " + ", ".join(f"{i['runs']}/{i['wkts']}" for i in x["innings"])
                        for x in f],
            "sha256": hashlib.sha256(blob).hexdigest()}


def specs() -> dict[str, list[dict]]:
    """name -> the matches of the case, as plain simulate_match arguments."""
    P = _presets()
    sq = lambda n: {"name": n, "squad": P[f"{n} Test 2025"]}                 # noqa: E731
    xi = lambda n: {"name": n, "players": P[f"{n} Test 2025"][:11]}          # noqa: E731
    old = lambda n, a, b, **kw: historical_team("test", n, a, b, **kw)       # noqa: E731

    def test(a, b, seed, **kw):
        return {"team_a": a, "team_b": b, "fmt": "test", "comp": "test_full", "year": 2025, "seed": seed, **kw}
    ia, au, en, sa = "India", "Australia", "England", "South Africa"
    nz, pk, sl, wi, bd = "New Zealand", "Pakistan", "Sri Lanka", "West Indies", "Bangladesh"
    off = {k: False for k in ("use_situation", "use_venue", "use_pitch", "use_spin", "use_weather", "use_home",
                              "use_wdl", "use_matchups", "use_tail", "nightwatchman", "injuries", "last_hour",
                              "declare", "era")}
    return {
        "xi": [test(xi(ia), xi(au), s) for s in (1, 2, 3)],
        "squads_home": [test(sq(ia), sq(en), 11, venue="Eden Gardens, Kolkata"),
                        test(sq(au), sq(sa), 12, venue="Melbourne Cricket Ground"),
                        test(sq(en), sq(nz), 13, venue="Lord's, London"),
                        test(sq(wi), sq(bd), 14, venue="Kensington Oval, Bridgetown, Barbados")],
        "host": [test(sq(sl), sq(pk), 21, host=sl), test(sq(nz), sq(ia), 22, host=nz)],
        "follow_on": [test(sq(au), sq(bd), 31, follow_on=True), test(sq(ia), sq(wi), 32, follow_on=False),
                      test(sq(sa), sq(bd), 33)],
        "day_night": [test(sq(au), sq(en), 41, venue="Adelaide Oval", day_night=True)],
        "timeless": [test(old(en, 1928, 1934), old(au, 1928, 1934), 51, year=1930, timeless=True)],
        "early": [test(old(en, 1902, 1912), old(au, 1902, 1912), 61, year=1909, host=en),
                  test(old(ia, 1958, 1964), old(wi, 1958, 1964), 62, year=1961),
                  test(old(wi, 1979, 1985), old(au, 1999, 2005, years_mode="only"), 63, year=1984)],
        "weaker_captains": [test(sq(ia), sq(au), 71 + i, skill={ia: lvl, au: "average"})
                            for i, lvl in enumerate(("easy", "average", "expert"))],
        "injuries": [test(sq(en), sq(pk), s, host=en) for s in (81, 82, 83)],
        "short": [test(sq(ia), sq(sl), 91, days=3, day_overs=80), test(sq(sa), sq(nz), 92, days=4, toss="b",
                                                                       decision="bowl")],
        "flags_off": [test(xi(ia), xi(au), 95, **off)],
    }


def build() -> dict:
    out = {}
    for name, ss in specs().items():
        cards = [simulate_match(s["team_a"], s["team_b"], **{k: v for k, v in s.items() if k not in
                                                              ("team_a", "team_b")}) for s in ss]
        out[name] = digest(cards)
    return out


def check(got: dict, who: str = "Tests no longer play") -> None:
    """Every case as recorded, or an AssertionError naming the matches that differ."""
    want = json.loads(GOLDEN.read_text(encoding="utf-8"))
    assert sorted(got) == sorted(want), f"cases differ: {sorted(set(got) ^ set(want))}"
    bad = []
    for name in want:
        if got[name]["sha256"] != want[name]["sha256"]:
            diff = [f"    match {i + 1}: was  {w}\n             now  {g}"
                    for i, (w, g) in enumerate(zip(want[name]["results"], got[name]["results"])) if w != g]
            bad.append(f"  {name}:\n" + ("\n".join(diff) if diff else "    same results, other facts differ"))
    assert not bad, f"{who} as recorded in tests/golden/tests.json:\n" + "\n".join(bad)


def test_tests_unchanged():
    check(build())


if __name__ == "__main__":
    if "--write" in sys.argv:
        data = build()
        GOLDEN.write_text(json.dumps(data, indent=1, ensure_ascii=True) + "\n", encoding="utf-8")
        print(f"wrote {GOLDEN.relative_to(ROOT)}: {sum(len(v['results']) for v in data.values())} matches "
              f"in {len(data)} cases")
    else:
        test_tests_unchanged()
        print("ok")
