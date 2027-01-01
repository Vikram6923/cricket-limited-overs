"""A Test played ball by ball by the person (engine/test_balls.py).

    python tests/test_test_balls.py          (no pytest needed; also works under pytest)

Going down to the balls and leaving each to the computer plays the same Test; what is foretold for a shot is the ball
the engine then books; a shot and a ball bowled by hand are booked as such and keep the laws; "over", "wicket" and
"overs" play on as far as they say; a declaration, after any ball, ends the innings there; a change of bowler
bowls the over; two people never get ball questions."""
from __future__ import annotations

import random
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
sys.path.insert(0, str(Path(__file__).resolve().parent))

from engine.control import Controller  # noqa: E402
from engine.situation import shot_of  # noqa: E402
from test_ready import a_shot, known  # noqa: E402
from test_test_control import play, strip  # noqa: E402
from test_test_engine import check_card  # noqa: E402

OVERS_IN = 40                                             # overs of an innings played ball by ball in these tests


class Player(Controller):
    """Goes down to the balls at once in every innings, for its first OVERS_IN overs; `ball(q)` answers each ball."""

    def __init__(self, team, kinds=("ball",), ball=None, overs=OVERS_IN, ready=False):
        super().__init__(team, set(kinds))
        self.ready_balls, self.ball, self.overs = ready, ball, overs
        self.asked, self.log = [], []

    def decide(self, q):
        self.log += q.get("since") or []
        self.asked.append(q)
        if q["kind"] != "ball":
            return None
        if q.get("unit") == "over":
            assert q["can_play"]
            return {"until": "balls" if q["over"] <= self.overs else "innings"}
        assert q["by_ball"] and q["state"]["format"] == "test" and len(q["field"]) == 10
        if q["over"] > self.overs:
            return {"until": "innings"}
        return self.ball(q) if self.ball else None


def by_ball(p):
    return [q for q in p.asked if q["kind"] == "ball" and q.get("by_ball")]


def test_left_to_the_computer_it_is_the_same_test():
    for seed in (1, 2):
        plain = play(seed)
        for name in ("India", "Australia"):
            p = Player(name)
            assert strip(play(seed, {name: p})) == plain, (seed, name)
            q = by_ball(p)
            assert len(q) > 300 and {"bat", "bowl"} == {x["side"] for x in q}
            ats = [(x["state"]["innings"], x["over"], x["ball"], x["delivery_n"]) for x in q]
            assert len(set(ats)) == len(ats), "a ball was asked twice"


def test_intervals_follow_the_clock():
    from unittest.mock import patch

    p = Player("India")
    weather = {1: {"start": 8, "overs": 1, "why": "bad light and a slow over rate"},
               3: {"start": 0, "overs": 9, "why": "no play, rain"}}
    with patch("engine.test_conditions.draw_weather", return_value=weather):
        play(1, {"India": p}, days=5, day_overs=9, use_weather=True)
    states = [q["state"] for q in by_ball(p)]
    cues = {s["pitch_balls"]: s["interval"] for s in states if "interval" in s}
    assert cues[18]["kind"] == "lunch" and cues[36]["kind"] == "tea"
    assert cues[48] == {"kind": "light", "day": 1, "detail": "Bad light and a slow over rate · 1 over lost"}
    assert cues[102]["kind"] == "washout" and cues[102]["day"] == 3
    assert all(s["shower_at"] is None for s in states)
    assert all("cloud_build" not in s for s in states)
    assert [s["pitch_balls"] for s in states if s.get("fading_light")] == [
        s["pitch_balls"] for s in states if 30 <= s["pitch_balls"] < 48]
    assert not {19, 37, 49, 103}.intersection(cues)
    p = Player("India")
    play(1, {"India": p}, days=3, day_overs=9, use_weather=False)
    assert any(s["state"].get("interval", {}).get("kind") == "stumps" for s in by_ball(p))


def test_what_is_foretold_is_booked():
    n, kinds, want = 0, set(), {"bowled", "caught_fielder", "w", "nb"}
    for seed in range(8):
        if seed >= 3 and want <= kinds:        # more Tests only until every kind of ball has been met
            break
        r, told = random.Random(seed), {}

        def ball(q):
            if q["side"] != "bat":
                assert "ready" not in q
                return None
            s = a_shot(r)
            told[(q["state"]["innings"], q["delivery_n"])] = known(q["ready"], shot_of(s))
            return {"shot": s}
        p = Player("India", ball=ball, ready=True)
        check_card(play(seed, {"India": p}))
        for b in p.log:
            t = told.get((b["innings"], b["n"]))
            if t is None:
                continue
            real = {k: v for k, v in b.items() if k not in ("bars", "shot")}
            assert t == real, (seed, b["shot"], {k: (t.get(k), real[k]) for k in real if t.get(k) != real[k]})
            assert b["shot"]
            n += 1
            kinds |= {b["wicket"], b["extra"]}
    assert n > 450 and want <= kinds, (n, kinds)


