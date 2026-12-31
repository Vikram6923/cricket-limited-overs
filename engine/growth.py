"""The created player of a career as one player (docs/player_career_plan.md): what he can do, and how it grows.

Skills are shown from 0 to 100, and are only a way to write the engine's own indexes (index_of / skill_of), so his 62
and a real player's 62 mean the same. The anchors are the T20 ratings of today's squads (measured, middle overs):

    skill   batting runs, wicket index   bowling runs, wicket index
    50      0.92   1.12                  1.10   0.88        the middle state player
    67      1.07   0.98                  1.00   1.04        the middle IPL player
    90      1.26   0.79                  0.86   1.25        among the best in the world

Batting: Defence is the wicket index; Rotation the dot balls, Power the fours and sixes, the two together the runs
(how they add up is the regression over 627 rated batters: log runs = -0.30 log dot + 0.30 log four + 0.17 log six).
Bowling: Accuracy is the runs index, wides and no-balls; Threat the wicket index. Powerplay and Death shift the
indexes of those overs. Fitness is about injuries, not about play.

ASSUMED, not measured (there is no data on it): everything about growth below - the starting level, the ceiling, how
fast he closes on it at each age. In whole computer-played careers (scripts/career_targets.py) about nine in ten of the
players of a realistic career make a state squad by 26, a third the IPL, and four in ten India in some format."""
from __future__ import annotations

import math
import random

from .data import METRICS, Player, phase_names, typical_phase_share

BAT = ("defence", "rotation", "power", "bat_powerplay", "bat_death")
BOWL = ("accuracy", "threat", "bowl_powerplay", "bowl_death")
SKILLS = BAT + BOWL + ("fitness",)
LABELS = {"defence": "Defence", "rotation": "Rotation", "power": "Power", "bat_powerplay": "Powerplay batting",
          "bat_death": "Death batting", "accuracy": "Accuracy", "threat": "Threat",
          "bowl_powerplay": "Powerplay bowling", "bowl_death": "Death bowling", "fitness": "Fitness"}
LO, HI = 1.0, 99.0
PHASE_SHARE = 0.5            # how much of the gap between a phase skill and his level shows in that phase
WEIGHT = {"bat": {"defence": .38, "rotation": .24, "power": .26, "bat_powerplay": .06, "bat_death": .06},
          "bowl": {"accuracy": .40, "threat": .40, "bowl_powerplay": .10, "bowl_death": .10}}
RUNS_P, RUNS_R = 0.62, 0.38  # power's and rotation's parts of the runs index (in logs)

