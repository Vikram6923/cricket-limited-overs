"""A Test ball by ball for the person who captains a side: each ball batted or bowled, as in limited overs.

A Test is some 2,700 balls, so its bars question comes before an over (engine/test_control.py). From there the person
can go down to the balls (the answer {"until": "balls"}): every ball of the innings then has its own question, the
same one limited overs asks (kind "ball" with no "unit"), so the page's 3D view plays it with no Test code of its own:
the shot a person plays, or the ball bowled, sets the odds of the engine's own delivery. The answers' "until":

- none                       the next ball
- "over", "wicket", "key"    play on to there, then back to the balls
- "overs"                    the rest of the over is played out, then the bars before each over again
- "session", "day", "innings" as from the bars question, which is also where the match comes back to

The balls are the innings' own: with no shot and no ball bowled (bars 5) each is rolled exactly as the computer's.
Offered only when the other side is the computer's (two people in a Test set the bars before an over).
"""
from __future__ import annotations

from . import drs
from .ballmodel import winning_delivery
from .look import look
from .match import Innings, Match
from .situation import SHOT_BARS, Situation, ball_of, shot_of, shot_q
from .test_situation import NORMAL_BARS

PHASE = "all"
LEAVE_BALLS = ("overs", "session", "day", "innings")      # answers that end ball by ball


class HandBalls:
    """What a Test innings needs for a ball played or bowled by hand. The parts that are the same as in limited
    overs are the limited-overs routines themselves; the situation, the bars and the roll are the Test's."""
    free_hit = False                          # Tests have no free hit

    ready_balls = Innings.ready_balls
    danger_end = Innings.danger_end
    ball_record = Innings.ball_record
    spell = Innings.spell

    def hand_ball(self, bowled, bowler, ph, guess=None):
        if not hasattr(self, "seen_len"):
            self.seen_len, self.cells_over = {}, None
        if self.cells_over != len(self.overs):               # a new over
            self.cells_over, self.over_cells = len(self.overs), []
        return Innings.hand_ball(self, bowled, bowler, ph, guess)

    def ball_sit(self, bowler) -> dict:
        """The situation's multipliers for the coming ball, before the two sides' bars."""
        return self.situation(bowler)

    def roll(self, rng, base: dict, bowler, ph: str, sit: dict, shot: dict | None, bowled: dict | None,
             memo: dict | None = None):
        """The coming ball's outcome (Innings.roll, with the Test's bars)."""
        bb, wb = self.m.desk.bars_for(self, bowler) if self.m.desk else (NORMAL_BARS, NORMAL_BARS)
        if shot:
            bb = SHOT_BARS[shot["intent"]]
        if bowled:                            # bowled by hand: the ball is the plan
            wb = NORMAL_BARS
        sit = self.m.sit.with_bars(sit, bb, wb)
        if shot:
            sit = Situation.with_shot(sit, shot_q(shot))
        s = shot or {}
        o = self.m.model.delivery(rng, base, self.striker.p, bowler, PHASE, bowler.bowl_type or "unknown", sit, False,
                                  s.get("contact"), s.get("wide"), s.get("lbw"), s.get("feet"),
                                  self.hand_ball(bowled, bowler, PHASE, s.get("guess")), s.get("intent"),
                                  s.get("q", 0.0), memo)
        return winning_delivery(o, self.target - self.runs) if self.target is not None else o


