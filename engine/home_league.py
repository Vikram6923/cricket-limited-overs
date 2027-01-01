"""The world of a career as one player for a man who is not Indian: his country's own T20 league where the state career
has the states (engine/state_career.py), with the IPL alongside, in which he is an overseas player.

It starts from the league's last season in the data, or an earlier one, and is a state career in all but this: no Plate, no
promotion; some men of each side are overseas men (away), as many as the league allows play, and those who retire are
replaced. While there are later real seasons their new men come and those who changed sides move; after them every newcomer is
made up, copied from the league's real debutants. Squads are kept from year to year: these leagues' own drafts and auctions are
not played, and few men change sides. A side that was sold or renamed takes its new name, a new one joins, and none is closed."""
from __future__ import annotations

import random
from functools import lru_cache

from . import history, pathway
from .career import _debutants, _seasons, profile
from .data import ratings
from .ipl_link import LinkedIpl
from .leagues import LEAGUES
from .local_sides import place
from .state_career import FMT, ME, SHORT, SQUAD_MIN, StateCareer, _label, match_count, season_leaders

HOME = {"Australia": "bbl", "Bangladesh": "bpl", "England": "ntb", "New Zealand": "ssm", "Pakistan": "psl",
        "South Africa": "sat", "Sri Lanka": "lpl", "West Indies": "cpl"}
# the level (engine/growth.py) of the middle local man of each league, measured like the states' 50
STANDARD = {"bbl": 62, "bpl": 55, "ntb": 57, "ssm": 54, "psl": 62, "sat": 64, "lpl": 60, "cpl": 58}
# The sides of each country's one-day and first-class cricket. Where the T20 sides are not the ones that play it, the men
# of a franchise play for the side it belongs to (ASSUMED: in life a franchise's men come from all over). England's
# counties and New Zealand's provinces are the same sides in every format.
PLAYS_FOR = {
    "Australia": {"Adelaide Strikers": "South Australia", "Brisbane Heat": "Queensland", "Hobart Hurricanes": "Tasmania", "Melbourne Renegades": "Victoria",
                  "Melbourne Stars": "Victoria", "Perth Scorchers": "Western Australia", "Sydney Sixers": "New South Wales", "Sydney Thunder": "New South Wales"},
    "Bangladesh": {"Barishal": "Barishal Division", "Chattogram": "Chattogram Division", "Cumilla": "Chattogram Division", "Dhaka": "Dhaka Division",
                   "Khulna": "Khulna Division", "Noakhali": "Khulna Division", "Rajshahi": "Rajshahi Division", "Rangpur": "Rangpur Division",
                   "Sylhet": "Sylhet Division"},
    "Pakistan": {"Hyderabad Kingsmen": "Hyderabad", "Islamabad United": "Islamabad", "Karachi Kings": "Karachi Blues", "Lahore Qalandars": "Lahore Whites",
                 "Multan Sultans": "Multan", "Peshawar Zalmi": "Peshawar", "Quetta Gladiators": "Quetta", "Rawalpindiz": "Rawalpindi"},
    "South Africa": {"Durban's Super Giants": "Dolphins", "Joburg Super Kings": "Lions", "MI Cape Town": "Western Province", "Paarl Royals": "Boland",
                     "Pretoria Capitals": "Titans", "Sunrisers Eastern Cape": "Warriors"},
    "Sri Lanka": {},                 # the places are its sides
    "West Indies": {"Antigua": "Leeward Islands", "St Kitts": "Leeward Islands", "St Lucia": "Windward Islands", "Trinidad": "Trinidad and Tobago"}}
# their competitions: the one-day one, the first-class one, how that is decided, and whose scoring the data has
LONGER = {"Australia": ("One-Day Cup", "Sheffield Shield", "final", "ssh"), "Bangladesh": ("One-Day Cup", "National Cricket League", "none", "test"),
          "England": ("One-Day Cup", "County Championship", "none", "cch"), "New Zealand": ("Ford Trophy", "Plunket Shield", "none", "pks"),
          "Pakistan": ("One-Day Cup", "Quaid-e-Azam Trophy", "final", "test"), "South Africa": ("One-Day Cup", "4-Day Series", "final", "test"),
          "Sri Lanka": ("One-Day Cup", "Four-Day League", "final", "test"), "West Indies": ("Super50 Cup", "West Indies Championship", "none", "test")}
