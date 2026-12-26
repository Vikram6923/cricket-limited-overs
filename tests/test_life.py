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


def captain() -> str:
    """A captain is asked for his side's XI, bowlers and order as well as his own balls, and nobody else is; he is
    offered it only when he has earned it, and loses it when the trust is gone."""
    c = make("middle", 3, start=80, ceiling=90, age=27, at_state=True)
    assert not c.may_lead("state")                     # no matches yet
    c.totals["state"] = {k: 0 for k in ("won", "pom", "inns", "no", "runs", "balls", "fours", "sixes", "f50", "f100", "hs", "overs",
                                        "conc", "w", "w4", "w5", "ct")} | {"m": 40, "hs_no": False, "best": [0, 0]}
    c.trust = 85
    assert c.may_lead("state") and not c.may_lead("ipl") and not c.may_lead("india")
    asked = {}
    for leads in (False, True):
        d = again(c)
        if leads:
            d.life["event"] = "lead_state"
            life.answer(d, 0)
            assert d.life["leads"] == ["state"] and not d.may_lead("state")
        while d.key() != "state" or d.todo()["kind"] != "comp":
            d.life["injury"] = None
            d.answer({"choice": 1}) if d.todo()["kind"] != "comp" else d.play({}, matches=None)
        got = asked[leads] = {}

        class Asked(PC.Man):
            def decide(self, q):
                got[q["kind"]] = got.get(q["kind"], 0) + 1
        d.life["injury"] = None
        cards = {}
        assert d.todo()["leads"] == leads
        d.play(cards, Asked(d.state, PC.ME, {"ball"} | ({"toss", "xi", "bowler", "batter", "impact"} if leads else set())))
        card = next(x for x in cards.values() if d.state in x["teams"])
        assert any(b.get("captain") for i in card["innings"] if i["team"] == d.state for b in i["batting"] if b["id"] == PC.ME) == leads
    assert set(asked[False]) == {"ball"} and asked[True]["bowler"] >= 15 and asked[True]["xi"] == 1, asked
    d.trust = 10.0
    life.new_year(d)
    assert not d.life["leads"]
    return f"captain: asked for {asked[True]['bowler']} overs, {asked[True].get('batter', 0)} batters and {asked[True]['ball']} balls of his own"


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
    keep, nation = c.totals, c.nation                     # the words say what he did, whatever the points
    for did, n, want in (({}, "India", "A district cricketer, and proud of it"), ({"state": 9}, "India", "He played for his state"),
                         ({"state": 50, "ranji": 20}, "India", "A good state cricketer"), ({"state": 70, "ipl": 1}, "India", "An IPL cricketer"),
                         ({"state": 70, "odis": 2}, "India", "He played for India"), ({"state": 80}, "Pakistan", "A good league cricketer")):
        c.totals, c.nation = {k: {"m": v} for k, v in did.items()}, n
        assert c._called() == want, (did, n, c._called())
    c.totals, c.nation = keep, nation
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
        for j in [ex.submit(f) for f in (effects, repeats, injured, captain, end)]:
            print(j.result())
    print("All checks passed.")


if __name__ == "__main__":
    main()
