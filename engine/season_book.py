"""What a player has done so far in the run being played (a series, a league season, a tournament) and, in a career,
in the seasons before it: a line or two with each ball's question, for the live screen ("412 runs this season").
Fed by the server after every match (server/runs.py: on_match), attached to a question when it is posted
(engine/control.py: Controller.numbers). It decides nothing and draws no random numbers."""
from __future__ import annotations

LABELS = {"series": "This series", "tournament": "This tournament", "wtc": "This championship"}
KEYS = ("matches", "inns", "runs", "outs", "hs", "fifties", "hundreds", "wkts", "conceded", "five_w")


class SeasonBook:
    def __init__(self, mode: str = "league", career: dict | None = None):
        self.label = LABELS.get(mode, "This season")
        self.career = career or {}             # engine/career.py: Career.stats, the seasons before this one
        self.rows: dict[str, dict] = {}

    def add(self, card: dict) -> None:
        """A finished match."""
        seen = set()

        def row(pid: str) -> dict:
            r = self.rows.setdefault(pid, dict.fromkeys(KEYS, 0))
            if pid not in seen:
                seen.add(pid)
                r["matches"] += 1
            return r
        for inn in card.get("innings") or []:
            for b in inn["batting"]:
                r = row(b["id"])
                if not b["batted"]:
                    continue
                r["inns"] += 1
                r["runs"] += b["runs"]
                r["outs"] += bool(b["out"])
                r["hs"] = max(r["hs"], b["runs"])
                r["hundreds"] += b["runs"] >= 100
                r["fifties"] += 50 <= b["runs"] < 100
            for w in inn["bowling"]:
                r = row(w["id"])
                r["wkts"] += w["wickets"]
                r["conceded"] += w["runs"]
                r["five_w"] += w["wickets"] >= 5

    def line(self, pid: str) -> dict | None:
        """His numbers before this match: None when he has none (his first match of the run, and no career)."""
        r, c = self.rows.get(pid), self.career.get(pid)
        out = {**r, "label": self.label} if r else {}
        if c and c.get("matches"):
            out["career"] = {"matches": c["matches"] + (r["matches"] if r else 0),
                             "runs": c["runs"] + (r["runs"] if r else 0), "wkts": c["wkts"] + (r["wkts"] if r else 0)}
        return out or None
