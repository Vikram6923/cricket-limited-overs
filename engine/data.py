"""Load ratings, baselines and fitted tables; turn rating records into engine players.

Everything is cached per format, so many simulated matches share one load.
"""
from __future__ import annotations

import json
import threading
from dataclasses import dataclass, field, replace
from functools import lru_cache
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"

PHASES = ("powerplay", "middle", "death")   # of a limited-overs innings; a format's own: phase_names(fmt)
METRICS = ("runs", "wkt", "dot", "four", "six")
FORMATS = {
    "t20": {"overs": 20, "quota": 4, "phases": ((0, 5, "powerplay"), (6, 14, "middle"), (15, 19, "death")),
            "intl": "t20i_full"},
    "odi": {"overs": 50, "quota": 10, "phases": ((0, 9, "powerplay"), (10, 39, "middle"), (40, 49, "death")),
            "intl": "odi_full"},
    # Tests: no over limit, no bowler's quota and one phase (ball age and pitch wear stand in for phases and are
    # the Test controller's business). A match is `days` days of `day_overs` overs.
    "test": {"overs": None, "quota": None, "phases": ((0, 10 ** 6, "all"),), "intl": "test_full",
             "days": 5, "day_overs": 90},
}
# Raw per-player career files of each format (data/raw_stats): batting positions and matches by year.
RAW_STATS = {"odi": ("players_odi.json",), "t20": ("players_t20.json", "players_t20_league.json"),
             "test": ("players_test.json",)}
YEAR_POOL_BALLS = 6000  # a baseline year with fewer balls than this borrows from neighbouring years


@lru_cache(maxsize=None)
def phase_names(fmt: str) -> tuple:
    """The phases a format's ratings and baselines are split by, in order."""
    return tuple(name for _, _, name in FORMATS[fmt]["phases"])


@lru_cache(maxsize=None)
def phases_for(fmt: str, max_overs: int) -> tuple:
    """Phases of an innings of max_overs: the powerplay scaled in proportion (as the playing conditions do), the
    last overs death overs (4 of a T20, 10 of an ODI) as far as the innings allows, the rest middle overs. Death
    batting is about the overs left, so a rain-shortened 8-over innings has 4 death overs, not 1.6."""
    full = FORMATS[fmt]["overs"]
    if full is None or max_overs >= full:
        return FORMATS[fmt]["phases"]
    (_, p_hi, _), _, (d_lo, d_hi, _) = FORMATS[fmt]["phases"]
    pp = max(1, int((p_hi + 1) * max_overs / full + 0.5))
    death = min(d_hi - d_lo + 1, max_overs - pp)
    out = [(0, pp - 1, "powerplay")]
    if max_overs - pp - death > 0:
        out.append((pp, max_overs - death - 1, "middle"))
    if death > 0:
        out.append((max_overs - death, max_overs - 1, "death"))
    return tuple(out)


def phase_at(over: int, fmt: str, max_overs: int) -> str:
    for lo, hi, name in phases_for(fmt, max_overs):
        if lo <= over <= hi:
            return name
    return "death"


def phase_of(over: int, fmt: str) -> str:
    for lo, hi, name in FORMATS[fmt]["phases"]:
        if lo <= over <= hi:
            return name
    return "death"


