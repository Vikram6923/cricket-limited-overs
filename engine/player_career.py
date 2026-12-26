"""A career as one player (docs/player_career_plan.md): made at 16, from district cricket to the state side, the IPL
and India, inside the world of a state career with its IPL (engine/state_career.py): the same players, squads,
auctions and seasons, computer-run, with him as one record more (id "me").

A year is a row of steps (STEPS): training, local cricket in three formats, the state's trials (one for each format),
Under-19 and Under-23 cricket, the Mushtaq Ali Trophy, the auction, the one-day and the Ranji Trophy, the winter's internationals, more training, the IPL, and the
end of the season. todo() says what comes next; answer() takes a decision; play() plays the competition on to the end of his next match. Every match card
is kept by the caller (cards: match number -> card), so a season goes on from the last match after any stop.

He is picked on what teams believe of him (growth.seen: an ordinary man of his age, moved by his record), nudged a
little by his last matches and by his captain's trust (judged), against what they believe of the others. The XI is
the engine's own selection (engine/selection.py) with that belief in his place. In district cricket his place is
always his; a man given his chance keeps it for CHANCE matches.

ASSUMED (no data): the standards of the made-up cricket (engine/pathway.py), growth (engine/growth.py), and the
numbers in capitals here. tests/test_player_career.py and scripts/career_targets.py check what they lead to."""
from __future__ import annotations

import json
import random
import zlib

from . import abroad, growth, home_league, life, local_sides, pathway, test_selection, test_value
from .captain import WICKET_VALUE
from .career import FMT
from .control import Controller
from .data import baseline, player as rated_player, scale_indexes
from .one_player import OneMan, his_match
from .selection import choose, value_parts
from .state_career import COMP, ME, StateCareer, _label, start_seasons
from .test_series import home_grounds
from .test_tournament import test_table
from .tournament import play_series, play_tournament, points_table

VERSION = 3
STEPS_2 = ("summer", "away_summer", "district", "district_od", "trials", "away_autumn", "u19", "u19_od", "u23_od", "camp", "state", "auction", "oneday",
         "ranji", "u19_long", "u23_long", "u19wc", "odis", "odiwc", "tests", "series", "worldcup", "away_winter", "spring", "district_long", "ipl", "end")
PICKS = {"pick_odi": "odis", "pick_test": "tests", "pick_t20": "series"}       # the day a squad for India is named: before this
STEPS = tuple(x for k in STEPS_2 for x in (*(p for p, first in PICKS.items() if first == k), k))
STEPS_1 = ("summer", "away_summer", "district", "trials", "away_autumn", "u19", "camp", "state", "auction", "oneday", "ranji", "u19wc", "odis", "odiwc",
           "tests", "series", "worldcup", "away_winter", "spring", "ipl", "end")       # the year in careers saved as version 1
LOCAL, YOUTH = ("district", "district_od", "district_long"), ("u19", "u19_od", "u19_long", "u23_od", "u23_long")
COMPS = (*LOCAL, *YOUTH, "state", "oneday", "ranji", "u19wc", "odis", "odiwc", "tests", "series", "worldcup", "ipl", "abroad")
FORMAT = {**dict.fromkeys(("district_od", "u19_od", "u23_od", "oneday", "odis", "odiwc"), "odi"),
          **dict.fromkeys(("district_long", "u19_long", "u23_long", "ranji", "tests"), "test")}      # the others are T20
FORMATS = (FMT, "odi", "test")
AT_HOME = (*(k for k in (*LOCAL, *YOUTH) if k in FORMAT), "oneday", "ranji")       # one-day and longer cricket below India
FORMAT_WORDS = {FMT: "T20", "odi": "one-day", "test": "four-day"}
INDIA_WORDS = {FMT: "T20", "odi": "ODI", "test": "Test"}
BOOKS = {"T20": ("state", "ipl", "abroad", "series", "worldcup"), "List A": ("oneday", "odis", "odiwc"), "First-class": ("ranji", "tests"),
         "Local and youth": (*LOCAL, *YOUTH, "u19wc")}       # how a career's figures are added up
FOR_INDIA = ("odis", "odiwc", "tests", "series", "worldcup")
SERIES = {"odis": 3, "tests": 3, "series": 5}                              # matches in a series
COMP_LABEL = {"district": "District League", "u19": "State Under-19 T20 Cup", "u19_od": "Vinoo Mankad Trophy (Under-19)", "u19_long": "Cooch Behar Trophy (Under-19)",
              "u23_od": "State Under-23 One-Day Trophy", "u23_long": "C. K. Nayudu Trophy (Under-23)", "state": "Mushtaq Ali Trophy",
              "u19wc": "Under-19 World Cup", "oneday": "Vijay Hazare Trophy", "ranji": "Ranji Trophy", "odis": "ODI series", "odiwc": "ODI World Cup",
              "tests": "Test series", "series": "T20 series", "worldcup": "T20 World Cup", "ipl": "IPL", "abroad": "Leagues abroad"}
STANDARD = {**dict.fromkeys(LOCAL, 27), **dict.fromkeys(YOUTH[:3], 37), **dict.fromkeys(YOUTH[3:], pathway.U23_STATE[0]), "state": 48, "oneday": 48, "ranji": 48, "u19wc": 50, "odis": 76, "odiwc": 77, "tests": 76, "series": 76, "worldcup": 77, "ipl": 69, "abroad": 67}
TRAIN = ("summer", "camp", "spring")
HOME_ENTRY = 0.25            # STATE_ENTRY in a country whose league has a few sides, each full of good men
START_AGE = 16
STOP_AGE, LAST_AGE = 26, 41  # he may retire from this age; nobody plays on after this one
FRIEND_UP = 41               # the friend goes to the state side at this level
U19_AGE, U23_AGE = 19, 22    # plays Under-19, and Under-23, cricket up to this age
SHARE = 0.2                  # what a match of the local and youth one-day and longer cricket teaches him, against a T20
SIDES_IN = {"district_od": 6, "district_long": 5, "u19_od": 10, "u19_long": 8, "u23_od": 8, "u23_long": 8}       # sides in each
DAYS = {"district_long": 2, "u19_long": 4, "u23_long": 4, "ranji": 4}
FIRST_OVERS = 80             # the first innings of a two-day match
IPL_AGE = 19                 # or a state debut
LISTED = {"wk": 6, "bat": 14, "ar": 10, "bowl": 16}     # how many of each kind the national selectors have on their list
INDIA_AGE, PACE_BOWLERS = 37, 3  # the oldest man India picks; the fast bowlers a squad has at least
STATE_ENTRY = 0.5            # to get into a squad he must be thought better than this share of its men of his kind
HOME_NAMES = 4               # men of a foreign league who enter the IPL auction each year
SHORTLIST, NOTICED = 0.35, 60 # see shortlisted()
LOOKING = 2                  # states a year that would take a man from outside who has no place at home
MOVE_ENTRY = 0.9             # and he must be better than this share of its men of his kind: it has its own youngsters
ONE_DAY = (2, 8)            # the one-day trophy: groups, and states in each
SIDE_OF = {"state": "state", "oneday": "state", "ranji": "state", "tests": "india", "ipl": "ipl", "odis": "india", "odiwc": "india", "series": "india", "worldcup": "india"}
ONE_LEAGUE = 9               # abroad, a one-day cup of more sides than this has two groups
RANJI = 8                    # the Ranji Trophy: the states of his group
LONG_MARK = 0.3              # a match over days is worth this much of its runs, against a T20 (innings are that much longer)
# what "do as the captain asks" means by format: runs a ball for an attack, too slow for one, tight bowling, loose
# bowling, and the balls a careful innings has to last
PLAN_RATES = {"t20": (1.3, 0.9, 1.3, 1.8, 12), "odi": (1.1, 0.75, 0.9, 1.2, 20), "test": (0.7, 0.45, 0.45, 0.7, 40)}
LEAD = {"state": (21, 18, 68), "ipl": (24, 35, 72), "india": (25, 40, 75)}     # captain: from this age, matches, trust
LEAD_BEST, LEAD_LOST = 6, 38 # he must be thought one of the best six of the squad; below this trust he loses it
CHANCE = 3                   # matches in a row a man given his chance gets
FORM_N, FORM_MAX = 8, 1.5    # his last matches; the most they are worth, in runs a match
RECORD_N, RECORD, RECORD_MAX = 60, 0.8, 5.0   # his results by format: the matches looked at, levels for a run a match, the most
TRUST_MAX = 0.6              # what full trust is worth, in runs a match
PACE = {"fast": 1.35, "normal": 1.0, "slow": 0.75}
U19_TEAMS, U19_GROUPS = 12, 2
YOUTH_GROUPS = 8             # with this many sides an Under-19 or Under-23 competition has two groups
ROLE_WORDS = {"wk": "keepers", "bat": "batters", "ar": "all-rounders", "bowl": "bowlers"}


class Pause(Exception):
    """His match is over: the competition stops here."""


OVERS = {"t20": 1.0, "odi": 2.2, "test": 4.5}         # overs a man bowls in a match of the format, against a T20


def group_of(p, fmt: str = FMT) -> str:
    """What he is picked as."""
    overs = p.bowl_overs_per_match / OVERS[fmt]
    return "wk" if p.keeper else "bowl" if overs >= 3 and p.bat_role != "middle" else "ar" if overs >= 1.5 else "bat"


class Man(OneMan):
    """Him in his side's matches when nobody plays his balls. The person's own controller (server) has the same
    `career`: sure of his place only while the career owes him one."""
    career = None

    @property
    def sure(self) -> bool:
        return bool(self.career and self.career.owed())

    @property
    def leads(self) -> bool:
        return bool(self.career and self.career.leads_now())

    def manual(self, kind: str, match_key=None, innings: int | None = None) -> bool:
        """As the side's captain he is asked for the XI too (and may leave himself out); anybody else is put in it by
        `sure`. When the choice is not his, or skipped, he is still sure of his place."""
        if kind == "xi" and self.leads and Controller.manual(self, kind, match_key, innings):
            return True
        return super().manual(kind, match_key, innings)

    def post(self, question: dict) -> None:
        if question.get("kind") == "xi" and self.leads and Controller.manual(self, "xi", question.get("match_key"), question.get("innings")):
            super(OneMan, self).post(question)
            return
        super().post(question)

    @sure.setter
    def sure(self, v) -> None:
        pass


