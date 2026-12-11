"""Ball-tracking tables for the 3D batting view and the highlights (docs/physics_play_research.md, step 8).

    python scripts/build_hawkeye.py           -> webui/hawkeye_data.js   (downloads the CSVs first if missing)

Source: HawkeyeStats (https://github.com/alittlefitness/HawkeyeStats), men's Tests, ODIs and IPL (standing in for
T20), tidied from the ICC match centre's Hawk-Eye feed. The repository has no licence and the tracking belongs to
Hawk-Eye and the ICC, so the raw CSVs stay in data/raw/hawkeye/ (git-ignored) and only these small aggregate
tables are kept, with the source credited (README, Credits).

Per ball the files give the release speed (m/s), where it pitched (pitchY: metres in front of the batter's stumps;
pitchX), where it passed the stumps (stumpsX: across, - is a right-hander's off side; stumpsY: height) and, in some
matches, where the shot went (fieldX/fieldY: a 0-96 picture of the ground; 5,5 and 0,0 mean none). Tables:
  len     where the ball pitches, by format, bowler class and phase (0.25 m bins)
  line    where it passes the stumps, off side positive for that batter, by format, class and length (0.05 m bins)
  speedQ  a bowler's own average speed, quantiles over bowlers (each with at least MIN_BALLS tracked balls)
  speedR  one ball against its bowler's average, by format, class and phase (0.5 m/s bins: slower balls show here)
  wheel   where shots went (10 degree bins, + off side), by format, runs and length; reach: how far, as a share
          of the way to the rope
  lenBy   the length mix behind each outcome (runs and dismissals), for the highlights
What it cannot give: the ball's path between release and the pitch (so no swing sizes) or its speed after the
bounce; those stay as set in ballphys.js.
"""
from __future__ import annotations

import json
import math
import sys
import urllib.request
from pathlib import Path

import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parent.parent
RAW = ROOT / "data" / "raw" / "hawkeye"
OUT = ROOT / "webui" / "hawkeye_data.js"
URL = "https://raw.githubusercontent.com/alittlefitness/HawkeyeStats/main/"
FILES = {"test": "mensTestHawkeyeStats.csv", "odi": "mensODIHawkeyeStats.csv", "t20": "mensIPLHawkeyeStats.csv"}

CLASS = {"FAST_SEAM": "pace", "MEDIUM_SEAM": "pace", "SEAM": "pace", "OFF_SPIN": "finger", "ORTHODOX": "finger",
         "LEG_SPIN": "wrist", "UNORTHODOX": "wrist"}
MIN_BALLS = 60                       # tracked balls for a bowler's average speed to count
LEN_EDGES = np.arange(0, 14.01, 0.25)          # pitchY, m (a full toss, below 0.25, goes in the first bin)
LINE_EDGES = np.round(np.arange(-0.6, 1.001, 0.05), 3)
WIDE_EDGES = np.round(np.arange(-1.6, 1.601, 0.05), 3)       # where a wide passed the stumps
RES_EDGES = np.arange(-12, 5.01, 0.5)
ANG_EDGES = np.arange(-180, 180.01, 10)
QS = np.round(np.arange(0, 1.001, 0.05), 2)
# lengths in words, as bat3d.js and highlight.js use them: a yorker, a full ball (driven off the front foot), a good
# length, short (back foot). What decides the foot is the time from the bounce to the bat, so the bands are metres
# in front of the stumps at a reference speed (REF, m/s) and scale with the ball's speed: the usual pace bands
# (2, 5.5, 8 m at 37 m/s: about 0.07, 0.2 and 0.3 s from the bounce to the stumps) and the same times for spin, which
# keeps less of its speed through the bounce. Not fitted.
WORDS = ("yorker", "full", "good", "short")
CUTS = {"pace": (2.0, 5.5, 8.0), "spin": (1.5, 4.0, 6.0)}
REF = {"pace": 37.0, "spin": 23.5}
# the field picture: the boundary is a circle (fitted to where fours ended: centre, radius in picture units); the
# striker stands half a pitch (10.06 m) short of the centre, at bat3d.js's 65 m rope
FC = (50.46, 47.36, 44.64)
BAT = (FC[0], FC[1] - 10.06 * FC[2] / 65)


def fetch() -> None:
    RAW.mkdir(parents=True, exist_ok=True)
    for name in FILES.values():
        p = RAW / name
        if p.exists():
            continue
        print("downloading", name)
        with urllib.request.urlopen(URL + name) as r, open(p.with_suffix(".part"), "wb") as f:
            f.write(r.read())
        p.with_suffix(".part").rename(p)


