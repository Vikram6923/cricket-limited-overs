"""Match conditions: venue factor and the day's pitch (design T2-3, T2-4).

Both multiply the competition/year baseline for the whole match: runs, fours and sixes by the runs factor,
wickets by the wicket factor. The pitch is a random draw with the spread and runs/wickets correlation fitted by
engine/fit/fit_venues.py (what real grounds vary by from one match to the next, beyond ordinary randomness).
"""
from __future__ import annotations

import json
import math
import random
import re
import zlib
from functools import lru_cache

from .data import DATA


def venue_key(name: str | None) -> str:
    """'M.Chinnaswamy Stadium, Bengaluru' -> 'm chinnaswamy stadium'."""
    v = (name or "").split(",")[0].lower()
    v = re.sub(r"[^a-z0-9]+", " ", v)
    return " ".join(v.split())


# Cricsheet renamed many grounds in late 2026. The fitted tables (venues, spin, toss) still have the names they were
# fitted with, the seasons built since have the new ones: new key -> the old keys, most used first. Refitting the
# tables on the new files makes this unnecessary.
OLD_NAMES = {
    "the county ground": ("county ground", "the cooper associates county ground", "the kent county cricket ground"),
    "new road": ("county ground",),
    "the oval": ("kennington oval",),
    "wanderers stadium": ("the wanderers stadium", "new wanderers stadium"),
    "waca": ("western australia cricket association ground", "w a c a ground"),
    "marvel stadium": ("docklands stadium",),
    "etihad stadium": ("docklands stadium",),
    "telstra dome": ("docklands stadium",),
    "metricon stadium": ("carrara oval",),
    "heritage bank stadium": ("carrara oval",),
    "people first stadium": ("carrara oval",),
    "anz stadium": ("stadium australia",),
    "engie stadium": ("sydney showground stadium",),
    "cazalys stadium": ("cazaly s stadium",),
    "marrara cricket ground": ("marrara stadium",),
    "national bank cricket arena": ("national stadium",),
    "chittagong stadium": ("ma aziz stadium",),
    "malahide cricket ground": ("the village", "malahide"),
    "clontarf cricket club ground": ("castle avenue",),
    "niranjan shah stadium": ("saurashtra cricket association stadium",),
    "hnry stadium": ("sky stadium",),
    "p saravanamuttu stadium": ("p sara oval",),
    "queenstown events centre": ("john davies oval",),
    "vanuatu cricket ground": ("independence park",),
    "sheikh zayed stadium nursery 1": ("tolerance oval",),
    "sheikh zayed stadium nursery 2": ("tolerance oval",),
    "university of dar es salaam ground 1": ("university of dar es salaam ground",),
    "andhra cricket association visakhapatnam district cricket association stadium":
        ("dr y s rajasekhara reddy aca vdca cricket stadium",),
    "jb marks oval": ("senwes park", "sedgars park"),
    "north west cricket stadium": ("sedgars park",),
}


def at_venue(table: dict, venue: str | None):
    """A ground's entry in a fitted table, under its name or an older one; None if it has none."""
    k = venue_key(venue)
    return next((table[n] for n in (k, *OLD_NAMES.get(k, ())) if n in table), None)


@lru_cache(maxsize=1)
def venue_hosts() -> dict:
    """Physical hosts of the game's grounds. Rain tables can credit a neutral ground to a visiting side."""
    groups = json.loads((DATA / "venue_hosts.json").read_text(encoding="utf-8"))
    return {name: host for host, grounds in groups.items() for name in grounds}


def venue_host(venue: str | None) -> str | None:
    return at_venue(venue_hosts(), venue) if venue else None


# Optional prepared surfaces. Gameplay tuning, not fitted venue statistics.
# Runs, wickets, spin wicket edge (log scale) and the pre-match pitch report.
SURFACES = {
    "good":  (1.00, 1.00,  0.00, "even bounce and carry"),
    "flat":  (1.08, 0.90,  0.00, "flat and true for batting"),
    "hard":  (1.02, 1.07, -0.14, "hard with extra bounce"),
    "green": (0.93, 1.13, -0.28, "green with help for seamers"),
    "dry":   (0.97, 1.06,  0.28, "dry with grip for spin"),
    "slow":  (0.91, 1.02,  0.10, "slow with low bounce"),
}


def prepared_pitch(kind: str) -> dict:
    runs, wkt, edge, report = SURFACES[kind]
    return {"runs": runs, "wkt": wkt, "kind": kind, "report": report, "spin": {"runs": -edge / 3, "wkt": edge}}


def live_ground(c: dict) -> dict:
    ground = {k: c[k] for k in ("venue_known", "venue_runs", "venue_wkt", "pitch_runs", "pitch_wkt", "spin_edge")}
    if host := venue_host(c["venue"]):
        ground["country"] = host
    if "pitch_kind" in c:
        ground["pitch_kind"] = c["pitch_kind"]
    return ground