# type -> what he is to the engine and where his skills lie, around the level he starts at
TYPES = {
    "opener": {"label": "Opener", "bat_role": "top", "slot": 1, "main": {"bat": 1.0},
               "shape": {"bat_powerplay": 8, "bat_death": -6, "defence": 2}},
    "middle": {"label": "Middle order", "bat_role": "middle", "slot": 4, "main": {"bat": 1.0},
               "shape": {"rotation": 6, "defence": 2, "bat_powerplay": -4, "power": -2}},
    "finisher": {"label": "Finisher", "bat_role": "middle", "slot": 6, "main": {"bat": 1.0},
                 "shape": {"power": 8, "bat_death": 10, "defence": -6, "bat_powerplay": -8}},
    "keeper": {"label": "Keeper-batter", "bat_role": "middle", "slot": 5, "main": {"bat": 1.0}, "keeper": True,
               "shape": {"rotation": 3, "power": 1, "defence": -2}},
    "bat_ar": {"label": "Batting all-rounder", "bat_role": "middle", "slot": 5, "main": {"bat": .65, "bowl": .35},
               "bowls": 2.2, "shape": {"power": 3}},
    "bowl_ar": {"label": "Bowling all-rounder", "bat_role": "lower", "slot": 7, "main": {"bat": .35, "bowl": .65},
                "bowls": 3.3, "shape": {"power": 4, "defence": -4}},
    "fast": {"label": "Fast bowler", "bat_role": "tail", "slot": 10, "main": {"bowl": 1.0}, "bowls": 3.7,
             "kind": "fast", "shape": {"threat": 4, "accuracy": -4, "bowl_powerplay": 2, "bowl_death": 3}},
    "swing": {"label": "Swing bowler", "bat_role": "tail", "slot": 9, "main": {"bowl": 1.0}, "bowls": 3.6,
              "kind": "fast_medium", "shape": {"bowl_powerplay": 10, "bowl_death": -6, "accuracy": 2}},
    "off": {"label": "Off-spinner", "bat_role": "lower", "slot": 9, "main": {"bowl": 1.0}, "bowls": 3.6,
            "kind": "off_spin", "shape": {"accuracy": 5, "threat": -4, "bowl_death": -4}},
    "leg": {"label": "Leg-spinner", "bat_role": "tail", "slot": 10, "main": {"bowl": 1.0}, "bowls": 3.6,
            "kind": "leg_spin", "shape": {"threat": 6, "accuracy": -5, "bowl_death": -2}},
    "left_arm": {"label": "Left-arm spinner", "bat_role": "lower", "slot": 9, "main": {"bowl": 1.0}, "bowls": 3.6,
                 "kind": "left_arm_orthodox", "arm": "left", "shape": {"accuracy": 6, "threat": -3, "bowl_death": -4}},
}
SPIN = ("off_spin", "leg_spin", "left_arm_orthodox", "left_arm_wrist")
PACE_KINDS = ("fast", "fast_medium", "medium")
# one strength: a few points now, and that skill grows a little faster
STRENGTHS = {
    "wall": ("Hard to dismiss", "defence"), "busy": ("Quick between the wickets", "rotation"),
    "hitter": ("Clean hitter", "power"), "starter": ("Fast starter", "bat_powerplay"),
    "closer": ("Finishes innings", "bat_death"), "miser": ("Never a bad ball", "accuracy"),
    "taker": ("Takes wickets", "threat"), "new_ball": ("Good with the new ball", "bowl_powerplay"),
    "death": ("Death bowler", "bowl_death"), "engine": ("Never tired", "fitness")}
STRENGTH_POINTS, STRENGTH_GROWTH = 5, 1.25
POINTS, MOST = 20, 10        # points to spend when he is made, and the most on one skill

START = 27.0                 # his level at 16: the middle of a district side (assumed)
SCHOOL = 8                   # matches behind a made player at the start: selectors count experience (assumed)
CEILING = (50.0, 18.0)      # what he could become: mean and spread (assumed)
# how hard a career is: his level at 16, and what he could become (mean and spread, as CEILING). The matches, the sides and
# the selectors are the same in all of them. Set with whole careers (scripts/career_targets.py --full).
DIFFICULTY = {"real": (START, *CEILING), "easy": (33.0, 62.0, 12.0), "star": (37.0, 74.0, 8.0)}
# the share of the gap to his ceiling a full season closes, by age (assumed)
PACE = {16: .15, 17: .17, 18: .18, 19: .18, 20: .17, 21: .15, 22: .13, 23: .11, 24: .09, 25: .07, 26: .05, 27: .04,
        28: .03, 29: .02}
PEAK = 28                    # from this age the fitted age curves of real careers (engine/career.py) take over


def clamp(x: float, lo: float = LO, hi: float = HI) -> float:
    return max(lo, min(hi, x))


# ------------------------------------------------------------------------------------------------ skills and indexes

def index_of(side: str, metric: str, skill: float) -> float:
    """The engine's index of a skill: side "bat" | "bowl", metric "runs" | "wkt"."""
    s = skill
    if side == "bat":
        return 0.50 + 0.0085 * s if metric == "runs" else max(0.35, 1.545 - 0.0084 * s)
    return max(0.6, 1.395 - 0.0059 * s) if metric == "runs" else 0.435 + 0.0090 * s