def phase(fmt: str, over: pd.Series) -> pd.Series:
    """The game's phases: T20 and ODI by the over (engine/data.py FORMATS); a Test by the ball's age (a new ball
    at 80 overs)."""
    if fmt == "test":
        age = (over - 1) % 80
        return pd.cut(age, [-1, 19, 59, 999], labels=["new", "middle", "old"]).astype(str)
    pp, mid = (6, 15) if fmt == "t20" else (10, 40)
    return pd.cut(over, [0, pp, mid, 999], labels=["powerplay", "middle", "death"]).astype(str)


def load(fmt: str, styles: dict) -> pd.DataFrame:
    df = pd.read_csv(RAW / FILES[fmt], low_memory=False)
    for c in ("ballSpeed", "pitchX", "pitchY", "stumpsX", "stumpsY", "fieldX", "fieldY", "batterRuns", "runs"):
        df[c] = pd.to_numeric(df[c], errors="coerce")
    style = df.bowlingStyle.where(df.bowlingStyle.isin(list(CLASS)), df.bowlerId.map(styles))
    df["cls"] = style.map(CLASS)
    parts = df.delivery.astype(str).str.split(".", expand=True)
    df["over"] = pd.to_numeric(parts[1], errors="coerce")
    df = df[df.over.notna() & df.cls.notna()].copy()
    df["over"] = df.over.astype(int)
    df["phase"] = phase(fmt, df.over)
    df["hand"] = np.where(df.rightHandedBat.astype(str).str.upper() == "TRUE", 1, -1)
    df["kind"] = np.where(df.cls == "pace", "pace", "spin")
    df["wide"] = df.extras.astype(str).str.startswith("Wd")
    return df


def word(df: pd.DataFrame) -> pd.Series:
    out = pd.Series("short", index=df.index)
    for kind, (y, f, g) in CUTS.items():
        m = df.kind == kind
        sp = df.ballSpeed.where(df.ballSpeed.between(15, 46), REF[kind])
        x = df.pitchY * REF[kind] / sp                        # the length at the reference speed
        out[m & (x < g)] = "good"
        out[m & (x < f)] = "full"
        out[m & (x < y)] = "yorker"
    return out


def hist(x: pd.Series, edges: np.ndarray, total: int = 10000) -> list[int]:
    """counts in the bins (outside values in the end bins), scaled to sum to total"""
    x = np.clip(x.to_numpy(float), edges[0] + 1e-9, edges[-1] - 1e-9)
    h, _ = np.histogram(x, edges)
    s = h.sum()
    return [int(round(v * total / s)) for v in h] if s else [0] * (len(edges) - 1)


def rope_frac(px: np.ndarray, py: np.ndarray) -> np.ndarray:
    """distance from the striker as a share of the way from him to the rope in that direction"""
    dx, dy = px - BAT[0], py - BAT[1]
    d = np.hypot(dx, dy)
    ux, uy = dx / np.maximum(d, 1e-9), dy / np.maximum(d, 1e-9)
    ox, oy = BAT[0] - FC[0], BAT[1] - FC[1]
    b = ox * ux + oy * uy
    c = ox * ox + oy * oy - FC[2] ** 2
    return d / (-b + np.sqrt(b * b - c))


# The delivery table, for bowling in 3D (docs/bowling_plan.md 4.5): of the legal balls that went for each outcome,
# the share in each cell of length and line, so the engine can roll a ball the person bowled by Bayes,
# P(outcome | cell) ~ P(outcome) x P(cell | outcome). Five lengths (a full toss, below 0.25 m, then the four words)
# by five lines where it passed the stumps (off side + for that batter): wide down the leg side, at the legs, at the
# stumps (they are 0.23 m wide), the corridor outside off, and wide of it. Coarse on purpose: the T20 file has
# about 850 balls a pace bowler was bowled off, so 25 cells hold 34 each. A cell's outcome rates are drawn towards
# the outcome's rate over all cells by DT_A pseudo-balls (a cell with few balls, a factor near 1: no evidence, no
# tilt), and each phase's towards all phases' for that cell.
DT_LENS = ("fulltoss",) + WORDS
DT_LINES = (-0.3, -0.12, 0.12, 0.35)            # the edges between the five lines, m
DT_LINE_NAMES = ("wideleg", "leg", "stumps", "off", "wideoff")
DT_A = 200
DT_OUT = ("0", "1", "23", "4", "6", "bowled", "lbw", "caught", "stumped", "run")
WD_EDGES = np.round(np.arange(-1.6, 1.601, 0.1), 3)


