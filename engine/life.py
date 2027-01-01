"""The life around the cricket in a career as one player (docs/player_career_plan.md, section 8): injuries, money and
the people it pays, a goal or two for the season, a rival, a friend, and a handful of decisions a year (EVENTS).

Every decision has a cost and a real effect: on trust, on how he grows, on the risk of injury, on what the selectors
have seen of him, on where he plays, on money. None comes back within GAP seasons, except the offer to a man on the
bench (sure), which is made every year he is on it. The rival and the friend are men of
the simulated world, with careers of their own; nothing is ever quoted from them or said of their private lives (they
may be real). The coach and the captain are made up. All sizes here are ASSUMED.

The career (engine/player_career.py) calls: start, new_step, after_match, new_year, and answers through answer."""
from __future__ import annotations

from . import growth
from .tours import ORDER, TOURS

GAP = 3                          # seasons before the same decision can come again: never within two
CHANCE = 0.72                    # that a step of the year brings a decision, if one fits
MOST = 9                         # a season
FEES = {"district": 0.02, "district_od": 0.02, "district_long": 0.03, "u19": 0.1, "u19_od": 0.1, "u19_long": 0.3, "u23_od": 0.2, "u23_long": 0.6, "state": 0.5, "oneday": 0.6, "ranji": 2.4, "u19wc": 0.5, "odis": 6.0, "odiwc": 6.0, "tests": 15.0, "series": 3.0, "worldcup": 3.0, "ipl": 7.5, "abroad": 0.0}    # lakh a match
HOME_FEE = 4.0                   # a match in the league of another country
STAFF = {"coach": ("A personal coach", 6, "He improves 8% faster."), "physio": ("A physio", 4, "A third fewer injuries."),
         "bats": ("A bat maker", 2, "The middle of the bat is a little bigger: 2 points of power while you pay him.")}
LEARNS = {31: .8, 32: .6, 33: .4, 34: .2}     # what is left at this age of the cricket skill a decision teaches
LEARNS_LAST = .05                              # ... and from 35 (assumed; training teaches nothing from 30)
BATS = 2
RISK = 0.011                     # an injury, per match, for an ordinary man
INJURIES = (("a sore hamstring", 2, 4), ("a side strain", 4, 9), ("a finger knock", 2, 5), ("a stiff back", 3, 7),
            ("a twisted ankle", 3, 6), ("a stress fracture", 12, 24))
WEEKS = {"summer": 8, "trials": 1, "camp": 4, "auction": 3, "spring": 5, "end": 6}      # matches' worth of rest in a step
COACHES = ("Raghunath Iyer", "Suresh Pillai", "Devendra Joshi", "Anil Kulkarni", "Mohan Rawat", "Prakash Menon")
CAPTAINS = ("Vikas Dhawan", "Rohit Nambiar", "Karthik Rao", "Imran Qureshi", "Sandeep Gill", "Ajay Bisht")


# ---------------------------------------------------------------- the career calls these

def start(c) -> None:
    rng = c._rng("life")
    c.life = {"coach": made_up(c, rng, COACHES), "captain": made_up(c, rng, CAPTAINS), "money": 0.5, "staff": [], "leads": [], "lead_team": None, "injury": None, "goals": [],
              "seen": {}, "count": 0, "event": None, "said": None, "risk": 1.0, "boost": 1.0, "rival": None, "friend": None,
              "stuck": 0, "earned": 0.5, "offers": []}
    pick_people(c)


def made_up(c, rng, indians: tuple) -> str:
    """A coach's or a captain's name: one of these, or for a man of another country one made from its players' names."""
    from . import pathway
    from .data import ratings
    if not c.foreign:
        return rng.choice(indians)
    return pathway.name(rng, pathway.nation_names(c.nation), {r["name"] for r in ratings("t20")["players"].values()})


def pick_people(c) -> None:
    """The friend: a district mate his age, good enough to come up too. The rival: the man just ahead of him."""
    L, w = c.life, c.world
    if not L["friend"]:
        men = sorted(c.clubs[c.club], key=lambda m: (abs(m["born"] - c.rec["born"]), -growth.overall(m)))
        L["friend"] = {"id": men[0]["id"], "name": men[0]["name"]}
        c.flags["friend"] = L["friend"]
    if c.abroad:                               # new team-mates every few months
        return
    r = L["rival"]
    gone = r and (w.players[r["id"]]["retired"] is not None or r["id"] not in w.squads[c.state])
    if not r or gone:
        L["rival"] = None
        rows = c.rows(c.locals(c.state) + ([] if c.in_state() else [_me()]))
        me = next(x for x in rows if x["id"] == _me())
        kind = [x for x in rows if x["group"] == me["group"] and x["id"] != me["id"] and w.age(x["id"]) <= c.age + 9]
        if kind:
            x = min(kind, key=lambda x: abs(x["value"] - me["value"] - 0.5))
            L["rival"] = {"id": x["id"], "name": x["name"]}


