"""Single-player reviews between the delivery roll and the scorebook.

Only live 3D answers opt in. Umpiring errors are game tuning, not measured
rates. They use a separate stream so a referral never rerolls a delivery.
"""
import random

from .ballmodel import Outcome
from .scorebook import take_seen


def remaining(inn, team):
    return getattr(inn, "reviews", {}).get(team.name, 3 if inn.m.fmt == "test" else 2)


def enable(action, answer):
    if action and answer.get("drs") is True:
        action["_reviewable"] = True
        hint = answer.get("pad")
        if hint in ("marginal", "missing"):
            action["_pad"] = hint


def resolve(m, desk, inn, shot, bowled, outcome):
    action = shot or bowled
    if not action or not action.pop("_reviewable", False):
        return outcome
    pad = action.pop("_pad", None)
    batting = bool(shot)
    team = inn.bat if batting else inn.bowl
    if (len(desk.control) != 1 or team.name not in desk.control or getattr(inn, "super_over", False)
            or getattr(inn, "free_hit", False) or not outcome.legal or outcome.extra or outcome.bat_runs
            or outcome.wicket not in ("", "lbw", "caught_keeper") or action.get("nb")):
        return outcome
    left = remaining(inn, team)
    if not left:
        return outcome
    # Never turn an unrelated dot (a drive, for example) into an appeal.
    chance = random.Random(f"{m.key}|{inn.number}|{len(inn.ball_log)}|drs").random()
    if outcome.wicket:
        kind = outcome.wicket
        if not batting and chance >= .14:
            return outcome
    elif batting:
        if pad == "missing" and chance < .08:
            kind = "lbw"
        elif not pad and shot.get("contact") == "miss" and chance < .025:
            kind = "caught_keeper"
        else:
            return outcome
    else:
        if chance >= .065 or abs(bowled["line"]) > .55:
            return outcome
        kind = "lbw" if abs(bowled["line"]) < .16 else "caught_keeper"

    # The player challenges only an adverse on-field ruling.
    original = batting
    # A faint sound can also come from the pad. Use a separate presentation
    # draw so replaying a delivery cannot change either the cue or the result.
    cue = {}
    if kind == "caught_keeper":
        sound = random.Random(f"{m.key}|{inn.number}|{len(inn.ball_log)}|sound")
        cue["tick"] = sound.random() < (.82 if outcome.wicket else .18)
    answer = desk.control[team.name].decide({
        "kind": "drs", "team": team.name, "match_key": m.key, "innings": inn.number,
        "delivery_n": len(inn.ball_log), "state": desk.live(inn), "side": "bat" if batting else "bowl",
        "appeal": kind, "given": original, "remaining": left, "batter": inn.striker.p.name, **cue,
    })
    if isinstance(answer, dict) and answer.get("seen"):
        # (a limited-overs match lists its innings only when it is over)
        take_seen(m.innings_so_far() if hasattr(m, "innings_so_far") else m.innings, answer["seen"])
    # Abandoned questions (skip/cancel/auto) leave the original simulation intact.
    if not isinstance(answer, dict) or type(answer.get("review")) is not bool:
        return outcome
    review = answer["review"]
    evidence = bool(outcome.wicket)
    if not batting and kind == "lbw" and review:
        # The CPU's stance (and thus pad contact) is known only after release.
        pad = answer.get("pad")
        if pad in ("missing", "hitting", "no_pad"):
            evidence = pad == "hitting"
    marginal = kind == "lbw" and pad == "marginal"
    final = evidence if review and not marginal else original
    if review and final == original and not marginal:
        left -= 1
        if not hasattr(inn, "reviews"):
            inn.reviews = {}
        inn.reviews[team.name] = left
    action["drs"] = {"appeal": kind, "given": original, "reviewed": review, "out": final,
                     "umpires_call": review and marginal, "remaining": left}
    return outcome if final == bool(outcome.wicket) else Outcome(True, True, wicket=kind if final else "")
