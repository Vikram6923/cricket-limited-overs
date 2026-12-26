"""The world of a career as one player for a man who is not Indian: his country's own T20 league where the state career
has the states (engine/state_career.py), with the IPL alongside, in which he is an overseas player.

It starts from the league's last season in the data and is a state career in all but this: no Plate, no promotion;
some men of each side are overseas men (away), as many as the league allows play, and those who retire are replaced;
every newcomer is made up, copied from the league's real debutants. Squads are kept from year to year: these leagues'
own drafts and auctions are not played, and few men change sides."""
from __future__ import annotations

import random

from . import pathway
from .auction import league_data
from .career import _debutants, profile
from .data import ratings
from .ipl_link import LinkedIpl
from .leagues import LEAGUES
from .state_career import FMT, SQUAD_MIN, StateCareer, _label, match_count, season_leaders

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
    "Bangladesh": {"Chattogram Royals": "Chattogram Division", "Dhaka Capitals": "Dhaka Division", "Noakhali Express": "Khulna Division",
                   "Rajshahi Warriors": "Rajshahi Division", "Rangpur Riders": "Rangpur Division", "Sylhet Titans": "Sylhet Division"},
    "Pakistan": {"Hyderabad Kingsmen": "Hyderabad", "Islamabad United": "Islamabad", "Karachi Kings": "Karachi Blues", "Lahore Qalandars": "Lahore Whites",
                 "Multan Sultans": "Multan", "Peshawar Zalmi": "Peshawar", "Quetta Gladiators": "Quetta", "Rawalpindiz": "Rawalpindi"},
    "South Africa": {"Durban's Super Giants": "Dolphins", "Joburg Super Kings": "Lions", "MI Cape Town": "Western Province", "Paarl Royals": "Boland",
                     "Pretoria Capitals": "Titans", "Sunrisers Eastern Cape": "Warriors"},
    "Sri Lanka": {"Colombo Kaps": "Colombo", "Dambulla Sixers": "Dambulla", "Galle Gallants": "Galle", "Jaffna Kings": "Jaffna", "Kandy Royals": "Kandy"},
    "West Indies": {"Antigua and Barbuda Falcons": "Leeward Islands", "Barbados Tridents": "Barbados", "Barbados Royals": "Barbados",
                    "Guyana Amazon Warriors": "Guyana", "Jamaica Kingsmen": "Jamaica", "Jamaica Tallawahs": "Jamaica",
                    "St Kitts and Nevis Patriots": "Leeward Islands", "St Lucia Kings": "Windward Islands", "Trinbago Knight Riders": "Trinidad and Tobago"}}
# their competitions: the one-day one, the first-class one, how that is decided, and whose scoring the data has
LONGER = {"Australia": ("One-Day Cup", "Sheffield Shield", "final", "ssh"), "Bangladesh": ("One-Day Cup", "National Cricket League", "none", "test"),
          "England": ("One-Day Cup", "County Championship", "none", "cch"), "New Zealand": ("Ford Trophy", "Plunket Shield", "none", "pks"),
          "Pakistan": ("One-Day Cup", "Quaid-e-Azam Trophy", "final", "test"), "South Africa": ("One-Day Cup", "4-Day Series", "final", "test"),
          "Sri Lanka": ("One-Day Cup", "Four-Day League", "final", "test"), "West Indies": ("Super50 Cup", "West Indies Championship", "none", "test")}
LONG_SQUAD = 14                  # the least a side has for them: made-up men fill it
NO_IPL = ("Pakistan",)           # its players are not in the IPL
GROUPS_FROM = 11                 # a league this big plays in two groups, once each, then quarter-finals


def plays_for(nation: str, side: str) -> str:
    """The one-day and first-class side of a T20 side's men."""
    return PLAYS_FOR.get(nation, {}).get(side, side)


def division(side: str, all_sides: list[str]) -> tuple[str, list[str]]:
    """His division of the County Championship and its sides, as in the data's last season."""
    from .first_class import season
    for name, names in season("cch")["divisions"].items():
        if side in names:
            return name, [n for n in names if n in all_sides]
    return "", all_sides


def sides(nation: str) -> list[str]:
    return sorted(t["franchise"] for t in league_data()[HOME[nation]]["seasons"][0]["teams"])


class HomeIpl(LinkedIpl):
    def _made_up(self, overseas: bool | None = None) -> int:
        """No Trophy is played here to find Indians in: they are made up too."""
        return super()._made_up(None)


class HomeLeague(StateCareer):
    KEYS = StateCareer.KEYS + ("nation", "away", "want", "ref_year")

    def __init__(self, nation: str, user: str | None = None, seed: int | None = None, name: str | None = None, _blank: bool = False):
        self.kind, self.ipl, self.scout = "home", None, []
        if _blank:
            return
        self.nation, self.league = nation, HOME[nation]
        s = league_data()[self.league]["seasons"][0]
        self.knowledge, self.league_label = "realistic", LEAGUES[self.league].label
        self.franchises, self.user = sorted(t["franchise"] for t in s["teams"]), None
        self.homes = {t["franchise"]: t.get("home_venue") for t in s["teams"]}
        self.max_overseas, self.mega_every = s["max_overseas"], 1
        self.seed = seed if seed is not None else random.randrange(1 << 30)
        self.ref_year, self.year, self.real_i, self.season_no = s["year"], 2025, 0, 0
        self.start_season = self.season_label = _label(self.year)
        self.name = name or f"{self.league_label} career"
        self.players, self.squads, self.free = {}, {}, {}
        self.history, self.stats, self.news = [], {}, []
        self.phase, self.auction_kind = "season", None
        self.format, self.plate = {}, []
        self.groups = {"League": list(self.franchises)}
        self.away, self.want = [], {}
        for t in s["teams"]:
            for pid in t["players"]:
                self._add_real(pid, True)      # overseas as the IPL sees him
                r = self.players[pid]
                if pid in t["overseas"] or r["nation"] == "Afghanistan":     # the data has no Afghan among the overseas men
                    self.away.append(pid)
                elif not r["nation"] or r["nation"].startswith("league:"):
                    r["nation"] = nation       # never capped: he is what his league takes him for
            self.squads[t["franchise"]] = {pid: 0 for pid in t["players"]}
            self.want[t["franchise"]] = sum(p in self.away for p in t["players"])
        self.ipl = HomeIpl.start(self.players, self.year + 1, self.seed, self.knowledge)
        self._draw_form()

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
    def _made_up_season(self) -> list[str]:
        rng = self._rng("newcomers", self.year)
        taken = {r["name"] for r in self.players.values()} | {r["name"] for r in ratings(FMT)["players"].values()}
        self.away = [p for p in self.away if self.players[p]["retired"] is None]
        away, k = set(self.away), 0
        deb = {os_: [d for d in _debutants(self.league) if d[2] == os_] for os_ in (True, False)}
        each = max(1, round(self.debut_rate(overseas=False) / len(self.franchises)))
        for t in self.franchises:
            short = self.want[t] - sum(p in away for p in self.squads[t])
            for os_, n in ((True, short), (False, max(each, SQUAD_MIN - len(self.squads[t]) - max(0, short)))):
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
        return [f"{k} new players join the {self.league_label}."]

    @classmethod
    def from_json(cls, d: dict) -> "HomeLeague":
        c = super().from_json(d)
        c.ipl = HomeIpl.load(d["ipl"], c.players)
        return c