class PlayerCareer:
    KEYS = ("version", "seed", "pace", "state", "club", "step", "event", "trust", "form", "owe", "log", "totals", "news",
            "report", "work", "clubs", "u19", "picked", "history", "flags", "over", "name", "nation", "life", "best")

    def __init__(self, me: dict, state: str, season: str | None = None, seed: int | None = None, pace: str = "normal",
                 age: int = START_AGE, at_state: bool = False, world: StateCareer | None = None, nation: str = "India", _blank: bool = False):
        self._live = []
        if _blank:
            return
        season = season or max(start_seasons())
        self.version, self.seed = VERSION, seed if seed is not None else random.randrange(1 << 30)
        if pace not in PACE:
            raise ValueError("Unknown pace.")
        self.pace = pace
        if nation != "India" and nation not in home_league.HOME:
            raise ValueError("Unknown country.")
        self.nation = nation
        self.world = world or (StateCareer(season, seed=self.seed, ipl=True, name=me["name"]) if nation == "India" else
                               home_league.HomeLeague(nation, seed=self.seed, name=me["name"]))
        if state not in self.world.franchises:
            raise ValueError("Choose a side.")
        self.state, self.name = state, me["name"]
        me = {k: v for k, v in me.items() if k != "look"} | {"nation": nation}
        self.world.players[ME] = {
            "id": ME, "src": ME, "name": me["name"], "nation": nation, "born": self.world.year - age,
            "ref": {s: {m: 0.0 for m in ("runs", "wkt", "dot", "four", "six")} for s in ("bat", "bowl")}, "overseas": nation != "India",
            "cap_year": None, "joined": self.world.year, "made_up": False, "form": {}, "retired": None, "teams": {}, "obs": {},
            "made": me, "look": None}
        self.world._draw_form()
        self.clubs = pathway.district(self._rng("district"), self._names(state), self.world.year, nation, state)
        self.club = self._rng("club").choice(list(self.clubs))
        self.step, self.event, self.trust, self.form, self.owe = 0, None, 50.0, [], 0
        self.log, self.totals, self.news, self.report, self.work = [], {}, [], None, 0.0
        self.u19, self.picked, self.history, self.flags, self.over = False, {}, [], {}, None
        self.best = {"bat": [], "bowl": []}
        self.say(f"{self.name}, {age}, joins {self.club}{'' if self.club == self.state else f' in {self.state}'}.")
        life.start(self)
        if at_state:                           # a later career may start with the state side
            self.world.squads[self.state][ME] = 0
            self.owe = CHANCE
            self.mark("state_squad", f"Picked in the {self.state} squad for the first time.")

    # ---------------------------------------------------------------- small things
    @property
    def rec(self) -> dict:
        return self.world.players[ME]

    @property
    def me(self) -> dict:
        return self.rec["made"]

    def level(self, age: int | None = None) -> float:
        """The level he plays at, his age counted (at another age: with what he has learned so far)."""
        return growth.overall(growth.now(self.me, self.age if age is None else age))

    def _aged(self) -> dict | None:
        """What age has taken off his level, in all and since last year; None while it takes nothing."""
        year, all_ = self.level(self.age - 1) - self.level(), growth.overall(self.me) - self.level()
        return {"year": round(max(0, year), 1), "all": round(all_, 1)} if self.age > growth.PEAK and (all_ >= .5 or year >= .5) else None

    def _best_level(self) -> None:
        self.flags["peak"] = round(max(self.level(), self.flags.get("peak", 0)), 1)

    @property
    def age(self) -> int:
        return self.world.age(ME)

    @property
    def year(self) -> int:
        return self.world.year

    @property
    def ipl(self):
        return self.world.ipl

    def _rng(self, *key) -> random.Random:
        return random.Random(zlib.crc32("|".join(map(str, (self.seed, "pc") + key)).encode()))

    def _names(self, st: str) -> list[str]:
        w = self.world
        if self.foreign:
            return list(pathway.nation_names(self.nation))
        out = [w.players[p]["name"] for p in w.squads[st] if p != ME and " " in w.players[p]["name"]]
        return sorted(out) if len(out) >= 6 else sorted(r["name"] for r in w.players.values() if " " in r["name"] and r["nation"] in ("India", ""))

    def _base(self, fmt: str = FMT) -> dict:
        return baseline(fmt, {FMT: self.world.league, "odi": "odi", "test": "test"}[fmt], self.world.cond_year())

    @property
    def foreign(self) -> bool:
        """Not Indian: his country's league is what the states are to an Indian (engine/home_league.py)."""
        return self.nation != "India"

    @property
    def labels(self) -> dict:
        """The competitions' names in his country, and in his part of it."""
        league = local_sides.league(self.nation, self.state)
        place = league.rsplit(" ", 1)[0]       # "District League": the District One-Day Cup
        out = {**COMP_LABEL, "district": league, "district_od": f"{place} One-Day Cup", "district_long": f"{place} Two-Day League"}
        one_day, long = home_league.LONGER[self.nation][:2] if self.foreign else ("", "")
        return {**out, "state": self.world.league_label, "oneday": one_day, "ranji": long, "u19": "Under-19 T20 Cup", "u19_od": "Under-19 One-Day Cup", "u19_long": "Under-19 Four-Day Cup",
                "u23_od": "Under-23 One-Day Cup", "u23_long": "Under-23 Four-Day Cup"} if self.foreign else out

    def locals(self, side: str) -> list[str]:
        """The men of a state side he competes with: all but its overseas men, where there are any."""
        away = set(getattr(self.world, "away", ()))
        return [p for p in self.world.squads[side] if p not in away]

    def standard(self, k: str) -> int:
        """The level of cricket."""
        return home_league.STANDARD[self.world.league] if self.foreign and k in ("state", "oneday", "ranji") else STANDARD[k]

    def say(self, text: str, big: bool = False) -> None:
        self.news.append({"season": self.world.season_label, "age": self.age, "text": text, **({"big": True} if big else {})})
        del self.news[:-400]

    def mark(self, flag: str, text: str) -> None:
        """A first in his career: said once."""
        if flag not in self.flags:
            self.flags[flag] = {"season": self.world.season_label, "age": self.age}
            self.say(text, True)

    def team(self) -> str | None:
        return self.ipl._team_of(ME) if self.ipl else None

    @property
    def abroad(self) -> bool:
        """Has he left Indian cricket for the leagues abroad (engine/abroad.py)?"""
        return "abroad" in self.flags

    def in_state(self) -> bool:
        """Is he in the state's T20 squad?"""
        return ME in self.world.squads[self.state]

    def place(self, fmt: str = FMT) -> str | None:
        """The side he was picked for in a format at the last trials: "state", "u23", "u19" or None. Until there are any,
        the squad he is in counts for them all."""
        if self.abroad:
            return None
        if fmt == FMT:
            return "state" if self.in_state() else "u19" if self.u19 else None
        got = self.flags.get("place") or {}
        return got[fmt] if fmt in got else "state" if self.in_state() else None

    def any_state(self) -> bool:
        """Is he a state player in any format?"""
        return any(self.place(f) == "state" for f in FORMATS)

    def home(self, fmt: str = FMT) -> str:
        """His side in a format: his state, or, abroad, the side his franchise's men play longer cricket for."""
        return home_league.plays_for(self.nation, self.state) if self.foreign and fmt != FMT else self.state

    def men_of(self, side: str, fmt: str) -> list[str]:
        """The men a side has for a format, without him."""
        if fmt == FMT or not self.foreign:
            return [p for p in self.world.squads[side] if p != ME]
        return [p for s in self.world.franchises if home_league.plays_for(self.nation, s) == side for p in self.locals(s) if p != ME]

    def squad_of(self, side: str, fmt: str) -> list[str]:
        """A side's men for a format, with or without him."""
        ids = self.men_of(side, fmt)
        return [*ids, ME] if side == self.home(fmt) and self.place(fmt) == "state" else ids

    def _state_side(self, side: str, fmt: str) -> dict:
        """A state's, county's or province's side for one-day or four-day cricket. Made-up men fill a short squad."""
        men = [self._format_man(p, fmt) for p in self.squad_of(side, fmt)]
        short = home_league.LONG_SQUAD - len(men) if self.foreign else 0
        if short > 0 or self.foreign and not any(p.keeper for p in men):
            std = (self.standard("state") - 4, 4.0)
            more = pathway.players(pathway.side(self._rng("longer", self.year, side), self._names(side), std, self.year, f"l{self.year}-{side}-", ages=(20, 30),
                                                nation=self.nation), self.year, fmt)
            more.sort(key=lambda p: not (p.keeper and not any(m.keeper for m in men)))         # the keeper first, when there is none
            men += more[:max(short, 1)]
        return {"name": side, "nation": self.nation, "squad": men}

    # ---------------------------------------------------------------- what they think of him
    def value(self, p, fmt: str = FMT) -> float:
        """Runs a match, as selectors count (engine/selection.py)."""
        return sum(test_value.value_parts(p, self._base(fmt)) if fmt == "test" else value_parts(p, fmt, self._base(fmt)))

    def pick(self, men: list, fmt: str = FMT) -> list | None:
        """The XI a captain would pick from them."""
        return test_selection.choose(men, self._base(fmt)) if fmt == "test" else choose(men, fmt, self._base(fmt))

    def in_format(self, pid: str, fmt: str = "odi", seen: bool = False):
        """A man of the world in a one-day match or a Test, as good as he is or (seen) as his selectors think. His record in it,
        or the estimate from his T20 one (engine/stand_in.py), with the same age, form and distance between what he is
        and what is believed of him as in T20."""
        from .belief import level
        w, r = self.world, self.world.players[pid]
        if r.get("made"):
            p = growth.engine_player(r["made"], fmt, w.age(pid), r["form"], pid, r.get("look"))
        else:
            p = rated_player(fmt, r["src"])
            p.id, p.name, p.overseas = pid, r["name"], r["overseas"]
            scale_indexes(p, w.factors(pid))
        if seen:
            real, thought = w.engine_player(pid), self.for_match() if pid == ME else w.seen_player(pid)
            k = {}
            for side in ("bat", "bowl"):
                a, b = level(real, side), level(thought, side)
                k[side] = {m: b[m] / a[m] if a[m] else 1.0 for m in a}
            scale_indexes(p, k)
            p.caps, p.bat_conf, p.bowl_conf = thought.caps, thought.bat_conf, thought.bowl_conf
        return p

    def form_runs(self) -> float:
        """What his last matches are worth to him."""
        f = self.form[-FORM_N:]
        return growth.clamp(0.25 * sum(f) / FORM_N, -FORM_MAX, FORM_MAX) if f else 0.0

    def nudge(self) -> float:
        return self.form_runs() + TRUST_MAX * (self.trust - 50) / 50

    def seen(self):
        return self.world.seen_player(ME)

    def judged(self):
        """Him as his selectors see him today: their belief, his form and their trust."""
        p, d = self.seen(), self.nudge()
        main = growth.TYPES[self.me["type"]]["main"]
        for side, balls, sign in (("bat", 23, 1), ("bowl", 28, -1)):
            if side in main:
                idx = getattr(p, side)
                k = 1 + sign * d * main[side] / balls
                setattr(p, side, {ph: {**m, "runs": m["runs"] * k} for ph, m in idx.items()})
        p.bat_conf = p.bowl_conf = 0.8
        p.caps = round(growth.SCHOOL + sum(self.totals.get(k, {}).get("m", 0) * (0.3 if k in (*LOCAL, *YOUTH) else 1) for k in COMPS))
        return p

    def owed(self) -> bool:
        if self.life["injury"]:
            return False
        return self.owe > 0 or self.leads_now() or bool(self.event and self.event["comp"] in LOCAL)

    # ---------------------------------------------------------------- captaincy
    def leads_now(self) -> bool:
        """Is he the captain in the competition being played?"""
        return bool(self.event) and SIDE_OF.get(self.event["comp"]) in self.life.get("leads", ())

    def may_lead(self, side: str) -> bool:
        """Would this side (LEAD: "state", "ipl", "india") make him its captain: enough matches, his captain's and
        coaches' trust, and a certain place in the XI."""
        age, matches, trust = LEAD[side]
        if side in self.life["leads"] or self.age < age or self.trust < trust or \
                sum(self.totals.get(k, {}).get("m", 0) for k, s in SIDE_OF.items() if s == side) < matches:
            return False
        ids = {"state": list(self.world.squads[self.state]) if self.in_state() else [],
               "ipl": list(self.ipl.squads[self.team()]) if self.team() else [], "india": self.picked.get("india") or []}[side]
        if ME not in ids:
            return False
        return ME in [r["id"] for r in self.rows(ids)[:LEAD_BEST]]

    def leads_side(self) -> bool:
        """Is he the captain of the side he plays for in this part of the year (then nobody tells him what to do)?"""
        return SIDE_OF.get(self.key()) in self.life["leads"]

    def side_name(self, side: str) -> str:
        return {"state": self.state, "ipl": self.team() or "his IPL side", "india": self.nation}[side]

    def lose_lead(self, side: str, why: str) -> None:
        self.life["leads"].remove(side)
        self.say(f"No longer captain of {self.side_name(side)}: {why}.", True)

    def _leads_check(self) -> None:
        """Before a season: does he keep the captaincies he has?"""
        for side in list(self.life["leads"]):
            if side == "state" and not self.in_state() or side == "ipl" and self.life.get("lead_team") != self.team():
                self.life["leads"].remove(side)
            elif self.trust < LEAD_LOST:
                self.lose_lead(side, "the results were not good enough")

    def for_match(self):
        """What the captain has for his next match: him as judged, or, while he is injured, nobody worth a place."""
        p = self.judged()
        if self.life["injury"]:
            p.bat = {ph: {**m, "runs": m["runs"] * 0.2, "wkt": m["wkt"] * 6} for ph, m in p.bat.items()}
            p.bowl = {ph: {**m, "runs": m["runs"] * 4, "wkt": m["wkt"] * 0.2} for ph, m in p.bowl.items()}
        return p

    def rows(self, ids_or_players: list, fmt: str = FMT) -> list[dict]:
        """Men of a squad as the selectors see them: [{id, name, group, value}], the best first. fmt other than T20: ids only."""
        out = []
        for x in ids_or_players:
            if fmt != FMT:
                p = self.in_format(x, fmt, True) if isinstance(x, str) else x
                out.append({"id": p.id, "name": p.name, "group": group_of(p, fmt), "value": round(self.value(p, fmt), 2), "p": p})
                continue
            p = (self.judged() if x == ME else self.world.seen_player(x)) if isinstance(x, str) else x
            if p.id == ME and not isinstance(x, str):
                p = self.judged()
            out.append({"id": p.id, "name": p.name, "group": group_of(p), "value": round(self.value(p), 2), "p": p})
        return sorted(out, key=lambda r: -r["value"])

    @staticmethod
    def good_enough(rows: list[dict], mine: dict, already: bool = False, entry: float | None = None) -> bool:
        """Is he worth a place in this squad: better than its weakest men of his kind (to stay: about as good)."""
        v = sorted(r["value"] for r in rows if r["group"] == mine["group"] and r["id"] != ME)
        if not v:
            return mine["value"] > -7
        return mine["value"] >= v[0] - 0.3 if already else mine["value"] > v[int(len(v) * (STATE_ENTRY if entry is None else entry))]

    def card(self) -> dict | None:
        """The selection card: his place among the men of his kind in the side he plays for or hopes for next, in the format of
        this part of the year."""
        fmt = FORMAT.get(self.key(), FMT) if self.key() in (*LOCAL, *YOUTH, "oneday", "ranji") else FMT
        where, squad = self._next_side(fmt)
        if not squad:
            return None
        hopes = fmt != FMT and where == self.home(fmt) and self.place(fmt) != "state"
        rows = self.trial_rows(fmt) if hopes else self.rows(squad, fmt)
        mine = next(r for r in rows if r["id"] == ME)
        if fmt != FMT and not hopes and not abroad.deal(self):       # as the captain will pick them
            for r in rows:
                if r["id"] in self.world.players or r["id"] == ME:
                    r["p"].caps = self.experience(r["id"], fmt)
        xi = self.pick([r["p"] for r in rows], FMT if hopes else fmt) or []
        ids = {p.id for p in xi}
        kind = [r for r in rows if r["group"] == mine["group"]]
        rank = kind.index(mine) + 1
        ahead = [{"name": r["name"], "gap": round(r["value"] - mine["value"], 1)} for r in kind[max(0, rank - 3):rank - 1]]
        return {"side": where, "fmt": FORMAT_WORDS[fmt], "group": ROLE_WORDS[mine["group"]], "rank": rank, "of": len(kind),
                "picked": sum(r["id"] in ids for r in kind), "in": ME in ids, "squad": self._in_side(where, fmt), "ahead": ahead[::-1],
                "help": self._helps(fmt), "seen": self.seen_balls()}

    def seen_balls(self) -> dict:
        ref = self.seen().ref
        main = growth.TYPES[self.me["type"]]["main"]
        return {s: round((ref.get(s) or {}).get("seen_balls") or 0) for s in main}

    def _in_side(self, where: str, fmt: str = FMT) -> bool:
        place = self.place(fmt)
        return bool(abroad.deal(self)) or where == self.team() or where == self.club or where == self.home(fmt) and place == "state" \
            or where == f"{self.state} Under-19" and place == "u19" or where == f"{self.state} Under-23" and place == "u23"

    def _next_side(self, fmt: str = FMT) -> tuple[str, list]:
        d = abroad.deal(self)
        if d or self.abroad:
            return (d["team"], [*abroad.squad(d), ME]) if d else ("", [])
        if self.team() and fmt == FMT:
            return self.team(), list(self.ipl.squads[self.team()])
        if fmt != FMT:
            place = self.place(fmt)
            young = None if place == "state" or self.age > U23_AGE or place == "u23" else "u23" if self.age > U19_AGE or place == "u19" else "u19"
            if not young:
                return self.home(fmt), [*self.squad_of(self.home(fmt), fmt), *([] if place == "state" else [ME])]
            return f"{self.state} Under-{young[1:]}", [*pathway.players(self._youth_men(self.state, young), self.year, fmt), ME]
        if self.in_state() or self.age > U19_AGE or self.u19:
            return self.state, list(dict.fromkeys([*self.world.squads[self.state], ME]))
        men = pathway.players(self._u19_men(self.state), self.year)
        return f"{self.state} Under-19", [*men, ME]

    def _helps(self, fmt: str = FMT) -> dict:
        """The skill whose five points more would be worth most to his selectors."""
        me = self.me
        now = self.value(growth.engine_player(me, fmt), fmt)
        best = None
        for k in growth.BAT + growth.BOWL:
            if k in growth.BOWL and not growth.TYPES[me["type"]].get("bowls"):
                continue
            up = {**me, "skills": {**me["skills"], k: min(growth.HI, me["skills"][k] + 5)}}
            d = self.value(growth.engine_player(up, fmt), fmt) - now
            if best is None or d > best[0]:
                best = (d, k)
        return {"skill": growth.LABELS[best[1]], "runs": round(best[0], 1)}

    # ---------------------------------------------------------------- the year
    def key(self) -> str:
        return STEPS[self.step]

    @property
    def part(self) -> int:
        """The number of this part of the year for the seeded draws: a part that is only there to read does not change them."""
        return STEPS_2.index(self.key()) if self.key() in STEPS_2 else -1

    def applies(self, k: str) -> bool:
        """Is there anything to do or see at this step?"""
        wc = (self.year + 1) % 2 == 0
        if k in abroad.WINDOWS:
            return k in abroad.windows(self) and self._select(k)
        if self.abroad and k in (*LOCAL, *YOUTH, "trials", "u19wc", *PICKS, *FOR_INDIA):
            return False
        if k in PICKS:                         # shown to a man who is on the selectors' list; to others it is a line of news
            fmt = FORMAT.get(PICKS[k], FMT)
            return self.looked_at(fmt) and (self._select(PICKS[k]) or self.india_queue(fmt)["listed"])
        if k in ("auction", "ipl") and self.nation in home_league.NO_IPL:
            return False
        if k == "district":
            return not self.team() and not self.flags.get("no_district")
        if k in LOCAL:                         # the longer formats: until his state wants him in them
            return not self.team() and not self.flags.get("no_district") and self.place(FORMAT[k]) != "state" and self.year >= self.flags.get("formats_from", 0)
        if k in YOUTH:
            return self.place(FORMAT.get(k, FMT)) == k[:3] and (k == "u19" or "place" in self.flags)
        if k == "u19wc":
            return wc and self.age <= U19_AGE and self._select("u19wc")
        if k == "series":
            return self._select("series")
        if k == "worldcup":
            return wc and self._select("worldcup")
        if k in ("oneday", "ranji"):
            return self.place(FORMAT[k]) == "state"
        if k in ("odis", "tests"):
            return self._select(k)
        if k == "odiwc":
            return (self.year + 1) % 4 == 3 and self._select("odiwc")
        if k in TRAIN:
            return self.age < 38
        return True

    def _select(self, k: str) -> bool:
        """The national selectors' answer for a competition, given once."""
        got = self.picked.setdefault("done", {})
        if k not in got:
            got[k] = self._call_up(k)
        return got[k]

    def todo(self) -> dict:
        """What comes next: {"step", "kind": "train" | "info" | "comp" | "over", ...}."""
        if self.over:
            return {"kind": "over"}
        while not self.applies(self.key()):
            self._next()
        k = self.key()
        if k not in PICKS and self.life.get("at") != [self.year, k]:       # a new part of the year: he heals, and something may come up
            self.life["at"] = [self.year, k]
            life.new_step(self, k)
        if self.life["event"]:
            return {"step": k, "kind": "event", **life.view(self)}
        if k in COMPS or k in abroad.WINDOWS:
            if self.event is None:
                self._open(k)
            return {"step": k, "kind": "comp", **{x: self.event[x] for x in ("comp", "label", "team", "played", "total")}, "leads": self.leads_now()}
        if k in TRAIN:
            return {"step": k, "kind": "train", **({"goals": life.own_goals(self), "coach_goal": life.coach_goal(self)} if k == "summer" else {})}
        if k == "auction" and not self.team() and not self.eligible():        # nothing for him to see or decide
            self._auction()
            self.say(f"The {self.ipl.season_label} IPL auction is held. He can put his name in from the age of {IPL_AGE}, or once he has played for {self.state}."
                     if not self.abroad else f"The {self.ipl.season_label} IPL auction goes on without him.")
            self._next()
            return self.todo()
        if self.report is None:
            self.report = self._naming(FORMAT.get(PICKS[k], FMT)) if k in PICKS else {"trials": self._trials, "auction": self._auction, "end": self._end}[k]()
        return {"step": k, "kind": "info", "report": self.report}

    def _next(self) -> None:
        self.event = self.report = None
        self.step += 1
        if self.step == len(STEPS):
            self.step = 0
            self._new_year()

    def answer(self, a: dict | None = None) -> dict:
        """The person's answer to a step that is not a competition; returns what it did."""
        a, t = a or {}, self.todo()
        if t["kind"] == "event":
            return {"said": life.answer(self, a.get("choice"))}
        if t["kind"] == "train":
            if t["step"] == "summer":
                life.set_goals(self, a.get("goal"))
            out = self._train(a.get("focus") or "all", a.get("effort") or "normal")
        elif t["kind"] == "info":
            out = {}
            if t["step"] == "end" and (self.must_stop() or (a.get("retire") and self.may_stop())):
                self.retire()
                return out
            if t["step"] == "end" and a.get("abroad"):
                abroad.go(self)
        else:
            raise ValueError("There are matches to play first.")
        self._next()
        self.todo()
        return out

    def _train(self, focus: str, effort: str) -> dict:
        if focus not in growth.FOCUS or effort not in growth.EFFORT:
            raise ValueError("Unknown training.")
        before = self.level()
        self._best_level()
        d = growth.grow(self.me, self.age, 1 / len(TRAIN), 0.75 + min(0.5, self.work), focus, effort, PACE[self.pace] * life.growth_factor(self))
        self.life["risk"] = round(self.life["risk"] * {"easy": 0.85, "normal": 1.0, "hard": 1.2}[effort], 3)
        self.work = 0.0
        self._best_level()
        return {"grew": d, "level": [round(before, 1), round(self.level(), 1)]}

    # ---------------------------------------------------------------- the steps between the matches
    def _trials(self) -> dict:
        """October: the state picks its squads, one for each format, and its Under-19 and Under-23 sides."""
        w, was = self.world, self.in_state()
        new = self.flags.pop("signed", None) == self.state
        rows = self.rows(list(dict.fromkeys([*self.locals(self.state), ME])))
        mine = next(r for r in rows if r["id"] == ME)
        entry = HOME_ENTRY if self.foreign else None
        ok = was and new or self.good_enough(rows, mine, was, entry)
        if ok and not was:
            w.squads[self.state][ME] = 0
            if len(w.squads[self.state]) > 22:
                held = self.ipl.contracted()
                out = next((r["id"] for r in reversed(rows) if r["id"] != ME and r["id"] not in held), None)
                if out:
                    w._leave(out, "dropped")
            self.owe = CHANCE
            self.mark("state_squad", f"Picked in the {self.state} squad for the first time.")
        elif was and not ok:
            del w.squads[self.state][ME]
            self.say(f"Left out of the {self.state} squad.", True)
        self.u19 = False
        if not ok and self.age <= U19_AGE:
            men = self.rows([*pathway.players(self._u19_men(self.state), self.year), ME])
            self.u19 = self.good_enough(men, next(r for r in men if r["id"] == ME))
            if self.u19:
                self.mark("u19", f"Picked for {self.state} Under-19.")
        kind = [r for r in rows if r["group"] == mine["group"]]
        places = [{"fmt": FORMAT_WORDS[FMT], "place": self.place(), "side": self.state, "rank": kind.index(mine) + 1, "of": len(kind),
                   **self._queue(rows, mine, ok, was, entry)}]
        places += [self._trial(f, new) for f in FORMATS[1:]]
        got = {}
        for p in places:
            if p["place"]:
                side = f"the {p['side']} squad" if p["place"] == "state" else f"the {self.state} Under-{p['place'][1:]} side"
                got.setdefault(side, []).append(p["fmt"])
        said = [f"{side} for {' and '.join(fs)} cricket" for side, fs in got.items()]
        return {"title": f"{self.state} trials", "places": places, "in": ok, "was": was, "u19": self.u19, "rank": kind.index(mine) + 1, "of": len(kind),
                "group": ROLE_WORDS[mine["group"]],
                "text": (f"You are in {', and in '.join(said)}." if said
                         else f"No place this year. They looked at no other {ROLE_WORDS[mine['group']]}, but do not think you good enough yet." if len(kind) == 1
                         else f"No place this year. You are {pathway_nth(kind.index(mine) + 1)} of the {len(kind)} {ROLE_WORDS[mine['group']]} they looked at.")
                + (" You have just joined, so your place is safe this year." if new and was else "")}

    @staticmethod
    def _queue(rows: list[dict], mine: dict, ok: bool, already: bool, entry: float | None = None) -> dict:
        """Who is just ahead of him in a queue, and, when he is not picked, the man he had to be better than (good_enough's
        bar) and by how much he missed."""
        kind = [r for r in rows if r["group"] == mine["group"]]
        at, v = kind.index(mine), [r for r in reversed(kind) if r["id"] != ME]
        out = {"ahead": [{"name": r["name"], "gap": round(r["value"] - mine["value"], 1)} for r in kind[max(0, at - 2):at][::-1]]}
        if not ok and v:
            bar = v[0] if already else v[int(len(v) * (STATE_ENTRY if entry is None else entry))]
            out["bar"] = {"name": bar["name"], "gap": round(max(0.0, bar["value"] - mine["value"]), 1)}
        return out

    def level_in(self, fmt: str) -> float:
        """The level of an ordinary man of his type who would be worth as much as he is thought to be in this format, and
        what his results in it, against his results in all cricket, add or take."""
        want, lo, hi = self.value(self.in_format(ME, fmt, True), fmt), 1.0, 99.0
        for _ in range(12):
            mid = (lo + hi) / 2
            lo, hi = (mid, hi) if self.value(growth.engine_player(self._ordinary(mid), fmt), fmt) < want else (lo, mid)
        marks = [(FORMAT.get(r["c"], FMT) == fmt, r["mark"]) for r in self.log[-RECORD_N:] if r["in"]]
        mine = [m for ok, m in marks if ok]
        if not mine or len(mine) == len(marks):
            return (lo + hi) / 2
        d = sum(mine) / len(mine) - sum(m for _, m in marks) / len(marks)
        return (lo + hi) / 2 + growth.clamp(RECORD * d * len(mine) / (len(mine) + 5), -RECORD_MAX, RECORD_MAX)

    def _ordinary(self, lvl: float) -> dict:
        m = growth.create("A B", self.me["type"], seed=1, start=50, ceiling=51, bowl_kind=self.me.get("bowl_kind"))
        d = lvl - growth.overall(m)
        return {**m, "skills": {k: growth.clamp(v + d) for k, v in m["skills"].items()}}

    def trial_rows(self, fmt: str) -> list[dict]:
        """The state's men and him, for its side in a format. Few of them have a record in it, and the estimates put the
        bowlers low, so a man of the same level would find these sides much easier to get into. The bar is the T20
        side's for all of them: he counts as the T20 player of the level he has in this format."""
        rows = self.rows([*(self.men_of(self.home(fmt), fmt) if self.foreign else [p for p in self.locals(self.state) if p != ME]), ME])
        mine = next(r for r in rows if r["id"] == ME)
        mine["value"] = round(self.value(growth.engine_player(self._ordinary(self.level_in(fmt)))), 2)
        return sorted(rows, key=lambda r: -r["value"])

    def _trial(self, fmt: str, new: bool = False) -> dict:
        """The trials of the one-day or the four-day side: the state's, then those of his age. A man can be wanted in one format and not in another."""
        was, place = self.place(fmt), None
        rows = self.trial_rows(fmt)
        mine = next(r for r in rows if r["id"] == ME)
        entry = HOME_ENTRY if self.foreign else None
        if new and was == "state" or self.good_enough(rows, mine, was == "state", entry):
            place = "state"
            if was != "state":
                self.owe = CHANCE
                self.mark(f"state_{fmt}", f"Picked in {self.home(fmt)}'s {FORMAT_WORDS[fmt]} squad for the first time.")
        else:
            for side, age in (("u19", U19_AGE), ("u23", U23_AGE)):
                if self.age <= age:
                    men = self.rows([*pathway.players(self._youth_men(self.state, side), self.year, fmt), ME], fmt)
                    if self.good_enough(men, next(r for r in men if r["id"] == ME)):
                        place = side
                        self.mark(side, f"Picked for {self.state} Under-{side[1:]}.")
                        break
            if was == "state":
                self.say(f"Left out of {self.home(fmt)}'s {FORMAT_WORDS[fmt]} squad.", True)
        self.flags.setdefault("place", {})[fmt] = place
        kind = [r for r in rows if r["group"] == mine["group"]]
        return {"fmt": FORMAT_WORDS[fmt], "place": place, "side": self.home(fmt), "rank": kind.index(mine) + 1, "of": len(kind),
                **self._queue(rows, mine, place == "state", was == "state", entry)}

    def eligible(self) -> bool:
        return not self.abroad and (self.age >= IPL_AGE or bool(self.totals.get("state", {}).get("m")))

    def shortlisted(self) -> bool:
        """Is his name read out: he is in the IPL already, did well at the Trophy (the state career's own rule), or is
        thought to be better than SHORTLIST of the Indians (for a foreigner: the overseas men) of his kind in the IPL."""
        if not self.eligible():
            return False
        if self.team() or not self.foreign and ME in self.world._noticed()[:NOTICED]:
            return True
        w, me = self.world, self.rows([ME])[0]
        ids = [p for t in self.ipl.franchises for p in self.ipl.squads[t] if w.players[p]["overseas"] == self.foreign]
        vals = sorted(r["value"] for r in self.rows(ids) if r["group"] == me["group"])
        return bool(vals) and me["value"] > vals[int(len(vals) * SHORTLIST)]

    def _auction(self) -> dict:
        """December: the IPL's auction, with his name in it once he is old enough."""
        c, before = self.ipl, self.team()
        if c.phase != "advance":
            self.flags.setdefault("ipl_news", [])
            return {"title": f"IPL {c.season_label}", "text": "The squads for this IPL are already full. The next auction is in a year.", "lot": None}
        put = (ME,) if self.shortlisted() else ()
        if self.foreign:                       # the league's best of the year put their names in too
            put += tuple(p for p in self.world._noticed()[:HOME_NAMES] if p != ME and self.world.players[p]["nation"] == self.nation)
        price = c.squads[before].get(ME) if before else None
        self.flags["ipl_news"] = self.world.ipl_auction(put, ME)
        now, lot = self.team(), c.watched
        paid = c.squads[now].get(ME) if now else None
        if now:
            life.pay(self, paid, "contract")
        out = {"title": f"IPL {c.season_label} auction", "lot": lot, "team": now, "price": paid, "before": before, "was_price": price,
               "kind": c.auction_kind, "news": self.flags["ipl_news"]}
        if now and lot and lot.get("leader"):
            out["text"] = f"Sold to {now} for {money(paid)}."
            self.mark("ipl", f"Bought by {now} for {money(paid)} at the IPL auction.")
            if before and before != now:
                self.say(f"{before} let you go; {now} paid {money(paid)}.", True)
        elif now:
            out["text"] = f"{now} keep you at {money(paid)}."
        elif self.abroad:
            out["text"] = "The auction goes on without you: you have left Indian cricket."
        elif ME not in put and self.eligible():
            out["text"] = "You put your name in, but no team asked for it to be read out. They want to see more of you first."
        elif ME not in put:
            out["text"] = f"You can put your name in from the age of {IPL_AGE}, or once you have played for {self.state}."
        elif before:
            out["text"] = f"{before} let you go, and nobody bid for you."
            self.say(f"Released by {before} and unsold.", True)
        else:
            out["text"] = "Nobody bid for you this time." if lot else "Your name was not called."
        if now and now != before:
            self.owe = 0
        return out

    # ---------------------------------------------------------------- India
    def looked_at(self, fmt: str = FMT) -> bool:
        """Do the national selectors look at him in a format: from the IPL, from his state's T20 side, and where he plays for his state."""
        return not self.abroad and bool(self.team() or self.in_state() or self.place(fmt) == "state")

    def all_indians(self, fmt: str = FMT) -> list[dict]:
        """Everybody the national selectors (India's, or his country's) could pick, the best first: the men in the IPL, or capped, and he where
        he is looked at."""
        w = self.world
        ids = {p for t in self.ipl.franchises for p in self.ipl.squads[t]} | {p for s in w.franchises if self.foreign for p in w.squads[s]} | {p for p, r in w.players.items() if r["cap_year"] is not None}
        ids = [p for p in ids if w.players[p]["retired"] is None and w.players[p]["nation"] == self.nation and w.players[p]["overseas"] == self.foreign
               and w.age(p) <= INDIA_AGE and not (p == ME and self.abroad)]
        return self.rows(sorted(set(ids) | ({ME} if self.looked_at(fmt) else set())), fmt)

    @staticmethod
    def shortlist(rows: list[dict]) -> list[dict]:
        """The best of each kind (never only the best forty: they could all be batters), and he."""
        most, out = dict(LISTED), []
        for r in rows:
            if most[r["group"]] or r["id"] == ME:
                most[r["group"]] = max(0, most[r["group"]] - 1)
                out.append(r)
        return out

    def indians(self, fmt: str = FMT) -> list[dict]:
        return self.shortlist(self.all_indians(fmt))

    def india(self, fmt: str = FMT, rows: list[dict] | None = None) -> list[dict]:
        """India's squad of 15 for the winter: the best XI, then cover for each kind. Men of the XI have r["xi"]."""
        rows = self.indians(fmt) if rows is None else rows
        xi = {p.id for p in self.pick([r["p"] for r in rows], fmt) or [r["p"] for r in rows[:11]]}
        squad = [{**r, "xi": True} for r in rows if r["id"] in xi]
        fast = lambda r: r["group"] == "bowl" and r["p"].bowl_type != "spin"
        short = sum(map(fast, squad)) < PACE_BOWLERS          # the squad always has its fast bowlers
        for ok in (lambda r: r["group"] == "wk", lambda r: r["group"] == "bat", fast, fast if short else lambda r: r["group"] == "bowl"):
            have = {r["id"] for r in squad}
            squad.append(next((r for r in rows if ok(r) and r["id"] not in have), None) or next(r for r in rows if r["id"] not in have))
        return squad

    def india_queue(self, fmt: str, rows: list[dict] | None = None, squad: list[dict] | None = None) -> dict:
        """How near he is to his country's squad in a format, as it would be picked today: his place among the men of his kind, who
        is just ahead, and why he is in it or not."""
        rows = self.all_indians(fmt) if rows is None else rows
        squad = self.india(fmt, self.shortlist(rows)) if squad is None else squad
        mine = next(r for r in rows if r["id"] == ME)
        word, kind = ROLE_WORDS[mine["group"]], [r for r in rows if r["group"] == mine["group"]]
        rank, got = kind.index(mine) + 1, next((r for r in squad if r["id"] == ME), None)
        men = [r for r in squad if r["group"] == mine["group"]]
        why = f"You are {pathway_nth(rank)} of the {len(kind)} {word} they can pick from. "
        if got:
            why += f"The squad has {len(men)} of them, and you are {'in their best XI' if got.get('xi') else 'there as cover'}."
        elif not men:
            why += "None of them made the best XI, and the cover is a keeper, a batter and two bowlers." if mine["group"] == "ar" else f"The squad has no {word}."
        else:
            last = min(men, key=lambda r: r["value"])
            gap = round(last["value"] - mine["value"], 1)
            why += f"The squad has {len(men)}. " + (f"You are {gap} runs a match behind the last of them, {last['name']}." if gap > 0 else
                                                   f"You are rated no lower than {last['name']}, but they wanted another balance of the side.")
        return {"group": word, "rank": rank, "of": len(kind), "in": bool(got), "xi": bool(got and got.get("xi")), "n": len(men), "why": why,
                "listed": rank <= LISTED[mine["group"]], "ahead": self._queue(rows, mine, True, True)["ahead"]}

    def _india_key(self, fmt: str) -> str:
        return "india" if fmt == FMT else f"india_{fmt}"

    def india_card(self) -> dict | None:
        """The card of his place for his country, one row a format, from the day he first plays for his state."""
        if self.over or not any(self.looked_at(f) for f in FORMATS):
            return None
        was, out = self.flags.get("india_was") or {}, []
        for fmt in FORMATS:
            row = {"fmt": INDIA_WORDS[fmt], "looked": self.looked_at(fmt)}
            if row["looked"]:
                row.update(self.india_queue(fmt), help=self._helps(fmt)["skill"])
                named = self.picked.get(self._india_key(fmt))       # this winter's squad, once it is named
                row["named"] = None if named is None else ME in named
                row["up"] = was[fmt] - row["rank"] if fmt in was else None
            out.append(row)
        return {"nation": self.nation, "rows": out}

    def _naming(self, fmt: str) -> dict:
        """The day the squad is named: who is in it, and why he is or is not."""
        squad = self.india(fmt)                # the same men as _call_up took: nothing has happened since
        q = self.india_queue(fmt, squad=squad)
        what = INDIA_WORDS[fmt]
        return {"title": f"{self.nation}'s {what} squad", "in": q["in"], "text": ("You are in it. " if q["in"] else "You are not in it. ") + q["why"],
                "squad": [{"name": r["name"], "group": r["group"], "xi": bool(r.get("xi")), "me": r["id"] == ME} for r in squad], "ahead": q["ahead"],
                "help": None if q["in"] else self._helps(fmt)["skill"]}

    def _call_up(self, k: str) -> bool:
        if k in abroad.WINDOWS:
            return abroad.sign(self, k)
        if k == "u19wc":
            men = self.rows([*pathway.players(self._u19_men(self.nation), self.year), ME])
            ok = self.good_enough(men, next(r for r in men if r["id"] == ME))
            if ok:
                self.mark("u19wc", f"Picked for {self.nation} Under-19 at the World Cup.")
            return ok
        fmt = FORMAT.get(k, FMT)
        key = self._india_key(fmt)
        ids = self.picked.get(key)
        if ids is None:
            rows = self.all_indians(fmt)
            squad = self.india(fmt, self.shortlist(rows))
            ids = self.picked[key] = [r["id"] for r in squad]
            if ME in ids:
                self.mark("india", f"Picked for {self.nation}.")
            elif self.looked_at(fmt):
                q = self.india_queue(fmt, rows, squad)
                self.say(f"Not in {self.nation}'s {INDIA_WORDS[fmt]} squad: {pathway_nth(q['rank'])} of {q['of']} {q['group']}, and it has {q['n'] or 'none'}.")
        return ME in ids

    # ---------------------------------------------------------------- the sides
    def _youth_men(self, side: str, level: str) -> list[dict]:
        """A state's Under-19 or Under-23 side of this season."""
        if level == "u19":
            return self._u19_men(side)
        std = (pathway.U23_STATE[0] - (4 if side in self.world.plate else 0), pathway.U23_STATE[1])
        return pathway.side(self._rng("u23", self.year, side), self._names(side), std, self.year, f"v{self.year}-{side}-", ages=(19, 22), nation=self.nation)

    def _u19_men(self, side: str) -> list[dict]:
        """An Under-19 side of this season (a state, or a nation): made from the seed, the same whenever asked."""
        key = (self.year, side)
        if getattr(self, "_u19_key", None) is None or self._u19_key[0] != self.year:
            self._u19_key, self._u19_cache = key, {}
        if side not in self._u19_cache:
            rng = self._rng("u19", *key)
            if side in pathway.U19_NATIONS:
                pool = self._names(self.state) if side == self.nation else pathway.nation_names(side)
                std = (pathway.U19_NATION[0] + pathway.U19_NATIONS[side], pathway.U19_NATION[1])
                nation = side
            else:
                pool, nation = self._names(side), self.nation
                std = (pathway.U19_STATE[0] - (4 if side in self.world.plate else 0), pathway.U19_STATE[1])
            self._u19_cache[side] = pathway.side(rng, pool, std, self.year, f"u{self.year}-{side}-", nation=nation)
        return self._u19_cache[side]

    def _me(self):
        p = self.world.engine_player(ME)
        self._mark(p)
        return p

    def _mark(self, p) -> None:
        self._live.append(p)
        self._refresh()

    def experience(self, pid: str, fmt: str) -> int:
        """What a selector of domestic one-day or longer cricket counts as a man's experience: his internationals in the
        format, and no less than a beginner has. Not his T20s, which are what in_format carries over: the selection
        models are fitted on matches in the format, and with T20s the best man of a side could be left out all year."""
        if pid == ME:
            n = sum(self.totals.get(k, {}).get("m", 0) for k in FOR_INDIA if FORMAT.get(k) == fmt)
        else:
            rec = self.world.players[pid]
            n = 0 if rec.get("made") else rated_player(fmt, rec["src"]).caps
        return max(growth.SCHOOL, n)

    def _format_man(self, pid: str, fmt: str):
        """He or another man of the world, for a one-day match or a Test: as good as he is, picked on what is thought of him."""
        p = self.in_format(pid, fmt)
        if pid == ME:
            self._mark(p)
        else:
            p.seen_as = self.in_format(pid, fmt, True)
            if self.event and self.event["comp"] in AT_HOME:
                p.seen_as.caps = self.experience(pid, fmt)
        return p

    def _open(self, k: str) -> None:
        """A competition begins."""
        rng = self._rng("draw", self.year, k)
        ev = {"comp": k, "played": 0, "seen": [], "team": None, "label": f"{self.labels.get(k, k)} {self.world.season_label}",
              "seed": zlib.crc32(f"{self.seed}|{k}|{self.year}".encode()), "mine": [], "next": None, "table": None}
        if k == "district":
            ev.update(team=self.club, total=29)
        elif k == "u19":
            others = [s for s in self.world.franchises if s != self.state]
            rng.shuffle(others)
            teams = [self.state, *others[:U19_TEAMS - 1]]
            rng.shuffle(teams)
            ev.update(team=f"{self.state} Under-19", teams=teams, total=len(teams) * (len(teams) - 2) // 4 + 3 if len(teams) % 2 == 0 else (len(teams) - 1) ** 2 // 4 + 3)
        elif k in SIDES_IN:
            home = self.club if k in LOCAL else self.state
            others = [s for s in (self.clubs if k in LOCAL else self.world.franchises) if s != home]
            rng.shuffle(others)
            teams = [home, *others[:SIDES_IN[k] - 1]]
            rng.shuffle(teams)
            n = len(teams)
            ev.update(team=home if k in LOCAL else f"{home} Under-{k[1:3]}", teams=teams,
                      total=n * (n - 1) // 2 + 1 if k in LOCAL else sum(g * (g - 1) // 2 for g in ((n + 1) // 2, n // 2)) + 3 if n >= YOUTH_GROUPS else n * (n - 1) // 2 + 3)
        elif k == "u19wc":
            teams = [self.nation, *rng.sample([n for n in pathway.U19_NATIONS if n != self.nation], 7)]
            rng.shuffle(teams)
            ev.update(team=f"{self.nation} Under-19", teams=teams, total=15, label=f"Under-19 World Cup {self.year + 1}")
        elif k == "state":
            ev.update(team=self.state if self.in_state() else None, total=self.world.match_total())
        elif k == "oneday":
            teams = self._one_day_teams()
            n, both = len(teams), len(teams) > ONE_LEAGUE
            ev.update(team=self.home("odi"), teams=teams, total=(sum(g * (g - 1) // 2 for g in ((n + 1) // 2, n // 2)) if both else n * (n - 1) // 2) + 3) if self.foreign else \
                ev.update(team=self.state, teams=teams, total=ONE_DAY[0] * ONE_DAY[1] * (ONE_DAY[1] - 1) // 2 + 7)
        elif k == "ranji":
            teams = self._one_day_teams("ranji", RANJI)
            n = len(teams)
            ev.update(team=self.home("test"), teams=teams, total=n * (n - 1) // 2 + ((home_league.LONGER[self.nation][2] == "final") if self.foreign else 3))
            if self.nation == "England":
                div = home_league.division(self.home("test"), teams)[0]
                ev["label"] = f"{self.labels[k]} {div} {self.world.season_label}"
        elif k == "ipl":
            ev.update(team=self.team(), total=self.world.background_matches(), label=f"IPL {self.ipl.season_label}")
        elif k in abroad.WINDOWS:
            ev.update(abroad.event(self, self.picked[k]))
        elif k in SERIES:
            sides = pathway.opponents(self.nation, FORMAT.get(k, FMT))
            opp = sides[(self.year + 3 * (k == "odis") + self._rng("tour").randrange(len(sides))) % len(sides)]
            teams = [self.nation, opp] if k != "tests" or self.year % 2 else [opp, self.nation]          # Tests: home and away in turn
            ev.update(team=self.nation, teams=teams, total=SERIES[k],
                      label=f"{teams[0]} v {teams[1]}, {({'odis': 'ODIs, ', 'tests': 'Tests, '}).get(k, '')}{self.year + 1}")
        elif k in ("worldcup", "odiwc"):
            teams = [self.nation, *pathway.opponents(self.nation, FMT)]
            rng.shuffle(teams)
            ev.update(team=self.nation, teams=teams, total=15, label=f"{COMP_LABEL[k]} {self.year + 1}")
        self.event = ev

    def _one_day_teams(self, k: str = "oneday", n: int = ONE_DAY[0] * ONE_DAY[1]) -> list[str]:
        """The states of the one-day trophy or his Ranji group: his, and the best others. (The real one has them all; the rest would only
        be matches nobody sees.)"""
        w = self.world
        if self.foreign:
            teams = sorted({home_league.plays_for(self.nation, s) for s in w.franchises})
            if k == "ranji" and self.nation == "England":
                teams = home_league.division(self.home("test"), teams)[1]
            self._rng(k, self.year).shuffle(teams)
            return teams
        order = [s for s in [*w.elite(), *w.plate] if s != self.state]
        self._rng(k, self.year).shuffle(order)
        teams = [self.state, *sorted(order, key=lambda s: s in w.plate)[:n - 1]]
        self._rng(f"{k} groups", self.year).shuffle(teams)
        return teams

    def _made_side(self, label: str, men: list[dict], me: bool, fmt: str = FMT) -> dict:
        ps = pathway.players(men, self.year, fmt)
        return {"name": label, "nation": self.nation, "squad": ps + ([self._me() if fmt == FMT else self._format_man(ME, fmt)] if me else [])}

    def _club_sides(self, fmt: str, clubs: list[str]) -> list[dict]:
        """The local sides; he has the place of a man of his kind in his."""
        mine = self._my_place()
        return [self._made_side(c, [m for m in self.clubs[c] if c != self.club or m["id"] != mine], c == self.club, fmt) for c in clubs]

    def _grounds(self) -> dict:
        """Longer matches between sides of one country: on its Test grounds, with nobody at home."""
        grounds = list(home_grounds().get(self.nation, []))
        self._rng("grounds", self.year).shuffle(grounds)
        return {"venues": grounds} if grounds else {}

    def _nation(self, n: str, fmt: str = FMT) -> dict:
        if fmt != FMT:
            return {"name": n, "squad": [self._format_man(pid, fmt) for pid in self.picked[f"india_{fmt}"]] if n == self.nation else
                    [rated_player(fmt, pid) for pid in (pathway.odi_squads() if fmt == "odi" else pathway.test_squads())[n]]}
        if n == self.nation:
            return {"name": n, "squad": [self._me() if pid == ME else self.world.match_player(pid) for pid in self.picked["india"]]}
        return {"name": n, "squad": [rated_player(FMT, pid) for pid in pathway.t20_squads()[n]]}

    def _args(self) -> tuple:
        """The function that plays the competition, and its arguments."""
        ev, w, self._live = self.event, self.world, []
        k, fmt = ev["comp"], FORMAT.get(ev["comp"], FMT)
        common = {"fmt": fmt, "seed": ev["seed"]}
        dom = {**common, "comp": w.league, "year": w.cond_year(), "win_points": 4}
        intl = {**common, "comp": {FMT: "t20i_full", "odi": "odi", "test": "test"}[fmt], "year": w.cond_year()}
        if k in ("oneday", "ranji") and self.foreign:
            specs = [self._state_side(s, fmt) for s in ev["teams"]]
            if k == "oneday":
                return play_tournament, {**intl, "teams": specs, "groups": 2 if len(specs) > ONE_LEAGUE else None, "knockout": "semis", "win_points": 4}
            _, _, end, comp = home_league.LONGER[self.nation]
            return play_tournament, {**intl, "comp": comp, "teams": specs, "knockout": end, **self._grounds(), "match_kw": {"days": DAYS[k]}}
        if k == "oneday":
            specs = [{"name": s, "squad": [self._format_man(pid, fmt) for pid in self.squad_of(s, fmt)]} for s in ev["teams"]]
            return play_tournament, {**intl, "teams": specs, "groups": ONE_DAY[0], "knockout": "qf", "win_points": 4}
        if k == "ranji":                       # on India's Test grounds, with nobody at home
            specs = [{"name": s, "nation": s, "squad": [self._format_man(pid, fmt) for pid in self.squad_of(s, fmt)]} for s in ev["teams"]]
            return play_tournament, {**intl, "teams": specs, "knockout": "semis", **self._grounds(), "match_kw": {"days": DAYS[k]}}
        if k in SIDES_IN:
            specs = self._club_sides(fmt, ev["teams"]) if k in LOCAL else \
                [self._made_side(f"{t} Under-{k[1:3]}", self._youth_men(t, k[:3]), t == self.state, fmt) for t in ev["teams"]]
            args = {**intl, "teams": specs, "knockout": "final" if k in LOCAL else "semis",
                    **({"groups": 2} if k in YOUTH and len(specs) >= YOUTH_GROUPS else {})}
            return play_tournament, {**args, **self._grounds(), "match_kw": {"days": DAYS[k], "first_innings": True, **({"first_overs": FIRST_OVERS, "last_hour": False} if DAYS[k] == 2 else {})}} if fmt == "test" else {**args, "win_points": 4}
        if k == "abroad":
            return play_tournament, {**abroad.args(self, abroad.deal(self), self._me()), "seed": ev["seed"]}
        if k == "district":
            return play_tournament, {**dom, "teams": self._club_sides(FMT, list(self.clubs)), "knockout": "final"}
        if k in ("u19", "u19wc"):
            home = self.state if k == "u19" else self.nation
            specs = [self._made_side(f"{t} Under-19", self._u19_men(t), t == home) for t in ev["teams"]]
            return play_tournament, {**(dom if k == "u19" else intl), "teams": specs, "groups": U19_GROUPS, "knockout": "semis"}
        if k in ("state", "ipl"):
            c = w if k == "state" else self.ipl
            args = {"teams": c.specs(), **c.play_args()}
            for sp in args["teams"] + ((args.get("plate") or {}).get("teams") or []):
                for p in sp["squad"]:
                    if p.id == ME:
                        self._mark(p)
            return play_tournament, args
        specs = [self._nation(t, fmt) for t in ev["teams"]]
        if k in SERIES:
            return play_series, {**intl, "team_a": specs[0], "team_b": specs[1], "n": SERIES[k]}
        return play_tournament, {**intl, "teams": specs, "groups": 2, "knockout": "semis"}

    def _my_place(self) -> str:
        """The man of his club he takes the place of: the weakest of his own kind."""
        men, mine = self.clubs[self.club], self.me["type"]
        g = lambda t: "wk" if growth.TYPES[t].get("keeper") else "bowl" if growth.TYPES[t].get("bowls", 0) >= 3.4 else \
            "ar" if growth.TYPES[t].get("bowls") else "bat"
        same = [m for m in men if g(m["type"]) == g(mine)] or men
        friend = self.flags.get("friend", {}).get("id")
        return min([m for m in same if m["id"] != friend] or same, key=growth.overall)["id"]

    # ---------------------------------------------------------------- playing
    def play(self, cards: dict, man: OneMan | None = None, on_match=None, matches: int | None = 1) -> bool:
        """Play the open competition on, past `matches` more matches of his side (None: all of them), up to the start of
        the next one. cards: the matches played so far (number -> card), added to. man: his controller (Man: nobody
        plays his balls). True when the competition is over."""
        t = self.todo()
        if t["kind"] != "comp":
            raise ValueError("There is no match to play now.")
        ev = self.event
        fn, args = self._args()
        if ev["team"] and man is None:
            man = Man(ev["team"], ME, manual=set())
        if man is not None:
            man.career = self
        if self.leads_now():
            for sp in args.get("teams") or [args["team_a"], args["team_b"]]:
                if sp["name"] == ev["team"]:
                    sp["captain"] = ME
        for no in sorted(cards):               # a card kept without its career (the program stopped between the two)
            if ev["team"] in cards[no]["teams"] and no not in ev["seen"]:
                self._after(cards[no], man)
        left = [matches]

        def got(card):
            cards[card["match_no"]] = card
            ev["played"] = len(cards)
            if ev["team"] in card["teams"]:
                self._after(card, man)
                if left[0] is not None:
                    left[0] -= 1
            if on_match:
                on_match(card)

        def before(m):
            if ev["team"] in m["teams"]:
                ev["next"] = {**m, "opp": next(x for x in m["teams"] if x != ev["team"])}
                if left[0] is not None and left[0] <= 0:
                    raise Pause
        try:
            res = fn(**args, on_match=got, before=before, played=cards, control={ev["team"]: man} if ev["team"] else None)
        except Pause:
            ev["table"] = self._table(cards)
            return False
        self._finish(res)
        return True

    def _table(self, cards: dict) -> list[dict] | None:
        """The table of his group so far."""
        ev = self.event
        if ev["comp"] in SERIES or not ev["team"]:
            return None
        league = [c for c in cards.values() if not c["knockout"]]
        mine = next((c["stage"] for c in league if ev["team"] in c["teams"]), None)
        rows = [c for c in league if c["stage"] == mine]
        make = test_table if FORMAT.get(ev["comp"]) == "test" else lambda rows, names: points_table(
            rows, names, 4 if ev["comp"] in (*LOCAL, *YOUTH, "state", "oneday") else 2)
        names = sorted({t for c in rows for t in c["teams"]})
        return [{k: r[k] for k in ("team", "played", "won", "lost", "drawn", "points", "nrr") if k in r}
                for r in make(rows, names)]

    def _event_base(self) -> dict:
        """The scoring of the cricket being played."""
        d = abroad.deal(self)
        if self.foreign and self.event["comp"] == "ranji":
            return baseline("test", home_league.LONGER[self.nation][3], self.world.cond_year())
        return abroad.base(self, d) if d else self._base(FORMAT.get(self.event["comp"], FMT))

    def _mark_of(self, m: dict) -> float:
        """His match in runs against an ordinary man's at this level of cricket."""
        fmt = FORMAT.get(self.event["comp"], FMT)
        long = fmt == "test"
        b = self._event_base()["all" if long else "middle"]
        dv = b["runs"] / b["wkt"] if long else WICKET_VALUE[fmt]
        v = 0.0
        for x in m["bat"]:
            v += x["runs"] - b["runs"] * x["balls"] - dv * (bool(x["out"]) - b["wkt"] * x["balls"])
        for x in m["bowl"]:
            v += b["runs"] * x["balls"] - x["runs"] + dv * (x["wickets"] - b["wkt"] * x["balls"])
        return round(growth.clamp(v * (LONG_MARK if long else 1), -25, 40), 1)

    def _after(self, card: dict, man: OneMan | None) -> bool:
        """A match of his side is over. Was he in it?"""
        ev, k = self.event, self.event["comp"]
        ev["seen"].append(card["match_no"])
        xi = {p["id"] for ps in card["xi"].values() for p in ps} | {v.get(x) for v in (card.get("impact_player") or {}).values() if v
                                                                     for x in ("in_id", "out_id")}
        # kept on the card: a match counted again after a stop is judged on what he was told then
        told, played = card.setdefault("told", list(getattr(man, "told", ()))), ME in xi
        if man is not None:
            man.told.clear()
        winner = card["result"].get("winner")
        won = winner == ev["team"]
        opp = next(t for t in card["teams"] if t != ev["team"])
        row = {"s": self.world.season_label, "c": k, "no": card["match_no"], "stage": card["stage"], "team": ev["team"], "opp": opp,
               "won": won, "text": card["result"]["text"], "in": played}
        ev["mine"].append(row)
        if not played:
            if self.life["injury"]:
                row["hurt"] = self.life["injury"]["what"]
                life.heal(self, 1)
                self._refresh()
            return False
        m = his_match(card, ME)
        row.update(bat=[[x["runs"], x["balls"], int(bool(x["out"])), x["fours"], x["sixes"]] for x in m["bat"]],
                   bowl=[[x["wickets"], x["runs"], x["balls"]] for x in m["bowl"]], ct=m["catches"],
                   pom=(card.get("player_of_match") or {}).get("id") == ME, mark=self._mark_of(m))
        self._count(row)
        if self.owe and k not in LOCAL:
            self.owe -= 1
        self.form.append(row["mark"])
        del self.form[:-FORM_N]
        lead = self.leads_now()
        ways = (1 if won else -1.2 if winner else 0) if lead else self._followed(told, m)      # a captain is judged on results; a draw is neither
        row["trust"] = round(growth.clamp(ways * 1.5 + (0.5 if won else 0) + (1 if row["mark"] > 8 else -0.5 if row["mark"] < -8 else 0), -4, 5), 1)
        self.trust = round(growth.clamp(self.trust + row["trust"] - (self.trust - 50) * 0.02, 0, 100), 1)
        self.work += 0.045 * growth.clamp(1 + (self.standard(k) - growth.overall(self.me)) / 30, 0.4, 1.6) * self.share(k)
        life.after_match(self, row)
        self._refresh()                        # the selectors saw it too
        self.log.append(row)
        del self.log[:-600]
        if k not in LOCAL:
            for side, worth in (("bat", lambda x: (max((b[0] for b in x["bat"]), default=0),)),
                                ("bowl", lambda x: max(((b[0], -b[1]) for b in x["bowl"]), default=(0, 0)))):
                if row[side]:
                    self.best[side] = sorted([*self.best[side], row], key=worth, reverse=True)[:5]
        return True

    @staticmethod
    def share(k: str) -> float:
        """What a match counts for in what he learns, how high he may go and his injuries."""
        return SHARE if k in SIDES_IN else 1.0

    def _refresh(self) -> None:
        fmt = FORMAT.get(self.event["comp"]) if self.event else None
        for p in self._live:
            p.seen_as = self.in_format(ME, fmt, True) if fmt else self.for_match()
            if fmt and self.event["comp"] in AT_HOME:
                p.seen_as.caps = self.experience(ME, fmt)
            p.overseas = p.seen_as.overseas = bool(self.event) and self.event["comp"] in (("abroad", "ipl") if self.foreign else ("abroad",))

    def _followed(self, told: list[dict], m: dict) -> int:
        """Did he do what his captain asked, whatever came of it? A count over what he was told."""
        out = 0
        quick, slow, tight, loose, last_n = PLAN_RATES[FORMAT.get(self.event["comp"], FMT)]
        for i, t in enumerate(told):
            end = next((x for x in told[i + 1:] if x["side"] == t["side"] and x["innings"] == t["innings"]), None)
            last = [x for x in m[t["side"]] if x["innings"] == t["innings"]]
            if not last:
                continue
            e = end or {"balls": last[-1]["balls"], "runs": last[-1]["runs"], "wkts": last[-1].get("wickets", 0)}
            n, r = e["balls"] - t["balls"], e["runs"] - t["runs"]
            if n < 4:
                continue
            rate, careful = r / n, t["bars"][1] <= 5
            if t["side"] == "bat":
                gone = end is None and last[-1]["out"]
                out += (1 if not gone or n >= last_n else -1) if careful else (1 if rate >= quick else -1 if rate < slow else 0)
            else:
                w = e.get("wkts", 0) - t["wkts"]
                out += (1 if rate <= tight else -1 if rate > loose else 0) if careful else (1 if w > 0 else 0)
        return max(-2, min(3, out))

    def _count(self, row: dict) -> None:
        """A match into his figures: by competition, and by competition and season."""
        for key in (row["c"], f"{row['c']}|{row['s']}"):
            t = self.totals.setdefault(key, {"m": 0, "won": 0, "pom": 0, "inns": 0, "no": 0, "runs": 0, "balls": 0, "fours": 0, "sixes": 0,
                                             "f50": 0, "f100": 0, "hs": 0, "hs_no": False, "overs": 0, "conc": 0, "w": 0, "best": [0, 0],
                                             "w4": 0, "w5": 0, "ct": 0})
            t["m"], t["won"], t["pom"], t["ct"] = t["m"] + 1, t["won"] + row["won"], t["pom"] + row["pom"], t["ct"] + row["ct"]
            for r, b, out, f, x in row["bat"]:
                t["inns"] += 1
                t["no"] += not out
                for a, v in (("runs", r), ("balls", b), ("fours", f), ("sixes", x)):
                    t[a] += v
                t["f100"] += r >= 100
                t["f50"] += 50 <= r < 100
                if (r, not out) > (t["hs"], t["hs_no"]):
                    t["hs"], t["hs_no"] = r, not out
            for w, r, b in row["bowl"]:
                t["overs"], t["conc"], t["w"] = t["overs"] + b, t["conc"] + r, t["w"] + w
                t["w5" if w >= 5 else "w4"] += w >= 4
                if t["best"] == [0, 0] or (w, -r) > (t["best"][0], -t["best"][1]):
                    t["best"] = [w, r]
        k, where = row["c"], self.labels[row["c"]]
        vs = f"against {row['opp']}"
        firsts = {"state": f"{'D' if self.foreign else 'State d'}ebut for {self.state}, {vs}.", "ipl": f"IPL debut for {row['team']}, {vs}.",
                  "series": f"{self.nation} debut, {vs}.", "worldcup": f"World Cup debut, {vs}.",
                  "oneday": f"One-day debut for {row['team']}, {vs}.", "odis": f"ODI debut, {vs}.",
                  "abroad": f"A first match abroad, for {row['team']}, {vs}.", "ranji": f"{where} debut for {row['team']}, {vs}.", "tests": f"Test debut, {vs}.", "odiwc": f"ODI World Cup debut, {vs}."}
        if k in firsts:
            self.mark(f"debut_{k}", firsts[k])
            if k in FOR_INDIA and self.rec["cap_year"] is None:
                self.rec["cap_year"] = self.year
        for r, *_ in row["bat"]:
            if r >= 50:
                self.mark(f"50_{k}", f"A first fifty in the {where}: {r} {vs}.")
            if r >= 100:
                self.mark(f"100_{k}", f"A first hundred in the {where}: {r} {vs}.")
        for w, r, _ in row["bowl"]:
            if w >= 4:
                self.mark(f"4w_{k}", f"{w} for {r} {vs} in the {where}.")

    def _finish(self, res: dict) -> None:
        """The competition is over: the world's books, what was seen of him, and a line for his."""
        ev, k, w = self.event, self.event["comp"], self.world
        if k == "state":
            w.record(res)
        elif k == "ipl":
            w.record_ipl(res, self.flags.pop("ipl_news", None) or [])
        elif ev["mine"]:
            self._observed(res)
        champ = res.get("winner")
        mine = [r for r in ev["mine"] if r["in"]]
        line = {"season": w.season_label, "comp": k, "label": ev["label"], "team": ev["team"], "champion": champ, "m": len(mine),
                "of": len(ev["mine"]), "result": res.get("result") if k in SERIES else None}
        if ev["team"] and champ == ev["team"] and mine and k not in SERIES:
            self.say(f"Champions: {ev['team']} win the {ev['label']}.", True)
            line["won"] = True
        if not ev["team"] and champ:
            self.say(f"{champ} win the {ev['label']}.")
        if mine:
            avg = sum(r["mark"] for r in mine) / len(mine)
            par = sum(self._mark_scale(k))
            if len(mine) >= 4 and avg > par:   # he plays above himself: there is more in him than was thought
                self.me["ceiling"] = round(growth.clamp(self.me["ceiling"] + min(1.2, 0.12 * (avg - par)) * self.share(k), 0, 97), 2)
        self.history.append(line)
        self._next()
        self.todo()

    def _life(self) -> dict:
        L, w = self.life, self.world
        people = [{"who": "Coach", "name": L["coach"]}, {"who": "Captain", "name": L["captain"]} if "state" not in L["leads"] else
                  {"who": "Captain", "name": "You"}]
        for k, who in (("friend", "Friend"), ("rival", "Rival")):
            x = L[k]
            if x:
                p = w.players.get(x["id"])
                lvl = "retired" if p and p["retired"] is not None else (self.ipl._team_of(x["id"]) or w._team_of(x["id"]) or "") if p else self.club
                people.append({"who": who, "name": x["name"], "where": lvl})
        goals = [{**g, "value": life.progress(self, g)[0], "ok": life.progress(self, g)[1]} for g in L["goals"]]
        return {"money": L["money"], "earned": L["earned"], "injury": L["injury"], "goals": goals, "people": people, "leads": [self.side_name(s) for s in L["leads"]], "said": L["said"],
                "staff": [{"id": k, "label": a, "price": n, "what": t, "on": k in L["staff"], "can": k in L["staff"] or L["money"] >= n}
                          for k, (a, n, t) in life.STAFF.items()]}

    def _mark_scale(self, k: str) -> tuple:
        """What a man of his level makes of a match at this level: runs, against an ordinary man of it."""
        fmt = FORMAT.get(k, FMT)
        p = self.world.engine_player(ME) if fmt == FMT else self.in_format(ME, fmt)
        return ((self.value(p, fmt) - self._level_value(self.standard(k), fmt)) * (LONG_MARK if fmt == "test" else 1), 2.0)

    def _level_value(self, lvl: float, fmt: str = FMT) -> float:
        d = lvl - growth.overall(self.me)
        up = {**self.me, "skills": {s: growth.clamp(v + d) for s, v in self.me["skills"].items()}}
        return self.value(growth.engine_player(up, fmt), fmt)

    def _observed(self, res: dict) -> None:
        """What was seen of him in made-up or international cricket (the world's own seasons record it themselves)."""
        from . import belief
        truth = {}
        fn, args = self._args()
        for sp in args.get("teams") or [args["team_a"], args["team_b"]]:
            truth.update({p.id: p for p in sp["squad"]})
        got = belief.league_obs(res["matches"], truth, self._event_base()).get(ME, {})
        obs = self.rec["obs"]
        for side, row in got.items():
            obs[side] = belief._add(obs.get(side), row)

    # ---------------------------------------------------------------- a year ends
    def _end(self) -> dict:
        """The season in review."""
        s, goals = self.world.season_label, life.settle(self)
        rows = {k.split("|")[0]: v for k, v in self.totals.items() if k.endswith("|" + s)}
        return {"title": f"The {s} season", "age": self.age, "totals": rows, "level": round(self.level(), 1), "aged": self._aged(),
                "ceiling": growth.ceiling_words(self.me, self.age), "comps": [h for h in self.history if h["season"] == s],
                "goals": goals, "money": self.life["money"], "may_stop": self.may_stop(), "may_go": abroad.may_go(self), "must_stop": self.must_stop(),
                "text": "Nobody has a place for you any more. It is time to stop." if self.must_stop() else "The season is over."}

    def _new_year(self) -> None:
        w = self.world
        for pid, r in w.players.items():       # he, and the men who came up from his district
            if r.get("made") and r["retired"] is None:
                r["obs"] = growth.fade(r.get("obs"))
                if pid != ME:
                    growth.grow(r["made"], w.age(pid), 1.0)
        w.advance()
        left = pathway.district_year(self.clubs, self._rng("clubs", self.year), self._names(self.state), self.year, nation=self.nation, keep=
                                     tuple(x for x in (self.flags.get("friend", {}).get("id"),) if x))
        friend = next((m for m in self.clubs[self.club] if m["id"] == self.life["friend"]["id"]), None)
        if friend and growth.overall(friend) >= FRIEND_UP:     # he goes up too, when he is good enough
            left = [friend] + left
            self.clubs[self.club].remove(friend)
            self.clubs[self.club].append(pathway.man(self._rng("friend", self.year), friend["type"], self._names(self.state), set(),
                                                     28, 17, self.year, f"df-{self.year}", self.nation))
        self._joined(left)
        self.picked, self.u19, self.work = {}, False, min(self.work, 0.2)
        life.new_year(self)
        self.flags["india_was"] = {f: self.india_queue(f)["rank"] for f in FORMATS if self.looked_at(f)}       # to say if he has moved up

    def friend_state(self) -> str:
        return self.world._team_of(self.life["friend"]["id"]) or self.state

    # ---------------------------------------------------------------- another state
    def _states(self) -> list[tuple[str, float, bool]]:
        """The other states: (name, how good its squad is thought to be, would he get a place in it)."""
        if getattr(self, "_st_key", None) != (self.year, self.step, self.state):
            self._st_key, self._st = (self.year, self.step, self.state), []
            me = self.rows([ME])[0]
            for s in self.world.franchises:
                rows = self.rows([p for p in self.locals(s) if p != ME])
                top = [r["value"] for r in rows][:13]
                self._st.append((s, sum(top) / max(1, len(top)), self.good_enough([*rows, me], me, entry=MOVE_ENTRY)))
        return self._st

    def weaker(self) -> str | None:
        """The best of the weaker states that would have him, of the few that look for a man from outside this year."""
        mine = next(v for s, v, _ in self._states() if s == self.state)
        look = self._rng("looking", self.year).sample(sorted(self.world.franchises), LOOKING)
        got = [(v, s) for s, v, ok in self._states() if ok and v < mine and s != self.state and s in look]
        return max(got)[1] if got else None

    def stronger(self) -> str | None:
        mine = next(v for s, v, _ in self._states() if s == self.state)
        got = [(v, s) for s, v, ok in self._states() if ok and v > mine + 0.8 and s != self.state]
        return min(got)[1] if got else None

    def move(self, to: str) -> None:
        was, w = self.state, self.world
        self.flags.pop("place", None)          # the new side has its own trials
        inn = w.squads[was].pop(ME, None) is not None
        self.state = to
        if inn or next(ok for s, _, ok in self._states() if s == to):
            w.squads[to][ME] = 0
            self.owe = CHANCE
            self.flags["signed"] = to          # they asked for him: he keeps his place at his first trials there
            if "state" in self.life["leads"]:
                self.life["leads"].remove("state")
            self.mark("state_squad", f"Picked in the {to} squad for the first time.")
        self.clubs = pathway.district(self._rng("district", to, self.year), self._names(to), self.year, self.nation, to)
        for i, m in enumerate(m for men in self.clubs.values() for m in men):
            m["id"] = f"dm{self.year}-{i:03d}"
        self.club = self._rng("club", to, self.year).choice(list(self.clubs))
        self.life["rival"], self.life["stuck"], self.life["captain"] = None, 0, self._rng("captain", to).choice(life.CAPTAINS)
        life.pick_people(self)
        self.trust = min(self.trust, 55.0)
        self.say(f"Moves from {was} to {to}.", True)

    def scouted(self, balls: int) -> None:
        """Selectors watch him: a record of this many balls at what he really is."""
        from . import belief
        main = growth.TYPES[self.me["type"]]["main"]
        got = belief.outside_obs(self.world.engine_player(ME), {s: balls for s in main}, self._base(), self._rng("scout", self.year, self.part))
        for side, row in got.items():
            self.rec["obs"][side] = belief._add(self.rec["obs"].get(side), row)

    # ---------------------------------------------------------------- the end
    def may_stop(self) -> bool:
        return self.age >= STOP_AGE

    def must_stop(self) -> bool:
        """Nobody picks him any more, or he is simply too old."""
        return self.age >= LAST_AGE or (self.age >= 33 and self.life["stuck"] >= 2 and not self.any_state() and not self.team())

    def retire(self) -> None:
        w = self.world
        self.say(f"{self.name} retires at {self.age}.", True)
        rec = self.record()
        for squads in (w.squads, self.ipl.squads):
            for sq in squads.values():
                sq.pop(ME, None)
        self.ipl.free.pop(ME, None)
        self.rec["retired"], self.rec["left"] = self.year, "retired"
        self.over = {"age": self.age, "season": w.season_label, **rec}

    def next_world(self) -> StateCareer:
        """This world a year on, for another player to start in. He stays in its books under another id."""
        if not self.over:
            raise ValueError("His career is not over yet.")
        n = 1 + sum(p.startswith("was-me-") for p in self.world.players)
        text = json.dumps(self.world.to_json()).replace(f'"{ME}"', f'"was-me-{n}"')
        w = type(self.world).from_json(json.loads(text))
        w.advance()
        return w

    def record(self) -> dict:
        """The career in one page: its best, its place in the books, and a rating of it."""
        t = self.totals
        big = {k: t[k] for k in COMPS if k in t}
        inns = [(r["bat"][0][0], not r["bat"][0][2], r) for r in self.best["bat"]]
        ranks = {}
        for name, c in ((self.state, self.world), ("IPL", self.ipl)):
            rows = [(pid, x) for pid, x in c.stats.items()]
            mine = c.stats.get(ME)
            if mine:
                for k in ("runs", "wkts"):
                    if mine[k]:
                        ranks[f"{self.labels['state'] if name != 'IPL' else 'IPL'} {'runs' if k == 'runs' else 'wickets'}"] = \
                            [1 + sum(x[k] > mine[k] for _, x in rows), mine[k]]
        g = lambda k, f: t.get(k, {}).get(f, 0)
        cups = sum(bool(h.get("won")) for h in self.history)
        pts = {"state": min(12, 0.15 * (g("state", "m") + g("oneday", "m"))), "ipl": min(28, 0.2 * g("ipl", "m") + 0.08 * g("abroad", "m")), "india": min(30, 0.45 * sum(g(k, "m") for k in FOR_INDIA)),
               "best": max(0, min(20, (self.flags.get("peak", 30) - 45) * 0.45)), "cups": min(10, 2.0 * cups)}
        n = round(sum(pts.values()))
        words = next(w for at, w in ((85, "One of the greats"), (65, "A star of his time"), (45, "A fine career"), (0, self._called())) if n >= at)
        return {"rating": n, "words": words, "points": {k: round(v, 1) for k, v in pts.items()}, "ranks": ranks, "cups": cups,
                "best_bat": [r for _, _, r in inns][:5], "best_bowl": self.best["bowl"][:5], "firsts": [
                    {"season": x["season"], "age": x["age"], "text": x["text"]} for x in self.news if x.get("big")],
                "peak": self.flags.get("peak"), "earned": self.life["earned"], "totals": big}

    def _called(self) -> str:
        """An ordinary career in a few words: the best cricket he played."""
        m = lambda *ks: sum(self.totals.get(k, {}).get("m", 0) for k in ks)
        side = "state" if self.nation == "India" else "league"
        if m(*FOR_INDIA):
            return f"He played for {self.nation}"
        if m("ipl"):
            return "An IPL cricketer"
        home = m("state", "oneday", "ranji")
        if home:
            return f"A good {side} cricketer" if home >= 60 else "He played for his state" if side == "state" else f"He played for {self.state}"
        return "He played in the leagues abroad" if m("abroad") else f"A {'district' if self.labels['district'] == 'District League' else 'local'} cricketer, and proud of it"

    def _joined(self, men: list[dict]) -> None:
        """District men good enough for better cricket go to the state's squad, as anybody would."""
        w = self.world
        for m in men[:2]:
            if len(w.squads[self.state]) >= 22:
                break
            made = {k: v for k, v in m.items() if k not in ("id", "born")}
            w.players[m["id"]] = {**{k: v for k, v in self.rec.items() if k not in ("look",)}, "id": m["id"], "src": m["id"],
                                  "name": m["name"], "born": m["born"], "joined": self.year, "made_up": True, "form": {}, "teams": {},
                                  "obs": {}, "cap_year": None, "retired": None, "made": made}
            w.players[m["id"]].pop("ipl", None)
            w.squads[self.state][m["id"]] = 0
        w._draw_form()

    # ---------------------------------------------------------------- what the page shows
    def view(self) -> dict:
        t, me, ev = self.todo(), self.me, self.event
        if ev:
            t.update(next=ev["next"], table=ev["table"], mine=ev["mine"])
        kinds = growth.TYPES[me["type"]]
        show = [k for k in growth.BAT + growth.BOWL + ("fitness",) if k not in growth.BOWL or kinds.get("bowls")]
        real = {k: v for k, v in self.totals.items() if "|" not in k}
        skills = growth.now(me, self.age)["skills"]
        return {"name": self.name, "age": self.age, "season": self.world.season_label, "state": self.state, "club": self.club,
                "team": self.team(), "in_state": self.in_state(), "type": kinds["label"], "type_id": me["type"], "hand": me["hand"],
                "level": round(self.level(), 1), "aged": self._aged(), "ceiling": growth.ceiling_words(me, self.age),
                "skills": [{"id": k, "label": growth.LABELS[k], "v": round(skills[k], 1)} for k in show],
                "todo": t, "card": self.card() if not self.over else None, "india": self.india_card(), "trust": round(self.trust), "form": self.log[-FORM_N:],
                "form_runs": round(self.form_runs(), 1), "news": self.news[-40:][::-1], "totals": real, "seasons":
                {k: v for k, v in self.totals.items() if "|" in k}, "log": self.log[-60:][::-1], "history": self.history[::-1], "books": self.books(),
                "life": self._life(), "comps": self.labels, "nation": self.nation, "pace": self.pace,
                "difficulty": me.get("difficulty", "real"), "over": self.over, "abroad": self.abroad,
                "steps": self.steps(),
                "training": {"focus": [{"id": k, "label": v} for k, v in growth.FOCUS_LABEL.items()
                                       if kinds.get("bowls") or k not in ("bowling", "death", "new_ball")],
                             "effort": [{"id": "easy", "label": "Take it easy"}, {"id": "normal", "label": "Normal"}, {"id": "hard", "label": "Work hard"}]},
                "look": {"rec": self.rec.get("look"), "face": me["face"]}}

    def books(self) -> list[dict]:
        """His figures added up as the record books do: T20, List A, first-class, and what is below them."""
        out = []
        for name, comps in BOOKS.items():
            rows = [self.totals[k] for k in comps if self.totals.get(k, {}).get("inns") is not None]
            if rows:
                hs = max(rows, key=lambda r: (r["hs"], r["hs_no"]))
                out.append({"name": name, "comps": [k for k in comps if self.totals.get(k, {}).get("inns") is not None],
                            **{f: sum(r[f] for r in rows) for f in rows[0] if f not in ("hs", "hs_no", "best")}, "hs": hs["hs"], "hs_no": hs["hs_no"],
                            "best": max((r["best"] for r in rows if r["overs"]), key=lambda b: (b[0], -b[1]), default=[0, 0])})
        return out

    def steps(self) -> list[str]:
        """The parts of a year that can come up for him."""
        ways = abroad.windows(self)
        never = (YOUTH[:3] if self.age > U19_AGE else ()) + (("u19wc",) if self.age > U19_AGE else ()) + (YOUTH[3:] if self.age > U23_AGE else ()) + (LOCAL if self.team() else ())
        never += tuple(k for k, first in PICKS.items() if not self.looked_at(FORMAT.get(first, FMT)))
        never += ("auction", "ipl") if self.nation in home_league.NO_IPL else ()
        return [k for k in STEPS if (k in ways if k in abroad.WINDOWS else k in (*TRAIN, "end") if self.abroad else k not in never)]

    # ---------------------------------------------------------------- storage
    def to_json(self) -> dict:
        return {"kind": "player", **{k: getattr(self, k) for k in self.KEYS}, "world": self.world.to_json()}

    @classmethod
    def from_json(cls, d: dict) -> "PlayerCareer":
        from .state_career import load
        c = cls({}, "", _blank=True)
        for k in cls.KEYS:
            setattr(c, k, d[k])
        c.world = load(d["world"])
        if c.version < 2:                      # the year had fewer parts: he goes on where he was, the new cricket starts next season
            c.step = STEPS.index(STEPS_1[c.step])
            c.flags["formats_from"] = c.year + (c.key() != "summer")
        elif c.version < 3:                    # nor days on which India's squads are named
            c.step = STEPS.index(STEPS_2[c.step])
        c.version = VERSION
        return c


def pathway_nth(n: int) -> str:
    return f"{n}{'th' if 10 <= n % 100 <= 13 else {1: 'st', 2: 'nd', 3: 'rd'}.get(n % 10, 'th')}"


def money(lakh: int | float) -> str:
    return f"Rs {lakh / 100:.2f} crore" if lakh >= 100 else f"Rs {lakh:.0f} lakh"
