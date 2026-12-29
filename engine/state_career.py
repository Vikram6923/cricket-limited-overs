"""State career: one Mushtaq Ali Trophy state (or all 38, watched) season after season, Elite and Plate.

Start: a real season that has a Plate (2020-21, 2021-22, 2025-26 in data/domestic_seasons.json), with its groups,
format and squads. Every later season keeps that format (group sizes, knockouts, the Plate's knockout and how
many Plate sides join the Elite knockouts) and:
1. the season is played: Elite groups and knockouts, the Plate alongside (engine/tournament.py);
2. the Plate winner goes up, the lowest Elite side goes down, and next season's Elite groups are dealt by
   finishing position (champions, runners-up, then how deep each side went, then points and NRR), snake order;
3. a year passes: players age, draw a fresh form and some retire, as in franchise career (engine/career.py:
   fitted age curves, the real retirement chance at each age);
4. newcomers and moves: when the new season is one of the real ones in the data, its debutants join their states
   and players who really changed state move (a player dropped earlier in the career comes back if he really
   played); other seasons get NEWCOMERS made-up players per state (each a copy of a real SMAT debutant's rating
   profile and debut age, named from that state's players) and MOVES uncapped players aged 24-33 change state;
5. squads are kept between SQUAD_MIN and SQUAD_MAX: short squads get extra newcomers, long ones drop their
   least valuable players older than PROSPECT (runs value per match, engine/selection.py, of the player as the
   state can judge him before the season: Career.seen_player, engine/belief.py).

Optionally the IPL is played alongside (engine/ipl_link.py): after each state season the computer holds the IPL
auction and plays the IPL season, with the same players; the best uncapped performers of the Trophy enter the
auction pool, and a player under an IPL contract is never dropped by his state.

There is no auction: a state's squad carries over. Conditions and grounds are those of the newest real season
not after the one being played. State is plain JSON (Career.to_json, with "kind": "state").
"""
from __future__ import annotations

import random
import re
import zlib
from collections import Counter
from functools import lru_cache

from .career import FMT, OLDEST, Career, _seasons, check_knowledge, profile, season_leaders, tables
from .data import baseline, ratings
from .domestic import competitions
from .ipl_link import LinkedIpl
from .periods import load_years
from .selection import value_parts
from .tournament import match_count, play_tournament

COMP = "sma"
SQUAD_MIN, SQUAD_MAX = 16, 22    # real presets: 13-23 players who played a season, 15-18 on average
SHORT = 13                        # a real season's squad with fewer men gets made-up ones
NEWCOMERS = 3                     # made-up newcomers per state a season (real: 3.3-4.5 debutants per state)
MOVES = 12                        # made-up seasons: players who change state (real: 12-19 a season)
PROSPECT = 23                     # this age or younger: never dropped
ME = "me"                         # the player of a career as one player (engine/player_career.py)
DEBUT_FROM = 2019                 # made-up newcomers copy debutants from seasons Cricsheet covers fully
MOVE_AGES = (24, 33)
PLATE_NOTICE = 0.6                # IPL scouts: a Plate player's MVP points count this much


def _presets() -> dict:
    return {s["season"]: s for s in competitions().get(COMP, {}).get("seasons", [])}


def start_seasons() -> list[str]:
    """Seasons a state career can start from: those with a Plate (promotion and relegation)."""
    return [k for k, s in _presets().items() if s["format"].get("plate")]


def _label(year: int) -> str:
    return f"{year}-{(year + 1) % 100:02d}"


def _t20_years(pid: str) -> list[int]:
    return [int(y) for side in ("bat", "bowl") for y in (load_years(FMT)[side].get(pid) or {})]