@lru_cache(maxsize=None)
def venue_table(fmt: str) -> dict:
    p = DATA / "engine" / f"venues_{fmt}.json"
    return json.loads(p.read_text(encoding="utf-8")) if p.exists() else {"venues": {}, "pitch": {}}


def venue_factor(fmt: str, venue: str | None) -> dict:
    v = at_venue(venue_table(fmt)["venues"], venue)
    return {"runs": v["runs"], "wkt": v["wkt"], "known": True, "name": v["name"]} if v else \
        {"runs": 1.0, "wkt": 1.0, "known": False, "name": venue}


# The pitch-of-the-day draw passed calibration for internationals but over-dispersed IPL totals (+15% SD; leagues
# play on more uniform pitches), so it applies to internationals only (docs/engine_progress.md, step 6).
PITCH_COMPS = {"t20i_full", "t20i", "odi_full", "odi", "test_full", "test"}


def draw_pitch(fmt: str, rng: random.Random, comp: str | None = None) -> dict:
    if comp not in PITCH_COMPS:
        return {"runs": 1.0, "wkt": 1.0}
    t = venue_table(fmt)
    p = (t.get("pitch_by_comp") or {}).get(comp or "") or t.get("pitch") or {}
    sr, sw, c = p.get("sd_runs", 0.0), p.get("sd_wkt", 0.0), p.get("corr", 0.0)
    z1, z2 = rng.gauss(0, 1), rng.gauss(0, 1)
    return {"runs": math.exp(sr * z1), "wkt": math.exp(sw * (c * z1 + math.sqrt(max(1 - c * c, 0)) * z2))}


def pitch_report(runs: float, wkt: float) -> str:
    """One line for the match report (ported in spirit from the Test sim's pitchreport)."""
    if runs > 1.08 and wkt < 0.95:
        return "a batting paradise"
    if runs > 1.04:
        return "a good batting pitch"
    if runs < 0.92 and wkt > 1.05:
        return "a difficult pitch for batting"
    if runs < 0.96:
        return "a slow, low-scoring surface"
    if wkt > 1.06:
        return "a lively pitch that helped the bowlers"
    return "a fair pitch"


@lru_cache(maxsize=None)
def spin_table(fmt: str) -> dict:
    p = DATA / "engine" / f"spin_{fmt}.json"
    return json.loads(p.read_text(encoding="utf-8")) if p.exists() else {}


def spin_edge(fmt: str, venue: str | None, seed) -> dict:
    """Spin's edge over pace in this match (log scale; > 0 = helps spinners): the ground's edge plus the day's,
    both fitted by engine/fit/fit_spin.py. Its own random stream, so the rest of the match is unchanged."""
    t = spin_table(fmt)
    if not t:
        return {"runs": 0.0, "wkt": 0.0}
    rng = random.Random(zlib.crc32(f"spin|{seed}".encode()))
    v = at_venue(t["venues"], venue)
    g = t["overall"]
    return {k: (v[k] - g[k] if v else 0.0) + rng.gauss(0, t["day"]["sd_" + k]) for k in ("runs", "wkt")}


def by_type(base: dict, edge: dict, fmt: str) -> dict:
    """Baselines for spin and pace deliveries: spin scaled by exp(edge x pace share), pace by
    exp(-edge x spin share), so the match's overall level is unchanged."""
    t = spin_table(fmt)
    share, day = t.get("spin_share", 0.4), t.get("day", {})
    out = {}
    for kind, w in (("spin", 1 - share), ("pace", -share)):
        # minus half the day's variance: the day's draw then leaves each type's average rate unchanged
        fr = math.exp(edge["runs"] * w - 0.5 * (day.get("sd_runs", 0.0) * w) ** 2)
        fw = math.exp(edge["wkt"] * w - 0.5 * (day.get("sd_wkt", 0.0) * w) ** 2)
        out[kind] = {ph: {**b, "runs": b["runs"] * fr, "four": b["four"] * fr, "six": b["six"] * fr,
                          "wkt": b["wkt"] * fw} for ph, b in base.items()}
    return out


def spin_report(edge: dict) -> str | None:
    if edge["wkt"] > 0.2 or edge["wkt"] - edge["runs"] > 0.25:
        return "it turned"
    if edge["wkt"] < -0.2 or edge["wkt"] - edge["runs"] < -0.25:
        return "it helped the seamers"
    return None


def apply(base: dict, runs: float, wkt: float) -> dict:
    """Baseline with the match conditions folded in (phase -> rates)."""
    out = {}
    for ph, b in base.items():
        c = dict(b)
        for k in ("runs", "four", "six"):
            c[k] = b[k] * runs
        c["wkt"] = b["wkt"] * wkt
        out[ph] = c
    return out