def _me() -> str:
    from .state_career import ME
    return ME


def new_step(c, step: str) -> None:
    """The year moves on: he heals, and something may come up."""
    L = c.life
    L["event"] = None
    heal(c, WEEKS.get(step, 0))
    away = (step == "state" and not c.in_state()) or (step == "ipl" and not c.team())       # played without him
    if not away and L["injury"] is None and c.rec.get("retired") is None and L["count"] < MOST:
        rng = c._rng("event", c.year, step)
        sure = [e for e in EVENTS if e.get("sure") and step in e["when"] and c.year - L["seen"].get(e["id"], -99) >= 1 and e["if"](c)]
        if rng.random() < CHANCE or sure:
            fits = sure or [e for e in EVENTS if (not e.get("when") or step in e["when"]) and c.year - L["seen"].get(e["id"], -99) >= GAP and e["if"](c)]
            if fits:
                top = max(e.get("first", 0) for e in fits)
                e = rng.choice([e for e in fits if e.get("first", 0) == top])
                L["event"], L["count"] = e["id"], L["count"] + 1
                L["seen"][e["id"]] = c.year


def heal(c, matches: int) -> None:
    j = c.life["injury"]
    if j and matches:
        j["left"] -= matches
        if j["left"] <= 0:
            c.say(f"Fit again after {j['what']}.")
            c.life["injury"] = None


def hurt(c, what: str | None = None, matches: int | None = None, rng=None) -> None:
    rng = rng or c._rng("hurt", c.year, c.part)
    name, lo, hi = rng.choices(INJURIES, (5, 3, 4, 4, 4, 1))[0]
    n = matches or rng.randint(lo, hi)
    c.life["injury"] = {"what": what or name, "left": n, "of": n}
    c.say(f"Injured: {what or name}. Out for about {n} matches.", True)


def after_match(c, row: dict) -> None:
    """Money, and the risk every match brings."""
    L = c.life
    fee = HOME_FEE if c.foreign and row["c"] == "state" else FEES[row["c"]]
    L["money"], L["earned"] = round(L["money"] + fee, 2), round(L["earned"] + fee, 2)
    kind = c.me["type"]
    risk = RISK * L["risk"] * {"fast": 1.7, "swing": 1.4, "bowl_ar": 1.3}.get(kind, 1.0) * (0.67 if "physio" in L["staff"] else 1.0)
    risk *= c.share(row["c"])
    risk *= 1.3 - c.me["skills"]["fitness"] / 200 + max(0, c.age - 31) * 0.08
    rng = c._rng("injury", c.year, row.get("leg", row["c"]), row["no"])
    if L["injury"] is None and rng.random() < risk:
        hurt(c, rng=rng)


def growth_factor(c) -> float:
    L = c.life
    return L["boost"] * (1.08 if "coach" in L["staff"] else 1.0) * (0.6 if L["injury"] else 1.0)


def pay(c, price: float, what: str) -> None:
    c.life["money"] = round(c.life["money"] + price, 2)
    c.life["earned"] = round(c.life["earned"] + max(0, price), 2)


def staff(c, who: str) -> None:
    """Takes somebody on, or lets him go. Paid by the year, from today."""
    L = c.life
    if who not in STAFF:
        raise ValueError("Unknown.")
    if who in L["staff"]:
        _leaves(c, who)
    else:
        if L["money"] < STAFF[who][1]:
            raise ValueError("Not enough money for that yet.")
        L["money"] = round(L["money"] - STAFF[who][1], 2)
        L["staff"].append(who)
        if who == "bats":
            apply(c, {"skill": {"power": BATS}})


def _leaves(c, who: str) -> None:
    c.life["staff"].remove(who)
    if who == "bats":
        apply(c, {"skill": {"power": -BATS}})


def new_year(c, season: str | None = None) -> None:
    L = c.life
    for who in list(L["staff"]):
        if L["money"] < STAFF[who][1]:
            _leaves(c, who)
            c.say(f"{STAFF[who][0]} could not be paid this year.")
        else:
            L["money"] = round(L["money"] - STAFF[who][1], 2)
    L.update(count=0, risk=1.0, boost=1.0, goals=[], said=None)
    c._leads_check()
    L["last"] = season                         # the season that is over (on_bench)
    L["stuck"] = 0 if c.any_state() or c.team() else L["stuck"] + 1
    pick_people(c)


# ---------------------------------------------------------------- goals

def _where(c) -> str:
    """Where he will certainly play this season."""
    return "abroad" if c.abroad else "ipl" if c.team() else "state" if c.in_state() else "district"