def skill_of(side: str, metric: str, index: float) -> float:
    if side == "bat":
        return clamp((index - 0.50) / 0.0085 if metric == "runs" else (1.545 - index) / 0.0084)
    return clamp((1.395 - index) / 0.0059 if metric == "runs" else (index - 0.435) / 0.0090)


def _bat_metrics(defence: float, rotation: float, power: float) -> dict:
    p, r = (math.log(index_of("bat", "runs", x)) for x in (power, rotation))
    lead = p - r                           # more of a hitter than a runner, or the other way
    runs = RUNS_P * p + RUNS_R * r
    return {"runs": math.exp(runs), "wkt": index_of("bat", "wkt", defence),
            "dot": math.exp(-0.59 * runs + 0.35 * lead - 0.02), "four": math.exp(0.94 * runs + 0.25 * lead),
            "six": math.exp(2.4 * runs + 1.2 * lead - 0.10)}


def _bowl_metrics(accuracy: float, threat: float) -> dict:
    runs, wkt = index_of("bowl", "runs", accuracy), index_of("bowl", "wkt", threat)
    r, w = math.log(runs), math.log(wkt)
    return {"runs": runs, "wkt": wkt, "dot": math.exp(-0.57 * r + 0.3 * w), "four": math.exp(1.5 * r),
            "six": math.exp(1.2 * r - 0.3 * w)}


def level(skills: dict, side: str) -> float:
    """His batting or bowling level: the weighted mean of its skills."""
    return sum(w * skills[k] for k, w in WEIGHT[side].items())


def overall(rec: dict) -> float:
    """His level at what he is in the side for."""
    return sum(w * level(rec["skills"], side) for side, w in TYPES[rec["type"]]["main"].items())


def phase_skills(skills: dict, side: str, phase: str) -> dict:
    """The skills as they are in a phase of the innings ("all": a Test has one)."""
    keys = BAT[:3] if side == "bat" else BOWL[:2]
    k = {"powerplay": f"{side}_powerplay", "death": f"{side}_death"}.get(phase)
    if not k:
        return {x: skills[x] for x in keys}
    d = PHASE_SHARE * (skills[k] - sum(skills[x] for x in keys) / len(keys))
    return {x: clamp(skills[x] + d) for x in keys}


def skills_from(p: Player) -> dict:
    """A rated player's skills on the same scale (the numbers shown for the men he competes with)."""
    phases = [ph for ph in ("powerplay", "middle", "death") if ph in p.bat] or list(p.bat)
    mid = "middle" if "middle" in p.bat else phases[0]

    def bat(ph):
        m = p.bat[ph]
        runs = math.log(max(m["runs"], .2))
        hit = 0.5 * runs + 0.5 * (math.log(max(m["six"], .02)) + 0.10) / 2.4
        hit = max(runs - .12, min(runs + .12, hit))
        run = (runs - RUNS_P * hit) / RUNS_R
        return {"defence": skill_of("bat", "wkt", m["wkt"]), "power": skill_of("bat", "runs", math.exp(hit)),
                "rotation": skill_of("bat", "runs", math.exp(run))}

    def bowl(ph):
        m = p.bowl[ph]
        return {"accuracy": skill_of("bowl", "runs", m["runs"]), "threat": skill_of("bowl", "wkt", m["wkt"])}
    out = {}
    for side, f in (("bat", bat), ("bowl", bowl)):
        base = f(mid)
        out.update(base)
        mean = sum(base.values()) / len(base)
        for ph in ("powerplay", "death"):
            x = f(ph) if ph in p.bat else base
            out[f"{side}_{ph}"] = clamp(mean + (sum(x.values()) / len(x) - mean) / PHASE_SHARE)
    out["fitness"] = 60.0
    return {k: round(v, 1) for k, v in out.items()}


def player_level(p: Player) -> float:
    """One number for a rated player: his batting, his bowling, or for an all-rounder the two as he is used."""
    s = skills_from(p)
    b, w = level(s, "bat"), level(s, "bowl")
    share = min(1.0, p.bowl_overs_per_match / 4)
    if p.bat_role in ("tail", None) or (share > .75 and p.bat_role == "lower"):
        return w
    return b if share < .4 else max(.65 * b + .35 * w, .35 * b + .65 * w)