def outcome_of(df: pd.DataFrame) -> pd.Series:
    """the ball's outcome for the striker: a dismissal kind, or the runs off the bat ('' for anything else)"""
    out = df.dismissalDetails.fillna("").astype(str).str.strip().str.lower()
    o = pd.Series(np.select(
        [out.str.startswith("lbw"), out.str.startswith("st "), out.str.match(r"^(c |c&b|caught)"),
         out.str.startswith("b "), out.str.startswith("run")],
        ["lbw", "stumped", "caught", "bowled", "run"], default=""), index=df.index)
    none, r = o == "", df.batterRuns
    o[none] = np.select([r[none] == 0, r[none] == 1, r[none].isin([2, 3]), r[none] == 4, r[none] == 6],
                        ["0", "1", "23", "4", "6"], default="")
    return o


def robust_sd(x: pd.Series) -> float:
    q1, q3 = np.quantile(x, [0.25, 0.75])
    return float((q3 - q1) / 1.349)


def delivery_table(fmt: str, df: pd.DataFrame) -> dict:
    tr = df[df.pitchY.between(-3, 25) & df.stumpsX.between(-3, 3) & (df.ballSpeed > 10)].copy()
    tr["line"] = -tr.stumpsX * tr.hand
    leg = tr[~tr.wide].copy()
    leg["word"] = word(leg).where(leg.pitchY >= 0.25, "fulltoss")
    leg["li"] = np.searchsorted(DT_LINES, leg.line.to_numpy(float))
    leg["cell"] = leg.word.map({w: i for i, w in enumerate(DT_LENS)}) * len(DT_LINE_NAMES) + leg.li
    leg["out"] = outcome_of(leg)
    ncell = len(DT_LENS) * len(DT_LINE_NAMES)

    def table(g: pd.DataFrame, prior: dict | None) -> tuple[list, dict]:
        """the cells' shares of all balls, and for each outcome P(cell | outcome). A cell with few balls says
        little: its outcome rates P(outcome | cell) are drawn towards the prior's for that cell (DT_A pseudo-balls;
        with no prior, towards the outcome's rate over all cells), then turned round by Bayes."""
        n_c = np.bincount(g.cell.to_numpy(int), minlength=ncell).astype(float)
        p_c = n_c / max(n_c.sum(), 1)
        out = {}
        for o in DT_OUT:
            n_oc = np.bincount(g.cell[g.out == o].to_numpy(int), minlength=ncell).astype(float)
            p_o = n_oc.sum() / max(n_c.sum(), 1)
            pr = prior[o] if prior else np.full(ncell, p_o)               # the prior's P(outcome | cell)
            p_oc = (n_oc + DT_A * pr) / (n_c + DT_A)
            j = p_oc * p_c
            out[o] = j / j.sum() if j.sum() > 0 else p_c
        return p_c, out

    r5 = lambda a: [round(float(v), 6) for v in a]  # noqa: E731
    cells, marg, counts = {}, {}, {}
    for kind, gk in leg.groupby("kind"):
        all_c, all_l = table(gk, None)
        n_all = len(gk)
        p_o = {o: (gk.out == o).mean() for o in DT_OUT}
        # P(outcome | cell) over all phases, the prior each phase is drawn towards
        all_r = {o: all_l[o] * p_o[o] / np.maximum(all_c, 1e-12) for o in DT_OUT}
        marg[kind] = {"all": r5(all_c)}
        cells[kind] = {"all": {o: r5(v) for o, v in all_l.items()}}
        counts[kind] = {o: int((gk.out == o).sum()) for o in DT_OUT}
        counts[kind]["balls"] = n_all
        for ph, gp in gk.groupby("phase"):
            # a phase's own outcome rates differ (the death's sixes): its prior keeps the shape of all phases' cells
            # but at the phase's own rate for each outcome
            p_op = {o: (gp.out == o).mean() for o in DT_OUT}
            pr = {o: all_r[o] * (p_op[o] / p_o[o] if p_o[o] > 0 else 1.0) for o in DT_OUT}
            pc, pl = table(gp, pr)
            marg[kind][ph] = r5(pc)
            cells[kind][ph] = {o: r5(v) for o, v in pl.items()}
    # where the ball passed the stumps, for wides and for legal balls (0.1 m bins, half a ball added to each so no
    # bin is certain): the engine calls a wide by Bayes from these and its own wide rate
    wide = {}
    for kind, gk in tr.groupby("kind"):
        hw = np.histogram(np.clip(gk.line[gk.wide], -1.599, 1.599), WD_EDGES)[0] + 0.5
        hl = np.histogram(np.clip(gk.line[~gk.wide], -1.599, 1.599), WD_EDGES)[0] + 0.5
        wide[kind] = {"wide": [round(float(v), 6) for v in hw / hw.sum()],
                      "legal": [round(float(v), 6) for v in hl / hl.sum()],
                      "rate": round(float(gk.wide.mean()), 5)}
    # how widely bowlers spread it: for each bowler with 300 or more tracked balls, a robust sd (from the quartiles)
    # of where his balls pitched and passed; the median bowler, by pace and spin. With his own good-length balls
    # alone, the spread of a ball aimed at a length (the 3D view's scatter is fitted to it: b3ball.js)
    spread = {}
    for kind, gk in leg.groupby("kind"):
        per = [g for _, g in gk.groupby("bowlerId") if len(g) >= 300]
        good = [g[g.word == "good"] for g in per]
        spread[kind] = {"bowlers": len(per),
                        "len": round(float(np.median([robust_sd(g.pitchY) for g in per])), 3),
                        "line": round(float(np.median([robust_sd(g.line) for g in per])), 3),
                        "lenGood": round(float(np.median([robust_sd(g.pitchY) for g in good if len(g) >= 100])), 3),
                        "lineGood": round(float(np.median([robust_sd(g.line) for g in good if len(g) >= 100])), 3),
                        "lenMedian": round(float(np.median([g.pitchY.median() for g in per])), 2)}
    return {"src": "HawkeyeStats (github.com/alittlefitness/HawkeyeStats), from the ICC's Hawk-Eye feed; "
                   "made by scripts/build_hawkeye.py",
            "lens": list(DT_LENS), "lines": list(DT_LINES), "line_names": list(DT_LINE_NAMES), "cuts": CUTS,
            "ref": REF, "outcomes": list(DT_OUT), "a": DT_A, "n": counts, "cells": cells, "marg": marg,
            "wide_edges": [-1.6, 1.6, 0.1], "wide": wide, "spread": spread}


