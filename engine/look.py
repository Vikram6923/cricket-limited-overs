"""What a player looks like in the 3D view: a small, versioned appearance record, the same every match.

Stage 1 of the graphics plan (reports/Cricket game graphics and engine choice.md): one record per player that any
front end can read - three.js today, Unity or Unreal later - because it names the body's shape keys (MakeHuman's,
scripts/build_body.py) and gear and action ids, not anything of one engine's.

    {"v": 2,
     "skin": "#c68c63",              # the skin's tone (sRGB); the view picks the nearest skin picture and tints it
     "hair": "#241a13",              # the hair's colour
     "height": 1.81,                 # metres, standing
     "keys": {"muscle": 0.4, ...},   # MakeHuman shape keys by name: build, age, ancestry, face, head shape
     "beard": 0.6,                   # 0 none, about 0.4 stubble, 0.9 a full beard
     "shades": false,                # sunglasses by day, when not in a helmet
     "bones": {"clavicle": 1.03, "Head": 0.98},   # bone scales by the standard skeleton's names (both sides)
     "kit": {"number": 45, "name": "Sharma"},     # his shirt number and the name on his back (the side's colours)
     "gear": {"helmet": "std", "bat": "navy", "gloves": "black", "pads": "std", "arm_guard": "none"},  # GEAR's ids
     "bat_style": "right",           # the batting action set (stance and strokes): his hand for now
     "bowl_action": "bowl_R_fast"}   # the bowling action (webui/b3bowl.json's names), or null

Version 2 added bones, kit and the arm guard; a version 1 record still reads (the made one fills them in).
Limb lengths are not among the bones: every engine's IK and the captured actions are fitted to one set of limb
lengths, and his height scales the whole figure. The shoulders' width and the head's size are free of that.

A player who has no record of his own gets one made from his id (so it never changes) and, where it is known,
his nation (skin and hair tones are drawn from broad weights per region; any player can look any way, and a record
can be changed). Records someone has set (a player creator, or by hand) live in data/looks.json, keyed by player
id, and win over the made ones; save() writes one. Nothing here touches the match engine's numbers.
"""
from __future__ import annotations

import hashlib
import json
import random
from functools import lru_cache

from .data import DATA, Player, ratings
from .leagues import FIRST_CLASS, LEAGUES

VERSION = 2
STORE = DATA / "looks.json"

# the view's six skin tones, light to dark (webui/bat3d.js: SKINS), and hair colours from black to light brown
SKINS = ["#f1c7a5", "#e0ac85", "#c68c63", "#a96f4a", "#8a5536", "#5e3a24"]
HAIR_DARK = ["#141110", "#1c1612", "#241a13", "#2e2117", "#3b2a1c"]
HAIR_LIGHT = ["#57402b", "#6b4a2b", "#8a6a42", "#a8875a"]

# the gear's variants, by name (a front end draws each its own way, and one it does not know as "std"), with how
# often a made record has each. Words, not colours, so the same id can mean a model or a texture in another engine.
GEAR = {
    "helmet": {"std": ("a steel grille", 0.7), "black": ("a black grille", 0.3)},
    "bat": {"std": ("black and red stickers, a black grip", 0.3), "navy": ("navy and gold, a navy grip", 0.15),
            "green": ("green and lime, a dark green grip", 0.15), "red": ("red and black, a red grip", 0.15),
            "gold": ("black and gold, a charcoal grip", 0.15), "plain": ("bare willow and a maker's band, a cream grip", 0.1)},
    "gloves": {"std": ("the cuff in the side's colour, a white band", 0.6), "black": ("a black cuff", 0.25),
               "white": ("a white cuff, the band in the side's colour", 0.15)},
    "pads": {"std": ("grey straps", 0.6), "black": ("black straps", 0.25), "team": ("straps in the side's colour", 0.15)},
    "arm_guard": {"none": ("none", 0.75), "std": ("a guard on the front forearm", 0.25)},
    # the bat's shape (last, so that adding it left every other part as it was drawn): where the middle is, the edges
    "blade": {"std": ("a low-to-mid middle and big edges", 0.4), "low": ("a low middle, for driving", 0.2),
              "high": ("a high middle, for back-foot play", 0.2), "classic": ("thinner edges, an older shape", 0.2)},
}
# bone scales (the standard skeleton's names, engine/skeleton.py, without the side): (lowest, highest, what it is)
BONES = {"clavicle": (0.92, 1.08, "the shoulders' width"), "Head": (0.94, 1.06, "the head's size")}
# the body's shape keys a record may set (scripts/build_body.py): (lowest, highest)
BUILD = ["muscle", "heavy", "slim", "old"]
ANCESTRY = ["african", "asian", "caucasian"]