# ------------------------------------------------------------------------------------------------ the player

def create(name: str, kind: str, hand: str = "right", arm: str = "right", strength: str | None = None,
           points: dict | None = None, bowl_kind: str | None = None, seed: int = 0, start: float | None = None,
           ceiling: float | None = None, nation: str = "India", face: int = 0, difficulty: str = "real") -> dict:
    """A new player's record. points: skill -> points put on it (POINTS in all, at most MOST each). His ceiling is
    drawn from the seed and never shown as a number. difficulty: a key of DIFFICULTY; a start or a ceiling given wins."""
    if kind not in TYPES:
        raise ValueError("Choose what kind of player he is.")
    if hand not in ("right", "left") or arm not in ("right", "left"):
        raise ValueError("Hands are right or left.")
    if strength is not None and strength not in STRENGTHS:
        raise ValueError("Choose one of the strengths.")
    points = {k: int(v) for k, v in (points or {}).items() if v}
    if any(k not in SKILLS or v < 0 or v > MOST for k, v in points.items()) or sum(points.values()) > POINTS:
        raise ValueError(f"There are {POINTS} points to spend, at most {MOST} on one skill.")
    if difficulty not in DIFFICULTY:
        raise ValueError("Choose how hard the career is.")
    level, *could = DIFFICULTY[difficulty]
    start = level if start is None else start
    t, rng = TYPES[kind], random.Random(f"{seed}|ceiling")
    skills = {}
    for side, keys in (("bat", BAT), ("bowl", BOWL)):
        base = start if side in t["main"] else start - 12 if side == "bat" else start - 15
        for k in keys:
            skills[k] = base + t["shape"].get(k, 0)
    skills["fitness"] = 50.0
    for k, v in points.items():
        skills[k] += v
    if strength:
        skills[STRENGTHS[strength][1]] += STRENGTH_POINTS
    ceil = ceiling if ceiling is not None else rng.gauss(*could)
    bk = t.get("kind")
    if kind in ("bat_ar", "bowl_ar"):
        bk = bowl_kind if bowl_kind in SPIN + PACE_KINDS else "fast_medium"
    elif kind == "fast" and bowl_kind in PACE_KINDS:
        bk = bowl_kind
    arm = "left" if (bk or "").startswith("left_arm") else "right" if bk in ("off_spin", "leg_spin") else t.get("arm", arm)
    return {"name": name.strip(), "type": kind, "hand": hand, "arm": arm, "bowl_kind": bk, "strength": strength,
            "skills": {k: round(clamp(v), 2) for k, v in skills.items()}, "ceiling": round(clamp(ceil, 35, 97), 1),
            "shape": dict(t["shape"]), "nation": nation, "face": f"{int(face)}@{nation}",
            **({"difficulty": difficulty} if difficulty != "real" else {})}