def goal_options(c) -> list[dict]:
    """Goals he can really reach in the matches he will get: {"id", "text", "n", "hard"}."""
    bats = "bat" in growth.TYPES[c.me["type"]]["main"]
    bowls = growth.TYPES[c.me["type"]].get("bowls", 0) >= 1.5
    k = _where(c)
    name = {"abroad": "the leagues abroad", "ipl": "the IPL", "state": f"the {c.labels['state']}", "district": f"the {c.labels['district']}"}[k]
    out = []
    was = [v for key, v in c.totals.items() if key.startswith(k + "|")][-1:]
    m = was[0]["m"] if was else 7
    if bats:
        per = was[0]["runs"] / max(1, m) if was and m >= 4 else {"opener": 24, "keeper": 20, "middle": 21, "bat_ar": 17}.get(c.me["type"], 14)
        n = max(60, round(per * min(max(m, 6), 14) * 1.05 / 10) * 10)
        out += [{"id": "runs", "k": k, "n": n, "text": f"Make {n} runs in {name}", "hard": 1},
                {"id": "runs", "k": k, "n": round(n * 1.45 / 10) * 10, "text": f"Make {round(n * 1.45 / 10) * 10} runs in {name}", "hard": 2},
                {"id": "fifties", "k": k, "n": 2 if m > 7 else 1, "text": f"Make {'two fifties' if m > 7 else 'a fifty'} in {name}", "hard": 1}]
    if bowls:
        per = was[0]["w"] / max(1, m) if was and m >= 4 else 1.0
        n = max(4, round(per * min(max(m, 6), 14) * 1.05))
        out += [{"id": "wkts", "k": k, "n": n, "text": f"Take {n} wickets in {name}", "hard": 1},
                {"id": "wkts", "k": k, "n": round(n * 1.45), "text": f"Take {round(n * 1.45)} wickets in {name}", "hard": 2}]
    out.append({"id": "trust", "k": k, "n": 65, "text": "Win the captain's trust: 65 or more at the end of the season", "hard": 1})
    if c.abroad:
        return out
    if not c.in_state():
        out.append({"id": "state", "k": k, "n": 1, "text": f"Get into the {c.state} squad", "hard": 2})
    elif not c.team() and c.ipl.phase == "advance" and c.eligible():       # an auction is coming
        out.append({"id": "ipl", "k": k, "n": 1, "text": "Get an IPL contract", "hard": 2})
    return out


def set_goals(c, pick: int | None = None) -> None:
    """The coach's goal, and the one he picks."""
    opts = goal_options(c)
    first = coach_goal(c)
    c.life["goals"] = [{**first, "by": "coach"}]
    rest = [g for g in opts if g != first]
    if pick is not None and 0 <= pick < len(rest):
        c.life["goals"].append({**rest[pick], "by": "you"})


def coach_goal(c) -> dict:
    return c._rng("goal", c.year).choice([g for g in goal_options(c) if g["hard"] == 1])


def own_goals(c) -> list[dict]:
    opts = goal_options(c)
    first = coach_goal(c)
    return [g for g in opts if g != first]


def progress(c, g: dict) -> tuple[float, bool]:
    t = c.totals.get(f"{g['k']}|{c.world.season_label}") or {}
    v = {"runs": t.get("runs", 0), "wkts": t.get("w", 0), "fifties": t.get("f50", 0) + t.get("f100", 0), "trust": round(c.trust),
         "state": int(c.in_state()), "ipl": int(bool(c.team()))}[g["id"]]
    return v, v >= g["n"]


def settle(c) -> list[dict]:
    """The end of the season: what became of the goals, and what they were worth."""
    out = []
    for g in c.life["goals"]:
        v, ok = progress(c, g)
        if ok:
            c.trust = min(100.0, c.trust + 3 * g["hard"])
            c.work += 0.10 * g["hard"]
            c.say(f"Goal reached: {g['text'][0].lower() + g['text'][1:]}.")
        elif g["by"] == "coach":
            c.trust = max(0.0, c.trust - 2)
        out.append({"text": g["text"], "by": g["by"], "value": v, "n": g["n"], "ok": ok})
    return out


# ---------------------------------------------------------------- decisions

def view(c) -> dict | None:
    L = c.life
    if not L["event"]:
        return None
    e = BY_ID[L["event"]]
    return {"id": e["id"], "title": e["title"], "text": e["text"](c), "options": [
        {"label": o[0], "hint": o[1] + ("; at your age it adds little" if learns(c.age) < .5 and _teaches(o[2]) else "")} for o in e["options"](c)]}


def learns(age: int) -> float:
    return 1.0 if age <= 30 else LEARNS.get(age, LEARNS_LAST)


