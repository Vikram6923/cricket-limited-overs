"""Manual captaincy (engine/control.py): random answers to every question keep the laws; skips and auto work."""
from __future__ import annotations

import json
import random
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from engine import simulate_match  # noqa: E402
from engine.control import Controller  # noqa: E402
from engine.tournament import play_tournament  # noqa: E402
from test_engine import check_card  # noqa: E402


def test_impact_player_keeps_your_order_and_the_overseas_limit():
    """At the break the computer's Impact Player joins the order the person picked (engine/match.py join_order), and an
    overseas one comes in only while the side is short of its overseas limit (engine/impact.py sub_allowed)."""
    class Backwards(Controller):
        """Picks the computer's eleven in the opposite order, and says yes to its Impact Player at the break."""
        def decide(self, q):
            if q["kind"] == "xi":
                self.order = q["default"]["xi"][::-1]
                return {**q["default"], "xi": self.order}
            return None

    a, b = ipl_teams("2025")
    subbed = 0
    for seed in range(12):
        me = Backwards(b["name"])
        c = simulate_match(a, b, fmt="t20", comp="ipl", year=2025, seed=seed, toss="b", decision="bowl",
                           control={b["name"]: me})
        sub = (c.get("impact_player") or {}).get(b["name"])
        if sub and sub["when"] == "innings break":
            subbed += 1
            chase = [x["id"] for x in sorted(c["innings"][1]["batting"], key=lambda x: x["position"])]
            kept = [p for p in me.order if p != sub["out_id"]]
            assert set(chase[:2]) == set(kept[:2]) or sub["in_id"] in chase[:2], (seed, sub, chase, me.order)
            assert [p["id"] for p in c["xi"][b["name"]] if p["id"] != sub["in_id"]] == kept, (seed, sub)
    assert subbed >= 6, subbed
    teams, seen = ipl_teams("2025", 10), 0
    for seed in range(60):
        x, y = random.Random(seed).sample(teams, 2)
        c = simulate_match(x, y, fmt="t20", comp="ipl", year=2025, seed=seed)
        for t in (x, y):
            sub = c["impact_player"].get(t["name"])
            if sub and sub["in_id"] in t["overseas"]:
                xi = {p["id"] for p in c["xi"][t["name"]]} - {sub["in_id"]} | {sub["out_id"]}
                assert len(xi & set(t["overseas"])) < t["max_overseas"], (seed, t["name"], sub)
                seen += 1
    assert seen, "no overseas Impact Player came in at all"


def ipl_teams(season: str = "2024", n: int = 2) -> list[dict]:
    s = json.loads((ROOT / "data" / "league_seasons.json").read_text(encoding="utf-8"))["ipl"]
    teams = next(x for x in s["seasons"] if x["season"] == season)["teams"][:n]
    return [{"name": t["name"], "squad": t["players"], "overseas": t["overseas"], "max_overseas": t["max_overseas"]}
            for t in teams]


class RandomCaptain(Controller):
    """Answers every question at random (valid or not), and logs the kinds asked."""

    def __init__(self, team, seed):
        super().__init__(team)
        self.rng, self.asked = random.Random(seed), []

    def decide(self, q):
        self.asked.append(q["kind"])
        assert "state" in q and "default" in q or q["kind"] == "result"
        if q["kind"] == "result":               # the full scorecard of the match just played waits with the result
            assert self.last_card["result"]["text"] == q["result"] and self.last_card["innings"]
        r = self.rng
        k = q["kind"]
        if k == "toss":
            return r.choice(q["options"])
        if k == "xi":
            opts = list(q["options"])
            r.shuffle(opts)
            xi, os_ = [], 0
            for p in opts:
                if len(xi) < 11 and (q["max_overseas"] is None or not p["overseas"] or os_ < q["max_overseas"]):
                    xi.append(p["id"])
                    os_ += p["overseas"]
            rest = [p["id"] for p in opts if p["id"] not in xi]
            return {"xi": xi, "keeper": r.choice(xi), "subs": rest[:q["n_subs"]]}
        imp = q.get("impact")
        sub = None
        if imp and imp["ins"] and imp["outs"] and r.random() < 0.3:
            sub = {"out": r.choice(imp["outs"])["id"], "in": r.choice(imp["ins"])["id"]}
        if k == "bowler":
            return {"bowler": r.choice(q["options"])["id"], "impact": sub}
        if k == "batter":
            return {"batter": r.choice(q["options"])["id"], "impact": sub}
        if k == "impact":
            return sub or {}
        return None