@lru_cache(maxsize=None)
def between(season: str) -> dict | None:
    """A season the data has no squads for, put together from the real ones before and after it (the format is the one
    before's): the men of both played on, and changed state halfway. Of the men of one only, the matches in the data say who
    was there; the rest go, the oldest first, and come, the oldest first, in equal parts a year."""
    ps, year = {int(k[:4]): _presets()[k] for k in start_seasons()}, int(season[:4])
    a, b = max((y for y in ps if y < year), default=None), min((y for y in ps if y > year), default=None)
    if a is None or b is None or year in ps or season != _label(year):
        return None
    was, will = ({p: t["name"] for t in ps[y]["teams"] for p in t["players"]} for y in (a, b))
    part = (year - a) / (b - a)
    squads = {t["name"]: [] for t in ps[a]["teams"]}
    for p in was.keys() & will.keys():
        squads.setdefault(was[p] if part < 0.5 else will[p], []).append(p)
    born = lambda p: (profile(p, year)[0], p)
    for st in squads:
        old = sorted((p for p in was if was[p] == st and p not in will), key=born, reverse=True)
        new = sorted((p for p in will if will[p] == st and p not in was), key=born)
        stay, come = old[:round(len(old) * (1 - part))], new[:round(len(new) * part)]
        squads[st] += stay + [p for p in old if p not in stay and max(_t20_years(p), default=0) > year]
        squads[st] += come + [p for p in new if p not in come and min(_t20_years(p), default=9999) <= year]
    return {**ps[a], "season": season, "year": year, "squads": "between",
            "teams": [{"name": st, "players": sorted(ids)} for st, ids in squads.items()]}


def _first_year(pid: str, fallback: int) -> int:
    rows = load_years(FMT)
    ys = [int(y) for side in ("bat", "bowl") for y in (rows[side].get(pid) or {})]
    return min(ys) if ys else fallback


@lru_cache(maxsize=1)
def _debutants() -> tuple:
    """(player, first T20 year) for every player whose first SMAT season in the data is DEBUT_FROM or later."""
    seen, out = set(), []
    for k, s in sorted(_presets().items()):
        for t in s["teams"]:
            for pid in t["players"]:
                if pid not in seen and int(k[:4]) >= DEBUT_FROM:
                    out.append((pid, _first_year(pid, int(k[:4]))))
                seen.add(pid)
    return tuple(out)


def _money(lakh: int) -> str:
    return f"Rs {lakh / 100:.2f} crore" if lakh >= 100 else f"Rs {lakh} lakh"


def _nth(n: int) -> str:
    return f"{n}{'th' if 10 <= n % 100 <= 13 else {1: 'st', 2: 'nd', 3: 'rd'}.get(n % 10, 'th')}"


def _deal(order: list[str], labels: list[str], sizes: list[int]) -> dict:
    """Teams in finishing order into groups of the given sizes, snake order (A B C .. C B A ..)."""
    groups = {lab: [] for lab in labels}
    k = len(labels)
    seq = []
    while len(seq) < 2 * len(order) + 2 * k:
        seq += list(range(k)) + list(range(k - 1, -1, -1))
    it = iter(seq)
    for t in order:
        for i in it:
            if len(groups[labels[i]]) < sizes[i]:
                groups[labels[i]].append(t)
                break
    return groups


def _order(teams: list[str], tabs: dict, kos: list[dict], champ: str | None, ru: str | None,
           extra: dict | None = None) -> list[str]:
    """Finishing order: champions, runners-up, knockout games played, Super League points and NRR, group
    points and NRR."""
    row = {r["team"]: r for rows in tabs.values() for r in rows}
    xr = {r["team"]: r for rows in (extra or {}).values() for r in rows}
    played = {t: sum(t in k["teams"] for k in kos) for t in teams}

    def key(t):
        r, x = row.get(t, {}), xr.get(t, {})
        return (t == champ, t == ru, played[t], x.get("points", -1), x.get("nrr", 0.0),
                r.get("points", 0), r.get("nrr", 0.0), t)
    return sorted(teams, key=key, reverse=True)