def engine_player(rec: dict, fmt: str = "t20", age: int | None = None, form: dict | None = None, pid: str = "me",
                  look: dict | None = None, slot: int | None = None) -> Player:
    """The engine Player of a created record: his skills as indexes, times the age curve (from PEAK on) and the
    season's form ({side: {metric: shift}}, as engine/career.py draws it)."""
    t, s = TYPES[rec["type"]], rec["skills"]
    bowls = t.get("bowls", 0.0)
    kind = rec.get("bowl_kind")
    btype = None if not kind else "spin" if kind in SPIN else "pace"
    p = Player(id=pid, name=rec["name"], team=rec.get("nation") or "India", bat_role=t["bat_role"],
               bowl_role=(f"spec_{btype}" if bowls >= 3 else f"part_{btype}") if btype else "part_unk",
               bat_hand=rec["hand"], bowl_type=btype, bowl_kind=kind, bowl_arm=rec["arm"], keeper=bool(t.get("keeper")))
    slot = slot or t["slot"]
    p.position, p.usual_slot, p.opener_share = float(slot), slot, 1.0 if slot <= 2 else 0.0
    phases = phase_names(fmt)
    p.bat = {ph: _bat_metrics(**phase_skills(s, "bat", ph)) for ph in phases}
    p.bowl = {ph: _bowl_metrics(**phase_skills(s, "bowl", ph)) for ph in phases}
    p.rated_bowl = bool(bowls)
    k = _age_factor(age) if age is not None else {}
    for side in ("bat", "bowl"):
        idx = getattr(p, side)
        for ph in idx:
            for m in METRICS:
                idx[ph][m] *= k.get(side, {}).get(m, 1.0) * (1 + ((form or {}).get(side) or {}).get(m, 0.0))
    p.other_out = round(1.35 - 0.006 * s["rotation"], 3)
    p.wide = p.noball = round(clamp(1.75 - 0.0125 * s["accuracy"], .45, 1.9), 3)
    p.bowl_overs_per_match = bowls * {"t20": 1.0, "odi": 2.4, "test": 5.0}.get(fmt, 1.0)
    p.bowl_phase_share = typical_phase_share(fmt, btype)
    p.bat_phase_share = _bat_shares(slot, phases)
    p.bat_conf = p.bowl_conf = 0.9            # his level is known to the engine; what teams believe is the career's
    p.bat_balls = p.bowl_balls = 1000
    p.caps = int(rec.get("caps", SCHOOL))
    p.own_look, p.face = look, rec.get("face")
    b, w = level(s, "bat"), level(s, "bowl")
    m = p.bat.get("middle") or p.bat[phases[0]]
    p.ref = {"bat": {"avg": round(26 * m["runs"] / m["wkt"], 1), "sr": round(130 * m["runs"], 1), "level": round(b)}}
    if p.rated_bowl:
        m = p.bowl.get("middle") or p.bowl[phases[0]]
        p.ref["bowl"] = {"econ": round(7.9 * m["runs"], 2), "avg": round(26 * m["runs"] / m["wkt"], 1), "level": round(w)}
    return p


# How much a career's own player bowls in a Test or a four-day match (engine/player_career.py; nobody else's overs come
# from here). By his Test bowling value (engine/test_captain.py bowling_value: 0.80 at skill 50, 1.04 at 67, 1.43 at 90).
# Up to the first he bowls what his type does, from the second on RED_MORE times that, never over a leading bowler's
# overs. Real all-rounders: Green 0.78, 10 overs; Stokes 1.04, 21; Kallis 1.14, 19; Jadeja 1.16, 39. Leading bowlers:
# Bumrah and Cummins 33. A man of MAIN_OVERS is one of the main bowlers, as in the ratings of real careers
# (scripts/build_ratings.py: 90 balls a Test). The numbers are chosen from these, not fitted.
RED_VALUE = (0.90, 1.35)
RED_MORE = 2.1
RED_MOST = {"pace": 33.0, "spin": 38.0}
MAIN_OVERS = 15.0
# The match engine gives a leading bowler half as much again as his usual overs. A batting all-rounder is to bowl about
# his usual overs and no more, so his captain turns to him less often than to a full-time bowler (Player.bowl_pull).
RED_PULL = {"bat_ar": 0.4}


def red_ball(p: Player, kind: str) -> Player:
    """The player of engine_player(rec, "test"), as much of a bowler as his bowling deserves: his usual overs, and
    whether captains and selectors count him as a main bowler or a part-timer."""
    from .test_captain import bowling_value
    base = p.bowl_overs_per_match
    if not p.rated_bowl or not base or not p.bowl_type:
        return p
    lo, hi = RED_VALUE
    up = clamp((bowling_value(p) - lo) / (hi - lo), 0.0, 1.0)
    p.bowl_overs_per_match = min(base * (1 + (RED_MORE - 1) * up), max(base, RED_MOST[p.bowl_type]))
    if p.bowl_overs_per_match >= MAIN_OVERS:
        p.bowl_role = f"spec_{p.bowl_type}"
        p.bowl_pull = RED_PULL.get(kind, 1.0)
    return p


