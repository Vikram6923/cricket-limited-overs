"""The life around a career as one player (engine/life.py): every answer to every decision does something, no decision
comes back within two seasons, an injured man does not play and gets fit again, money and goals add up, and a career
ends with its page and can be followed by another in the same world.

    python tests/test_life.py"""
from __future__ import annotations

import copy
import json
import sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
sys.path.insert(0, str(Path(__file__).resolve().parent))

from engine import growth, life  # noqa: E402
from engine import player_career as PC  # noqa: E402
from test_player_career import again, make  # noqa: E402


def picture(c) -> str:
    d = c.to_json()
    d["life"] = {k: v for k, v in d["life"].items() if k not in ("event", "said", "seen", "count", "at")}
    return json.dumps(d, sort_keys=True)


def effects() -> str:
    n = 0
    for kind in ("opener", "fast"):
        base = make(kind, 3, start=60, ceiling=80, age=24, at_state=True)
        base.life["money"] = 50.0
        base.ipl.squads[base.ipl.franchises[0]][PC.ME] = 30          # some decisions are for IPL men
        base.weaker = base.stronger = lambda: "Goa"
        before = picture(base)
        state = base.to_json()
        for e in life.EVENTS:
            for i in range(len(e["options"](base))):
                c = PC.PlayerCareer.from_json(copy.deepcopy(state))
                c.weaker = c.stronger = lambda: "Goa"
                c.life["event"] = e["id"]
                v = life.view(c)
                assert v["text"] and v["options"][i]["label"] and v["options"][i]["hint"], e["id"]
                said = life.answer(c, i)
                assert said and picture(c) != before, (e["id"], i, "does nothing")
                n += 1
        try:
            base.life["event"] = "diet"
            life.answer(base, 7)
            raise AssertionError("an answer that does not exist was taken")
        except ValueError:
            pass
    return f"effects: {n} answers to {len(life.EVENTS)} decisions, each with an effect"


def repeats() -> str:
    """Forty years of steps without the matches."""
    c = make("bat_ar", 8, start=55, age=18, at_state=True)
    seen, a_year = {}, []
    for y in range(40):
        for step in PC.STEPS:
            life.new_step(c, step)
            e = c.life["event"]
            if e:
                assert y - seen.get(e, -9) > 2, (e, seen[e], y)
                seen[e] = y
                c.life["event"] = None
        a_year.append(c.life["count"])
        c.life.update(count=0, injury=None)
        c.world.year += 1
    mean = sum(a_year) / len(a_year)
    assert 5 <= mean <= 10 and max(a_year) <= life.MOST, a_year
    return f"repeats: none within two seasons in 40 years; {mean:.1f} decisions a season, {len(seen)} different ones"


def injured() -> str:
    c = make("fast", 5, start=60)
    while c.todo()["kind"] != "comp":
        c.answer({"choice": 0, "goal": 0})
    c.life["injury"] = {"what": "a side strain", "left": 3, "of": 3}
    c.play({}, matches=None)
    mine = c.history[0]
    rows = [r for r in c.log if r["c"] == "district"]
    first = min(r["no"] for r in rows)
    assert mine["of"] - mine["m"] >= 3 and first > 4, (mine, first)
    fees = round(sum(life.FEES[r["c"]] for r in c.log), 2)
    assert abs(c.life["earned"] - 0.5 - fees) < 0.01, (c.life["earned"], fees)
    money = c.life["money"]
    try:
        life.staff(c, "coach")
        raise AssertionError("paid with money he does not have")
    except ValueError:
        pass
    c.life["money"] = 10.0
    power = c.me["skills"]["power"]
    life.staff(c, "bats")
    assert c.life["money"] == 8.0 and c.me["skills"]["power"] == round(power + life.BATS, 2)
    life.staff(c, "bats")
    assert c.me["skills"]["power"] == round(power, 2)
    return f"injured: missed {mine['of'] - mine['m']} matches of {mine['of']}; money {money}"


def end() -> str:
    c, y = make("opener", 4, start=76, ceiling=88, age=26, at_state=True), None
    y = c.year
    while not c.over:
        assert c.year == y, "he should have retired"
        if c.todo()["kind"] == "comp":
            c.play({}, matches=None)
        else:
            c.answer({"choice": 0, "goal": 0, "retire": True})
    c = again(c)
    assert c.todo()["kind"] == "over" and c.over["words"] and c.over["best_bat"], c.over
    assert not any(PC.ME in s for w in (c.world, c.ipl) for s in w.squads.values())
    json.dumps(c.view())
    w = c.next_world()
    assert w.year == y + 1 and w.stats["was-me-1"]["matches"] == c.totals["state"]["m"] and PC.ME not in w.players
    d = again(PC.PlayerCareer(growth.create("Second Man", "fast", seed=9), "Kerala", seed=9, world=w))
    while d.todo()["kind"] != "comp":
        d.answer({"choice": 0, "goal": 0})
    d.play({}, matches=None)
    assert d.age == 16 and d.totals["district"]["m"] >= 5
    return f"end: {c.over['words']} ({c.over['rating']}), and a second career in the same world"


def main() -> None:
    with ProcessPoolExecutor(4) as ex:
        for j in [ex.submit(f) for f in (effects, repeats, injured, end)]:
            print(j.result())
    print("All checks passed.")


if __name__ == "__main__":
    main()