def main() -> None:
    fetch()
    # a bowler's style where a file leaves it out (most of the ODI file's early matches): from his other balls
    styles: dict = {}
    for fmt in FILES:
        h = pd.read_csv(RAW / FILES[fmt], usecols=["bowlerId", "bowlingStyle"], low_memory=False)
        h = h[h.bowlingStyle.isin(list(CLASS))]
        for bid, s in h.groupby("bowlerId").bowlingStyle.agg(lambda v: v.mode().iat[0]).items():
            styles.setdefault(bid, s)
    T = {"src": "HawkeyeStats (github.com/alittlefitness/HawkeyeStats), from the ICC's Hawk-Eye feed",
         "lenEdges": [0, 14, 0.25], "lineEdges": [-0.6, 1.0, 0.05], "resEdges": [-12, 5, 0.5], "angEdges": [-180, 180, 10], "wideEdges": [-1.6, 1.6, 0.05],
         "cuts": CUTS, "ref": REF, "n": {}, "len": {}, "line": {}, "speedQ": {}, "speedR": {}, "wheel": {}, "reach": {}, "lenBy": {}, "wide": {}}
    for fmt in FILES:
        df = load(fmt, styles)
        tr = df[df.pitchY.between(-3, 25) & df.stumpsX.between(-3, 3) & (df.ballSpeed > 10) & ~df.wide].copy()
        tr["word"] = word(tr)
        tr["line"] = -tr.stumpsX * tr.hand                       # off side positive for this batter
        T["n"][fmt] = {"balls": int(len(df)), "tracked": int(len(tr)), "matches": int(df.matchId.nunique()),
                       "fullToss": round(float((tr.pitchY < 0.25).mean()), 4)}
        print(fmt, T["n"][fmt])
        T["len"][fmt], T["line"][fmt], T["speedQ"][fmt], T["speedR"][fmt] = {}, {}, {}, {}
        for cls, g in tr.groupby("cls"):
            T["len"][fmt][cls] = {ph: hist(gp.pitchY, LEN_EDGES) for ph, gp in g.groupby("phase")}
            T["line"][fmt][cls] = {w: hist(gw.line, LINE_EDGES) for w, gw in g.groupby("word")}
            sp = g[g.ballSpeed.between(15 if cls != "pace" else 25, 46)]
            per = sp.groupby("bowlerId").ballSpeed.agg(["mean", "size"])
            per = per[per["size"] >= MIN_BALLS]["mean"]
            T["speedQ"][fmt][cls] = [round(float(v), 2) for v in np.quantile(per, QS)]
            res = sp.ballSpeed - sp.bowlerId.map(sp.groupby("bowlerId").ballSpeed.median())
            if cls != "pace":           # a spinner's ball over 5 m/s off his own average is a tracking error
                res = res[res.abs() <= 5]
            T["speedR"][fmt][cls] = {ph: hist(res[sp.phase[res.index] == ph], RES_EDGES) for ph in sp.phase.unique()}
        # where the wides went (off side positive for that batter), by pace and spin
        tw = df[df.pitchY.between(-3, 25) & df.stumpsX.between(-3, 3) & (df.ballSpeed > 10) & df.wide]
        T["wide"][fmt] = {k: hist(-g.stumpsX * g.hand, WIDE_EDGES, 1000) for k, g in tw.groupby("kind")}
        T["n"][fmt]["wides"] = int(len(tw))
        # the length behind each outcome (legal balls the batter faced)
        out = df.dismissalDetails.fillna("").astype(str).str.strip().str.lower()
        tr["outcome"] = np.select(
            [out[tr.index].str.startswith("lbw"), out[tr.index].str.startswith("st "),
             out[tr.index].str.match(r"^(c |c&b|caught)"), out[tr.index].str.startswith("b "),
             out[tr.index].str.startswith("run")],
            ["lbw", "stumped", "caught", "bowled", "run"], default="")
        none = tr.outcome == ""
        r = tr.batterRuns
        tr.loc[none, "outcome"] = np.select([r[none] == 0, r[none] == 1, r[none].isin([2, 3]), r[none] == 4, r[none] == 6],
                                            ["0", "1", "23", "4", "6"], default="")
        T["lenBy"][fmt] = {k: {o: [int(round(1000 * (go.word == w).mean())) for w in WORDS]
                               for o, go in gk.groupby("outcome") if o and len(go) >= 50}
                           for k, gk in tr.groupby("kind")}
        # the wagon wheel: shots that went somewhere (not the 'no shot' marks)
        f = df[df.fieldX.notna() & ~((df.fieldX == 5) & (df.fieldY == 5)) & ~((df.fieldX == 0) & (df.fieldY == 0))
               & ~df.wide & (df.extras.isna() | df.extras.astype(str).str.startswith("Nb"))].copy()
        f = f[f.dismissalDetails.isna()]
        f["ang"] = np.degrees(np.arctan2(-(f.fieldX - BAT[0]) * f.hand, f.fieldY - BAT[1]))
        f["frac"] = rope_frac(f.fieldX.to_numpy(float), f.fieldY.to_numpy(float))
        f["rc"] = np.select([f.batterRuns == 0, f.batterRuns == 1, f.batterRuns.isin([2, 3]), f.batterRuns == 4,
                             f.batterRuns == 6], ["0", "1", "23", "4", "6"], default="")
        f = f[f.rc != ""]
        f["word"] = word(f.assign(pitchY=f.pitchY.fillna(6.0)))
        f["lg"] = f.word.replace({"yorker": "full"})
        T["wheel"][fmt] = {rc: {lg: hist(gl.ang, ANG_EDGES, 1000) for lg, gl in g.groupby("lg") if len(gl) >= 200}
                           for rc, g in f.groupby("rc")}
        T["reach"][fmt] = {rc: [round(float(v), 3) for v in np.quantile(np.clip(g.frac, 0, 1.3), [0.25, 0.5, 0.75])]
                           for rc, g in f.groupby("rc")}
        T["n"][fmt]["shots"] = int(len(f))
        DT = delivery_table(fmt, df)
        (ROOT / "data" / "engine" / f"delivery_{fmt}.json").write_text(json.dumps(DT, separators=(",", ":")),
                                                                         encoding="utf-8")
        print(" ", fmt, "delivery table:", DT["n"], "spreads:", DT["spread"])
    body = json.dumps(T, separators=(",", ":"))
    OUT.write_text(
        "/* Ball-tracking tables, made by scripts/build_hawkeye.py: do not edit (run it again). Source: HawkeyeStats\n"
        "   (github.com/alittlefitness/HawkeyeStats), from the ICC match centre's Hawk-Eye feed; the tracking belongs to\n"
        "   Hawk-Eye and the ICC. Only these aggregate counts are kept (README, Credits). Read by hawkeye.js. */\n"
        f"const HAWK_DATA = {body};\n"
        "if (typeof module !== 'undefined') module.exports = HAWK_DATA;\n", encoding="utf-8")
    print("wrote", OUT, f"{OUT.stat().st_size / 1024:.1f} KB")


if __name__ == "__main__":
    main()