# broad weights over SKINS by where a player comes from; a weight, not a rule
SOUTH_ASIA = [0.02, 0.18, 0.40, 0.30, 0.10, 0.0]
REGIONS = {
    "south_asia": SOUTH_ASIA,
    "afghanistan": [0.10, 0.40, 0.35, 0.15, 0.0, 0.0],
    "caribbean": [0.0, 0.02, 0.05, 0.13, 0.35, 0.45],
    "africa": [0.05, 0.05, 0.05, 0.10, 0.35, 0.40],
    "south_africa": [0.40, 0.15, 0.15, 0.10, 0.10, 0.10],
    "europe_oceania": [0.45, 0.30, 0.12, 0.08, 0.03, 0.02],
    "mixed": [1 / 6] * 6,
}
NATION_REGION = {
    "India": "south_asia", "Pakistan": "south_asia", "Sri Lanka": "south_asia", "Bangladesh": "south_asia",
    "Nepal": "south_asia", "United Arab Emirates": "south_asia", "Oman": "south_asia", "Kuwait": "south_asia",
    "Bahrain": "south_asia", "Qatar": "south_asia", "Saudi Arabia": "south_asia", "Hong Kong": "south_asia",
    "Singapore": "south_asia", "Malaysia": "south_asia", "Canada": "south_asia", "United States of America": "south_asia",
    "Afghanistan": "afghanistan",
    "West Indies": "caribbean",
    "Zimbabwe": "africa", "Kenya": "africa", "Uganda": "africa", "Nigeria": "africa", "Tanzania": "africa",
    "Rwanda": "africa", "Botswana": "africa", "Ghana": "africa", "Sierra Leone": "africa",
    "South Africa": "south_africa", "Namibia": "south_africa",
    "England": "europe_oceania", "Australia": "europe_oceania", "New Zealand": "europe_oceania",
    "Ireland": "europe_oceania", "Scotland": "europe_oceania", "Netherlands": "europe_oceania",
    "Jersey": "europe_oceania", "Guernsey": "europe_oceania",
}
# a player known only from a franchise league: the league's country, as a weaker guess (mixed with "mixed")
# (engine/leagues.py; the ILT20's and Major League Cricket's players come from everywhere)
LEAGUE_NATION = {c: lg.home for c, lg in {**LEAGUES, **FIRST_CLASS}.items() if c not in ("ilt", "mlc")}
# the face's two-sided keys (MakeHuman's, -1..1) and the head shapes (0..1): scripts/build_body.py
FACE = ["head-fat", "head-wide", "head-long", "nose-wide", "nose-long", "nose-hump", "nose-flare", "chin-jut",
        "chin-wide", "jaw", "mouth-wide", "lips", "brows", "brow-angle", "forehead", "ears", "cheeks"]
HEADS = ["head-oval", "head-round", "head-square"]


def _rng(*parts: str) -> random.Random:
    """a random source fixed by its parts (not Python's hash(), which changes from run to run)"""
    h = hashlib.sha256("|".join(parts).encode()).digest()
    return random.Random(int.from_bytes(h[:8], "big"))


@lru_cache(maxsize=None)
def _side(pid: str) -> tuple[str, bool]:
    """(his national side where any format's ratings know one, else his main league's country, else ''; whether it is
    only the league's)"""
    if "@" in pid:                                  # a created player: Player.face
        return pid.split("@", 1)[1], False
    league = ""
    for fmt in ("test", "odi", "t20"):
        try:
            t = (ratings(fmt)["players"].get(pid) or {}).get("team") or ""
        except FileNotFoundError:
            continue
        if t.startswith("league:"):
            league = league or t
        elif t and t != "unknown":
            return t, False
    return LEAGUE_NATION.get((league.split(":") + [""])[1], ""), True       # "league:ipl", "league:sma:Kerala"


def nation(pid: str) -> str:
    return _side(pid)[0]


def _weights(pid: str) -> list[float]:
    n, guess = _side(pid)
    w = REGIONS[NATION_REGION.get(n, "mixed")]
    if n and guess:                                # half way to anyone
        w = [(a + b) / 2 for a, b in zip(w, REGIONS["mixed"])]
    return w


def bowl_action(p: Player) -> str | None:
    """the captured bowling action for his kind (webui/b3body.js: bowlMove's names)"""
    if not p.bowl_type:
        return None
    arm = "L" if p.bowl_arm == "left" else "R"
    kind = (p.bowl_kind or "").lower()
    if p.bowl_type == "spin":
        wrist = "leg" in kind or "wrist" in kind
        what = ("leg" if arm == "R" else "wrist") if wrist else ("off" if arm == "R" else "orthodox")
    else:   # as the view reads his kind: fast and fast-medium are fast, medium-fast and medium are medium
        what = "fast" if kind in ("fast", "fast_medium") else "medium"
    return f"bowl_{arm}_{what}"