def _bat_shares(slot: int, phases: tuple) -> dict:
    if len(phases) == 1:
        return {phases[0]: 1.0}
    by = {1: (.52, .38, .10), 3: (.34, .50, .16), 4: (.18, .60, .22), 5: (.10, .57, .33), 6: (.05, .45, .50),
          7: (.03, .37, .60), 9: (.02, .30, .68)}
    k = max(x for x in by if x <= slot)
    return dict(zip(("powerplay", "middle", "death"), by[k]))


def _age_factor(age: int) -> dict:
    """side -> metric -> factor from real careers' age curves after his peak; before it growth says it all."""
    if age <= PEAK:
        return {}
    from .career import log_f
    return {side: {m: math.exp(log_f(side, m, age) - log_f(side, m, PEAK)) for m in METRICS} for side in ("bat", "bowl")}


def now(rec: dict, age: int) -> dict:
    """His record with the skills as they are worth at this age: what he learned, moved by the same age curve
    engine_player puts on his indexes. This is what the page shows; `rec` keeps what he learned."""
    f, s = _age_factor(age), rec["skills"]
    if not f:
        return rec
    out = dict(s)
    for side, keys in (("bat", (("defence", "wkt"), ("rotation", "runs"), ("power", "runs"))), ("bowl", (("accuracy", "runs"), ("threat", "wkt")))):
        for k, m in keys:
            out[k] = skill_of(side, m, index_of(side, m, s[k]) * f[side][m])
        moved = sum(out[k] - s[k] for k, _ in keys) / len(keys)
        for k in (f"{side}_powerplay", f"{side}_death"):      # these are measured against the ones above
            out[k] = clamp(s[k] + moved)
    return {**rec, "skills": out}


# ------------------------------------------------------------------------------------------------ growth

FOCUS = {"batting": ("defence", "rotation", "power"), "power": ("power", "bat_death"), "new_ball_bat": ("defence", "bat_powerplay"),
         "bowling": ("accuracy", "threat"), "death": ("accuracy", "bowl_death"), "new_ball": ("threat", "bowl_powerplay"),
         "fitness": ("fitness",), "all": ()}
FOCUS_LABEL = {"all": "A bit of everything", "batting": "Batting basics", "power": "Hitting", "new_ball_bat": "Facing the new ball",
               "bowling": "Bowling basics", "death": "Death bowling", "new_ball": "The new ball", "fitness": "Fitness"}
EFFORT = {"easy": (0.75, 0.6), "normal": (1.0, 1.0), "hard": (1.22, 1.7)}     # growth, injury risk
FOCUS_TILT = 0.5             # how far a block's growth leans towards what he works on


def grow(rec: dict, age: int, share: float, played: float = 1.0, focus: str = "all", effort: str = "normal",
         pace: float = 1.0) -> dict:
    """A stretch of a season (share of a whole one) added to his skills. played: 0.7 (no matches) to 1.25 (many, at a
    level above his own): most of what he learns he learns there. Returns skill -> change."""
    t, s = TYPES[rec["type"]], rec["skills"]
    rate = 1 - (1 - min(.6, PACE.get(max(16, age), 0.0) * pace)) ** share
    rate *= played * EFFORT[effort][0]
    want = set(FOCUS.get(focus) or ())
    quick = STRENGTHS[rec["strength"]][1] if rec.get("strength") else None
    out = {}
    for side, keys in (("bat", BAT), ("bowl", BOWL)):
        main = t["main"].get(side, 0.0)
        top = rec["ceiling"] if main else rec["ceiling"] - (28 if side == "bat" else 30)
        room = [k for k in keys]
        tilt = {k: 1.0 + (FOCUS_TILT * (2.0 if k in want else -0.6) if want else 0.0) for k in room}
        for k in room:
            goal = top + rec["shape"].get(k, 0) + (6 if k == quick else 0)
            d = max(0.0, goal - s[k]) * rate * tilt[k] * (STRENGTH_GROWTH if k == quick else 1.0)
            out[k] = min(d, max(0.0, goal + 3 - s[k]))
    top = 88.0 if age < 30 else 88.0 - 2.5 * (age - 29)
    f = .10 * share * EFFORT[effort][0] * (3.0 if "fitness" in want else 1.0)
    out["fitness"] = (top - s["fitness"]) * f
    for k, d in out.items():
        s[k] = round(clamp(s[k] + d), 2)
    return {k: round(d, 2) for k, d in out.items() if abs(d) >= 0.05}