@dataclass
class Player:
    id: str
    name: str
    team: str = ""
    position: float | None = None
    bat_role: str = "middle"
    bowl_role: str = "part_unk"
    bat_hand: str | None = None
    bowl_type: str | None = None   # pace / spin / None
    bowl_kind: str | None = None
    bowl_arm: str | None = None    # left / right, where the ratings know it
    keeper: bool = False
    rated_bat: bool = True
    rated_bowl: bool = True
    bat: dict = field(default_factory=dict)    # phase -> metric -> index
    bowl: dict = field(default_factory=dict)
    other_out: float = 1.0                     # run-out (non-bowler dismissal) index
    wide: float = 1.0
    noball: float = 1.0
    bat_balls: int = 0
    bowl_balls: int = 0
    bowl_phase_share: dict = field(default_factory=dict)   # how this bowler was really used: phase -> share
    bat_phase_share: dict = field(default_factory=dict)    # share of his balls faced in each phase
    opener_share: float = 0.0                              # share of his innings batting at 1 or 2
    usual_slot: int | None = None                          # most common batting position
    bowl_overs_per_match: float = 0.0
    caps: int = 0                                          # matches played (to the end of the period, if any)
    bat_conf: float = 0.0                                  # rating confidence (shrinkage weight, 0..1)
    overseas: bool = False                                 # counts toward a league's overseas limit
    bowl_conf: float = 0.0
    sel_opm: float | None = None                           # overs per match in the period (for XI selection)
    ref: dict = field(default_factory=dict)    # readable reference numbers from the ratings
    shown: dict = field(default_factory=dict)  # side -> metric -> factor on the rates a captain is shown (belief)
    own_look: dict | None = None               # a created player's look, kept with him (engine/look.py)
    seen_as: "Player | None" = None            # the man his selectors believe him to be (engine/player_career.py)
    or_bat: bool = False                       # left out as batter and bowler, he may still be picked on his batting alone (batter_only)
    climbs: tuple | None = None                # (format, baseline): bats higher than usual when better than those there (captain.climb)
    bowl_pull: float = 1.0                     # how often a Test captain turns to him, against others of his kind and overs (a career's own all-rounder: engine/growth.py)
    unavailable: bool = False                  # of a squad, but injured or away: not in its XI (engine/match.py)
    face: str | None = None                    # what his made look is drawn from, with his nation: "7341@India"
    estimated_from: str | None = None          # no record in this format: rated from this one (engine/stand_in.py)

    def __hash__(self):
        return hash(self.id)

    def __eq__(self, other):
        return isinstance(other, Player) and other.id == self.id


def batter_only(p: Player) -> Player:
    """An all-rounder as a captain sees him who wants him for his batting: what he bowls counts neither for nor against him."""
    return replace(p, bowl_overs_per_match=0.0, sel_opm=0.0, bowl_role="part_unk", rated_bowl=False, or_bat=False)


@lru_cache(maxsize=None)
def ratings(fmt: str) -> dict:
    return json.loads((DATA / f"ratings_{fmt}.json").read_text(encoding="utf-8"))


@lru_cache(maxsize=None)
def basics(fmt: str) -> dict:
    return json.loads((DATA / "engine" / f"basics_{fmt}.json").read_text(encoding="utf-8"))


@lru_cache(maxsize=None)
def _keepers(fmt: str) -> frozenset:
    return frozenset(basics(fmt).get("keepers", []))


def _prior(fmt: str, side: str, group: str, team: str) -> dict:
    """Newcomer / unrated prior: role-group mean x team level, per metric (same for every phase)."""
    meta = ratings(fmt)["meta"]
    out = {}
    for m in METRICS:
        g = meta["role_means"][m][side].get(group)
        if g is None:
            vals = list(meta["role_means"][m][side].values())
            g = sum(vals) / len(vals) if vals else 1.0
        t = meta["team_levels"][m][side].get(team, 1.0)
        out[m] = g * t
    return {ph: dict(out) for ph in phase_names(fmt)}