class BallDesk:
    """The Desk's part (engine/test_control.py): the question before a ball, and how far to play on from it."""

    def ball_mode(self, team, inn) -> bool:
        """Is this side playing the innings ball by ball?"""
        return self.by_ball.get(team.name) == inn.number

    def can_play_balls(self, team, inn) -> bool:
        return self.manual(team, "ball", inn) and all(t is team or t.name not in self.control
                                                      for t in (inn.bat, inn.bowl))

    def set_ball_pace(self, team, inn, until) -> None:
        """How far to play before the next ball question. None: the next ball."""
        if until == "balls":
            if self.can_play_balls(team, inn):
                self.by_ball[team.name] = inn.number
                self.pace.pop(team.name, None)
            until = None
        elif until in LEAVE_BALLS:
            self.by_ball.pop(team.name, None)
            self.set_pace(team, inn, "over" if until == "overs" else until)
            return
        self.ball_pace[team.name] = None if until not in ("over", "wicket", "key") else {
            "until": until, "over": len(inn.overs), "wkts": inn.wkts}

    def ball_pause(self, team, inn) -> bool:
        """Ball by ball: is the coming ball one the person plays?"""
        if not self.ball_mode(team, inn) or not self.manual(team, "ball", inn):
            return False
        pc = self.ball_pace.get(team.name)
        if not pc:
            return True
        if pc["until"] == "over":
            return len(inn.overs) != pc["over"]
        if pc["until"] == "wicket":
            return inn.wkts != pc["wkts"]
        return self.key_moment(inn)

    def ball_question(self, team, inn, bowler, seq: list, base: dict) -> dict:
        """Match.ball_turn's question, for a ball of a Test."""
        m = self.m
        batting = team is inn.bat
        by_type = m.base_of(bowler, inn.bat)[PHASE]
        first = not seq
        q = self.bars_question(team, inn, bowler)
        q["reviews"] = drs.remaining(inn, team)
        del q["unit"]
        q["striker"]["look"], q["non_striker"]["look"] = look(inn.striker.p), look(inn.non_striker.p)
        q["bowler"].update({
            "arm": bowler.bowl_arm, "type": bowler.bowl_type, "look": look(bowler),
            "p_wide": round(m.model.p_wide(by_type, bowler), 4), "control": Match.control_of(m, bowler, PHASE),
            "spell": inn.spell(bowler), "p_nb": round(by_type["noball"] * bowler.noball, 4)})
        q.update({
            "ball": inn.legal % 6 + 1,
            "this_over": list(seq), "delivery_n": len(inn.ball_log),
            # a change of bowler comes between overs; a side may declare after any ball (the bars question's own)
            "can_change": q["can_change"] and first, "by_ball": True,
            "field": [{"id": p.id, "name": p.name, "keeper": p is inn.bowl.keeper, "look": look(p)}
                      for p in inn.bowl.players if p is not bowler]})
        man = self.man(team)
        if man:
            self.man_question(man, team, inn, bowler, q)
        if batting and self.control[team.name].ready_balls:
            q["ready"] = inn.ready_balls(bowler, "middle", base)       # (as the balls are logged)
        return q

    def ball_turn(self, inn, bowler, seq: list, base: dict) -> bool:
        """Before a ball: the person's shot or ball, if this side plays ball by ball. True: declared."""
        for team in (inn.bat, inn.bowl):
            if not self.has(team):
                continue
            man = self.man(team)
            if man:
                if not self.man_asked(man, team, inn, bowler):
                    continue
            elif self.asked_first.pop(team.name, None) or not self.ball_pause(team, inn):
                continue
            ans = self.ask_ball(team, inn, bowler, seq, base)
            if ans.get("declare") and team is inn.bat and inn.number < 4 and self.m.declare_on \
                    and (not man or self.manual(team, "declare", inn)):
                adv = self.declare_advice(inn, self.m.clock.left, 2)
                self.note(team, "declare", self.when(inn), "declare", "bat on",
                          self._delta(adv["declare"], adv["bat_on"]) if adv else None)
                return True
        return False

    def ask_ball(self, team, inn, bowler, seq: list, base: dict) -> dict:
        ans = self.ask(team, "ball", self.ball_question(team, inn, bowler, seq, base), inn)
        ans = ans if isinstance(ans, dict) else {}
        self.set_bars(team, ans)
        self.shots.pop(team.name, None)
        self.balls.pop(team.name, None)
        shot = shot_of(ans.get("shot")) if team is inn.bat else None
        ball = ball_of(ans.get("ball")) if team is inn.bowl else None
        drs.enable(shot or ball, ans)
        if shot:
            self.shots[team.name] = shot
        if ball:
            self.balls[team.name] = ball
        (self.set_man_pace if self.man(team) else self.set_ball_pace)(team, inn, ans.get("until"))
        return ans