STEPS = ((40, "club cricketer"), (50, "state squad player"), (58, "state regular"), (66, "IPL squad player"),
         (75, "IPL regular"), (84, "India player"), (200, "one of the best in the world"))


def ceiling_words(rec: dict, age: int) -> str:
    """What coaches think he could become: a range, narrower as he gets older, around a guess that is a little off."""
    rng = random.Random(f"{rec['name']}|{rec['ceiling']}|guess")
    wide = clamp(14 - 1.2 * (age - 16), 3, 14)
    mid = rec["ceiling"] + rng.uniform(-.4, .4) * wide
    word = lambda x: next(w for top, w in STEPS if x < top)
    a, b = word(mid - wide / 2), word(mid + wide / 2)
    return a[0].upper() + a[1:] + ("" if a == b else f" to {b}")


# ------------------------------------------------------------------------------------------------ what teams see of him

TYPICAL = 54.0               # where an ordinary created player ends up (assumed: the targets above)
HINT = 0.35                  # how much of the gap between an ordinary player of his age and him the coaches see at once
FADE = 0.65                  # what a year does to what was seen of a player who still changes


def typical_level(age: int) -> float:
    """An ordinary player's level at an age, who started where everybody starts."""
    left = 1.0
    for a in range(16, max(16, age)):
        left *= 1 - PACE.get(a, 0.0)
    return TYPICAL - (TYPICAL - START) * left


def seen(rec: dict, age: int, obs: dict | None, real: Player) -> Player:
    """The player as teams believe him to be: an ordinary man of his age moved HINT of the way to what he is, then
    towards his record by its weight (the same empirical Bayes as engine/belief.py). real: as good as he is."""
    import copy

    from . import belief
    from .data import ratings, scale_indexes
    from .periods import _noise
    ty = typical_level(age)
    guess = {k: (ty + rec["shape"].get(k, 0) - (0 if side in TYPES[rec["type"]]["main"] else 13)) * (1 - HINT) + HINT * rec["skills"][k]
             for side, keys in (("bat", BAT), ("bowl", BOWL)) for k in keys}
    first = engine_player({**rec, "skills": {**guess, "fitness": 50.0}}, age=age)
    tau2, rat = ratings("t20")["meta"]["tau2"], {}
    for side in ("bat", "bowl"):
        if side == "bowl" and not real.rated_bowl:
            continue
        prior, truth, acc = belief.level(first, side), belief.level(real, side), (obs or {}).get(side)
        d = {}
        for j, m in enumerate(METRICS):
            b, e = prior[m], acc[2 + 2 * j] if acc else 0.0
            if e > 0:
                t2 = tau2[m][side] * 1.6         # a youngster is less like the ordinary man than a rated player is
                b += t2 / (t2 + _noise(m, acc, j, prior[m])) * (acc[1 + 2 * j] / e - prior[m])
            d[m] = max(b, .05) / truth[m] if truth[m] else 1.0
        d["balls"] = acc[0] if acc else 0
        rat[side] = d
    p = copy.copy(real)
    p.ref = dict(p.ref)
    scale_indexes(p, rat)
    for side, r in rat.items():
        p.ref[side] = {**(p.ref.get(side) or {}), "seen_balls": r["balls"]}
    return p


def fade(obs: dict | None) -> dict:
    """A year on: what was seen of him counts less."""
    return {side: [round(x * FADE, 3) for x in row] for side, row in (obs or {}).items()}