def test_random_captains_keep_the_laws():
    a, b = ipl_teams()
    kinds = set()
    for seed in range(60):
        ctl = {a["name"]: RandomCaptain(a["name"], seed), b["name"]: RandomCaptain(b["name"], seed + 1000)}
        c = simulate_match(a, b, fmt="t20", comp="ipl", year=2024, seed=seed, control=ctl)
        check_card(c)
        for t, xi in c["xi"].items():
            assert len(xi) == 11 and len({p["id"] for p in xi}) == 11
        for x in ctl.values():
            kinds |= set(x.asked)
    assert {"toss", "xi", "bowler", "batter", "result"} <= kinds, kinds


def test_computer_answers_match_auto_play():
    """A controller that always takes the computer's choice plays like no controller (bar Impact timing)."""
    a, b = ipl_teams("2022")                    # no Impact Player: identical
    for seed in range(20):
        ctl = {a["name"]: Controller(a["name"])}
        c1 = simulate_match(a, b, fmt="t20", comp="ipl", year=2022, seed=seed, control=ctl)
        c2 = simulate_match(a, b, fmt="t20", comp="ipl", year=2022, seed=seed)
        assert [i["runs"] for i in c1["innings"]] == [i["runs"] for i in c2["innings"]]


def test_skip_and_auto():
    a, b = ipl_teams()

    class Skipper(Controller):
        def decide(self, q):
            self.n = getattr(self, "n", 0) + 1
            if q["kind"] == "bowler":
                self.skip = {"scope": "match", "match": q["match_key"], "innings": q["innings"]}
            return None
    s = Skipper(a["name"], {"bowler", "batter", "result"})
    simulate_match(a, b, fmt="t20", comp="ipl", year=2024, seed=3, control={a["name"]: s}, toss="a", decision="bowl")
    assert s.n == 2                              # the first bowler question, the rest skipped, then the result


def test_a_pause_shows_the_whole_over():
    """Three balls played one by one and the rest of the over simmed: the next pause still shows all of it."""
    a, b = ipl_teams()

    class Sims(Controller):
        checked = 0

        def decide(self, q):
            if q["kind"] == "ball":
                return {"until": "over"} if q["ball"] == 4 else {}
            if q["kind"] == "bowler" and q["over"] > 1:
                legal = [x for x in q["state"]["over_balls"] if "wd" not in x and "nb" not in x]
                assert len(legal) == 6, q["state"]["over_balls"]
                self.checked += 1
            return None
    me = Sims(a["name"], {"bowler", "ball"})
    simulate_match(a, b, fmt="t20", comp="ipl", year=2024, seed=3, control={a["name"]: me}, toss="a", decision="bowl")
    assert me.checked >= 12, me.checked


