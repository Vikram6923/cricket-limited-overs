"""Playing a Test (or a four-day match) as one man of a side: engine/one_player.py for the long game.

He is asked only for his own balls, on strike or with the ball in his hand, each with the question a captain playing
ball by ball gets (engine/test_balls.py). Everything else is the computer's, unless he leads the side in a career:
then the captain's questions come too, but his balls are still only his own. The balls he leaves to the engine are the
ones it would have bowled: nothing here draws random numbers.

`ManDesk` is the Desk's part (engine/test_control.py). The captain's plans and the key moments are the Test's own: time,
the new ball, the draw and the declaration count here, and overs left in an innings do not exist.
"""
from __future__ import annotations

from . import test_captain

PHASE = "all"
START = 12                     # his first balls, in or with the ball: always a key moment
NEW_MAN = 6                    # balls a new batter faces that the man bowling to him plays
CLOSE = 6                      # runs from a fifty or a hundred that make it one
LAST = 8                       # overs left in the match
CHASE = 15                     # runs still needed
NEW_BALL = 15                  # overs a ball is new for the plan
DECLARE_SOON = 0.02            # the computer's captain declares at least this often an over: quick runs are wanted
UNTIL = ("over", "wicket", "key", "big", "session", "day", "innings")      # how far he may play on


def bat_plan(m, inn) -> dict:
    """What the captain wants of the batter on strike: {"id", "text", "bars": (low, high)}."""
    c, w, n = m.clock, inn.wkts, len(inn.overs)
    if inn.target is not None:
        need, left = inn.target - inn.runs, max(c.left, 1)
        if need <= 20:
            return {"id": "home", "text": f"{need} to win. Just be there at the end.", "bars": (2, 5)}
        if inn.mode == "save":
            return {"id": "save", "text": f"We are playing for the draw. {left} overs to bat out.", "bars": (1, 3)}
        if need / left > 4:
            return {"id": "chase", "text": f"{need} to win in {left} overs. We go for it.", "bars": (6, 8)}
        return {"id": "steady", "text": f"{need} to win and {left} overs to get them. No hurry.", "bars": (3, 5)}
    if inn.number < 4 and m.declare_on and \
            test_captain.declare_prob(inn.number, inn.runs, inn.lead(), w, c.left, False) >= DECLARE_SOON:
        return {"id": "declare", "text": "We declare soon. Quick runs now.", "bars": (6, 9)}
    if c.left_today <= 5:
        return {"id": "stumps", "text": f"{c.left_today} overs to stumps. Be there tomorrow.", "bars": (1, 4)}
    if n - inn.ball_start < NEW_BALL:
        return {"id": "new", "text": "The ball is new. Leave what you can.", "bars": (2, 5)}
    if w >= 4 and inn.runs < 40 * w:
        return {"id": "rebuild", "text": f"{w} down for {inn.runs}. Build a stand, take all day.", "bars": (2, 5)}
    return {"id": "long", "text": "Bat long. Wait for the bad ball and put it away.", "bars": (3, 5)}


def bowl_plan(m, inn, bowler) -> dict:
    """What the captain wants of the man with the ball."""
    n = len(inn.overs)
    if inn.target is not None and inn.mode == "save":
        return {"id": "wicket", "text": f"They only want the draw. {10 - inn.wkts} wickets in {max(m.clock.left, 1)} overs.", "bars": (6, 9)}
    if inn.target is not None and inn.target - inn.runs <= 60:
        return {"id": "tight", "text": f"Only {inn.target - inn.runs} to defend. Give them nothing.", "bars": (3, 5)}
    if inn.wkts >= 8:
        return {"id": "tail", "text": "The tail is in. Finish it.", "bars": (6, 8)}
    if n - inn.ball_start < NEW_BALL:
        return {"id": "new", "text": "The ball is new. Make them play.", "bars": (5, 7)}
    if inn.pship["runs"] >= 70:
        return {"id": "wicket", "text": f"They have put on {inn.pship['runs']}. Break this stand.", "bars": (6, 8)}
    return {"id": "tight", "text": "Be patient. The same spot, ball after ball.", "bars": (3, 5)}


PLANS = (bat_plan, bowl_plan)


def key_moment(desk, man, inn, big: bool = False) -> bool:
    """Is the coming ball, his own, one of his key moments? big: only the ones that decide something."""
    m, k = desk.m, 2 if big else 1
    if m.clock.left <= LAST // k or (inn.target is not None and inn.target - inn.runs <= CHASE // k):
        ch = desk.chances(inn, m.clock.left)
        if ch is None or max(ch) < 0.95:         # a match already decided has none
            return True
    if inn.bat.name == man.team:
        c = inn.striker
        near = CLOSE if not big else 4
        return c.balls < START // k or (c.runs >= 40 and 0 < -c.runs % 50 <= near) \
            or (not big and inn.non_striker.balls < NEW_MAN)
    f = next((f for p, f in inn.figs.items() if p.id == man.player), None)
    return not f or f.balls < START // k or f.wkts == 4 or any(p.id == man.player and s >= 2 for p, s in inn.streak.items()) \
        or (not big and inn.striker.balls < NEW_MAN)


class ManDesk:
    """The Desk's part: whose ball it is, and how far he plays on."""

    def man(self, team):
        """The controller of one man of this side; None: a captain's, or the computer's side."""
        ctl = self.control.get(team.name)
        return ctl if ctl is not None and not ctl.captains else None

    def man_asked(self, man, team, inn, bowler) -> bool:
        """Is the coming ball his, and one he stops at?"""
        if not man.his_ball(self.m, inn, bowler, PLANS) or not self.manual(team, "ball", inn):
            return False
        pc, c = self.man_pace.get(team.name), self.m.clock
        if not pc:
            return True
        u = pc["until"]
        if u in ("key", "big"):
            return key_moment(self, man, inn, u == "big")
        now = {"over": (inn.number, len(inn.overs)), "wicket": (inn.number, inn.wkts), "innings": inn.number,
               "session": (c.day, c.session), "day": c.day}[u]
        return now != pc["at"]

    def set_man_pace(self, team, inn, until) -> None:
        c = self.m.clock
        self.man_pace[team.name] = None if until not in UNTIL else {"until": until, "at": {
            "over": (inn.number, len(inn.overs)), "wicket": (inn.number, inn.wkts), "innings": inn.number,
            "session": (c.day, c.session), "day": c.day}.get(until)}

    def man_question(self, man, team, inn, bowler, q: dict) -> dict:
        """The ball's question as he gets it: with who he is and the captain's plan; to declare is the captain's."""
        q.update(man.extra(self.m, inn, bowler), can_change=False)
        if not self.manual(team, "declare", inn):
            q.update(can_declare=False, advice=None)
        return q