def _teaches(effect) -> bool:
    """A decision that adds to a cricket skill, whichever way it goes. (Fitness is his at any age.)"""
    return any(k != "fitness" and d > 0 for fx in ([x[1] for x in effect] if isinstance(effect, list) else [effect])
               for k, d in (fx.get("skill") or {}).items())


def answer(c, choice) -> str:
    """He decides. Returns what came of it."""
    L = c.life
    e = BY_ID[L["event"]]
    opts = e["options"](c)
    if not isinstance(choice, int) or not 0 <= choice < len(opts):
        raise ValueError("Choose one of the answers.")
    _, _, effect, said = opts[choice]
    if isinstance(effect, list):               # it can go two ways: [(chance, effect, words), (rest, effect, words)]
        r, k = c._rng("luck", c.year, e["id"], choice).random(), 0
        while k < len(effect) - 1 and r >= effect[k][0]:
            r, k = r - effect[k][0], k + 1
        _, effect, said = effect[k]
    if "skill" in effect:                      # an old player learns less, and gives up less for it
        effect = {**effect, "skill": {k: d if k == "fitness" else d * learns(c.age) for k, d in effect["skill"].items()}}
    apply(c, effect)
    L["event"], L["said"] = None, {"title": e["title"], "text": said}
    return said


def apply(c, fx: dict) -> None:
    L, s = c.life, c.me["skills"]
    for k, v in fx.items():
        if k == "trust":
            c.trust = growth.clamp(c.trust + v, 0, 100)
        elif k == "money":
            pay(c, v, "")
        elif k == "skill":
            for x, d in v.items():
                s[x] = round(growth.clamp(s[x] + d), 2)
        elif k == "ceiling":
            c.me["ceiling"] = round(growth.clamp(c.me["ceiling"] + v, 0, 97), 2)
        elif k == "risk":
            L["risk"] = round(L["risk"] * v, 3)
        elif k == "boost":
            L["boost"] = round(L["boost"] * v, 3)
        elif k == "work":
            c.work += v
        elif k == "hurt":
            hurt(c, *v)
        elif k == "owe":
            c.owe = max(c.owe, v)
        elif k == "form":
            c.form.append(v)
        elif k == "seen":
            c.scouted(v)
        elif k == "move":
            c.move(v)
        elif k == "join":
            c.move(v, signed=True)
        elif k == "lead":
            L["leads"].append(v)
            if v == "ipl":
                L["lead_team"] = c.team()
            c.mark(f"lead_{v}", f"Captain of {c.side_name(v)}.")
        else:
            raise KeyError(k)


def _sides(fmts: list[str]) -> str:
    """"T20 and one-day sides": the formats he would play in."""
    words = [{"t20": "T20", "odi": "one-day", "test": "four-day"}[f] for f in fmts]
    return (", ".join(words[:-1]) + " and " + words[-1] if len(words) > 1 else words[0]) + (" sides" if len(words) > 1 else " side")


def _bats(c):
    return growth.TYPES[c.me["type"]]["main"].get("bat", 0) >= 0.5


def _bowls(c):
    return growth.TYPES[c.me["type"]]["main"].get("bowl", 0) >= 0.5


def _friend(c):
    return c.life["friend"]["name"]


def _rival(c):
    return c.life["rival"]["name"]


def _friend_near(c):
    f = c.life["friend"]
    return any(m["id"] == f["id"] for m in c.clubs[c.club]) or (f["id"] in c.world.players and c.world.players[f["id"]]["retired"] is None)


ALWAYS = lambda c: True                                                                    # noqa: E731
TRAINING, QUIET, BEFORE = ("summer", "camp", "spring"), ("trials", "auction", "end"), ("district", "state", "district_od", "district_long", "u19_od", "u19_long", "u23_od", "u23_long", "ipl", "u19", "oneday", "ranji", "odis", "odiwc", "tests", "series", "worldcup", "away_summer", "away_autumn", "away_winter",
                                                                                                        *(f"{t}_{f}" for t in TOURS for f in ORDER[t]))

