"""Manual captaincy: a person captains one side and makes its decisions, the engine the rest.

The match asks a side's controller at each decision point (Match.ask). Every question carries the computer's own
choice (`default`) and the live state of the match, so the person can see what the engine would have done; the
answer None means "the computer's choice". Without a controller nothing changes.

Decisions ("kind"):
- toss    the side won the toss: "bat" or "bowl"
- xi      after the toss: the XI in batting order, the keeper, and (Impact Player matches) the 5 substitutes
- bowler  each over in the field: who bowls it (may also make the Impact Player substitution)
- batter  at the fall of a wicket: who goes in (may also make the Impact Player substitution)
- impact  the Impact Player substitution on its own: at the innings break, and whenever the computer would make it
          while the bowler / batter decisions are left to the computer
- result  a pause after each of the side's matches (nothing to decide)
- ball    ball by ball (opt-in, not in the default set): before a delivery, the aggression dials of the side's
          batters or bowler (1-9 bars, 5 = as real sides play) and how far to play before the next pause
- catch   playing as one man (engine/one_player.py): a chance comes to him in the field (engine/fielding.py)

Test matches only (engine/test_control.py; there "ball" is asked before an over, not before a ball):
- declare        batting in the first three innings: declare now?
- follow_on      a first-innings lead big enough: make the other side bat again?
- new_ball       the new ball is available: take it?
- nightwatchman  a wicket late in the day with a batter due: send in a tail-ender instead?

Skipping: each kind can be left to the computer (`auto`), and play can be skipped ahead to the end of the innings,
the match, or everything (`skip`). Obvious decisions (one possible bowler, the last batter) are never asked.
Generic: the tournament runner attaches controllers by team name, so any mode can use them.

Two people (docs/multiplayer_design.md): each side has its own controller. Questions that both sides answer at the
same moment (the XI after the toss, each ball's aggression bars) are first posted to both controllers (`post`) and
then collected (`wait`), so neither person waits for the other to finish before seeing their own question.
An optional clock (`clock`: {kind: seconds}) answers None (the computer's choice; for "ball", keep the bars) when
the person takes too long.
"""
from __future__ import annotations

import threading
import time

TEST_KINDS = ("declare", "follow_on", "new_ball", "nightwatchman")
KINDS = ("toss", "xi", "bowler", "batter", "impact", "result", "ball", "catch") + TEST_KINDS
DEFAULT_KINDS = tuple(k for k in KINDS if k not in ("ball", "catch"))   # ball by ball only when asked for


class Cancelled(Exception):
    """The run was stopped while waiting for a decision."""


class Controller:
    """Base controller: makes every decision the computer's way (useful for tests and as the interface)."""
    captains = True            # the side's captain; False: one man of it (engine/one_player.py), whose calls are not valued
    ready_balls = False        # send each ball's result for every shot with the question (match.py: ready_balls)

    def __init__(self, team: str, manual: set | None = None):
        self.team = team
        self.manual_kinds = set(DEFAULT_KINDS if manual is None else manual)
        self.skip: dict | None = None          # {"scope": "innings"|"match"|"all", "match": key, "innings": n}
        self.context: dict = {}                # set by the tournament runner: stage, match number
        self.book = None                       # the players' numbers so far (engine/season_book.py), if the run has one
        self.last_card: dict | None = None     # the match just finished, for its full scorecard on the result pause
        self.last_balls: list = []             # its balls the person has not been shown, when no question followed them

    def manual(self, kind: str, match_key=None, innings: int | None = None) -> bool:
        """Is this decision the person's, now? (not left to the computer, not skipped past)"""
        if kind not in self.manual_kinds:
            return False
        s = self.skip
        if s:
            if s["scope"] == "all":
                return False
            if kind == "result":               # skipping to the end of an innings or match still shows the result
                return True
            if s["match"] == match_key and (s["scope"] == "match" or s["innings"] == innings):
                return False
        return True

    def his_ball(self, match, inn, bowler) -> bool:
        """Is the coming ball this person's to play? A captain's side's balls all are."""
        return True

    def key_moment(self, match, inn, big: bool = False) -> bool:
        """Is the coming ball one a Key moments match stops at?"""
        return match.key_moment(inn)

    def extra(self, match, inn, bowler) -> dict:
        """What a ball's question carries besides the ball."""
        return {}

    def result(self, card: dict) -> dict:
        """What the result's pause carries for this person besides the result."""
        return {}

    def numbers(self, question: dict) -> dict:
        """{"so_far": {"striker": .., "bowler": ..}}: their season (and career) before this match, for the screen."""
        if self.book is None or question.get("kind") != "ball":
            return {}
        got = {k: self.book.line((question.get(k) or {}).get("id") or "") for k in ("striker", "bowler")}
        return {"so_far": got} if any(got.values()) else {}

    def decide(self, question: dict):
        return None

    def post(self, question: dict) -> None:
        """Open a question without waiting for the answer (see `wait`)."""
        self._posted = question

    def wait(self):
        """The answer to the question opened by `post`."""
        return self.decide(self._posted)


class WaitingController(Controller):
    """Waits for the answer from another thread (the browser): `pending` holds the open question, `answer()`
    supplies the reply. `cancel()` makes the waiting match raise Cancelled."""

    def __init__(self, team: str, manual: set | None = None, clock: dict | None = None):
        super().__init__(team, manual)
        self.pending: dict | None = None
        self.clock = dict(clock or {})         # kind -> seconds to answer (None / missing = no limit)
        self._n = 0
        self._condition = threading.Condition()
        self._reply = None
        self._cancelled = False

    def decide(self, question: dict):
        self.post(question)
        return self.wait()

    def post(self, question: dict) -> None:
        with self._condition:
            if self._cancelled:
                raise Cancelled()
            self._n += 1
            self._reply = None
            secs = self.clock.get(question.get("kind"))
            self._deadline = time.time() + secs if secs else None
            self.pending = {"id": self._n, **question, **self.numbers(question), "context": dict(self.context),
                            "seconds": secs or None, "deadline": self._deadline}

    def wait(self):
        with self._condition:
            while self.pending is not None:
                left = self._deadline - time.time() if self._deadline else None
                if left is not None and left <= 0:
                    self.pending = None
                    break
                self._condition.wait(left)
            if self._cancelled:
                raise Cancelled()
            return self._reply

    def answer(self, qid: int, choice=None, auto: dict | None = None, skip: str | None = None) -> bool:
        """Reply to question `qid`: the choice (None = the computer's), decision kinds to hand to / take back from
        the computer ({kind: True = computer}), and a skip ("innings", "match", "all")."""
        with self._condition:
            q = self.pending
            if not q or q["id"] != qid or (self._deadline and time.time() >= self._deadline):
                return False
            for k, v in (auto or {}).items():
                if k in KINDS:
                    (self.manual_kinds.discard if v else self.manual_kinds.add)(k)
            s = self.skip
            if q.get("kind") == "result" and s and s["scope"] != "all" and s["match"] == q.get("match_key"):
                self.skip = None               # that match is over: the skip no longer applies (nor is it reported)
            if skip in ("innings", "match", "all"):
                self.skip = {"scope": skip, "match": q.get("match_key"), "innings": q.get("innings")}
            self._reply = choice
            self.pending = None
            self._condition.notify_all()
            return True

    def cancel(self) -> None:
        with self._condition:
            self._cancelled = True
            self.pending = None
            self._condition.notify_all()