def test_bowled_by_hand():
    r = random.Random(3)

    def ball(q):
        if q["side"] != "bowl":
            return None
        b = q["bowler"]
        assert b["control"] and b["p_wide"] >= 0 and b["type"] in ("pace", "spin", None)
        return {"ball": {"kind": "stock", "y": r.uniform(2, 10), "line": r.uniform(-.3, .5), "speed": 85 if
                         b["type"] == "spin" else 135, "q": 0.0, "nb": False, "spin": b["type"] == "spin"}}
    p = Player("Australia", ball=ball)
    check_card(play(5, {"Australia": p}))
    mine = [b for b in p.log if b["bowled"]]
    assert len(mine) > 200 and any(b["wicket"] for b in mine) and all(b["bowled"]["kind"] == "stock" for b in mine)


def test_playing_on():
    def sim(until):
        def ball(q):
            return {"until": until}
        p = Player("India", ball=ball)
        card = play(4, {"India": p})
        assert strip(card) == play(4)
        return by_ball(p), p
    q, _ = sim("over")
    assert all(x["ball"] == 1 for x in q) and len({(x["state"]["innings"], x["over"]) for x in q}) == len(q) > 60
    q, _ = sim("wicket")
    for a, b in zip(q, q[1:]):
        same = a["state"]["innings"] == b["state"]["innings"] and a["side"] == b["side"]
        assert not same or b["state"]["wkts"] > a["state"]["wkts"]
    assert any(x["ball"] > 1 for x in q)                              # it stops at once, not at the end of the over
    q, p = sim("overs")                                              # back to the bars, over by over, and down again
    over = [x for x in p.asked if x.get("unit") == "over"]
    assert len(over) > 60 and all(x["ball"] == 1 for x in q)


def test_declared_after_any_ball():
    for at, seed in ((1, 2), (4, 2), (2, 5), (6, 7)):
        def ball(q):
            assert q["can_declare"] == (q["side"] == "bat" and q["state"]["innings"] < 4)
            if q["side"] == "bat" and q["over"] == 12 and q["ball"] == at:
                assert not q["can_declare"] or q["advice"]
                return {"declare": True}
            return None
        p = Player("India", ball=ball)
        card = play(seed, {"India": p})
        check_card(card)
        mine = [i for i in card["innings"] if i["team"] == "India" and i.get("declared")]
        assert mine and all(i["balls"] == 66 + at - 1 and i["ended"] == "declared" for i in mine), (at, mine)
        assert sum(e["kind"] == "declaration" for e in card["events"]) == len(
            [i for i in card["innings"] if i.get("declared")])
        shown = [(b["innings"], b["n"]) for b in p.log]
        assert len(shown) == len(set(shown)), "a ball was shown twice"
        assert [d for d in card["captaincy"]["India"] if d["kind"] == "declare" and d["you"] == "declare"]


def test_declared_after_a_wide():
    done = []

    def ball(q):
        if q["side"] == "bat" and q["can_declare"] and q["ball"] == 1 and q["this_over"] and not done:
            done.append(q["over"])
            return {"declare": True}
        return None
    for seed in range(12):
        p = Player("India", ball=ball)
        card = play(seed, {"India": p})
        check_card(card)
        if done:
            assert any(i.get("declared") and i["balls"] == 6 * (done[0] - 1) for i in card["innings"])
            return
    raise AssertionError("no over began with a wide or a no-ball")


def test_change_of_bowler():
    want, seen = {}, []

    class Captain(Player):
        def decide(self, q):
            if q["kind"] == "bowler":
                self.asked.append(q)
                o = [x["id"] for x in q["options"] if x["id"] != q["default"]]
                want["id"] = o[0]
                return {"bowler": o[0]}
            return super().decide(q)

    def ball(q):
        if q["side"] == "bowl" and q["ball"] == 1 and q["can_change"]:
            if want.get("id"):
                assert q["bowler"]["id"] == want.pop("id")
                seen.append(q["over"])
                return None
            return {"change": True} if q["over"] == 7 else None
        return None
    check_card(play(3, {"India": Captain("India", ("ball", "bowler"), ball)}))
    assert 7 in seen


def test_two_people_stay_over_by_over():
    asked = []

    class Over(Controller):
        def decide(self, q):
            asked.append(q)
            assert q["kind"] != "ball" or (q["unit"] == "over" and not q["can_play"])
            return {"until": "balls" if q["over"] < 5 else "innings"} if q["kind"] == "ball" else None
    a, b = Over("India", {"ball"}), Over("Australia", {"ball"})
    assert strip(play(1, {"India": a, "Australia": b})) == play(1) and asked


if __name__ == "__main__":
    for k, f in list(globals().items()):
        if k.startswith("test_") and callable(f):
            f()
            print("ok  ", k)