def test_key_moments_pause():
    """Pause "key" (a Key-moments match): the person is asked on exactly the first over, the 6 balls after each
    wicket and the last 3 overs of each innings, and picks bowlers only for overs that start in a key moment."""
    from engine.match import KEY_AFTER_WICKET, KEY_FIRST_OVERS, KEY_LAST_OVERS
    a, b = ipl_teams()

    class KeyCaptain(Controller):
        def __init__(self, team):
            super().__init__(team, {"ball", "bowler"})
            self.balls, self.bowlers = [], []

        def decide(self, q):
            if q["kind"] == "ball":
                self.balls.append((q["state"]["innings"], 6 * (q["over"] - 1) + q["ball"] - 1))
                return {q["side"]: {}, "until": "key"}
            if q["kind"] == "bowler":
                self.bowlers.append((q["state"]["innings"], 6 * (q["over"] - 1)))
            return None

    def key(inn, n):                              # the rule, from the finished card
        wk = [6 * int(f["over"].split(".")[0]) + int(f["over"].split(".")[1]) for f in inn["fall_of_wickets"]]
        wk = [w for w in wk if w <= n]
        return (n < 6 * KEY_FIRST_OVERS or n >= 6 * (inn["max_overs"] - KEY_LAST_OVERS)
                or bool(wk and n - wk[-1] < KEY_AFTER_WICKET))

    played = total = 0
    for seed in range(12):
        k = KeyCaptain(a["name"])
        c = simulate_match(a, b, fmt="t20", comp="ipl", year=2024, seed=seed, control={a["name"]: k},
                           toss="a", decision="bat" if seed % 2 else "bowl")
        check_card(c)
        for inn in c["innings"][:2]:
            last = str((inn["overs_log"][-1]["balls"] or [""])[-1])
            extra = "wd" in last or "nb" in last     # ended on a wide or no-ball: that ball was asked about too
            want = {n for n in range(inn["balls"] + extra) if key(inn, n)}
            got = {n for i, n in k.balls if i == inn["number"]}
            assert got == want, (seed, inn["number"], sorted(got ^ want))
            assert all(key(inn, n) for i, n in k.bowlers if i == inn["number"]), (seed, k.bowlers)
            played, total = played + len(got), total + inn["balls"]
    assert 0.3 < played / total < 0.75, (played, total)   # about half the balls are the person's


def test_tournament_with_a_captain():
    teams = ipl_teams(n=4)
    ctl = RandomCaptain(teams[0]["name"], 5)
    res = play_tournament(teams, fmt="t20", comp="ipl", year=2024, rounds=1, knockout="final", seed=2,
                          control={teams[0]["name"]: ctl})
    assert ctl.asked.count("result") == sum(1 for c in res["matches"] if teams[0]["name"] in c["teams"])


def test_series_with_a_captain():
    """Other modes: a series between a fixed XI (exactly 11 players) and a historical squad."""
    from engine.history import historical_team
    from engine.tournament import play_series
    preset = json.loads((ROOT / "data" / "teams_default.json").read_text(encoding="utf-8"))[0]
    xi = {"name": preset["name"], "players": [x["id"] for x in preset["players"]][:11]}
    hist = historical_team("t20", "Australia", 2007, 2012)
    for side in (xi["name"], hist["name"]):
        ctl = RandomCaptain(side, 9)
        res = play_series(xi, hist, n=3, fmt="t20", comp="t20i_full", year=2024, seed=4, control={side: ctl})
        for c in res["matches"]:
            check_card(c)
        assert ctl.asked.count("result") == 3 and "bowler" in ctl.asked


def test_captaincy_report_and_levels():
    """Every call the person makes is logged and valued; weaker computer captains keep the laws."""
    from engine.judge import season_report
    a, b = ipl_teams()
    cards, kinds = [], set()
    for seed in range(12):
        ctl = {a["name"]: RandomCaptain(a["name"], seed)}
        c = simulate_match(a, b, fmt="t20", comp="ipl", year=2024, seed=seed, control=ctl,
                           skill={b["name"]: ["average", "easy"][seed % 2]})
        check_card(c)
        log = c["captaincy"][a["name"]]
        kinds |= {d["kind"] for d in log}
        subbed = {d["when"] for d in log if d["kind"] == "impact" and d["you"] != "wait"}   # the bowler then has no value
        assert all(d["delta"] is not None for d in log
                   if d["kind"] in ("bowler", "xi") and not d["changed"] and d["when"] not in subbed)
        cards.append(c)
    assert {"toss", "xi", "bowler", "batter", "impact"} <= kinds, kinds
    r = season_report(cards, a["name"])
    assert r["matches"] == 12 and r["kinds"]["bowler"]["calls"] > 50
    for seed in range(30):                       # both sides loose, no person
        check_card(simulate_match(a, b, fmt="t20", comp="ipl", year=2024, seed=seed,
                                  skill={a["name"]: "easy", b["name"]: "easy"}))
    c1 = simulate_match(a, b, fmt="t20", comp="ipl", year=2024, seed=5, skill={a["name"]: "expert"})
    c2 = simulate_match(a, b, fmt="t20", comp="ipl", year=2024, seed=5)
    assert c1["innings"][0]["runs"] == c2["innings"][0]["runs"]