def made(p: Player) -> dict:
    """the record made from his id (and nation): the same every time. A ball's question carries 13 of them, so each
    is made once; the caller gets his own copy"""
    rec = _made(p.face or p.id, p.name, p.bat_hand, p.bowl_type, p.bowl_kind, p.bowl_arm, bool(p.keeper))
    return {k: dict(v) if isinstance(v, dict) else v for k, v in rec.items()}


@lru_cache(maxsize=2048)
def _made(pid: str, name: str, bat_hand: str | None, bowl_type: str | None, bowl_kind: str | None,
          bowl_arm: str | None, keeper: bool) -> dict:
    """made() by all it is made from: the fields of Player that bones, kit and bowl_action read, too"""
    p = Player(pid, name, bat_hand=bat_hand, bowl_type=bowl_type, bowl_kind=bowl_kind, bowl_arm=bowl_arm,
               keeper=keeper)
    r = _rng("look", p.id)
    tone = r.choices(range(len(SKINS)), weights=_weights(p.id))[0]
    light = tone <= 1
    hair = r.choice(HAIR_LIGHT + HAIR_DARK if light and r.random() < 0.45 else HAIR_DARK)
    keys: dict[str, float] = {"muscle": round(r.uniform(0.1, 0.8), 2)}
    w = r.random()
    if w < 0.3:
        keys["heavy"] = round(r.uniform(0, 0.6), 2)
    elif w > 0.6:
        keys["slim"] = round(r.uniform(0, 0.6), 2)
    keys["old"] = round(r.uniform(0, 0.15), 2)
    # ancestry: MakeHuman's three, leaning with the tone (darker, more "african"; south Asia between)
    dark = max(0.0, min(1.0, (tone - 1.5) / 3.5))
    region = NATION_REGION.get(nation(p.id), "mixed")
    keys["african"] = round(dark * r.uniform(0.2, 0.8), 2)
    keys["asian"] = round(r.uniform(0, 0.25 if region == "south_asia" else 0.5) * (1 - dark), 2)
    keys["caucasian"] = round(r.uniform(0.2, 0.7) * (1 - dark), 2)
    for k in FACE:
        keys[k] = round(r.uniform(-0.7, 0.7), 2)
    keys[r.choice(HEADS)] = round(r.uniform(0, 0.6), 2)
    # height: about 1.78 m give or take 6 cm; fast bowlers taller, keepers shorter
    h = r.gauss(1.78, 0.06) + (0.05 if p.bowl_type == "pace" else 0) - (0.03 if p.keeper else 0)
    beard = round(r.uniform(0.35, 0.9), 1) if r.random() < 0.45 else 0.0
    return {"v": VERSION, "skin": SKINS[tone], "hair": hair, "height": round(min(1.98, max(1.62, h)), 2),
            "keys": keys, "beard": beard, "shades": r.random() < 0.35,
            "bones": bones(p), "kit": kit(p), "gear": gear(p.id),
            "bat_style": p.bat_hand or "right", "bowl_action": bowl_action(p)}


def gear(pid: str) -> dict:
    """his gear's variants (GEAR), drawn from his id on their own stream: the rest of the record does not change"""
    r = _rng("gear", pid)
    return {k: r.choices(list(v), weights=[w for _, w in v.values()])[0] for k, v in GEAR.items()}


def bones(p: Player) -> dict:
    """his bone scales, on their own stream: shoulders a little broader for a fast bowler"""
    r = _rng("bones", p.id)
    sh = r.uniform(0.95, 1.05) + (0.02 if p.bowl_type == "pace" else 0)
    return {"clavicle": round(sh, 3), "Head": round(r.uniform(0.97, 1.03), 3)}


def kit(p: Player) -> dict:
    """his shirt number (from his id, 1 to 99) and the name on his back (his surname)"""
    words = (p.name or "").split()
    return {"number": _rng("kit", p.id).randint(1, 99), "name": words[-1] if words else ""}


def key_range(k: str) -> tuple[float, float]:
    """a shape key's range: the face's two-sided keys -1..1, the rest 0..1"""
    return (-1.0, 1.0) if k in FACE else (0.0, 1.0)


KEYS = BUILD + ANCESTRY + FACE + HEADS
ACTIONS = [f"bowl_{a}_{w}" for a, ws in (("R", ("fast", "medium", "off", "leg")), ("L", ("fast", "medium", "orthodox", "wrist")))
           for w in ws]


def options() -> dict:
    """everything a player creator offers, with its range (the record's fields, by name)"""
    return {"v": VERSION, "skins": SKINS, "hair": HAIR_DARK + HAIR_LIGHT, "height": [1.55, 2.05],
            "keys": {k: key_range(k) for k in KEYS}, "build": BUILD, "ancestry": ANCESTRY, "face": FACE, "heads": HEADS,
            "bones": {k: [lo, hi, what] for k, (lo, hi, what) in BONES.items()},
            "gear": {part: {i: what for i, (what, _) in ids.items()} for part, ids in GEAR.items()},
            "bat_style": ["right", "left"], "bowl_action": ACTIONS}


