"""Playing as one player (docs/player_career_plan.md): the person is one man of a side, not its captain.

The computer captains his side (toss, XI, order, bowlers) and plays every ball that is not his. The match asks him
only when he is on strike or has the ball in his hand (`his_ball`, asked by Match.ball_turn), with the same question
a captain gets for a ball, so the 3D view and the bars work unchanged. The balls in between are played as they would
be anyway, and the balls he skips are played by the engine at his own rating: skipping is neither help nor harm.

How much he plays (the answer's "until"): every ball of his ("ball"), his key moments ("key"), or only when it
matters ("big"). For one man the key moments are his own, not the innings' (Match.key_moment): the start of his
innings or spell, a wicket just fallen, a milestone near, a hat-trick, the last overs.

With every ball of his goes the captain's plan for him (`plan`): one sentence with its reason, from the state of the
match, and the approach (bars) it means. It is advice: nothing holds him to it. What he was told and what he then
did is kept (`told`), for a career's captain to judge him on.

`OneMan` is the behaviour; `OnePlayer` waits for a person in the browser. Neither draws random numbers.
"""
from __future__ import annotations

from .control import Controller, WaitingController

UNTIL = ("ball", "key", "big")
START = {"t20": 6, "odi": 12}            # his first balls, in or with the ball: always a key moment
CLOSE = 6                                # runs from a fifty or a hundred that make it one
LAST = {"t20": 3, "odi": 5}              # the innings' last overs


def _overs(n: float) -> int:
    return max(1, round(n))


def bat_plan(match, inn) -> dict:
    """What the captain wants of the batter on strike now: {"id", "text", "bars": (low, high)}. The overs are the
    innings' own, so a rain-shortened or a one-day innings reads the same way."""
    total, done = inn.max_overs * 6, inn.legal
    left, w, part = total - done, inn.wkts, done / max(1, total)
    if inn.target is not None:
        need = inn.target - inn.runs
        rate = 6 * need / max(1, left)
        par = 6 * match.sit.par_runs(done + inn.offset(), w) * inn.par_k() / max(1, left)
        if need <= 12 or rate <= 0.6 * par:
            return {"id": "home", "text": f"{need} needed from {left} balls. Just be there at the end.", "bars": (2, 5)}
        if rate > 1.25 * par:
            return {"id": "chase", "text": f"{rate:.1f} an over needed. We have to take risks.", "bars": (6, 9)}
        if w >= 3 and part < 0.4:
            return {"id": "rebuild", "text": f"{w} down already and {need} to get. Build a stand first.", "bars": (2, 5)}
        return {"id": "tick", "text": f"{need} needed from {left} balls. Keep up with the rate, no more.", "bars": (4, 6)}
    if left <= total * 0.2:
        return {"id": "finish", "text": f"{left} balls left. Go for your shots.", "bars": (6, 9)}
    if w >= 3 and part < 0.4 or w >= 6:
        till = _overs(inn.max_overs * (0.6 if part < 0.4 else 0.85))
        return {"id": "rebuild", "text": f"{w} down. Bat through to over {till}, then go.", "bars": (2, 5)}
    if part < 0.3:
        return {"id": "start", "text": "The field is up. Use it, but pick the ball.", "bars": (4, 7)}
    return {"id": "tick", "text": "Keep it moving: ones and twos, and put the bad ball away.", "bars": (4, 6)}


def bowl_plan(match, inn, bowler) -> dict:
    """What the captain wants of the man with the ball."""
    total, done = inn.max_overs * 6, inn.legal
    left, part = total - done, done / max(1, total)
    if inn.target is not None:
        need = inn.target - inn.runs
        rate = 6 * need / max(1, left)
        par = 6 * match.sit.par_runs(done + inn.offset(), inn.wkts) * inn.par_k() / max(1, left)
        if rate > 1.2 * par:
            return {"id": "tight", "text": f"They need {rate:.1f} an over. Nothing easy.", "bars": (2, 5)}
        if rate < 0.8 * par:
            return {"id": "wicket", "text": f"Only {need} to get. We need wickets.", "bars": (6, 9)}
    if left <= total * 0.2:
        return {"id": "tight", "text": f"{left} balls left. Keep them off the boundary.", "bars": (2, 5)}
    if inn.pship["runs"] >= 45:
        return {"id": "wicket", "text": f"They have put on {inn.pship['runs']}. Break this stand.", "bars": (6, 9)}
    if part < 0.3:
        return {"id": "new", "text": "New ball. Make them play, look for the edge.", "bars": (5, 7)}
    return {"id": "tight", "text": "Keep it tight and let the pressure build.", "bars": (3, 5)}