def test_seen_balls_kept_with_the_delivery():
    """What the page reports it showed of a ball (webui/captain.js: seen) lands on that delivery in the card, checked
    against the batter, clamped, and a 3D ball is never replaced by a highlight. Results are unchanged."""
    a, b = ipl_teams()

    class Watcher(Controller):
        def decide(self, q):
            if q["kind"] != "ball":
                return None
            seen = []
            for e in q.get("since") or []:
                seen.append({"inn": e["innings"], "n": e["n"], "bat": e["batter_id"], "src": "3d", "ang": 400,
                             "reach": 0.5, "len": 6.25, "line": 0.1, "word": "good"})
                seen.append({"inn": e["innings"], "n": e["n"], "bat": e["batter_id"], "src": "hl", "ang": 10})
                seen.append({"inn": e["innings"], "n": e["n"], "bat": "someone else", "src": "3d", "ang": -20})
            return {"seen": seen + [None, {"src": "tv"}, {"inn": "x"}]}
    c1 = simulate_match(a, b, fmt="t20", comp="ipl", year=2024, seed=4, control={a["name"]: Watcher(a["name"], {"ball"})})
    c2 = simulate_match(a, b, fmt="t20", comp="ipl", year=2024, seed=4, control={a["name"]: Controller(a["name"], {"ball"})})
    assert [i["runs"] for i in c1["innings"]] == [i["runs"] for i in c2["innings"]]
    kept = [d[5] for i in c1["innings"] for d in i["deliveries"] if len(d) > 5]
    assert len(kept) > 100, len(kept)
    assert all(k == {"src": "3d", "ang": 180.0, "reach": 0.5, "len": 6.25, "line": 0.1, "word": "good"} for k in kept)
    assert not any(len(d) > 5 for i in c2["innings"] for d in i["deliveries"])


def test_seen_kept_on_a_finished_card():
    """The last balls' views reach the server after the match is over (server/runs.py /api/seen): take_seen_card puts
    them on the finished scorecard, checked the same way, and a 3D ball is never replaced by a highlight."""
    from engine.scorebook import take_seen_card
    a, b = ipl_teams()
    card = simulate_match(a, b, fmt="t20", comp="ipl", year=2024, seed=4)
    inn = card["innings"][-1]
    n = len(inn["deliveries"]) - 1
    bat = inn["batting"][inn["deliveries"][n][0]]["id"]
    rec = {"inn": inn["number"], "n": n, "bat": bat, "src": "3d", "spd": 400, "hgt": 0.6, "word": "short"}
    assert take_seen_card(card, [rec, {"inn": inn["number"], "n": n, "bat": "nobody", "src": "3d", "ang": 5}])
    assert inn["deliveries"][n][5] == {"src": "3d", "spd": 175.0, "hgt": 0.6, "word": "short"}
    assert not take_seen_card(card, [{**rec, "src": "hl", "spd": 120}])         # a highlight does not replace it
    assert not take_seen_card(card, [{**rec, "n": n + 5}, "junk", None])
    assert inn["deliveries"][n][5]["spd"] == 175.0


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            fn()
            print("ok ", name)