def player(fmt: str, pid: str, name: str | None = None, team: str | None = None,
           years: tuple[int, int] | list | None = None, years_mode: str = "blend") -> Player:
    """Engine player from the ratings; a player with no record in fmt is estimated from another format he played
    (engine/stand_in.py), and unknown IDs get the role/team prior.
    years = (first, last): rate him on those years (engine/periods.py; years_mode "blend" = shrunk toward his
    career, "only" = those years alone) and use his batting slots of then."""
    rec = ratings(fmt)["players"].get(pid)
    if rec is None:
        from .stand_in import record
        rec = record(fmt, pid)
    if rec is None:
        p = Player(id=pid, name=name or pid, team=team or "unknown", rated_bat=False, rated_bowl=False)
        p.bat = _prior(fmt, "bat", "middle", p.team)
        p.bowl = _prior(fmt, "bowl", "part_unk", p.team)
        p.keeper = pid in _keepers(fmt)
        return p
    phases = phase_names(fmt)
    p = Player(id=pid, name=name or rec["name"], team=team or rec.get("team") or "unknown",
               position=rec.get("position"), bat_role=rec.get("bat_role") or "middle",
               bowl_role=rec.get("bowl_role") or "part_unk", bat_hand=rec.get("bat_hand"),
               bowl_type=rec.get("bowl_type"), bowl_kind=rec.get("bowl_kind"), bowl_arm=rec.get("bowl_arm"),
               keeper=pid in _keepers(fmt) or bool(rec.get("keeper")), estimated_from=rec.get("estimated_from"))
    b, w = rec.get("bat"), rec.get("bowl")
    pre = rec.get("pre2002") or rec.get("pre")
    early = bool(pre and years and int(years[1]) <= pre["last"])
    if early:   # a year range before his Cricsheet record: his rating from career totals of that time
        b, w = pre.get("bat"), pre.get("bowl")
    if b:
        p.bat = {ph: {m: float(b["phase"][ph][m]) for m in METRICS} for ph in phases}
        p.other_out = float(b.get("other_out_idx") or 1.0)
        p.bat_balls = int(b.get("balls") or 0)
        p.bat_conf = float(b.get("confidence") or 0.0)
        pb = b.get("phase_balls") or {}
        tot = sum(pb.values())
        ref = ratings(fmt).get("reference") or {}
        typ = {ph: (ref.get(ph) or {}).get("share", 1 / len(phases)) for ph in phases}
        p.bat_phase_share = {ph: (pb.get(ph, 0) + 60 * typ[ph]) / (tot + 60) for ph in phases}
        p.ref["bat"] = b.get("ref")
    else:
        p.rated_bat = False
        if not rec.get("bat_role") and w and (rec.get("bowl_role") or "").startswith("spec"):
            p.bat_role = "tail"     # a specialist bowler with no batting record bats at the end, not at No. 5
        p.bat = _prior(fmt, "bat", p.bat_role, p.team)
    if w:
        p.bowl = {ph: {m: float(w["phase"][ph][m]) for m in METRICS} for ph in phases}
        p.wide = float(w.get("wide_idx") or 1.0)
        p.noball = float(w.get("noball_idx") or 1.0)
        p.bowl_balls = int(w.get("balls") or 0)
        p.bowl_conf = float(w.get("confidence") or 0.0)
        p.ref["bowl"] = w.get("ref")
        pb = w.get("phase_balls") or {}
        tot = sum(pb.values())
        typ = typical_phase_share(fmt, p.bowl_type)
        k = 60.0  # balls of the typical profile mixed in, so a short record doesn't dominate
        p.bowl_phase_share = {ph: (pb.get(ph, 0) + k * typ[ph]) / (tot + k) for ph in phases}
        car = rec.get("career") or {}
        inns = sum((c.get("m") or 0) for c in car.values() if isinstance(c, dict))
        if early and pre.get("tests"):     # the balls are those of his Tests before coverage: so are the matches
            inns = pre["tests"]
        p.bowl_overs_per_match = (p.bowl_balls / 6) / inns if inns else float(rec.get("opm") or 0.0)
    else:
        p.rated_bowl = False
        p.bowl = _prior(fmt, "bowl", p.bowl_role, p.team)
    if not p.bowl_phase_share:
        p.bowl_phase_share = typical_phase_share(fmt, p.bowl_type)
    car = rec.get("career") or {}
    p.caps = sum((c.get("m") or 0) for c in car.values() if isinstance(c, dict))
    hist = _positions(fmt).get(pid) or (_positions(p.estimated_from).get(pid) if p.estimated_from else None)
    if years and not early and rec.get("source") not in ("wikipedia_pre2002", "career_totals", "estimated"):
        _apply_period(p, fmt, int(years[0]), int(years[1]), years_mode)
    if years:
        hist = period_positions(fmt, pid, int(years[0]), int(years[1])) or hist
        caps, opm = period_usage(fmt, pid, int(years[0]), int(years[1]))
        if caps:   # no Cricsheet years (pre-2002 players): keep career caps and usage
            p.caps, p.sel_opm = caps, opm
    if hist:
        tot = sum(hist.values())
        p.opener_share = (hist.get(1, 0) + hist.get(2, 0)) / tot
        p.usual_slot = max(hist, key=hist.get)
    elif rec.get("opener_share") is not None:   # rated from career totals: innings as opener are recorded
        p.opener_share = float(rec["opener_share"])
    return p


_raw_lock = threading.Lock()