class StateCareer(Career):
    KEYS = Career.KEYS + ("kind", "format", "groups", "plate")

    def __init__(self, season: str, user: str | None = None, seed: int | None = None, name: str | None = None,
                 knowledge: str = "realistic", ipl: bool = False, _blank: bool = False):
        self.kind = "state"
        self.ipl: LinkedIpl | None = None
        self.scout: list = []           # the last season's [player, MVP points] (for the IPL scouts)
        if _blank:
            return
        self.knowledge = check_knowledge(knowledge)
        pre = _presets().get(season) or between(season)
        if not pre or not pre["format"].get("plate"):
            raise ValueError("A state career starts from a season with a Plate: " + ", ".join(start_seasons()) + ".")
        f, pl = pre["format"], pre["format"]["plate"]
        self.league, self.league_label = COMP, competitions()[COMP]["label"]
        self.franchises = sorted(t["name"] for t in pre["teams"])
        if user and user not in self.franchises:
            raise ValueError("Your side must be one of the season's states.")
        self.user = user or None
        self.homes, self.max_overseas, self.mega_every = {}, 0, 1
        self.seed = seed if seed is not None else random.randrange(1 << 30)
        self.start_season = self.season_label = season
        self.year, self.real_i, self.season_no = int(season[:4]), 0, 0
        self.name = name or f"Mushtaq Ali Trophy career from {season}" + (f" - {user}" if user else "")
        self.players, self.squads, self.free = {}, {}, {}
        self.history, self.stats, self.news = [], {}, []
        self.phase, self.auction_kind = "season", None
        self.format = {"labels": list(f["groups"]), "sizes": [len(g) for g in f["groups"].values()],
                       "advance": f["advance"], "knockout": f["knockout"],
                       "plate_knockout": pl.get("knockout", "final"), "plate_advance": pl.get("advance", 0)}
        self.groups = {k: list(v) for k, v in f["groups"].items()}
        self.plate = list(pl["teams"])
        for t in pre["teams"]:
            for pid in t["players"]:
                self._add_real(pid, False)
            self.squads[t["name"]] = {pid: 0 for pid in t["players"]}
        if ipl:
            self.ipl = LinkedIpl.start(self.players, self.year + 1, self.seed, self.knowledge)
        self._draw_form()

    def add_internationals(self) -> list[str]:
        """For a start in a year that is over: the men who played for India in it or the year before, and are in no squad of
        the data (a Test man is in no T20 side), join their states. No squad drops one of them for his T20s."""
        from . import history
        near = sorted(_presets().values(), key=lambda s: abs(int(s["season"][:4]) - self.year))
        states = lambda pid: [t["name"] for s in near for t in s["teams"] if pid in t["players"] and t["name"] in self.squads]
        for pid in self.players:               # namesakes are one man in two squads of the data: he stays where he was the year before or after
            here = [st for st in self.franchises if pid in self.squads[st]]
            for st in here[1:] and set(here) - {next((s for s in states(pid)[len(here):] if s in here), here[0])}:
                del self.squads[st][pid]
        out = []
        for fmt in ("test", "odi", FMT):
            for pid, by in history._intl_years(fmt).items():
                if not any(by.get(y, {}).get("India") for y in (self.year - 1, self.year)) or not any(y >= self.year for y in by):
                    continue
                if pid not in self.players:
                    st = next(iter(states(pid)), None)
                    if not st or not ratings(FMT)["players"].get(pid):
                        continue
                    self._add_real(pid, False)
                    self.squads[st][pid] = 0
                    out.append(pid)
                self.players[pid]["nation"], self.players[pid]["keep"] = "India", True
        self._new_men(self._rng("newcomers", self.year), lambda st: SHORT - len(self.squads[st]))
        self._draw_form()
        return out

    # ---------------------------------------------------------------- a season
    def _ref(self) -> dict:
        """The real season whose conditions and grounds are used: this one, else the newest before it."""
        ps = _presets()
        here = [k for k in ps if k <= self.season_label]
        return ps[max(here)] if here else ps[min(ps)]

    def cond_year(self) -> int:
        return self._ref()["year"]

    def _spec(self, t: str) -> dict:
        return {"name": t, "squad": [self.match_player(pid) for pid in self.squads[t]]}

    def elite(self) -> list[str]:
        return [t for g in self.groups.values() for t in g]

    def specs(self) -> list[dict]:
        return [self._spec(t) for t in self.elite()]

    def play_args(self) -> dict:
        f, ref = self.format, self._ref()
        return {"fmt": FMT, "comp": COMP, "year": self.cond_year(), "rounds": 1,
                "groups": [list(g) for g in self.groups.values()], "advance": f["advance"],
                "knockout": f["knockout"], "win_points": 4, "venues": ref.get("venues") or None,
                "knockout_venues": ref.get("knockout_venues") or None,
                "plate": {"teams": [self._spec(t) for t in self.plate], "knockout": f["plate_knockout"],
                          "advance": f["plate_advance"]},
                "seed": zlib.crc32(f"{self.seed}|season|{self.year}".encode())}

    def match_total(self) -> int:
        f = self.format
        return match_count(sum(f["sizes"]), 1, [list(g) for g in self.groups.values()], f["knockout"], f["advance"],
                           {"teams": len(self.plate), "knockout": f["plate_knockout"], "advance": f["plate_advance"]})

    def record(self, res: dict, run: str | None = None) -> dict:
        """A played season into the history and statistics; promotion, relegation and next season's groups."""
        elite, plate = self.elite(), list(self.plate)
        ko = [k for k in res["knockouts"] if not k["stage"].startswith("Plate")]
        pko = [k for k in res["knockouts"] if k["stage"].startswith("Plate")]
        p = res["plate"]
        e_order = _order(elite, res["tables"], ko, res["winner"], res["runner_up"], res.get("super_league"))
        p_order = _order(plate, p["tables"], pko, p["winner"], p["runner_up"])
        up, down = res["promoted"], res["relegated"]
        me, pos = self.user, None
        if me:
            if me == res["winner"]:
                pos = "Champions"
            elif me == res["runner_up"]:
                pos = "Runners-up"
            else:
                tabs = res["tables"] if me in elite else p["tables"]
                lab, n = next((lab, i + 1) for lab, rows in tabs.items() for i, r in enumerate(rows) if r["team"] == me)
                where = "the Plate" if me in plate else f"Group {lab}"
                lost = [k["stage"] for k in res["knockouts"] if me in k["teams"] and k["winner"] != me]
                pos = f"Out in the {re.sub(r' [0-9]+$', '', lost[-1])} ({_nth(n)} in {where})" if lost \
                    else f"{_nth(n)} in {where}"
            if me == up:
                pos += ", promoted"
            elif me == down:
                pos += ", relegated"
        h = {"season": self.season_label, "year": self.year, "champion": res["winner"],
             "runner_up": res["runner_up"], "plate_winner": p["winner"], "promoted": up, "relegated": down,
             "user_pos": pos, "user_tier": ("Plate" if me in plate else "Elite") if me else None, "run": run,
             "table": e_order, **season_leaders(res)}
        self.history.append(h)
        self._add_stats(res)
        self._observe(res)
        self.scout = [[r["id"], r["balanced"]] for r in (res.get("mvp") or {}).get("balanced") or []]
        new_elite = [t for t in e_order if t != down] + [up]
        self.plate = [down] + [t for t in p_order if t != up]
        self.groups = _deal(new_elite, self.format["labels"], self.format["sizes"])
        self.phase = "advance"
        return h

    # ---------------------------------------------------------------- between seasons
    def advance(self) -> None:
        """A year passes: ageing, form, retirements; debutants and moves; squads trimmed. Then the next season."""
        self.year += 1
        self.season_no += 1
        self.season_label = _label(self.year)
        news = []
        last = self.history[-1] if self.history else {}
        news += (last.get("ipl") or {}).get("news") or []
        hz = tables()["retire"]
        gone = []
        everyone = dict.fromkeys(self.active() + (self.ipl.active() if self.ipl else []))   # IPL-only players too
        for pid in everyone:
            if self.players[pid]["retired"] is not None:
                continue
            a = self.age(pid)
            if pid == ME:                      # he says himself when he stops
                continue
            if a >= OLDEST or self._rng("retire", self.year, pid).random() < hz.get(str(a), 0.0):
                gone.append((pid, self._team_of(pid), a))
                self._leave(pid, "retired")
        news += self._retire_news([g for g in gone if g[1]])
        pre = _presets().get(self.season_label)
        news += self._real_season(pre) if pre else self._made_up_season()
        self._draw_form()
        news += self._trim()
        self.news = news
        self.phase = "season"

    def _career_score(self, pid: str) -> float:
        s = self.stats.get(pid) or {}
        return s.get("runs", 0) + 20 * s.get("wkts", 0)

    def _named(self, ids: list[str], n: int = 4) -> str:
        top = sorted(ids, key=lambda p: -self._career_score(p))[:n]
        return ", ".join(self.players[p]["name"] for p in top)

    def _retire_news(self, gone: list) -> list[str]:
        if not gone:
            return []
        mine = [(p, a) for p, t, a in gone if t == self.user]
        out = [f"{self.players[p]['name']} retires at {a} ({self.user})." for p, a in mine]
        others = [p for p, t, _ in gone if t != self.user]
        if others:
            out.append(f"{len(others)} {'other ' if mine else ''}player{'s' if len(others) > 1 else ''} retire"
                       f"{'' if len(others) > 1 else 's'}, including {self._named(others)}.")
        return out

    def _move(self, pid: str, a: str, b: str) -> None:
        del self.squads[a][pid]
        self.squads[b][pid] = 0

    def _move_news(self, moved: list) -> list[str]:
        moved = sorted(moved, key=lambda m: (self.user not in (m[1], m[2]), -self._career_score(m[0])))
        out = [f"{self.players[p]['name']} moves from {a} to {b}." for p, a, b in moved[:8]]
        if len(moved) > 8:
            out.append(f"{len(moved) - 8} more players change state.")
        return out

    def _real_season(self, pre: dict) -> list[str]:
        """The real season's debutants join their states; players who really changed state move."""
        joined, moved = [], []
        for t in pre["teams"]:
            st = t["name"]
            if st not in self.squads:
                continue
            for pid in t["players"]:
                r = self.players.get(pid)
                if r is None:
                    self._add_real(pid, False)
                    self.squads[st][pid] = 0
                    joined.append((pid, st))
                elif r["retired"] is not None and r.get("left") == "dropped":
                    r["retired"] = None
                    r.pop("left", None)
                    self.squads[st][pid] = 0
                    joined.append((pid, st))
                elif r["retired"] is None and (cur := self._team_of(pid)) and cur != st:
                    self._move(pid, cur, st)
                    moved.append((pid, cur, st))
                elif r["retired"] is None and cur is None:      # an IPL-only player who now plays for a state
                    self.squads[st][pid] = 0
                    joined.append((pid, st))
        out = [f"The real {pre['season']} season: {len(joined)} players join or rejoin their state squads"
               + (f", {len(moved)} change state." if moved else ".")]
        extra, made = self._new_men(self._rng("newcomers", self.year), lambda st: SHORT - len(self.squads[st]))
        if extra:
            out.append(f"{extra} young players fill the squads that are short.")
        mine = [self.players[p]["name"] for p, st in joined if st == self.user] + made
        if mine:
            out.append(f"New in {self.user}: {', '.join(mine)}.")
        return out + self._move_news(moved)

    def _made_up_season(self) -> list[str]:
        """NEWCOMERS made-up players per state (more where a squad is short); MOVES players change state."""
        rng = self._rng("newcomers", self.year)
        k, mine = self._new_men(rng, lambda st: max(NEWCOMERS + rng.choice((-1, 0, 0, 1)), SQUAD_MIN - len(self.squads[st])))
        out = [f"{k} young players make their state debuts."]
        if mine:
            out.append(f"New in {self.user}: {', '.join(mine)}.")
        moved = []
        cands = [pid for st in self.franchises for pid in self.squads[st]
                 if MOVE_AGES[0] <= self.age(pid) <= MOVE_AGES[1] and not self.capped(pid) and pid != ME]
        rng.shuffle(cands)
        for pid in cands:
            if len(moved) >= MOVES:
                break
            a = self._team_of(pid)
            to = [b for b in self.franchises if b != a and len(self.squads[b]) < SQUAD_MAX]
            if len(self.squads[a]) <= SQUAD_MIN or not to:
                continue
            b = rng.choice(to)
            self._move(pid, a, b)
            moved.append((pid, a, b))
        return out + self._move_news(moved)

    def _new_men(self, rng, need) -> tuple[int, list[str]]:
        """need(state) made-up players for every state; how many, and the names of the user's."""
        names: dict[str, list[str]] = {}
        for r in self.players.values():
            for st in set(r["teams"].values()):
                names.setdefault(st, []).append(r["name"])
        for st in self.franchises:
            names.setdefault(st, []).extend(self.players[p]["name"] for p in self.squads[st])
        taken = {r["name"] for r in self.players.values()} | {r["name"] for r in ratings(FMT)["players"].values()}
        deb = _debutants()
        mine, k = [], 0
        for st in self.franchises:
            n = need(st)
            pool = [x for x in names[st] if " " in x] or [x for v in names.values() for x in v if " " in x]
            for _ in range(n):
                src, y = rng.choice(deb)
                born, ref = profile(src, y)
                for _ in range(50):
                    name = f"{rng.choice(pool).split(' ')[0]} {rng.choice(pool).split(' ')[-1]}"
                    if name not in taken:
                        break
                taken.add(name)
                pid = f"sx{self.year}{k:04d}"
                k += 1
                self.players[pid] = {"id": pid, "src": src, "name": name, "nation": "India",
                                     "born": self.year - (y - born), "ref": ref, "overseas": False, "cap_year": None,
                                     "joined": self.year, "made_up": True, "form": {}, "retired": None, "teams": {},
                                     "obs": {}}
                self.squads[st][pid] = 0
                if st == self.user:
                    mine.append(name)
        return k, mine

    def _trim(self) -> list[str]:
        """Squads over SQUAD_MAX drop their least valuable players older than PROSPECT."""
        base = baseline(FMT, COMP, self.cond_year())
        held = self.ipl.contracted() if self.ipl else {}
        away = set(getattr(self, "away", ()))      # a home league's overseas men (engine/home_league.py)
        mine = []
        for st in self.franchises:
            extra = len(self.squads[st]) - SQUAD_MAX
            if extra <= 0:
                continue
            cands = [pid for pid in self.squads[st] if self.age(pid) > PROSPECT and pid not in held and pid != ME and pid not in away and not self.players[pid].get("keep")]
            val = {pid: sum(value_parts(self.seen_player(pid), FMT, base)) for pid in cands}
            for pid in sorted(cands, key=lambda q: val[q])[:extra]:
                self._leave(pid, "dropped")
                if st == self.user:
                    mine.append(self.players[pid]["name"])
        return [f"Leaving the {self.user} squad: {', '.join(mine)}."] if mine else []

    # ---------------------------------------------------------------- the IPL alongside
    def background_matches(self) -> int:
        return match_count(self.ipl.next_teams(), 2, None, "ipl") if self.ipl else 0

    def play_ipl(self, run: str | None = None, on_match=None, rain: bool = False) -> dict | None:
        """The IPL after the state season just recorded (call between record and advance): its year, newcomers
        and auction (after the first season), then its season. Returns play_tournament's result, or None."""
        c = self.ipl
        if c is None or self.phase != "advance" or not self.history or "ipl" in self.history[-1]:
            return None
        news = self.ipl_auction()
        res = play_tournament(c.specs(), **c.play_args(), on_match=on_match, rain=rain)
        return self.record_ipl(res, news, run)

    def ipl_auction(self, register: tuple = (), watch: str | None = None) -> list[str]:
        """The IPL's year passes and its auction is held (nothing before the first season: its squads are the real
        ones). register: players who put their names in themselves; watch: whose lot to keep (LinkedIpl.watched).
        Returns the news."""
        c = self.ipl
        state_of = {pid: st for st in self.franchises for pid in self.squads[st]}

        def who(pid):
            return f"{self.players[pid]['name']} ({state_of[pid]})" if pid in state_of else self.players[pid]["name"]
        me, news = self.user, []
        if c.phase == "advance":
            before = c.contracted()
            got = c.advance(self._noticed())
            here = set(c.active())
            c.free.update({pid: 0 for pid in register if pid not in here})
            c.auto_auction(watch)
            after = c.contracted()
            noticed = got["noticed"]
            if got["joined"]:
                news.append(f"The IPL grows to {len(c.franchises)} teams: {' and '.join(got['joined'])} join.")
            if noticed:
                mine = [p for p in noticed if me and state_of.get(p) == me]
                named = (mine + [p for p in noticed if p not in mine])[:4]
                news.append(f"Noticed at the Trophy: {len(noticed)} uncapped players enter the IPL {c.season_label} "
                            f"auction, including {', '.join(who(p) for p in named)}.")
            buys = sorted(((p, t, v) for p, (t, v) in after.items()
                           if p in state_of and not c.capped(p) and (before.get(p) or (None,))[0] != t),
                          key=lambda b: -b[2])
            mine = [b for b in buys if me and state_of[b[0]] == me]
            kind = "mega auction" if got["kind"] == "mega" else "auction"
            news += [f"{who(p)} bought by {t} for {_money(v)} at the IPL {kind}." for p, t, v in mine[:6]]
            rest = [b for b in buys if b not in mine][:3]
            if rest:
                news.append(f"{'Other big' if mine else 'Biggest'} uncapped buys at the IPL {kind}: "
                            + "; ".join(f"{who(p)} to {t}, {_money(v)}" for p, t, v in rest) + ".")
        return news

    def record_ipl(self, res: dict, news: list, run: str | None = None) -> dict:
        """The played IPL season into the history."""
        c, me, news = self.ipl, self.user, list(news)
        state_of = {pid: st for st in self.franchises for pid in self.squads[st]}

        def who(pid):
            return f"{self.players[pid]['name']} ({state_of[pid]})" if pid in state_of else self.players[pid]["name"]
        c.local = frozenset(state_of)
        hc = c.record(res, run=run)
        ids = {r["name"]: r["id"] for r in res["batting"] + res["bowling"]}
        line = f"IPL {c.season_label}: {res['winner']} beat {res['runner_up']} in the final."
        o, w = hc.get("orange"), hc.get("purple")
        if o and w:
            line += (f" Most runs: {who(ids[o['name']])} {o['runs']};"
                     f" most wickets: {who(ids[w['name']])} {w['wkts']}.")
        news.append(line)
        if me:
            figs = {}
            for b in res["batting"]:
                if state_of.get(b["id"]) == me:
                    figs.setdefault(b["id"], [b["team"], 0, 0])[1] += b["runs"]
            for b in res["bowling"]:
                if state_of.get(b["id"]) == me:
                    figs.setdefault(b["id"], [b["team"], 0, 0])[2] += b["wickets"]
            top = sorted(figs.items(), key=lambda kv: -(kv[1][1] + 20 * kv[1][2]))[:6]

            def fig(p, t, r, k):
                bits = [x for x in (f"{r} run{'s' * (r != 1)}" if r else "",
                                    f"{k} wicket{'s' * (k != 1)}" if k else "") if x]
                return f"{self.players[p]['name']} ({t}) {', '.join(bits) or 'played'}"
            if top:
                news.append(f"{me} players in the IPL: " + "; ".join(fig(p, *v) for p, v in top) + ".")
        self.history[-1]["ipl"] = {"season": c.season_label, "champion": res["winner"], "runner_up": res["runner_up"],
                                   "orange": o, "purple": w, "mvp": hc.get("mvp"), "run": run, "news": news}
        return res

    def _noticed(self) -> list[str]:
        """The last season's players in order of merit for the IPL scouts: MVP points, Plate points discounted
        (the Plate's opposition is weaker)."""
        last = self.history[-1] if self.history else {}
        plate = set(self.plate) - {last.get("relegated")} | {last.get("promoted")}   # the Plate as it was
        state_of = {pid: st for st in self.franchises for pid in self.squads[st]}
        pts = dict(self.scout)
        return sorted(pts, key=lambda p: -pts[p] * (PLATE_NOTICE if state_of.get(p) in plate else 1.0))

    def ipl_label(self) -> str | None:
        """The IPL season that follows the current state season."""
        c = self.ipl
        if not c:
            return None
        if c.phase == "season":
            return c.season_label
        ss = _seasons(c.league)
        return ss[c.real_i + 1]["season"] if c.real_i + 1 < len(ss) else str(c.year + 1)

    # ---------------------------------------------------------------- views
    def squad_rows(self, t: str) -> list[dict]:
        rows = super().squad_rows(t)
        held = self.ipl.contracted() if self.ipl else {}
        for r in rows:
            r.pop("price", None)
            r["nation"] = ""
            if self.ipl:
                f, v = held.get(r["id"], (None, None))
                s = self.ipl.stats.get(r["id"]) or {}
                r.update(ipl=f, ipl_price=v, ipl_m=s.get("matches", 0), ipl_runs=s.get("runs", 0),
                         ipl_wkts=s.get("wkts", 0))
        return sorted(rows, key=lambda r: (-(r["seasons"] or 0), r["age"]))

    def state(self) -> dict:
        titles = dict(Counter(h["champion"] for h in self.history))
        return {"kind": "state", "name": self.name, "league": self.league, "league_label": self.league_label,
                "user": self.user, "start": self.start_season, "season": self.season_label, "year": self.year,
                "phase": self.phase, "teams": self.franchises, "groups": self.groups, "plate": self.plate,
                "format": self.format, "history": self.history, "titles": titles, "news": self.news,
                "squads": {t: self.squad_rows(t) for t in self.franchises}, "leaders": self.leaders(),
                "real": self.season_label in _presets(), "pool_size": len(self.active()),
                "matches": self.match_total(), "knowledge": self.knowledge,
                "ipl": self._ipl_state()}

    def _ipl_state(self) -> dict | None:
        c = self.ipl
        if not c:
            return None
        titles = dict(Counter(h["champion"] for h in c.history))
        held = c.contracted()
        return {"next": self.ipl_label(), "matches": self.background_matches(),
                "last": c.history[-1] if c.history else None, "titles": titles, "contracted": len(held),
                "by_state": {st: sum(p in held for p in self.squads[st]) for st in self.franchises},
                "leaders": c.leaders(10)}

    # ---------------------------------------------------------------- storage
    def to_json(self) -> dict:
        d = super().to_json()
        d["scout"] = self.scout
        d["ipl"] = self.ipl.to_json() if self.ipl else None
        return d

    @classmethod
    def from_json(cls, d: dict) -> "StateCareer":
        c = super().from_json(d)
        c.scout = d.get("scout") or []
        c.ipl = LinkedIpl.load(d["ipl"], c.players) if d.get("ipl") else None
        return c


def load(d: dict) -> Career:
    """A saved career of either kind."""
    if d.get("kind") == "home":
        from .home_league import HomeLeague
        return HomeLeague.from_json(d)
    return (StateCareer if d.get("kind") == "state" else Career).from_json(d)