# id, title, when (steps), if, text, options: (label, hint, effect, what came of it)
EVENTS = [
    dict(id="sore_back", title="A sore back", when=BEFORE, **{"if": ALWAYS},
         text=lambda c: "Your back has been stiff all week, and the first match is close. The physio says rest is best.",
         options=lambda c: [("Play through it", "The captain likes it; it may get worse", [(.7, {"trust": 4, "risk": 1.3}, "It held up, and the captain noticed."), (.3, {"trust": 2, "hurt": ("a stiff back", 5)}, "It got worse in the warm-up.")], ""),
                            ("Tell the captain and rest", "Out for two matches", {"hurt": ("a stiff back", 2), "risk": .8}, "Two matches off. The back settles.")]),
    dict(id="action", title="A small change of technique", when=TRAINING, **{"if": ALWAYS},
         text=lambda c: f"{c.life['coach']}, your coach, wants to change your {'grip' if _bats(c) else 'run-up'}. It will feel wrong for a while.",
         options=lambda c: [("Change it", "Worse now, a higher ceiling", {"ceiling": 2.0, "form": -5.0}, "It feels strange, but he is right about where it leads."),
                            ("Stay as you are", "You keep your rhythm", {"form": 3.0}, "You go on with what has worked.")]),
    dict(id="extra_nets", title="The nets after dark", when=TRAINING, **{"if": ALWAYS},
         text=lambda c: "The groundsman will leave the lights on if you want to stay on after training.",
         options=lambda c: [("Stay every night", "You learn more; tired legs get hurt", {"work": .22, "risk": 1.35}, "A long month. The ball comes on nicely."),
                            ("Go home and sleep", "Fresh for the season", {"risk": .75}, "You start the season fresh.")]),
    dict(id="friend_nets", title="An old friend", when=TRAINING, **{"if": _friend_near},
         text=lambda c: f"{_friend(c)}, who came up with you in the {c.labels['district']}, is short of practice and asks for your time.",
         options=lambda c: [("Train together", "Good for both, less of your own plan", {"skill": {"rotation": .8, "accuracy": .8}, "boost": .97}, "Good weeks. Bowling and batting against somebody who knows you teaches a lot."),
                            ("Keep to your own plan", "More of what you need", {"work": .10}, "You get your own work done.")]),
    dict(id="rival_picked", title="The other man for your place", when=BEFORE, **{"if": lambda c: bool(c.life["rival"])},
         text=lambda c: f"The papers say {_rival(c)} and you are after the same place.",
         options=lambda c: [("Work harder than ever", "You learn; risk of injury", {"work": .18, "risk": 1.25}, "You are first in and last out."),
                            ("Watch how he does it", "Learn from him", {"skill": {"bat_death": 1.0} if _bats(c) else {"bowl_death": 1.0}}, "He plays the last overs well. You take something from it."),
                            ("Pay no attention", "A clear head", {"form": 3.0}, "You sleep well and think about the next ball.")]),
    dict(id="role", title="A different job", when=("state", "district", "ipl"), **{"if": lambda c: not c.leads_side()},
         text=lambda c: f"{c.life['captain']}, the captain, asks you to {'go hard from the first ball this season, whatever it does to your average' if _bats(c) else 'bowl the hard overs at the end this season'}.",
         options=lambda c: [("Do it", "Trust, and you learn it; your figures may suffer", {"trust": 7, "skill": {"bat_death": 1.0, "power": .5} if _bats(c) else {"bowl_death": 1.4}, "form": -3.0}, "He does not forget it."),
                            ("Say you are better as you are", "You keep your own game", {"trust": -5, "form": 4.0}, "He nods, and says nothing.")]),
    dict(id="league_offer", title="A league in the off-season", when=("summer", "end", "trials"), **{"if": lambda c: c.age >= 19 and c.in_state()},
         text=lambda c: "A private league offers you a month of matches for good money.",
         options=lambda c: [("Play it", "Money and practice; a tired body", {"money": 4.0, "work": .12, "risk": 1.3}, f"{c.cash(4)}, and a month of cricket in the heat."),
                            ("Rest", "Fresh for the season", {"risk": .7}, "You rest properly for once.")]),
    dict(id="scout", title="Somebody is watching", when=("district", "district_od", "district_long", "state", "u19", "u19_od", "u19_long", "u23_od", "u23_long"), **{"if": lambda c: not c.team()},
         text=lambda c: "A scout has written down your name and asks whether you would come to a trial on your free day.",
         options=lambda c: [("Go", "They see more of what you are, good or bad", {"seen": 160, "risk": 1.1}, "They watched you for three hours and wrote a lot."),
                            ("Rest for the match", "Fresh for the match that counts", {"form": 3.0}, "You say you will let the matches speak.")]),
    dict(id="study", title="Exams", when=("summer", "camp", "district"), **{"if": lambda c: c.age <= 18},
         text=lambda c: "Your family want you to pass your exams. They fall in the training weeks.",
         options=lambda c: [("Study", "Less cricket for a while, a calmer head later", {"boost": .93, "risk": .8, "trust": 2}, "You pass. Everybody is easier to live with."),
                            ("Cricket first", "More training", {"work": .15, "trust": -2}, "You scrape through. The school coach is not pleased.")]),
    dict(id="diet", title="What you eat", when=TRAINING, **{"if": ALWAYS},
         text=lambda c: "The trainer hands you a list of what to eat, and a longer one of what not to.",
         options=lambda c: [("Follow it", "Fitness; it costs a little", {"skill": {"fitness": 3.5}, "money": -.2}, "Dull, but you are running quicker twos."),
                            ("Eat as you like", "Save the money, enjoy it", {"form": 2.0, "skill": {"fitness": -1.0}}, "The biryani stays." if c.nation in ("India", "Pakistan", "Bangladesh") else "The second helpings stay.")]),
    dict(id="new_shot", title="Something new", when=TRAINING, **{"if": ALWAYS},
         text=lambda c: "You have been trying out " + ("the scoop in the nets." if _bats(c) else "a slower ball in the nets."),
         options=lambda c: [("Work on it", "One skill up, the rest wait", {"skill": {"bat_death": 1.6} if _bats(c) else {"bowl_death": 1.6}, "boost": .95}, "It starts to come out right more often than not."),
                            ("Leave it for now", "Your basics come first", {"skill": {"defence": .7} if _bats(c) else {"accuracy": .7}}, "The basics get a little better.")]),
    dict(id="charity", title="A morning at a school", when=QUIET, **{"if": lambda c: c.in_state()},
         text=lambda c: "A school asks you to spend a morning with its team. It is on your day off.",
         options=lambda c: [("Go", "People remember it", {"trust": 3, "risk": 1.05}, "Forty children, one bat. A good morning."),
                            ("Send your excuses", "You need the rest", {"risk": .9}, "You sleep until ten.")]),
    dict(id="sponsor", title="A bat sponsor", when=QUIET, **{"if": lambda c: bool(c.team())},
         text=lambda c: "A company offers money to put its sticker on your bat. The bats are not the ones you are used to.",
         options=lambda c: [("Take the money", f"{c.cash(25)}; the bats take getting used to", {"money": 25.0, "form": -4.0}, "The money is in the bank. The bats are heavier than they look."),
                            ("Keep your own bats", "You know them", {"form": 3.0}, "Your bat maker is pleased.")]),
    dict(id="captain_row", title="A word with the captain", when=BEFORE, **{"if": lambda c: c.trust < 42 and not c.leads_side()},
         text=lambda c: f"{c.life['captain']} thinks you do not listen. The two of you have not really spoken for a week.",
         options=lambda c: [("Go and talk to him", "Swallow some pride", {"trust": 9, "form": -1.0}, "It was not easy, but it was needed."),
                            ("Let the cricket answer", "Runs and wickets, not words", {"work": .12, "trust": -2}, "You put it all into training.")]),
    dict(id="senior", title="Advice from an old player", when=QUIET + TRAINING, **{"if": lambda c: c.in_state() or bool(c.team())},
         text=lambda c: "An old player at the ground offers an hour of advice. He has seen everything, and talks about all of it.",
         options=lambda c: [("Ask how he read the game", "Rotation and accuracy", {"skill": {"rotation": 1.0, "accuracy": 1.0}}, "An hour becomes three."),
                            ("Ask how he stayed fit", "Fitness", {"skill": {"fitness": 4.0}}, "Skipping rope, he says. Every day for twenty years.")]),
    dict(id="fitness_test", title="The fitness test", when=("trials", "camp"), **{"if": lambda c: c.me["skills"]["fitness"] < 70},
         text=lambda c: "The board brings in a running test. You are close to the line.",
         options=lambda c: [("Train for it alone", "Fitness, but no cricket", {"skill": {"fitness": 6.0}, "boost": .95}, "You pass with a little to spare."),
                            ("Hope for the best", "You train cricket as usual", [(.55, {"trust": 1}, "You pass, just."), (.45, {"trust": -6}, "You fail it, and have to do it again in front of everybody.")], "")]),
    dict(id="move", title="Another side", first=2, when=("summer", "trials", "end"), **{"if": lambda c: not c.abroad and c.life["stuck"] >= 3 and c.age >= 19 and not c.team() and bool(c.weaker())},
         text=lambda c: f"{c.life['stuck']} seasons, and no place in the {c.state} squad. {c.weaker()} would take you: their side is weaker, and they need {'a batter' if _bats(c) else 'a bowler'}.",
         options=lambda c: [(f"Move to {c.weaker()}", "A better chance of a place, new people", {"move": c.weaker(), "trust": -4}, "A new room, a new dressing room, a new start."),
                            (f"Stay in {c.state}", "They know how much you want it", {"trust": 6, "work": .10}, "You stay, and train harder.")]),
    dict(id="bench_move", title="A side that would play you", sure=True, when=("summer", "trials"), **{"if": lambda c: c.on_bench() and bool(c.taker())},
         text=lambda c: f"You played {c.benched()[0]} of {c.benched()[1]} matches for your side last season. {c.taker()[0]} ask for you: as things stand you would be in their {_sides(c.taker()[1])}.",
         options=lambda c: [(f"Move to {c.taker()[0]}", "Matches, new people, and trust to win again", {"join": c.taker()[0]}, "They want you to play, not to carry the drinks."),
                            (f"Stay with {c.state}", "You fight for your place", {"trust": 6, "work": .10}, "You stay, and train harder.")]),
    dict(id="big_move", title="An offer from a stronger side", when=("summer", "end"), **{"if": lambda c: c.in_state() and c.age >= 22 and bool(c.stronger())},
         text=lambda c: f"{c.stronger()} ask you to play for them. A better side, more people watching, and more men for your place.",
         options=lambda c: [(f"Join {c.stronger()}", "Stronger cricket; you must win your place again", {"move": c.stronger(), "work": .15, "money": 5.0}, "You leave as a known man and arrive as one of many."),
                            (f"Stay with {c.state}", "Your captain is grateful", {"trust": 7}, "They will remember it.")]),
    dict(id="slump", title="Nothing goes right", when=BEFORE + TRAINING, **{"if": lambda c: len(c.form) >= 5 and sum(c.form[-5:]) < -15},
         text=lambda c: "Five poor matches. Everybody has a cure for it.",
         options=lambda c: [("Go back to basics", "Defence and accuracy", {"skill": {"defence": 1.0, "accuracy": 1.0}, "form": 0.0}, "A week of nothing but the simple things."),
                            ("Take a week off", "Clear your head", {"form": 5.0, "boost": .97}, "You do not touch a bat or a ball for a week. It helps."),
                            ("Hit your way out of it", "It can go either way", [(.5, {"form": 10.0}, "It comes back in one mad hour in the nets."), (.5, {"form": -4.0, "trust": -2}, "It does not come back like that.")], "")]),
    dict(id="hot", title="Everything goes right", when=BEFORE, **{"if": lambda c: len(c.form) >= 5 and sum(c.form[-5:]) > 35},
         text=lambda c: "You are in the form of your life, and everybody wants an hour of you.",
         options=lambda c: [("Say no to all of them", "Keep it going", {"form": 5.0}, "You keep the days simple."),
                            ("Give your time", "Money and goodwill", {"money": 1.5, "trust": 3, "form": -2.0}, "Interviews, photographs, more interviews.")]),
    dict(id="friend_up", title="News of a friend", when=QUIET, **{"if": lambda c: _friend_near(c) and c.life["friend"]["id"] in c.world.players},
         text=lambda c: f"{_friend(c)} is in the {c.friend_state()} squad now. The two of you used to share a kit bag.",
         options=lambda c: [("Train with him in the break", "You push each other", {"work": .12, "risk": 1.1}, "Old bets are renewed. You both work harder than you meant to."),
                            ("Send him your congratulations", "And rest", {"risk": .85, "form": 1.5}, "He answers at once.")]),
    dict(id="weights", title="Stronger", when=TRAINING, **{"if": _bats},
         text=lambda c: "The trainer thinks another five kilos of muscle would send the ball ten metres further.",
         options=lambda c: [("Lift", "Power; stiffer, and more injuries", {"skill": {"power": 1.8, "bat_death": .6, "rotation": -.6}, "risk": 1.2}, "The ball goes further. So does your shirt size."),
                            ("Stay light", "Quick feet", {"skill": {"rotation": 1.0}, "risk": .9}, "You stay quick between the wickets.")]),
    dict(id="pace", title="Faster, or straighter", when=TRAINING, **{"if": _bowls},
         text=lambda c: f"{c.life['coach']} asks what you want to be known for.",
         options=lambda c: [("Taking wickets", "Threat; your body pays", {"skill": {"threat": 1.6, "accuracy": -.4}, "risk": 1.2}, "The stumps in the nets have had a hard month."),
                            ("Giving nothing away", "Accuracy", {"skill": {"accuracy": 1.5}}, "A coin on a good length, and you hit it one ball in three.")]),
    dict(id="travel", title="A long way from home", when=("state", "oneday", "ranji", "ipl", "u19", "u19wc", "odis", "tests", "series"), **{"if": ALWAYS},
         text=lambda c: "Six weeks of hotels. Some of the others go out in the evenings, some stay in.",
         options=lambda c: [("Join in", "You get to know the side", {"trust": 4, "risk": 1.12}, "You know everybody's stories now."),
                            ("Stay in", "Sleep", {"risk": .85, "trust": -1}, "You read three books.")]),
    dict(id="video", title="The analyst", when=BEFORE[1:], **{"if": lambda c: c.in_state() or bool(c.team()) or c.abroad},
         text=lambda c: "The analyst has found something the other sides have found too: a weakness.",
         options=lambda c: [("Work on it now", "Uncomfortable, but it helps", {"skill": {"bat_powerplay": 1.2, "bowl_powerplay": 1.2}, "form": -2.0}, "Twenty clips of you getting it wrong. Then twenty of you getting it right."),
                            ("After the season", "Do not think too much now", {"form": 3.0}, "You will look at it later.")]),
    dict(id="family", title="At home", when=QUIET, **{"if": ALWAYS},
         text=lambda c: "It has been months since you were home for more than a night.",
         options=lambda c: [("Go home for a week", "Rest; the coach would rather you trained", {"risk": .75, "form": 2.0, "trust": -1}, "Home food, and nobody talks about cricket for almost a day."),
                            ("Stay and train", "You learn", {"work": .12}, "You ring them every evening.")]),
    dict(id="big_ipl", title="More eyes on you", when=("spring", "ipl"), **{"if": lambda c: bool(c.team())},
         text=lambda c: f"{c.team()} have a coach who only works on {'six-hitting' if _bats(c) else 'yorkers'}. He has time for one more man.",
         options=lambda c: [("Ask for it", "One skill up; long days", {"skill": {"power": 1.5} if _bats(c) else {"bowl_death": 1.8}, "risk": 1.15}, "Two hundred balls a day."),
                            ("Leave it to those who need it", "The side likes it", {"trust": 4}, "A youngster gets the time instead.")]),
    dict(id="age_talk", title="The body", when=("summer", "camp", "end"), **{"if": lambda c: c.age >= 31},
         text=lambda c: "It takes longer to get out of bed the day after a match than it did.",
         options=lambda c: [("Train less, but better", "Fewer injuries", {"risk": .6, "boost": .95}, "You choose your days."),
                            ("Train as you always did", "You keep your edge", {"skill": {"fitness": 3.0}, "risk": 1.3}, "You keep up with the twenty-year-olds, and feel it.")]),
    dict(id="young_one", title="A youngster", when=QUIET + TRAINING, **{"if": lambda c: c.age >= 27 and c.in_state()},
         text=lambda c: "A boy of seventeen in the nets reminds you of somebody. He asks you to look at his game.",
         options=lambda c: [("Help him", "The captain sees it", {"trust": 5, "boost": .98}, "He listens to every word. Were you like that?"),
                            ("You have your own work", "You need the time yourself", {"work": .08}, "He nods, and goes back to his net.")]),
    dict(id="tip", title="A tip for a new ground", when=("state", "oneday", "ranji", "ipl", "worldcup"), **{"if": ALWAYS},
         text=lambda c: "The curator says the pitches will be slow this year.",
         options=lambda c: [("Prepare for slow pitches", "Rotation and accuracy", {"skill": {"rotation": 1.1, "accuracy": 1.1}, "boost": .98}, "You practise on the oldest strip they have."),
                            ("Prepare as always", "Your own game", {"form": 2.5}, "A pitch is a pitch.")]),
    dict(id="kit", title="New shoes", when=("summer", "camp", "spring"), **{"if": lambda c: c.life["money"] >= .5},
         text=lambda c: "Your shoes have had it. The good ones cost more than your first bat.",
         options=lambda c: [("Buy the good ones", f"{c.cash(.2)}; kinder to the feet", {"money": -.2, "risk": .8}, "Your ankles say thank you."),
                            ("Make them last", "Save the money", {"risk": 1.15}, "Tape does wonders.")]),
    dict(id="second_string", title="The other half of your game", when=TRAINING, **{"if": lambda c: bool(growth.TYPES[c.me["type"]].get("bowls"))},
         text=lambda c: "In this format everybody wants men who do two things.",
         options=lambda c: [("Work on your second skill", "More useful, a little less in the first", {"skill": {"power": 1.6, "bat_death": 1.4} if _bowls(c) and not _bats(c) else {"accuracy": 1.5, "threat": 1.2}, "boost": .96}, "You are not embarrassed by it any more."),
                            ("Be very good at one thing", "Your main skill", {"work": .12}, "One thing, done well.")]),
] + [dict(id=f"lead_{side}", title="The captaincy", first=3, when=when, **{"if": lambda c, s=side: c.may_lead(s)},
          text=lambda c, s=side: f"The {'board' if s == 'india' else 'owners' if s == 'ipl' else 'selectors'} ask you to captain {c.side_name(s)}. "
                                 "You would choose the XI, the order and the bowlers, and be judged by the results.",
          options=lambda c, s=side: [("Take it", "Your matches as captain are all yours to run, or the computer's; wins and defeats move the trust in you", {"lead": s},
                                      f"You are the captain of {c.side_name(s)}."),
                                     ("Not now", "You keep to your own game", {"form": 3.0, "work": .06}, "They understand. They may ask again in a few years.")])
     for side, when in (("state", ("camp", "summer")), ("ipl", ("spring",)), ("india", ("auction", "oneday", *TOURS)))]
BY_ID = {e["id"]: e for e in EVENTS}