def raw_players(f: str) -> dict:
    """pid -> what the engine uses of a raw career file (data/raw_stats): "positions" and "by_year", a year having
    m (matches), balls (bowled), teams and pos. {} without the file. These files are large (23 MB for T20) and five
    modules read them, so each is parsed once and the rest of it is let go."""
    with _raw_lock:            # two requests at once: the second waits instead of parsing it again
        return _raw_players(f)


@lru_cache(maxsize=None)
def _raw_players(f: str) -> dict:
    path = DATA / "raw_stats" / f
    if not path.exists():
        return {}
    return {pid: {"positions": r.get("positions") or {},
                  "by_year": {yr: {"m": y.get("m", 0), "balls": (y.get("bowl") or {}).get("balls", 0),
                                   "teams": y.get("teams") or {}, "pos": y.get("pos") or {}}
                              for yr, y in (r.get("by_year") or {}).items()}}
            for pid, r in json.loads(path.read_text(encoding="utf-8")).items()}


@lru_cache(maxsize=None)
def _positions(fmt: str) -> dict:
    """Batting-position histograms, pid -> {position: innings}. Every match needs them, so scripts/build_ratings.py
    keeps them in a small file: a T20 process need not read 23 MB of raw stats for them."""
    path = DATA / "engine" / f"positions_{fmt}.json"
    if not path.exists():
        return raw_positions(fmt)
    return {pid: {int(k): v for k, v in h.items()} for pid, h in json.loads(path.read_text(encoding="utf-8")).items()}


def raw_positions(fmt: str) -> dict:
    """The same from the raw stats (T20: internationals + leagues combined)."""
    out: dict = {}
    for f in RAW_STATS[fmt]:
        for pid, r in raw_players(f).items():
            h = out.setdefault(pid, {})
            for k, v in r["positions"].items():
                h[int(k)] = h.get(int(k), 0) + v
    return out


def _apply_period(p: Player, fmt: str, y1: int, y2: int, mode: str = "blend") -> None:
    """Scale the phase indexes by period / career index; the readable 'ref' numbers follow approximately."""
    from .periods import period_ratios
    ratios = period_ratios(fmt, y1, y2, mode)
    scale_indexes(p, {side: ratios[side].get(p.id) for side in ("bat", "bowl")}, {"period": [y1, y2, mode]})


def scale_indexes(p: Player, ratios: dict, tag: dict | None = None) -> None:
    """Multiply a player's phase indexes by side -> {metric: ratio} (a missing side or metric: unchanged); the
    readable 'ref' numbers follow approximately, and `tag` is added to each scaled side's ref."""
    for side, rated in (("bat", p.rated_bat), ("bowl", p.rated_bowl)):
        r = ratios.get(side)
        if not rated or not r:
            continue
        idx = getattr(p, side)
        setattr(p, side, {ph: {m: v * r.get(m, 1.0) for m, v in d.items()} for ph, d in idx.items()})
        ref = dict(p.ref.get(side) or {})
        ru, wk = r.get("runs", 1.0), r.get("wkt", 1.0) or 1.0
        if side == "bat":
            for k, f in (("avg", ru / wk), ("sr", ru)):
                if ref.get(k) is not None:
                    ref[k] = round(ref[k] * f, 1)
        else:
            for k, f in (("avg", ru / wk), ("econ", ru), ("sr", 1 / wk)):
                if ref.get(k) is not None:
                    ref[k] = round(ref[k] * f, 2)
        ref.update(tag or {})
        p.ref[side] = ref


@lru_cache(maxsize=None)
def year_records(fmt: str) -> dict:
    """pid -> list of per-year records as raw_players has them (T20: internationals and leagues)."""
    out: dict = {}
    for f in RAW_STATS[fmt]:
        for pid, r in raw_players(f).items():
            out.setdefault(pid, []).append(r["by_year"])
    return out


def period_usage(fmt: str, pid: str, y1: int, y2: int) -> tuple[int, float | None]:
    """(matches up to the end of the period, overs bowled per match within the period or None if no matches)."""
    caps = m = balls = 0
    for by_year in year_records(fmt).get(pid, []):
        for yr, rec in by_year.items():
            if int(yr) <= y2:
                caps += rec["m"]
            if y1 <= int(yr) <= y2:
                m += rec["m"]
                balls += rec["balls"]
    return caps, (balls / 6 / m if m else None)