SHIELD, SPARE = 3, 2              # long_sides
LONG_SQUAD = 14                  # the least a side has for them: made-up men fill it
NO_IPL = ("Pakistan",)           # its players are not in the IPL
MOST = 8                         # a league does not grow past this in a career: in life sides are closed too
FIRST = 2015                     # the first season to start in, where the league is that old
GROUPS_FROM = 11                 # a league this big plays in two groups, once each, then quarter-finals


def plays_for(nation: str, side: str) -> str:
    """The one-day and first-class side of a T20 side's men."""
    return PLAYS_FOR.get(nation, {}).get(place(side), place(side))


def long_sides(nation: str, year: int, men: dict[str, str], was: dict[str, str], rng: random.Random) -> dict[str, str]:
    """man -> his one-day and first-class side, where two T20 sides share one (Sydney's two are New South Wales). In life their
    men come from all over: a man plays for the side he really did (Australia: the Sheffield Shield's squads, the season nearest to
    this one, within SHIELD years), or the one he had (was). Of the others, so many move from a side with too many men to the
    smallest that none has more than SPARE over its share. men: man -> his T20 side; only those of the game's own sides."""
    home = {p: plays_for(nation, t) for p, t in men.items()}
    names = sorted(set(home.values()))
    if len(names) == len(set(men.values())):
        return {}
    real = _shield(LONGER[nation][3]) if nation == "Australia" else {}
    out, loose = {}, []
    for p in sorted(men):
        near = min(real.get(p, ()), key=lambda x: (abs(x[0] - year), x[0]), default=None)
        if near and abs(near[0] - year) <= SHIELD and near[1] in names:
            out[p] = near[1]
        elif was.get(p) in names:
            out[p] = was[p]
        else:
            out[p] = home[p]
            loose.append(p)
    size = {n: sum(s == n for s in out.values()) for n in names}
    most = -(-len(out) // len(names)) + SPARE
    rng.shuffle(loose)
    for p in loose:
        to = min(names, key=lambda n: (size[n], n))
        if size[out[p]] > most and size[to] < most:
            size[out[p]] -= 1
            size[to] += 1
            out[p] = to
    return out


@lru_cache(maxsize=None)
def _shield(comp: str) -> dict:
    """man -> [(year, side)] in a first-class competition of the data."""
    from .first_class import competitions
    out: dict = {}
    for s in competitions()[comp]["seasons"]:
        for t in s["teams"]:
            for p in t["players"]:
                out.setdefault(p, []).append((s["year"], t["name"]))
    return out


def league_season(league: str, year: int) -> dict | None:
    """The league's season of a career's year, or the last one before it (year 2025: the Big Bash of 2025-26, the Caribbean league
    of 2026)."""
    return next((s for s in reversed(_seasons(league)) if _began(s) <= year), None)


def _began(s: dict) -> int:
    """The career's year a season belongs to: 2025 for "2025-26" and for "2026"."""
    return int(s["season"][:4]) - ("-" not in s["season"])


def first_year(nation: str) -> int:
    return max(FIRST, _began(_seasons(HOME[nation])[0]))


def division(side: str, all_sides: list[str], year: int) -> tuple[str, list[str]]:
    """His division of the County Championship and its sides, as in the last season of the data no later than the career's."""
    from .first_class import competitions, season
    now = max((s["season"] for s in competitions()["cch"]["seasons"] if s["year"] <= year + 1), default=None)
    for name, names in season("cch", now)["divisions"].items():
        if side in names:
            return name, [n for n in names if n in all_sides]
    return "", all_sides


def sides(nation: str, year: int = 9999) -> list[str]:
    return sorted(t["franchise"] for t in league_season(HOME[nation], year)["teams"])


class HomeIpl(LinkedIpl):
    def _made_up(self, overseas: bool | None = None) -> int:
        """No Trophy is played here to find Indians in: they are made up too."""
        return super()._made_up(None)


class HomeLeague(StateCareer):
    KEYS = StateCareer.KEYS + ("nation", "away", "want", "ref_year")

    def __init__(self, nation: str, user: str | None = None, seed: int | None = None, name: str | None = None, year: int = 2025, _blank: bool = False):
        self.kind, self.ipl, self.scout = "home", None, []
        if _blank:
            return
        self.nation, self.league = nation, HOME[nation]
        s = league_season(self.league, year)
        self.knowledge, self.league_label = "realistic", LEAGUES[self.league].label
        self.franchises, self.user = sorted(t["franchise"] for t in s["teams"]), None
        self.homes = {t["franchise"]: t.get("home_venue") for t in s["teams"]}
        self.max_overseas, self.mega_every = s["max_overseas"], 1
        self.seed = seed if seed is not None else random.randrange(1 << 30)
        self.ref_year, self.year, self.real_i, self.season_no = s["year"], year, 0, 0
        self.start_season = self.season_label = _label(self.year)
        self.name = name or f"{self.league_label} career"
        self.players, self.squads, self.free = {}, {}, {}
        self.history, self.stats, self.news = [], {}, []
        self.phase, self.auction_kind = "season", None
        self.format, self.plate = {}, []
        self.groups = {"League": list(self.franchises)}
        self.away, self.want = [], {}
        for t in s["teams"]:
            men = [pid for pid in t["players"] if pid not in self.players]      # a man on loan is in two sides: the first keeps him
            for pid in men:
                self._man(pid, pid in t["overseas"])
            self.squads[t["franchise"]] = {pid: 0 for pid in men}
            self.want[t["franchise"]] = sum(p in self.away for p in men)
        self.ipl = HomeIpl.start(self.players, self.year + 1, self.seed, self.knowledge)
        self._draw_form()

    def _man(self, pid: str, away: bool) -> None:
        self._add_real(pid, True)              # overseas as the IPL sees him
        r = self.players[pid]
        if away or r["nation"] == "Afghanistan":     # the data has no Afghan among the overseas men
            if pid not in self.away:
                self.away.append(pid)
        elif not r["nation"] or r["nation"].startswith("league:"):
            r["nation"] = self.nation          # never capped: he is what his league takes him for

    def add_internationals(self) -> list[str]:
        """For a start in a year that is over: the men who played for the country in it or the year before and are in no side
        of its league (a Test man may be in none) join the side they were in nearest to it, or the smallest."""
        near, out = sorted(_seasons(self.league), key=lambda s: abs(_began(s) - self.year)), []
        for fmt in ("test", "odi", FMT):
            for pid, by in history._intl_years(fmt).items():
                if not any(by.get(y, {}).get(self.nation) for y in (self.year - 1, self.year)) or not any(y >= self.year for y in by):
                    continue
                if self._team_of(pid) is None:
                    if not ratings(FMT)["players"].get(pid):
                        continue
                    here = {place(t): t for t in self.franchises}
                    was = next((here[place(t["franchise"])] for s in near for t in s["teams"] if pid in t["players"] and place(t["franchise"]) in here), None)
                    self._add_real(pid, True)
                    self.squads[was or min(self.franchises, key=lambda t: len(self.squads[t]))][pid] = 0
                    out.append(pid)
                self.players[pid]["nation"], self.players[pid]["keep"] = self.nation, True
        self._draw_form()
        return out

    # ---------------------------------------------------------------- a season
    def cond_year(self) -> int:
        return self.ref_year

    def _format(self) -> tuple:
        """rounds, groups, knockout"""
        return (1, 2, "qf") if len(self.franchises) >= GROUPS_FROM else (2, None, "ipl")

    def _spec(self, t: str) -> dict:
        away, ps = set(self.away), [self.match_player(pid) for pid in self.squads[t]]
        for p in ps:
            p.overseas = p.id in away
            if p.seen_as is not None:
                p.seen_as.overseas = p.overseas
        return {"name": t, "squad": ps, "overseas": [p.id for p in ps if p.overseas], "max_overseas": self.max_overseas}

    def play_args(self) -> dict:
        rounds, groups, ko = self._format()
        args = super(StateCareer, self).play_args()
        return {**args, "rounds": rounds, "groups": groups, "knockout": ko}

    def match_total(self) -> int:
        rounds, groups, ko = self._format()
        return match_count(len(self.franchises), rounds, groups, ko)

    def record(self, res: dict, run: str | None = None) -> dict:
        rows = sorted((r for rows in res["tables"].values() for r in rows), key=lambda r: (-r["points"], -r["nrr"]))
        h = {"season": self.season_label, "year": self.year, "champion": res["winner"], "runner_up": res["runner_up"],
             "user_pos": None, "run": run, "table": [r["team"] for r in rows], **season_leaders(res)}
        self.history.append(h)
        self._add_stats(res)
        self._observe(res)
        self.scout = [[r["id"], r["balanced"]] for r in (res.get("mvp") or {}).get("balanced") or []]
        self.phase = "advance"
        return h

    # ---------------------------------------------------------------- between seasons
    def _preset(self) -> dict | None:
        """This year's real season, unless it is last year's again: over, or not held."""
        s = league_season(self.league, self.year)
        return s if _began(s) == self.year else None

    def _follow(self, s: dict) -> dict:
        """The sides as in a real season: new names, and new sides while there is room. Returns the season's sides by ours."""
        names, out, new = {t["franchise"] for t in s["teams"]}, {}, []
        for t in s["teams"]:
            f = t["franchise"]
            old = f if f in self.squads else next((x for x in self.franchises if x not in names and place(x) == place(f)), None)
            if old is None and len(self.franchises) >= MOST and len(names) <= MOST:
                continue
            if old is None:
                self.squads[f], self.want[f] = {}, 0
                new.append(f)
            elif old != f:
                self.squads[f], self.want[f] = self.squads.pop(old), self.want.pop(old)
                self.homes.pop(old, None)
                self.renamed[old] = f
            self.homes[f] = t.get("home_venue") or self.homes.get(f)
            self.franchises = sorted(self.squads)
            out[f] = t
        self.groups, self.max_overseas, self.ref_year = {"League": list(self.franchises)}, s["max_overseas"], s["year"]
        self.new_sides = new
        return out

    def _real_season(self, pre: dict) -> list[str]:
        """The new men of the real season join, and those who changed sides move. Its overseas men are the real ones."""
        self.renamed, joined, moved = {}, 0, 0
        teams, placed = self._follow(pre), set()
        for st, t in teams.items():
            for pid in [p for p in self.squads[st] if p in self.away and p not in t["players"]]:
                del self.squads[st][pid]       # not signed again; he may still be in the IPL
        for st, t in teams.items():
            for pid in t["players"]:
                if pid in placed:              # on loan: one side is enough
                    continue
                placed.add(pid)
                r = self.players.get(pid)
                if r and r["retired"] is not None and r.get("left") == "dropped":
                    r["retired"] = None
                    r.pop("left", None)
                self._man(pid, pid in t["overseas"])
                if self.players[pid]["retired"] is None and (cur := self._team_of(pid)) != st:
                    if cur:
                        del self.squads[cur][pid]
                    self.squads[st][pid] = 0
                    joined, moved = joined + (cur is None), moved + (cur is not None)
            self.want[st] = sum(p in self.away for p in self.squads[st])
        self.away = [p for p in self.away if self._team_of(p)]
        made = self._fill(lambda t: (0, SHORT - len(self.squads[t])))
        return [f"The real {self.league_label} of {pre['season']}: {joined} players join, {moved} change sides."] \
            + [f"{a} are now the {b}." for a, b in self.renamed.items()] + ([f"New in the {self.league_label}: {', '.join(self.new_sides)}."] if self.new_sides else []) \
            + ([f"{made} young players fill the sides that are short."] if made else [])

    def _made_up_season(self) -> list[str]:
        self.away = [p for p in self.away if self.players[p]["retired"] is None]
        away = set(self.away)
        each = max(1, round(self.debut_rate(overseas=False) / len(self.franchises)))

        def need(t: str) -> tuple[int, int]:
            short = self.want[t] - sum(p in away for p in self.squads[t])
            return short, max(each, SQUAD_MIN - len(self.squads[t]) - max(0, short))
        return [f"{self._fill(need)} new players join the {self.league_label}."]

    def _fill(self, need) -> int:
        """need(side) -> how many (overseas, local) made-up men it gets; how many there were in all."""
        rng = self._rng("newcomers", self.year)
        taken = {r["name"] for r in self.players.values()} | {r["name"] for r in ratings(FMT)["players"].values()}
        k = 0
        deb = {os_: [d for d in _debutants(self.league) if d[2] == os_] for os_ in (True, False)}
        for t in self.franchises:
            for os_, n in zip((True, False), need(t)):
                for _ in range(n if deb[os_] else 0):
                    src, y, _ = rng.choice(deb[os_])
                    born, ref = profile(src, y)
                    nation = (ratings(FMT)["players"].get(src) or {}).get("team") or ""
                    nation = self.nation if not os_ else "" if nation.startswith("league:") else nation
                    pid = f"hx{self.year}{k:04d}"
                    k += 1
                    self.players[pid] = {
                        "id": pid, "src": src, "name": pathway.name(rng, pathway.nation_names(nation) or pathway.nation_names(self.nation), taken),
                        "nation": nation, "born": self.year - (y - born), "ref": ref, "overseas": True, "cap_year": None, "joined": self.year,
                        "made_up": True, "form": {}, "retired": None, "teams": {}, "obs": {}}
                    self.squads[t][pid] = 0
                    if os_:
                        self.away.append(pid)
        return k

    @classmethod
    def from_json(cls, d: dict) -> "HomeLeague":
        c = super().from_json(d)
        c.ipl = HomeIpl.load(d["ipl"], c.players)
        return c