def clean(rec: dict) -> dict:
    """a record from a player creator, checked field by field: what is unknown is dropped, numbers are held to
    their ranges; ValueError for a field that is there but wrong"""
    if not isinstance(rec, dict):
        raise ValueError("a record is an object")
    out: dict = {}

    def colour(k):
        v = rec[k]
        if not (isinstance(v, str) and len(v) == 7 and v[0] == "#" and all(c in "0123456789abcdefABCDEF" for c in v[1:])):
            raise ValueError(f"{k} is a colour like #a1b2c3")
        out[k] = v.lower()

    def num(v, lo, hi, what):
        if isinstance(v, bool) or not isinstance(v, (int, float)):
            raise ValueError(f"{what} is a number")
        return round(min(hi, max(lo, float(v))), 3)

    for k in ("skin", "hair"):
        if k in rec:
            colour(k)
    if "height" in rec:
        out["height"] = num(rec["height"], 1.55, 2.05, "height")
    if "beard" in rec:
        out["beard"] = num(rec["beard"], 0, 1, "beard")
    if "shades" in rec:
        out["shades"] = bool(rec["shades"])
    if isinstance(rec.get("keys"), dict):
        out["keys"] = {k: num(v, *key_range(k), k) for k, v in rec["keys"].items() if k in KEYS}
    if isinstance(rec.get("bones"), dict):
        out["bones"] = {k: num(v, BONES[k][0], BONES[k][1], k) for k, v in rec["bones"].items() if k in BONES}
    if isinstance(rec.get("gear"), dict):
        g = {k: v for k, v in rec["gear"].items() if k in GEAR}
        for k, v in g.items():
            if v not in GEAR[k]:
                raise ValueError(f"no {k} called {v!r}")
        out["gear"] = g
    if isinstance(rec.get("kit"), dict):
        k = {}
        if "number" in rec["kit"]:
            n = rec["kit"]["number"]
            if isinstance(n, bool) or not isinstance(n, int) or not 0 <= n <= 999:
                raise ValueError("the shirt number is a whole number from 0 to 999")
            k["number"] = n
        if "name" in rec["kit"]:
            nm = str(rec["kit"]["name"]).strip()
            if len(nm) > 14:
                raise ValueError("the name on the back is at most 14 letters")
            k["name"] = nm
        out["kit"] = k
    if "bat_style" in rec:
        if rec["bat_style"] not in ("right", "left"):
            raise ValueError("bat_style is right or left")
        out["bat_style"] = rec["bat_style"]
    if "bowl_action" in rec:
        if rec["bowl_action"] is not None and rec["bowl_action"] not in ACTIONS:
            raise ValueError("no such bowling action")
        out["bowl_action"] = rec["bowl_action"]
    return out


@lru_cache(maxsize=1)
def _stored() -> dict:
    try:
        return json.loads(STORE.read_text(encoding="utf-8"))
    except (FileNotFoundError, ValueError):
        return {}


def look(p: Player) -> dict:
    """his record: the one set for him (data/looks.json), on top of the made one, so a set record can give only
    what it changes and an older version still reads"""
    rec = made(p)
    own = p.own_look or _stored().get(p.id)
    if isinstance(own, dict):
        merged = {k: {**rec[k], **(own.get(k) or {})} for k in ("keys", "gear", "bones", "kit")}
        rec = {**rec, **own, **merged, "v": VERSION}
    return rec


def own(pid: str) -> dict | None:
    """what has been set for him (data/looks.json), or None"""
    return _stored().get(pid)


def _to_change() -> dict:
    """the records on disk, to change and write back. A file that is there but cannot be read (edited by hand) counts
    as no records while playing; writing over it would lose them, so here it is a ValueError"""
    if not STORE.exists():
        return {}
    try:
        return json.loads(STORE.read_text(encoding="utf-8"))
    except ValueError as e:
        raise ValueError(f"{STORE.name} cannot be read ({e}). Mend or remove it, then save again.") from e


def save(pid: str, rec: dict) -> None:
    """set a player's record (a player creator's save); only the fields given are kept as his own"""
    data = _to_change()
    data[pid] = {k: v for k, v in rec.items() if k != "v"}
    STORE.write_text(json.dumps(data, indent=1, sort_keys=True), encoding="utf-8")
    _stored.cache_clear()


def forget(pid: str) -> None:
    """back to his made record"""
    data = _to_change()
    if data.pop(pid, None) is not None:
        STORE.write_text(json.dumps(data, indent=1, sort_keys=True), encoding="utf-8")
    _stored.cache_clear()