def period_positions(fmt: str, pid: str, y1: int, y2: int) -> dict:
    """Batting-position histogram over the given years (empty if he didn't bat then)."""
    h: dict = {}
    for by_year in year_records(fmt).get(pid, []):
        for yr, rec in by_year.items():
            if y1 <= int(yr) <= y2:
                for k, v in rec["pos"].items():
                    h[int(k)] = h.get(int(k), 0) + v
    return h


@lru_cache(maxsize=None)
def _typical_shares(fmt: str) -> dict:
    acc: dict = {}
    phases = phase_names(fmt)
    for r in ratings(fmt)["players"].values():
        w = r.get("bowl")
        if not w or not w.get("phase_balls"):
            continue
        t = r.get("bowl_type") or "unknown"
        a = acc.setdefault(t, {ph: 0 for ph in phases})
        for ph in phases:
            a[ph] += w["phase_balls"].get(ph, 0)
    out = {}
    for t, a in acc.items():
        tot = sum(a.values()) or 1
        out[t] = {ph: a[ph] / tot for ph in phases}
    return out


def typical_phase_share(fmt: str, bowl_type: str | None) -> dict:
    """Typical share of a bowler's balls in each phase, by bowling type (pace / spin / unknown)."""
    t = _typical_shares(fmt)
    return t.get(bowl_type or "unknown") or t.get("unknown") or {ph: 1 / len(phase_names(fmt)) for ph in phase_names(fmt)}


@lru_cache(maxsize=None)
def baseline(fmt: str, comp: str, year: int) -> dict:
    """Per-phase per-ball rates for a competition and year. Thin years are pooled with neighbouring years;
    years outside the competition's coverage use the nearest covered year."""
    base = ratings(fmt)["baselines"]
    if comp not in base:
        raise KeyError(f"no baselines for competition {comp!r}; have {sorted(base)}")
    years = sorted(int(y) for y in base[comp])
    y0 = min(years, key=lambda y: abs(y - year))
    out = {}
    for ph in phase_names(fmt):
        acc, n = {}, 0.0
        for width in range(0, 6):
            rows = [base[comp][str(y)][ph] for y in years if abs(y - y0) <= width and ph in base[comp][str(y)]]
            n = sum(r["balls"] for r in rows)
            if n >= YEAR_POOL_BALLS or width == 5:
                for k in ("runs", "runs_sq", "wkt", "dot", "four", "six", "wide", "noball", "other_out"):
                    acc[k] = sum(r[k] * r["balls"] for r in rows) / n if n else 0.0
                break
        out[ph] = acc
    return out


def resolve(fmt: str, name_or_id: str) -> str:
    """Cricsheet ID for a player given by ID or by exact name (case-insensitive; the most experienced player wins
    if two share a name). An ID rated only in another format is his (his ratings in fmt are estimated from it,
    engine/stand_in.py). Raises ValueError with suggestions if nothing matches."""
    players = ratings(fmt)["players"]
    if name_or_id in players:
        return name_or_id
    from .stand_in import source
    if source(fmt, name_or_id):
        return name_or_id
    exact = [h for h in search(fmt, name_or_id, 50) if h[1].lower() == name_or_id.lower()]
    if exact:
        return exact[0][0]
    close = [h[1] for h in search(fmt, name_or_id.split()[-1], 5)]
    raise ValueError(f"no {fmt} player named {name_or_id!r}" + (f"; did you mean {close}?" if close else ""))


def search(fmt: str, text: str, limit: int = 10) -> list[tuple[str, str, str]]:
    """(id, name, team) of rated players whose name, or full name where it is known, contains `text` (case-insensitive)."""
    t = text.lower()
    hits = [(pid, r["name"], r.get("team") or "") for pid, r in ratings(fmt)["players"].items()
            if t in r["name"].lower() or t in (r.get("full_name") or "").lower()]
    hits.sort(key=lambda h: -((ratings(fmt)["players"][h[0]].get("bat") or {}).get("balls", 0)
                              + (ratings(fmt)["players"][h[0]].get("bowl") or {}).get("balls", 0)))
    return hits[:limit]
