"""What a player looks like in the 3D view: a small, versioned appearance record, the same every match.

Stage 1 of the graphics plan (reports/Cricket game graphics and engine choice.md): one record per player that any
front end can read - three.js today, Unity or Unreal later - because it names the body's shape keys (MakeHuman's,
scripts/build_body.py) and gear and action ids, not anything of one engine's.

    {"v": 1,
     "skin": "#c68c63",              # the skin's tone (sRGB); the view picks the nearest skin picture and tints it
     "hair": "#241a13",              # the hair's colour
     "height": 1.81,                 # metres, standing
     "keys": {"muscle": 0.4, ...},   # MakeHuman shape keys by name: build, age, ancestry, face, head shape
     "beard": 0.6,                   # 0 none, about 0.4 stubble, 0.9 a full beard
     "shades": false,                # sunglasses by day, when not in a helmet
     "gear": {"helmet": "std", "bat": "navy", "gloves": "black", "pads": "std"},   # GEAR's ids
     "bat_style": "right",           # the batting action set (stance and strokes): his hand for now
     "bowl_action": "bowl_R_fast"}   # the bowling action (webui/b3bowl.json's names), or null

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

VERSION = 1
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
}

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
LEAGUE_NATION = {"league:ipl": "India", "league:psl": "Pakistan", "league:bpl": "Bangladesh", "league:lpl": "Sri Lanka",
                 "league:cpl": "West Indies", "league:bbl": "Australia", "league:ntb": "England",
                 "league:ssm": "New Zealand", "league:sa20": "South Africa"}
# the face's two-sided keys (MakeHuman's, -1..1) and the head shapes (0..1): scripts/build_body.py
FACE = ["head-fat", "head-wide", "head-long", "nose-wide", "nose-long", "nose-hump", "nose-flare", "chin-jut",
        "chin-wide", "jaw", "mouth-wide", "lips", "brows", "brow-angle", "forehead", "ears", "cheeks"]
HEADS = ["head-oval", "head-round", "head-square"]


def _rng(*parts: str) -> random.Random:
    """a random source fixed by its parts (not Python's hash(), which changes from run to run)"""
    h = hashlib.sha256("|".join(parts).encode()).digest()
    return random.Random(int.from_bytes(h[:8], "big"))


@lru_cache(maxsize=None)
def nation(pid: str) -> str:
    """his national side where any format's ratings know one, else his main league's country, else ''"""
    league = ""
    for fmt in ("test", "odi", "t20"):
        try:
            t = (ratings(fmt)["players"].get(pid) or {}).get("team") or ""
        except FileNotFoundError:
            continue
        if t.startswith("league:"):
            league = league or t
        elif t and t != "unknown":
            return t
    return LEAGUE_NATION.get(league, "")


def _weights(pid: str) -> list[float]:
    n = nation(pid)
    w = REGIONS[NATION_REGION.get(n, "mixed")]
    if n and n in LEAGUE_NATION.values() and not _has_intl(pid):   # a league-only guess: half way to anyone
        w = [(a + b) / 2 for a, b in zip(w, REGIONS["mixed"])]
    return w


@lru_cache(maxsize=None)
def _has_intl(pid: str) -> bool:
    for fmt in ("test", "odi", "t20"):
        try:
            t = (ratings(fmt)["players"].get(pid) or {}).get("team") or ""
        except FileNotFoundError:
            continue
        if t and not t.startswith("league:") and t != "unknown":
            return True
    return False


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
    """the record made from his id (and nation): the same every time"""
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
            "gear": gear(p.id),
            "bat_style": p.bat_hand or "right", "bowl_action": bowl_action(p)}


def gear(pid: str) -> dict:
    """his gear's variants (GEAR), drawn from his id on their own stream: the rest of the record does not change"""
    r = _rng("gear", pid)
    return {k: r.choices(list(v), weights=[w for _, w in v.values()])[0] for k, v in GEAR.items()}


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
    own = _stored().get(p.id)
    if isinstance(own, dict):
        keys = {**rec["keys"], **(own.get("keys") or {})}
        gear = {**rec["gear"], **(own.get("gear") or {})}
        rec = {**rec, **own, "keys": keys, "gear": gear, "v": VERSION}
    return rec


def save(pid: str, rec: dict) -> None:
    """set a player's record (a player creator's save); only the fields given are kept as his own"""
    data = dict(_stored())
    data[pid] = {k: v for k, v in rec.items() if k != "v"}
    STORE.write_text(json.dumps(data, indent=1, sort_keys=True), encoding="utf-8")
    _stored.cache_clear()