class OneMan(Controller):
    """One man of `team`. player: his id. sure: he is in the XI whatever the selection says (a single match chosen to
    play as him; in a career he has to be picked)."""
    captains = False
    name: str | None = None                  # a created player's name (the ratings do not know him)

    def __init__(self, team: str, player: str, manual: set | None = None, sure: bool = True, **kw):
        super().__init__(team, {"ball"} if manual is None else manual, **kw)
        self.player, self.sure = player, sure
        self.told: list[dict] = []           # {"match", "innings", "side", "id", "bars", "n", "runs", "wkts", ...}
        self._xi = None

    # ---------------------------------------------------------------- his place in the side
    def manual(self, kind: str, match_key=None, innings: int | None = None) -> bool:
        if kind == "xi":                     # answered at once (post): nobody is asked
            return self.sure
        return super().manual(kind, match_key, innings)

    def with_him(self, q: dict) -> dict | None:
        """The XI answer that has him in it: for the man of his own role lowest in the order, or the last man who is
        not the keeper. None (the computer's XI) when he is in it already or is not in the squad at all."""
        d, by = q["default"], {p["id"]: p for p in q["options"]}
        me, xi = by.get(self.player), list(d["xi"])
        if me is None or self.player in xi:
            return None
        full = q.get("max_overseas") is not None and me.get("overseas") and \
            sum(bool(by[i].get("overseas")) for i in xi) >= q["max_overseas"]
        can = [i for i in xi if (i != d["keeper"] or me["role"] == "WK") and (not full or by[i].get("overseas"))]
        if not can:
            return None
        out = ([i for i in can if by[i]["role"] == me["role"]] or can)[-1]
        subs = [out if i == self.player else i for i in d.get("subs") or []]
        return {"xi": [self.player if i == out else i for i in xi],
                "keeper": self.player if out == d["keeper"] else d["keeper"], "subs": subs}

    def post(self, question: dict) -> None:
        if question.get("kind") == "xi":
            self._xi = (self.with_him(question),)
            return
        super().post(question)

    def wait(self):
        if self._xi is not None:
            (ans,), self._xi = self._xi, None
            return ans
        return super().wait()

    # ---------------------------------------------------------------- his balls
    def shown(self, balls: list) -> list:
        """Of the balls since his last question, those worth showing him: his own last few, and the end of the rest
        (his last ball can be an innings ago: he was out, and is asked again when he bowls)."""
        keep = set([i for i, b in enumerate(balls) if b["batter_id"] == self.player][-3:]) | set(range(max(0, len(balls) - 12), len(balls)))
        return [b for i, b in enumerate(balls) if i in keep]

    def his_ball(self, match, inn, bowler, plans: tuple | None = None) -> bool:
        """Is the coming ball his: on strike, or bowling it? Called before every ball, asked or not, so that what the
        captain told him is known for the balls he skipped too. plans: the captain's (batting, bowling) plans of
        another game (engine/test_one_player.py)."""
        batting = inn.bat.name == self.team
        if (inn.striker.p.id if batting else bowler.id) != self.player:
            return False
        on_bat, on_bowl = plans or (bat_plan, bowl_plan)
        p = on_bat(match, inn) if batting else on_bowl(match, inn, bowler)
        c, f = (inn.striker, None) if batting else (None, inn.fig(bowler))
        now = {"match": match.key, "innings": inn.number, "side": "bat" if batting else "bowl", "id": p["id"],
               "text": p["text"], "bars": list(p["bars"]), "n": len(inn.ball_log),
               "balls": c.balls if batting else f.balls, "runs": c.runs if batting else f.runs,
               "wkts": inn.wkts if batting else f.wkts}
        last = self.told[-1] if self.told else None
        if not last or any(last[k] != now[k] for k in ("match", "innings", "side", "id")):
            self.told.append(now)
        self.now = now
        return True

    def key_moment(self, match, inn, big: bool = False) -> bool:
        """His key moments; big: only the ones that decide something."""
        if inn.super_over:
            return True
        n = max(1, START.get(match.fmt, 6) // (2 if big else 1))
        last = max(1, LAST.get(match.fmt, 3) - (1 if big else 0))
        ending = inn.legal >= 6 * (inn.max_overs - last)
        if ending and big and inn.target is not None:      # a chase already won or lost decides nothing
            ending = 0.05 < match.wp_batting(inn) < 0.95
        if ending:
            return True
        if inn.bat.name == self.team:
            c = inn.striker
            near = CLOSE if not big else 4
            return c.balls < n or any(m - near <= c.runs < m for m in (50, 100, 150, 200)) \
                or (not big and match.after_wicket(inn))
        f = next((f for p, f in inn.figs.items() if p.id == self.player), None)
        got = f.wkts if f else 0
        return not f or f.balls < n or got == 4 or any(p.id == self.player and s >= 2 for p, s in inn.streak.items()) \
            or (not big and inn.striker.balls < 6)

    def extra(self, match, inn, bowler) -> dict:
        """What his question carries besides the ball: who he is, and the captain's plan."""
        n = self.now
        first = n["balls"] == 0
        return {"you": {"id": self.player, "first": first, "plan": {k: n[k] for k in ("id", "text", "bars")}}}

    def result(self, card: dict) -> dict:
        return {"mine": his_match(card, self.player)}


def his_match(card: dict, pid: str) -> dict:
    """What one man did in a finished match: {"bat": [...], "bowl": [...], "catches"}; super overs are not counted."""
    bat, bowl, catches = [], [], 0
    for no, inn in enumerate(card["innings"], 1):
        for b in inn["batting"]:
            h = b["how_out"] or {}
            catches += h.get("fielder_id") == pid and h.get("kind") not in ("run_out", "stumped")
            if b["id"] == pid and b["batted"]:
                bat.append({"innings": no, **{k: b[k] for k in ("runs", "balls", "fours", "sixes", "out", "dismissal")}})
        for w in inn["bowling"]:
            if w["id"] == pid:
                bowl.append({"innings": no, **{k: w[k] for k in ("overs", "balls", "runs", "wickets", "maidens")}})
    return {"bat": bat, "bowl": bowl, "catches": catches}


class OnePlayer(OneMan, WaitingController):
    """A person in the browser playing as one man (server/runs.py)."""
