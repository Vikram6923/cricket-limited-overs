"""Limited-overs match state machine (design T0-1, T0-4, T0-7).

    from engine import simulate_match
    card = simulate_match({"name": "India", "players": [...ids]}, {"name": "Australia", "players": [...]},
                          fmt="t20", comp="t20i_full", year=2025, seed=1)

Returns a JSON-able scorecard dict. No printing, no files, no global state; `seed` makes a match reproducible.
"""
from __future__ import annotations

import random
import zlib
from dataclasses import dataclass, field

from . import judge
from . import rain
from . import boundaries, captain, conditions, drs, fielding
from .ballmodel import FEET, Q_STEPS, BallModel, step_q
from .data import FORMATS, Player, baseline, basics, phase_at, player
from .stand_in import estimate_info
from .scorebook import (BatInns, Scorebook, ball_symbol, unseen_balls, how_out,  # noqa: F401  (re-exported)
                        impact_of, over_balls, put_impact, take_seen)
from .situation import NORMAL_BARS, SHOT_BARS, Situation, ball_of, bat_quality, depth_table, shot_of, shot_q
from .look import look

# Key moments (Match.key_moment): the overs a person plays at the start and the end of each innings, and the balls
# after a wicket; tune here
KEY_FIRST_OVERS, KEY_LAST_OVERS, KEY_AFTER_WICKET = 1, 3, 6


@dataclass
class Team:
    name: str
    players: list[Player]
    keeper: Player
    captain: Player
    order: list[Player]          # batting order
    fixed_order: bool = False    # True when the caller gave an explicit order (no promotions)
    own_order: bool = False      # True when a person set the batting order: an Impact Player joins it, nobody else moves
    bench: list[Player] = field(default_factory=list)   # squad players not in the XI (Impact Player candidates)
    max_overseas: int | None = None
    impact: dict | None = None   # the Impact Player substitution made, if any
    squad: list[Player] = field(default_factory=list)   # everyone available (XI + bench) before the toss


def make_team(spec: dict, fmt: str, ctx: dict | None = None) -> Team:
    """spec = {"name", "players": [id | Player | {"id", "name"}], "keeper"?: id, "captain"?: id,
    "order"?: [ids] (explicit batting order; default: by usual position), "squad"?: [ids] (pick the XI),
    "years"?: [first, last] (rate the players on those years, design T2-10),
    "years_mode"?: "blend" (default, shrunk toward the career) | "only" (those years alone)}."""
    yrs, ym = spec.get("years"), spec.get("years_mode") or "blend"
    ps = []
    for x in spec.get("players", []):
        if isinstance(x, Player):
            ps.append(x)
        elif isinstance(x, dict):
            ps.append(player(fmt, x["id"], x.get("name"), spec.get("team_level_as") or None, years=yrs,
                             years_mode=ym))
        else:
            ps.append(player(fmt, x, years=yrs, years_mode=ym))
    if spec.get("squad"):
        # design T2-9: pick the XI from a larger squad
        squad = [player(fmt, x, years=yrs, years_mode=ym) if not isinstance(x, Player) else x
                 for x in spec["squad"]]
        overseas = set(spec.get("overseas") or [])   # league overseas limit ("max_overseas", e.g. IPL 4)
        for p in squad:
            p.overseas = p.id in overseas
        # ctx (from Match): the selection's random stream, venue and the scoring level the captain sees
        ctx = ctx or {}
        ps = captain.select_xi(squad, fmt, ctx.get("base") or baseline(fmt, spec.get("comp") or FORMATS[fmt]["intl"],
                                                                       spec.get("year") or 2025),
                               rng=ctx.get("rng"), venue=ctx.get("venue"), runs_factor=ctx.get("runs_factor", 1.0),
                               max_overseas=spec.get("max_overseas"))
    by_id = {p.id: p for p in ps}
    if spec.get("order"):
        order = [by_id[i] for i in spec["order"] if i in by_id]
        order += [p for p in captain.batting_order(ps) if p not in order]
    else:
        order = captain.batting_order(ps)
    keeper = by_id.get(spec.get("keeper")) or captain.choose_keeper(ps)
    capt = by_id.get(spec.get("captain")) or max(ps, key=lambda p: p.bat_balls + p.bowl_balls)
    bench = [p for p in squad if p not in ps] if spec.get("squad") else []
    return Team(spec["name"], ps, keeper, capt, order, fixed_order=bool(spec.get("order")), bench=bench,
                max_overseas=spec.get("max_overseas"), squad=ps + bench)


class Innings(Scorebook):
    """One limited-overs innings: the over limit, bowlers' quotas, phases, rain, the Impact Player and super
    overs. The scorecard itself is engine/scorebook.py."""
    def __init__(self, m: "Match", bat: Team, bowl: Team, number: int, target: int | None,
                 max_overs: int, max_wkts: int = 10, order: list[Player] | None = None,
                 bowlers: list[Player] | None = None, super_over: bool = False):
        super().__init__(bat, bowl, number, m.rng, order)
        self.m = m
        self.target, self.max_overs, self.max_wkts, self.super_over = target, max_overs, max_wkts, super_over
        self.log_milestones = not super_over
        self.allowed_bowlers = bowlers
        self.free_hit = False
        self.ball_log: list[dict] = []   # what each delivery was, for the highlights (only when a person captains)
        self.seen_len: dict = {}     # batter id -> the lengths of the balls bowled to him by hand (ballmodel REPEAT)
        self.over_cells: list = []   # (batter id, cell) of this over's hand-bowled balls (ballmodel: setting him up)
        self.rain_stopped = False    # play could not resume (rain): the result goes by DLS par
        self._depth: tuple = (None, 0.0)      # (next_in, cards) -> batting still to come (depth)
        self._wp: tuple = (None, 0.0)         # innings state -> win probability of the side batting first

    # ------------------------------------------------------------------ helpers
    def depth(self) -> float:
        """Batting still to come: the batting average indexes of the players yet to bat (fit_depth.py).
        Asked for on every ball but it changes only when a batter goes in or the order still to come is changed
        (an Impact Player swap: cards_changed), so it is kept between those."""
        key = (self.next_in, len(self.cards))
        if self._depth[0] != key:
            tail = depth_table(self.m.fmt)["tail"]
            self._depth = (key, sum(bat_quality(c.p, tail) for c in self.cards[self.next_in:]))
        return self._depth[1]

    def cards_changed(self) -> None:
        """The batters still to come were changed in place (a substitution): forget the cached depth."""
        self._depth = (None, 0.0)

    def offset(self) -> int:
        """Balls to add so the situation tables (full-innings states) see the right balls left in a shortened
        innings: resources depend on overs left and wickets, as in DLS."""
        return 0 if self.super_over else (FORMATS[self.m.fmt]["overs"] - self.max_overs) * 6

    def par_k(self) -> float:
        """Scale on par runs in a shortened innings. The full-innings par table read at the shortened innings'
        balls left over-rates it (rare states such as 0 down after 10 overs of a T20 come from good days), so a
        chaser thought it was ahead and batted too slowly (a 10-over chase won 40%, not 50%). Par is scaled so the
        innings starts at its fitted DLS resources (engine/rain.py)."""
        if self.super_over or self.max_overs >= FORMATS[self.m.fmt]["overs"]:
            return 1.0
        key = self.max_overs
        if getattr(self, "_par_k", (None,))[0] != key:
            off = self.offset()
            self._par_k = (key, self.m.dls.res(self.max_overs * 6, 0) / max(self.m.sit.par_frac(off, 0), 1e-3))
        return self._par_k[1]

    def chase_won(self) -> bool:
        return self.target is not None and self.runs >= self.target

    # ------------------------------------------------------------------ play
    def play(self):
        fmt = self.m.fmt
        fielders = self.allowed_bowlers or self.bowl.players
        quota = rain.quota(self.max_overs) if not self.super_over else 1
        quota_left = {p: quota for p in fielders}
        last = None
        plan = None
        react = self.m.reactive(self) if not self.super_over else None
        if not self.super_over and self.m.use_plan:
            plan = captain.BowlingPlan(fielders, self.bowl.keeper, fmt, self.m.base, self.max_overs, quota,
                                       self.m.rng, base_of=self.m.base_of)
        over = -1
        while over + 1 < self.max_overs:
            over += 1
            if self.done:
                break
            if self.m.rain_profile and not self.super_over:
                cut = self.m.rain_check(self, over)
                if cut == "stop":
                    break
                if cut:                       # overs reduced: new quota, the rest chosen over by over
                    q2 = rain.quota(self.max_overs)
                    for p in quota_left:
                        quota_left[p] = max(0, quota_left[p] - (quota - q2))
                    quota, plan = q2, None
                    if over >= self.max_overs:
                        break
            # phases scale with a shortened innings (as powerplays do)
            ph = (phase_at(over, fmt, self.max_overs)
                  if not self.super_over else "death")
            base = self.m.base[ph]
            if self.allowed_bowlers and len(self.allowed_bowlers) == 1:
                bowler = self.allowed_bowlers[0]
            else:
                bowler = plan.bowler_for(over, last, quota_left) if plan else None
                if bowler is not None and react:
                    bowler = self.react(plan, over, bowler, last, quota_left, fielders, react)
                if bowler is not None:
                    q = dict(quota_left)
                    q[bowler] -= 1
                    if not captain.feasible(q, self.max_overs - over - 1, bowler):
                        bowler = None
                if bowler is None:
                    skip = react.pop("skip", None) if react else None
                    pool = [p for p in fielders if p is not skip] if skip else fielders
                    if skip and not any(p is not last and quota_left.get(p, 0) > 0 for p in pool):
                        pool = fielders
                    bowler = captain.choose_bowler(pool, self.bowl.keeper, quota_left, self.max_overs - over,
                                                   last, ph, base, fmt, self.m.rng, base_of=self.m.base_of)
                if self.m.skill and not self.super_over:
                    bowler = self.m.loose_bowler(self, over, bowler, last, quota_left)
                if self.m.control:
                    bowler, changed = self.m.bowler_turn(self, over, bowler, last, quota_left, ph)
                    if changed:                # Impact Player came in: the rest chosen over by over
                        fielders, plan = self.bowl.players, None
            quota_left[bowler] = quota_left.get(bowler, 0) - 1
            self.bowl_over(over, bowler, ph, self.m.base_of(bowler)[ph])
            last = bowler
            if not self.done and self.legal % 6 == 0:
                self.striker, self.non_striker = self.non_striker, self.striker
            if (not self.done and self.number == 1 and self.m.impact_player and not self.super_over
                    and not self.m.manual(self.bowl, "impact")
                    and self.m.impact_mid_bowling(self, quota_left)):
                fielders = self.bowl.players   # a bowler came in: the rest of the innings is chosen over by over
                plan = None
        self.done = True
        left = [c for c in (self.striker, self.non_striker) if c.batted and not c.out]
        self.event(f"End of innings: {self.runs}/{self.wkts} ({self.over_str()} ov)" +
                   ("" if not left else " - " + ", ".join(f"{c.p.name} {c.runs}* ({c.balls}b)" for c in left)),
                   "end_of_innings")

    def react(self, plan, over: int, planned: Player, last: Player | None, quota_left: dict, fielders: list,
              st: dict) -> Player | None:
        """Reactive bowling changes (engine/fit/fit_reactive.py): a bowler's figures against what his ratings
        predicted move overs to or from him - runs above expectation cost overs, wickets above expectation earn
        them, by the amounts real captains move them. Done by chance at each over so the expected number of overs
        moved matches; None = take the planned bowler off (the captain picks someone else)."""
        k, rng = st["coef"], st["rng"]
        g = k.get("gain", 1.0)        # fitted so simulated captains react as strongly as real ones (fit_reactive)

        def delta(p):
            f = self.figs.get(p)
            return 0.0 if f is None else g * (k["per_run"] * (f.runs - f.exp_runs)
                                              + k["per_wicket"] * (f.wkts - f.exp_wkts))
        d = delta(planned)
        if d < 0:
            rem = sum(1 for x in plan.seq[over:] if x is planned) or 1
            q = min(1.0, max(0.0, -d - st["off"].get(planned, 0.0)) / rem)
            st["off"][planned] = st["off"].get(planned, 0.0) + q
            if q > 0 and rng.random() < q:
                self.event(f"{planned.name} is taken off after going for {self.figs[planned].runs} "
                           f"from {self.figs[planned].balls // 6} overs.", "bowling_change")
                st["skip"] = planned
                return None
        left = max(self.max_overs - over, 1)
        for p in fielders:
            if p is planned or p is last or quota_left.get(p, 0) <= 0 or p is self.bowl.keeper:
                continue
            d = delta(p)
            if d > 0:
                a = min(1.0, max(0.0, d - st["on"].get(p, 0.0)) / left)
                st["on"][p] = st["on"].get(p, 0.0) + a
                if a > 0 and rng.random() < a:
                    return p
        return planned

    def hand_ball(self, bowled: dict | None, bowler: Player, ph: str, guess: str | None = None) -> dict | None:
        """A ball the person bowled, made ready for the engine (ballmodel.bowled_ball), and its length kept for
        the batter it was bowled to (a length repeated to him tilts the odds less). guess: the length the other
        person, batting, said he expected (two players)."""
        if not bowled:
            return None
        pid = self.striker.p.id
        seen = self.seen_len.setdefault(pid, [])
        before = [c for b, c in self.over_cells if b == pid]
        bb = self.m.model.bowled_ball(bowled, self.m.fmt, bowler.bowl_type, ph, seen, before, guess)
        if bb:
            seen.append(bb["len"])
            self.over_cells.append((pid, bb["cell"]))
        return bb

    def spell(self, bowler: Player) -> int:
        """The overs he has bowled in a row from this end before the one he is bowling (for tiredness in 3D)."""
        n, i = 0, len(self.overs) - 2
        while i >= 0 and self.overs[i]["bowler"] == bowler.name:
            n, i = n + 1, i - 2
        return n

    def ball_sit(self, bowler: Player) -> dict:
        """The situation's multipliers for the coming ball, before the two sides' bars."""
        if not self.m.use_situation:
            sit = {}
        elif self.super_over:
            sit = self.m.sit.super_over(self.legal, self.runs, self.target)
        else:
            sit = self.m.sit.multipliers(1 if self.target is None else 2, self.legal + self.offset(), self.wkts,
                                         self.runs, self.target, self.striker.balls, self.par_k())
        if self.m.use_matchups:
            sit = self.m.sit.with_matchup(sit, self.striker.p.bat_hand, bowler.bowl_kind)
        if self.m.use_depth and sit and not self.super_over:
            sit = self.m.sit.with_depth(sit, 1 if self.target is None else 2, self.wkts, self.depth())
        return sit

    def roll(self, rng, base: dict, bowler: Player, ph: str, sit: dict, shot: dict | None, bowled: dict | None,
             memo: dict | None = None, preview=None):
        """The coming ball's outcome, drawn from rng, for the shot a person played and the ball a person bowled (None:
        the engine's own). Changes nothing in the innings (a ball bowled by hand is remembered: hand_ball)."""
        if self.m.bars and sit:
            bb, wb = self.m.bars_of(self.bat, self.striker.p, self), self.m.bars_of(self.bowl, bowler, self)
            if shot:
                bb = SHOT_BARS[shot["intent"]]
            if bowled:                        # bowled by hand: the ball is the plan (rolled given where it went)
                wb = NORMAL_BARS
            if bb != NORMAL_BARS or wb != NORMAL_BARS:
                sit = self.m.sit.with_aggression(sit, ph, bb, wb)
            if shot:
                sit = self.m.sit.with_shot(sit, shot_q(shot))
        s = shot or {}
        o = self.m.model.delivery(rng, base, self.striker.p, bowler, ph, bowler.bowl_type or "unknown", sit,
                                  self.free_hit, s.get("contact"), s.get("wide"), s.get("lbw"), s.get("feet"),
                                  self.hand_ball(bowled, bowler, ph, s.get("guess")), s.get("intent"), s.get("q", 0.0), memo)
        return boundaries.settle(self, o, shot, bowled, preview)

    def ready_balls(self, bowler: Player, ph: str, base: dict) -> dict:
        """What the coming ball will be for every shot the person could play, worked out while the bowler runs in, so
        that the 3D view need not wait for the answer at the moment of contact (webui/captain.js: b3Known). The
        match's random stream is copied, never moved on: when the shot arrives the same numbers roll the ball, so
        what was shown is what is scored (tests/test_ready.py). {"base": what every record shares, "balls": how each
        differs, "of": shot key (ready_key) -> index, or a list of them by the timing's step (q_step)}."""
        rng, sit = Ahead(self.m.rng), self.ball_sit(bowler)
        recs, at, of, memo = [], {}, {}, {}

        def record(o) -> int:
            how = how_out(o.wicket, self.bowl, bowler, rng) if o.wicket else {}
            k = (o.legal, o.faced, o.bat_runs, o.extra, o.extra_runs, o.wicket, o.non_striker_out, o.ran, o.byes,
                 o.bye_kind, how.get("fielder_id"))
            if k not in at:
                at[k] = len(recs)
                st, ns = self.striker, self.non_striker
                out = None if not o.wicket else ns if o.wicket == "run_out" and self.danger_end(o) is ns else st
                r = self.ball_record(o, bowler, ph, ball_symbol(o), st, ns, self.free_hit, self.legal, None, None, out,
                                     how, f"{self.runs + o.bat_runs + o.extra_runs}/{self.wkts + bool(o.wicket)}")
                for drop in ("bars", "shot"):         # the page knows the shot
                    del r[drop]
                recs.append(r)
            return at[k]

        def look(shot: dict):
            rng.n = 0
            preview = []
            o = self.roll(rng, base, bowler, ph, sit, shot, None, memo, preview)
            if not preview:
                return record(o)
            limit, near, far = preview[0]
            n = rng.n
            short = record(near)
            rng.n = n
            long = record(far)
            return short if short == long else [limit, short, long]

        for shot in ready_shots():
            key = ready_key(shot)
            if shot.get("contact") == "middle":
                of[key] = [look({**shot, "q": step_q(i)}) for i in range(2 * Q_STEPS + 1)]
            elif shot["intent"] == "leave" and "contact" not in shot and not shot["wide"]:   # judge's two: b3ball.js
                of[key] = {i: look({**shot, "q": step_q(i)}) for i in LEAVE_STEPS}
            else:
                of[key] = look({**shot, "q": 0.0})
        same = {k: v for k, v in recs[0].items() if all(r[k] == v for r in recs)}
        result = {"base": same, "balls": [{k: v for k, v in r.items() if k not in same} for r in recs], "of": of}
        if field := boundaries.oval(self.m.venue):
            result["rope"] = field.dims
        return result

    def danger_end(self, o):
        """Who is run out: the batter at the danger end after any runs completed (Scorebook.wicket, before they cross)."""
        a, b = (self.non_striker, self.striker) if o.ran % 2 == 1 else (self.striker, self.non_striker)
        return b if o.non_striker_out else a

    def bowl_over(self, over: int, bowler: Player, ph: str, base: dict):
        f = self.fig(bowler)
        start_runs, start_wkts, conceded0 = self.runs, self.wkts, f.runs
        balls_in_over = 0
        seq = []
        self.over_from = start_runs            # for the live score's runs off this over
        self.over_cells = []
        while balls_in_over < 6 and not self.done:
            if self.m.control:
                self.m.ball_turn(self, bowler, ph, seq, base)
            sit = self.ball_sit(bowler)
            shot = self.m.shots.pop(self.bat.name, None) if self.m.shots else None   # a shot the person played
            bowled = self.m.balls.pop(self.bowl.name, None) if self.m.balls else None  # a ball the person bowled
            o = self.roll(self.m.rng, base, bowler, ph, sit, shot, bowled)
            if self.m.control and not self.super_over:
                o = drs.resolve(self.m, self.m, self, shot, bowled, o)
                o = fielding.field(self.m, self.m, self, bowler, ph, base, o)
            wp0 = self.m.wp_batting(self)
            striker = self.striker.p
            if o.legal:                       # counted first so events carry the ball they happened on
                balls_in_over += 1
                self.legal += 1
                ib, iw = self.striker.p.bat[ph], bowler.bowl[ph]
                f.exp_runs += base["runs"] * ib["runs"] * iw["runs"] + base["wide"] + base["noball"]
                f.exp_wkts += base["wkt"] * ib["wkt"] * iw["wkt"]
            if self.m.control:
                pre = (self.striker, self.non_striker, self.free_hit, self.legal - (1 if o.legal else 0), shot,
                       bowled)
                self._unlogged = (o, bowler, ph, seq, pre)
            self.apply(o, bowler, f, seq)
            self.flush_log()
            fielding.tell(self)
            self.free_hit = (o.extra == "nb") or (self.free_hit and o.extra == "w")
            if self.chase_won() or self.wkts >= self.max_wkts:
                self.done = True
            if not self.super_over:
                d = self.m.wp_batting(self) - wp0
                if o.faced:
                    self.m.credit(self.bat, striker, d)
                self.m.credit(self.bowl, bowler, -d)
        if balls_in_over == 6 and f.runs == conceded0:
            f.maidens += 1
        runs = self.runs - start_runs
        wp_bat = self.m.wp_batting(self) if not self.super_over else None
        self.overs.append({"over": over + 1, "bowler": bowler.name, "runs": runs, "wkts": self.wkts - start_wkts,
                           "total": self.runs, "wickets": self.wkts, "balls": seq,
                           "win_prob": round(wp_bat, 3) if wp_bat is not None else None})
        big = 20 if self.m.fmt == "t20" else 18
        if runs >= big:
            self.event(f"{runs} runs off the over from {bowler.name} ({' '.join(seq)})", "big_over")

    def flush_log(self) -> None:
        """Log the ball just bowled, once: after it is applied, or earlier, from wicket(), when the next batter is
        about to be asked for (by then the dismissal and the score are final, so the record is the same)."""
        u = getattr(self, "_unlogged", None)
        if u:
            self._unlogged = None
            o, bowler, ph, seq, pre = u
            self.log_ball(o, bowler, ph, seq[-1], *pre)

    def log_ball(self, o, bowler: Player, ph: str, sym: str, st, ns, free_hit: bool, legal_before: int,
                 shot: dict | None = None, bowled: dict | None = None) -> None:
        """One delivery for the highlights (presentation only: no random numbers are drawn here, so a match plays
        the same with or without a person watching). Where the ball went, the field and the length are drawn by
        the browser (webui/highlight.js) from these facts; Cricsheet has none of them. `shot`: the shot the person
        played (webui/bat3d.js), whose intent set the bars for this ball; `bowled`: the ball the person bowled."""
        out = (st if st.out else ns if ns.out else None) if o.wicket else None   # both were in before the ball
        self.ball_log.append(self.ball_record(o, bowler, ph, sym, st, ns, free_hit, legal_before, shot, bowled, out,
                                              (out.how or {}) if out else {}, self.score_str()))

    def ball_record(self, o, bowler: Player, ph: str, sym: str, st, ns, free_hit: bool, legal_before: int,
                    shot: dict | None, bowled: dict | None, out, how: dict, score: str) -> dict:
        role = None
        if how.get("fielder_id"):
            role = ("keeper" if how["fielder_id"] == (self.bowl.keeper.id if self.bowl.keeper else None)
                    else "bowler" if how["fielder_id"] == bowler.id else "fielder")
        return {
            "n": len(self.ball_log), "innings": self.number, "over": legal_before // 6 + 1,
            "ball": legal_before % 6 + 1, "sym": sym, "phase": ph,
            "batter": st.p.name, "batter_id": st.p.id, "hand": st.p.bat_hand or "right",
            "non_striker": ns.p.name, "bowler": bowler.name, "bowl_type": bowler.bowl_type or "pace",
            "bowl_kind": (bowler.bowl_kind or "").replace("_", " "),
            "plan": self.m.bars_of(self.bowl, bowler, self),
            "bars": SHOT_BARS[shot["intent"]] if shot else self.m.bars_of(self.bat, st.p, self), "shot": shot,
            "bowled": bowled,
            **({"direction": o.direction} if o.direction is not None else {}),
            "runs": o.bat_runs, "extra": o.extra, "extra_runs": o.extra_runs, "ran": o.ran,
            "byes": o.byes, "bye_kind": o.bye_kind,
            "wicket": o.wicket or None, "out": out.p.name if out else None,
            "out_end": ("striker" if out is st else "non_striker") if out else None,
            "fielder": how.get("fielder"), "fielder_role": role, "how": how.get("text"),
            "free_hit": free_hit, "score": score, "batting": self.bat.name}

    def next_batter(self, out: BatInns) -> BatInns | None:
        all_out = self.wkts >= self.max_wkts or self.next_in >= len(self.cards)
        if all_out:
            self.done = True
        if all_out or self.legal >= self.max_overs * 6 or self.chase_won():
            # the innings is over (all out, or the wicket fell off its last ball): nobody else comes in, and the
            # partnership just recorded was its last (close_partnership has nothing to add)
            self.new_partnership()
            return None
        if self.m.impact_player and not self.super_over and not self.m.manual(self.bat, "impact"):
            self.m.impact_mid_innings(self)
        j = self.pick_next()
        if self.m.skill and not self.super_over:
            j = self.m.loose_batter(self, j)
        if self.m.control and not self.super_over:
            self.flush_log()               # the wicket ball goes with the next-batter question
            j = self.m.batter_turn(self, j)
        return self.bring_in(j, out)

    def pick_next(self) -> int:
        """Index of the next batter (design T1-7). Default: next in the order. Late in the innings with wickets
        in hand, promote the best death hitter among the next three; otherwise, when the next two are
        interchangeable (usual slots within 0.4), prefer a left/right pair with the batter at the
        crease. Off when the order was given explicitly (e.g. replays of real matches)."""
        i = self.next_in
        if self.bat.fixed_order or self.super_over or i >= len(self.cards) - 1:
            return i
        balls_left = self.max_overs * 6 - self.legal
        late = balls_left <= (30 if self.m.fmt == "t20" else 72)
        nxt = self.cards[i:i + 3]
        if late and self.wkts <= 6:
            def hit(c):
                d = c.p.bat["death"]
                return d["runs"] * (1 + 2 * d["six"])
            best = max(range(len(nxt)), key=lambda j: hit(nxt[j]) - 0.02 * j)
            return i + best
        stay = self.non_striker if self.striker.out else self.striker
        a, b = self.cards[i], self.cards[i + 1]
        pa, pb = captain.slot_position(a.p), captain.slot_position(b.p)
        if abs(pa - pb) <= 0.4 and stay.p.bat_hand and a.p.bat_hand == stay.p.bat_hand \
                and b.p.bat_hand and b.p.bat_hand != stay.p.bat_hand:
            return i + 1
        return i

    # ------------------------------------------------------------------ output
    def state_dict(self) -> dict:
        return {"target": self.target, "max_overs": self.max_overs, "rain_stopped": self.rain_stopped}


class Ahead:
    """The numbers a random stream will give next, read from a copy as often as asked (n = 0 starts again)."""

    def __init__(self, rng: random.Random):
        self.state, self.copy = rng.getstate(), random.Random()
        self.copy.setstate(self.state)
        self.drawn: list[float] = []
        self.n = 0

    def random(self) -> float:
        if self.n == len(self.drawn):
            self.drawn.append(self.copy.random())
        self.n += 1
        return self.drawn[self.n - 1]

    def choice(self, seq):
        r = random.Random()                  # a choice draws its bits its own way: from the stream itself, there
        r.setstate(self.state)
        for _ in range(self.n):
            r.random()
        return r.choice(seq)


LEAVE_STEPS = (0, 24)            # a leave's quality (webui/b3ball.js: judge): -1 if it would hit the stumps, else 0.2


def ready_key(shot: dict) -> str:
    """The parts of a shot that change what the engine makes of it, apart from its timing (webui/captain.js: b3Known
    builds the same). A wide is a wide whatever he did."""
    if shot.get("wide"):
        return "wide"
    c, feet = shot.get("contact") or "", shot.get("feet") or ""
    if c in ("middle", "edge"):               # off the bat his feet say only whether he made room (FEET_KIND)
        feet = "leg" if feet == "leg" else ""
    elif c != "miss":
        feet = ""
    return "|".join([shot["intent"], c, feet, "0" if shot.get("lbw") is False else ""])


def ready_shots() -> list[dict]:
    """Every shot the 3D view can send (webui/bat3d.js: played), but for its timing."""
    out = [{"intent": "leave", "wide": True}]
    out += [{"intent": "leave", "wide": False, **x} for x in ({}, {"lbw": False}, {"contact": "pad_out"})]
    for intent in ("block", "ground", "loft"):
        s = {"intent": intent, "wide": False}
        out += [{**s, "contact": c, "feet": f} for c in ("middle", "edge") for f in ("in", "leg")]
        out += [{**s, "contact": "miss", "feet": f, **x} for f in FEET for x in ({}, {"lbw": False})]
        out.append({**s, "contact": "pad_out"})
    return out


class Match:
    def __init__(self, fmt: str, team_a: dict, team_b: dict, comp: str | None = None, year: int = 2025,
                 venue: str | None = None, seed: int | None = None, toss: str | None = None,
                 decision: str | None = None, overs: int | None = None, use_situation: bool = True,
                 use_plan: bool = True, use_venue: bool = True, pitch: dict | None = None,
                 use_matchups: bool = True, use_pitch: bool = True, impact_player: bool | None = None,
                 rain_on: bool = False, use_spin: bool = True, use_reactive: bool = True,
                 control: dict | None = None, skill: dict | None = None, use_depth: bool = True):
        if fmt not in FORMATS:
            raise ValueError(f"format must be one of {sorted(FORMATS)}")
        if FORMATS[fmt]["overs"] is None:
            raise ValueError(f"{fmt!r} has no over limit: play it with simulate_match, not Match")
        self.fmt, self.year, self.venue = fmt, year, venue
        self.comp = comp or FORMATS[fmt]["intl"]
        self.seed = seed if seed is not None else random.randrange(1 << 30)
        self.rng = random.Random(self.seed)
        self.base = baseline(fmt, self.comp, year)
        # conditions: venue factor x the day's pitch (design T2-3/T2-4); `pitch` may fix {"runs", "wkt"}
        self.venue_info = conditions.venue_factor(fmt, venue) if use_venue else {"runs": 1.0, "wkt": 1.0,
                                                                                  "known": False, "name": venue}
        self.pitch = pitch or (conditions.draw_pitch(fmt, self.rng, self.comp) if use_pitch
                               else {"runs": 1.0, "wkt": 1.0})
        cr = self.venue_info["runs"] * self.pitch["runs"]
        cw = self.venue_info["wkt"] * self.pitch["wkt"]
        self.base = conditions.apply(self.base, cr, cw)
        # pace v spin: the ground's and the day's edge for spinners over seamers (engine/fit/fit_spin.py)
        self.use_reactive = use_reactive
        self.spin = conditions.spin_edge(fmt, venue, self.seed) if use_spin else {"runs": 0.0, "wkt": 0.0}
        if use_spin and "kind" in self.pitch:
            self.spin = self.pitch["spin"]
        self.base_type = conditions.by_type(self.base, self.spin, fmt)
        self.conditions = {"venue": venue, "venue_known": self.venue_info["known"],
                           "venue_runs": round(self.venue_info["runs"], 3), "venue_wkt": round(self.venue_info["wkt"], 3),
                           "pitch_runs": round(self.pitch["runs"], 3), "pitch_wkt": round(self.pitch["wkt"], 3),
                           "report": conditions.pitch_report(cr, cw)
                           + (f"; {sr}" if (sr := conditions.spin_report(self.spin)) else ""),
                           "spin_edge": {k: round(v, 3) for k, v in self.spin.items()}}
        if "kind" in self.pitch:
            self.conditions.update(pitch_kind=self.pitch["kind"], report=self.pitch["report"])
        self.model = BallModel(basics(fmt))
        self.sit = Situation(fmt, self.comp, year)
        self.use_situation = use_situation
        self.use_plan = use_plan
        self.use_matchups = use_matchups
        self.use_depth = use_depth and depth_table(fmt) is not None   # batting still to come (fit_depth.py)
        # XI selection from squads: its own random stream (so it doesn't shift the ball-by-ball stream), the venue,
        # and the scoring level of ground x day's pitch that the captain can see
        sel_rng = random.Random(zlib.crc32(f"xi|{self.seed}".encode()))
        ctx = {"rng": sel_rng, "venue": venue, "runs_factor": cr, "base": baseline(fmt, self.comp, year)}
        self.teams = [make_team(team_a, fmt, ctx), make_team(team_b, fmt, ctx)]
        self.overs = overs or FORMATS[fmt]["overs"]
        # rain (engine/rain.py): a real match's interruption pattern for the host country, own random stream
        self.rain_profile = rain.sample(fmt, venue, self.comp, self.seed) if rain_on and not overs else None
        self.dls = rain.DLS(self.sit, fmt)
        self.rain_log: list[str] = []
        self.shower_at = None  # legal deliveries played when the latest rain arrived
        self.no_result = False
        if self.rain_profile and "start" in self.rain_profile:
            self.overs = max(rain.MIN_OVERS[fmt], round(self.rain_profile["start"] * FORMATS[fmt]["overs"]))
            self.rain_log.append(f"Rain before the start: {self.overs} overs a side.")
            self.shower_at = 0
        # IPL Impact Player rule (2023 onwards): one substitute per side, used at the break, a wicket or the end of an over
        self.impact_player = impact_player if impact_player is not None else (self.comp == "ipl" and year >= 2023)
        self.impact_at = {}  # first delivery after a substitution, by side
        self.toss_spec, self.decision_spec = toss, decision
        # manual captaincy (engine/control.py): team name -> controller, for the sides a person captains
        self.control = {t.name: control[t.name] for t in self.teams if control and t.name in control}
        self.key = f"{self.seed}|{self.teams[0].name}|{self.teams[1].name}"
        self.captain_log = {t.name: [] for t in self.teams        # the person's calls, valued
                            if t.name in self.control and self.control[t.name].captains}
        # aggression dials (docs/match_play_design.md): team -> player id -> bars, for the person's side only;
        # everyone else plays at NORMAL_BARS (the engine as calibrated). pace: how far to play before the next
        # ball-by-ball pause ({"until": "over" | "wicket" | "innings" | "key", ...})
        self.bars = {t.name: {} for t in self.teams if t.name in self.control}
        self.pace: dict = {}
        self.shots: dict = {}     # team -> the shot its person played at the coming ball (one ball only)
        self.balls: dict = {}     # team -> the ball its person bowled (one ball only)
        self.seen: dict = {}      # team -> (innings, balls of its ball_log already shown to the person)
        # weaker computer captains (engine/judge.py): team name -> (chance of a loose call, temperature in runs);
        # their own random stream, so expert sides play exactly as before
        self.skill = {t.name: judge.LEVELS[skill.get(t.name)] for t in self.teams
                      if skill and skill.get(t.name) in judge.LEVELS and skill.get(t.name) != "expert"}
        self.loose_rng = random.Random(zlib.crc32(f"loose|{self.seed}".encode()))
        self.innings: list[Innings] = []
        self.super_overs: list[Innings] = []
        self.wpa: dict[tuple, float] = {}      # (player id, team) -> win probability added

    def reactive(self, inn: "Innings") -> dict | None:
        """State for reactive bowling changes in this innings (own random stream), or None if off."""
        if not self.use_reactive:
            return None
        coef = captain.reactive_coef(self.fmt)
        if not coef:
            return None
        return {"coef": coef, "rng": random.Random(zlib.crc32(f"react|{self.seed}|{inn.number}".encode())),
                "off": {}, "on": {}}

    def base_of(self, p: Player) -> dict:
        """Phase baselines for this bowler's deliveries (spin or pace on today's pitch)."""
        return self.base_type.get(p.bowl_type or "", self.base)

    def wp_first(self, inn: "Innings") -> float:
        """Win probability of the side batting first, at the current state of `inn` (design T1-8).
        It is asked for before and after every ball; the state after one ball is the state before the next, so
        the last answer is kept with the state it was worked out for (everything the answer depends on)."""
        key = (inn.legal, inn.wkts, inn.runs, inn.max_overs, inn.target, inn.done)
        if inn._wp[0] != key:
            inn._wp = (key, self._wp_first(inn))
        return inn._wp[1]

    def _wp_first(self, inn: "Innings") -> float:
        n, off = inn.max_overs * 6, inn.offset()
        if inn.number == 1:
            if inn.done or inn.wkts >= 10 or inn.legal >= n:
                return self.sit.win_prob_first(n + off, 9, inn.runs, inn.par_k(), off)
            return self.sit.win_prob_first(inn.legal + off, inn.wkts, inn.runs, inn.par_k(), off)
        need = inn.target - inn.runs
        if need <= 0:
            return 0.0
        if inn.wkts >= 10 or inn.legal >= n:
            return 0.5 if need == 1 else 1.0
        return 1.0 - self.sit.win_prob_chase(inn.legal + off, inn.wkts, need, inn.par_k())

    def credit(self, team: Team, p: Player, d: float) -> None:
        self.wpa[p.id, team.name] = self.wpa.get((p.id, team.name), 0.0) + d

    def wp_batting(self, inn: "Innings") -> float:
        if inn.super_over:
            return 0.5
        w = self.wp_first(inn)
        return w if inn.number == 1 else 1.0 - w

    def _slot_balls(self) -> list[float]:
        from .selection import model
        return (model(self.fmt) or {}).get("balls_by_slot") or [20.0] * 11

    def _apply_impact(self, team: Team, out: Player, inn: Player, need: str, when: str, gain: float,
                      inn_: "Innings | None" = None) -> None:
        team.players = [inn if p is out else p for p in team.players]
        team.bench = [out if p is inn else p for p in team.bench]
        team.impact = {"in": inn.name, "in_id": inn.id, "out": out.name, "out_id": out.id, "for": need,
                       "when": when, "gain": round(gain, 1)}
        if inn_ is not None:
            team.impact.update(innings=inn_.number, score=f"{inn_.runs}/{inn_.wkts}")
        self.impact_at[team.name] = (inn_.number, inn_.legal) if inn_ is not None else (2, 0)

    def impact_swap(self, team: Team, need: str) -> None:
        """Impact Player at the innings break (engine/impact.py): the biggest team-value gain in the discipline
        still to come (`need`: "bowl" for the side that batted, "bat" for the chasing side)."""
        if self.loose(team):
            return
        from . import impact
        if team.impact or not team.bench:
            return
        best = impact.best_break_swap(team, need, self.fmt, self.base, self._slot_balls())
        if not best:
            return
        gain, out, inn = best
        self._apply_impact(team, out, inn, need, "innings break", gain)
        if need == "bat" and not team.fixed_order:
            team.order = self.join_order(team, out, inn) if team.own_order else captain.batting_order(team.players)
        else:
            team.order = [inn if p is out else p for p in team.order]

    def join_order(self, team: Team, out: Player, inn: Player) -> list[Player]:
        """A person's batting order with the Impact Player in it: ahead of the first weaker batter after the openers (in
        an opener's place if that is who goes out). Everybody else stays in the order the person chose."""
        from .impact import _vals
        bat = _vals(team, self.fmt, self.base).bat
        at = next(k for k, p in enumerate(team.order) if p is out)
        rest = [p for p in team.order if p is not out]
        if at >= 2:
            at = next((k for k, p in enumerate(rest) if k >= 2 and bat(p) < bat(inn)), len(rest))
        return rest[:at] + [inn] + rest[at:]

    def impact_mid_innings(self, inn_: "Innings") -> None:
        """Batting side, at the fall of a wicket: bring in a batter now if the runs he adds beat what waiting is
        worth (first innings: the bowler the side could bring in at the break) - engine/impact.py rule 2."""
        if self.loose(inn_.bat):
            return
        team = inn_.bat
        if team.impact or not team.bench:
            return
        pick = self.batting_pick(inn_)
        if not pick:
            return
        gain, out, new, i, need = pick
        self._apply_impact(team, out, new, need, f"after {inn_.ball_str()} overs", gain, inn_)
        team.order = [new if p is out else p for p in team.order]
        self.swap_card(inn_, out, new, i)

    def batting_pick(self, inn: "Innings"):
        """The computer's Impact Player call for the side batting (engine/impact.py rule 2), or None."""
        from . import impact
        brk = None
        if inn.number == 1:
            b = impact.best_break_swap(inn.bat, "bowl", self.fmt, self.base, self._slot_balls())
            brk = b[0] if b else 0.0
        return impact.batting_swap(inn.bat, inn.cards, inn.next_in, inn.wkts, inn.legal + inn.offset(), self.fmt,
                                   self.base, brk)

    def bowling_pick(self, inn: "Innings", quota_left: dict):
        """The computer's Impact Player call for the side bowling first (engine/impact.py rule 3), or None."""
        from . import impact
        brk = impact.best_break_swap(inn.bowl, "bat", self.fmt, self.base, self._slot_balls())
        return impact.bowling_swap(inn.bowl, quota_left, inn.max_overs - inn.legal // 6, self.fmt, self.base,
                                   self._slot_balls(), brk[0] if brk else 0.0)

    @staticmethod
    def swap_card(inn: "Innings", out: Player, new: Player, index: int) -> None:
        """The substitute into the batting order, `index` places after the next batter in."""
        inn.cards = [c for k, c in enumerate(inn.cards) if k < inn.next_in or c.p is not out]
        inn.cards.insert(inn.next_in + index, BatInns(new, 0))
        inn.cards_changed()
        for k, c in enumerate(inn.cards):
            c.pos = k + 1

    def impact_mid_bowling(self, inn_: "Innings", quota_left: dict) -> bool:
        """Bowling first, at the end of an over: bring in a bowler now if the better remaining overs beat the
        batter the side could bring in for the chase (engine/impact.py rule 3)."""
        if self.loose(inn_.bowl):
            return False
        team = inn_.bowl
        if team.impact or not team.bench:
            return False
        pick = self.bowling_pick(inn_, quota_left)
        if not pick:
            return False
        gain, out, new, need = pick
        self._apply_impact(team, out, new, need, f"after {inn_.ball_str()} overs", gain, inn_)
        team.order = [new if p is out else p for p in team.order]
        quota_left[new] = rain.quota(inn_.max_overs)
        quota_left.pop(out, None)
        return True

    # ---------------------------------------------------------------- weaker captains and the report (judge.py)
    def loose(self, team: Team):
        """(chance, temperature) when this computer side makes a loose call now, else None."""
        s = self.skill.get(team.name)
        return s if s and self.loose_rng.random() < s[0] else None

    def valid_bowlers(self, team: Team, quota_left: dict, left: int, last: Player | None) -> list:
        """Who may bowl the next over: overs left in his quota, not the last over's bowler, and the rest of the
        innings still possible without consecutive overs (the keeper only if no one else can)."""
        out = []
        for p in team.players:
            if p is last or quota_left.get(p, 0) <= 0:
                continue
            q = dict(quota_left)
            q[p] -= 1
            if captain.feasible(q, left - 1, p):
                out.append(p)
        return [p for p in out if p is not team.keeper] or out

    def loose_bowler(self, inn: "Innings", over: int, bowler: Player, last: Player | None, quota_left: dict):
        s = self.loose(inn.bowl)
        if not s:
            return bowler
        opts = self.valid_bowlers(inn.bowl, quota_left, inn.max_overs - over, last)
        if len(opts) < 2:
            return bowler
        return judge.pick(judge.bowler_values(self, inn, over, opts, quota_left), s[1], self.loose_rng) or bowler

    def loose_batter(self, inn: "Innings", j: int) -> int:
        s = self.loose(inn.bat)
        cands = [c.p for c in inn.cards[inn.next_in:inn.next_in + 4]]
        if not s or len(cands) < 2:
            return j
        p = judge.pick(judge.batter_values(self, inn, cands), s[1], self.loose_rng)
        return next(k for k in range(inn.next_in, len(inn.cards)) if inn.cards[k].p is p)

    def loose_xi(self, team: Team) -> None:
        """A loose captain may leave out a better player: one swap with the bench, likelier the less it costs."""
        s = self.loose(team)
        bench = [p for p in (team.squad or []) if p not in team.players and p not in team.bench] + list(team.bench)
        if not s or not bench:
            return
        now = judge.xi_value(self, team.order, team.keeper)
        opts = {}
        for out in team.players:
            if out is team.keeper:
                continue
            for new in bench:
                if team.max_overseas is not None and new.overseas and not out.overseas \
                        and sum(p.overseas for p in team.players) >= team.max_overseas:
                    continue
                xi = [new if p is out else p for p in team.players]
                opts[(out, new)] = judge.xi_value(self, captain.batting_order(xi), team.keeper) - now
        if not opts:
            return
        out, new = judge.pick(opts, s[1], self.loose_rng)
        team.players = [new if p is out else p for p in team.players]
        team.order = captain.batting_order(team.players)
        if new in team.bench:
            team.bench = [out if p is new else p for p in team.bench]
        if team.captain is out:
            team.captain = max(team.players, key=lambda p: p.bat_balls + p.bowl_balls)

    def log(self, team: Team, kind: str, when: str, you, computer, delta: float | None = None) -> None:
        """One of the person's calls for the captaincy report (delta = runs gained against the computer's call)."""
        if team.name not in self.captain_log:
            return
        name = lambda x: x.name if isinstance(x, Player) else x
        self.captain_log[team.name].append({"kind": kind, "when": when, "you": name(you), "computer": name(computer),
                                            "changed": name(you) != name(computer),
                                            "delta": None if delta is None else round(delta, 2)})

    def manual(self, team: Team, kind: str, inn: "Innings | None" = None) -> bool:
        ctl = self.control.get(team.name)
        return bool(ctl and ctl.manual(kind, self.key, inn.number if inn else None))

    def ask(self, team: Team, kind: str, payload: dict, inn: "Innings | None" = None, skip_inn: bool = True):
        """The person's answer for `team` (None = the computer's choice, also when the decision isn't theirs)."""
        return self.ask_all([(team, kind, payload, inn)], skip_inn)[0]

    def ask_all(self, items: list, skip_inn: bool = True) -> list:
        """Questions for several sides at the same moment, [(team, kind, payload, inn)]: all are posted before any
        answer is awaited, so two people answer at once (docs/multiplayer_design.md). Answers in the same order."""
        posted = []
        for team, kind, payload, inn in items:
            if not self.manual(team, kind, inn if skip_inn else None):
                posted.append(None)
                continue
            q = {"kind": kind, "team": team.name, "match_key": self.key,
                 "innings": inn.number if inn and skip_inn else None,
                 "state": self.live(inn) if inn else self.pre_state(team), **payload}
            if kind != "ball" and inn and self.manual(team, "ball", inn):
                q["since"] = self.since(team, inn)     # the balls before this pause, so the field shows them first
            self.control[team.name].post(q)
            posted.append(team)
        answers = [self.control[t.name].wait() if t else None for t in posted]
        for ans in answers:              # what the person was shown of the balls before (presentation only)
            if isinstance(ans, dict) and ans.get("seen"):
                take_seen(self.innings_so_far() + list(getattr(self, "super_overs", None) or []), ans["seen"])
        return answers

    def since(self, team: Team, inn: "Innings") -> list:
        """The balls `team`'s captain hasn't been shown yet (at most 18), for the field replay: those of `inn` since
        the last question, led by the end of the previous innings when it finished after that question.
        Presentation only."""
        ctl = self.control.get(team.name)
        if ctl is None or ctl.captains:
            return unseen_balls(self.seen, team.name, inn, self.innings_so_far(), 18)
        return ctl.shown(unseen_balls(self.seen, team.name, inn, self.innings_so_far(), 400))

    def bars_of(self, team: Team, p: Player, inn: "Innings | None" = None) -> int:
        """A player's aggression bars; NORMAL_BARS when ball by ball is the computer's (left to it, or skipped)."""
        mine = self.bars.get(team.name)
        if not mine or not self.manual(team, "ball", inn):
            return NORMAL_BARS
        return mine.get(p.id, NORMAL_BARS)

    def ball_turn(self, inn: "Innings", bowler: Player, ph: str, seq: list, base: dict | None = None) -> None:
        """Ball by ball (kind "ball"): before a delivery, the person's side sets its aggression dials - the two
        batters' bars when batting, the bowler's plan bars when fielding - and says how far to play before the
        next pause (the next ball, the end of the over, the next wicket, the end of the innings). When both sides
        are people, both questions are open at once and neither sees the other's bars until the ball is bowled."""
        items = []
        sit = self.sit
        for team in (inn.bat, inn.bowl):
            ctl = self.control.get(team.name)
            if ctl is None or not ctl.his_ball(self, inn, bowler) or not self.manual(team, "ball", inn):
                continue
            pc = self.pace.get(team.name)
            if pc and pc["inn"] == inn.number and (
                    pc["until"] == "innings"
                    or (pc["until"] == "over" and pc["over"] == inn.legal // 6)
                    or (pc["until"] == "wicket" and inn.wkts == pc["wkts"])
                    or (pc["until"] in ("key", "big") and not ctl.key_moment(self, inn, pc["until"] == "big"))):
                continue
            batting = team is inn.bat
            mine = self.bars[team.name]

            def bat(c, batting=batting, mine=mine):
                return {"id": c.p.id, "name": c.p.name, "runs": c.runs, "balls": c.balls, "fours": c.fours,
                        "sixes": c.sixes, "settled": round(sit.settled(c.balls), 2),
                        "bars": mine.get(c.p.id, NORMAL_BARS) if batting else None,
                        "sr": round(100 * self.base[ph]["runs"] * c.p.bat[ph]["runs"], 1), "hand": c.p.bat_hand or "right",
                        "look": look(c.p)}
            f = inn.fig(bowler)
            proj = None
            if inn.target is None and not inn.super_over:
                proj = round(inn.runs + sit.par_runs(inn.legal + inn.offset(), inn.wkts) * inn.par_k())
            # his own shots, against the computer: every shot's ball ready beforehand (never sent to one of two people)
            ready = ({"ready": inn.ready_balls(bowler, ph, base)} if batting and base
                     and self.control[team.name].ready_balls and inn.bowl.name not in self.control else {})
            items.append((team, "ball", {
                **ready, "reviews": drs.remaining(inn, team) if not inn.super_over and len(self.control)==1 else 0,
                "since": self.since(team, inn), "delivery_n": len(inn.ball_log),
                "side": "bat" if batting else "bowl", "phase": ph, "over": inn.legal // 6 + 1,
                "ball": inn.legal % 6 + 1,
                "this_over": list(seq), "free_hit": inn.free_hit, "projected": proj,
                "striker": bat(inn.striker), "non_striker": bat(inn.non_striker),
                "bowler": {"id": bowler.id, "name": bowler.name, "kind": (bowler.bowl_kind or "").replace("_", " "),
                           "arm": bowler.bowl_arm,
                           "figures": f"{f.balls // 6}.{f.balls % 6}-{f.maidens}-{f.runs}-{f.wkts}",
                           "bars": None if batting else mine.get(bowler.id, NORMAL_BARS),
                           "econ": round(6 * (self.base_of(bowler)[ph]["runs"] * bowler.bowl[ph]["runs"]
                                              * (bowler.shown.get("bowl") or {}).get("runs", 1.0)), 2),
                           # the chance of a wide: the 3D view draws its ball wide (or not) at this rate and says
                           # which (shot "wide"), so the call matches where the ball went
                           "p_wide": round(self.model.p_wide(self.base_of(bowler)[ph], bowler), 4),
                           # for bowling him in 3D (docs/bowling_plan.md 4.2, 4.3): how far his ball strays, his
                           # chance of a no-ball, and his spell so far (overs in a row, for tiredness)
                           "control": self.control_of(bowler, ph), "spell": inn.spell(bowler),
                           "p_nb": round(self.base_of(bowler)[ph]["noball"] * bowler.noball, 4),
                           "type": bowler.bowl_type,
                           "look": look(bowler)},
                # the fielding side's other ten, for the 3D batting view (engine/look.py): the keeper and the
                # fielders as themselves, with their names and looks
                "field": [{"id": p.id, "name": p.name, "keeper": p is inn.bowl.keeper, "look": look(p)}
                          for p in inn.bowl.players if p is not bowler],
                **ctl.extra(self, inn, bowler), "default": None}, inn))
        for (team, _, _, _), ans in zip(items, self.ask_all(items)):
            mine = self.bars[team.name]
            ans = ans if isinstance(ans, dict) else {}
            for side in ("bat", "bowl"):
                for pid, v in (ans.get(side) or {}).items():
                    try:
                        mine[str(pid)] = min(9, max(1, int(v)))
                    except (TypeError, ValueError):
                        pass
            shot = shot_of(ans.get("shot")) if team is inn.bat else None
            drs.enable(shot, ans)
            if shot:
                self.shots[team.name] = shot
            ball = ball_of(ans.get("ball")) if team is inn.bowl else None
            drs.enable(ball, ans)
            if ball:
                self.balls[team.name] = ball
            u = ans.get("until")
            self.pace[team.name] = None if u not in ("over", "wicket", "innings", "key", "big") else {
                "until": u, "inn": inn.number, "over": inn.legal // 6, "wkts": inn.wkts}

    def control_of(self, bowler: Player, ph: str) -> float:
        """How far a bowler's ball strays from where it is aimed, against his kind's average (docs/bowling_plan.md
        4.2): from his wide rate and his economy as fitted (the indices against the average bowler), 0.75 for a
        metronome to 1.35 for a wayward one. A part-timer (an economy index well over 1) sprays it. The weights are
        judgement: the economy says more than the wides (a few overs' wides are noisy)."""
        w = max(getattr(bowler, "wide", 1.0) or 1.0, 0.2)
        r = max(bowler.bowl[ph]["runs"] if bowler.bowl and ph in bowler.bowl else 1.0, 0.2)
        return round(min(1.35, max(0.75, w ** 0.25 * r ** 1.5)), 3)

    def key_moment(self, inn: "Innings") -> bool:
        """A Key-moments match (pause "key"): is the coming ball one the person plays?
        The first over, the KEY_AFTER_WICKET balls after a wicket and the last KEY_LAST_OVERS overs of each innings
        (all of a super over); the rest plays on. Presentation pace only: the balls themselves are unchanged."""
        if inn.super_over:
            return True
        n = inn.legal
        if n < 6 * KEY_FIRST_OVERS or n >= 6 * (inn.max_overs - KEY_LAST_OVERS):
            return True
        return self.after_wicket(inn)

    @staticmethod
    def after_wicket(inn: "Innings") -> bool:
        """Has a wicket fallen in the last KEY_AFTER_WICKET balls?"""
        if not inn.fow:                           # "4.3": the legal balls bowled when the last wicket fell
            return False
        o, b = inn.fow[-1]["over"].split(".")
        return inn.legal - (6 * int(o) + int(b)) < KEY_AFTER_WICKET

    def key_skip(self, team: Team, inn: "Innings") -> bool:
        """Key moments: the person's side plays on through this ball (and its over's bowler question)."""
        pc = self.pace.get(team.name)
        return bool(pc and pc["until"] == "key" and pc["inn"] == inn.number and not self.key_moment(inn))

    def pre_state(self, team: Team) -> dict:
        a, b = self.teams
        c = self.conditions
        return {"match": f"{a.name} v {b.name}", "venue": self.venue, "pitch": c["report"],
                "format": self.fmt, "overs": self.overs, "rain": list(self.rain_log),
                "opponent": (b if team is a else a).name,
                # the numbers behind the pitch report, for the 3D view's pitch and outfield (webui/ballphys.js: ground)
                "ground": conditions.live_ground(c)}

    def live(self, inn: "Innings") -> dict:
        """The scorecard so far, for a person captaining: score, chase, batters, bowlers, recent overs, events."""
        st = self.pre_state(inn.bat)
        balls_left = inn.max_overs * 6 - inn.legal
        if self.impact_player and not inn.super_over:
            sides = [t for t in (inn.bat, inn.bowl) if self.impact_at.get(t.name) == (inn.number, inn.legal)]
            if sides:
                swaps = [f"{t.impact['in']} replaces {t.impact['out']}" for t in sides]
                st["interval"] = {"kind": "impact", "detail": " · ".join(swaps), "fielding": sides[0] is inn.bowl}
        if self.rain_profile and not inn.super_over:
            build = rain.approaching(self.rain_profile, self.fmt, inn.number, inn.legal,
                                     inn.max_overs, getattr(self, "_m2_final", inn.max_overs))
            if build:
                st["cloud_build"] = build
        st.update({
            "innings": inn.number, "batting": inn.bat.name, "bowling": inn.bowl.name, "runs": inn.runs,
            "pitch_balls": inn.legal + sum(i.legal for i in self.innings_so_far() if i is not inn),
            "shower_at": self.shower_at,
            "wkts": inn.wkts, "overs_done": inn.over_str(), "max_overs": inn.max_overs, "target": inn.target,
            "crr": round(6 * inn.runs / inn.legal, 2) if inn.legal else None,
            "need": inn.target - inn.runs if inn.target else None, "balls_left": balls_left,
            "rrr": round(6 * (inn.target - inn.runs) / balls_left, 2) if inn.target and balls_left > 0 else None,
            "win_prob": round(self.wp_batting(inn), 3) if not inn.super_over else None,
            "previous": [f"{i.bat.name} {i.score_str()} ({i.over_str()} ov)" for i in self.innings_so_far()
                         if i is not inn],
            "batters": [{"name": c.p.name, "runs": c.runs, "balls": c.balls, "fours": c.fours, "sixes": c.sixes,
                         "out": c.out, "how": (c.how or {}).get("text"), "batted": c.batted,
                         "on_strike": c is inn.striker and not c.out,
                         "at_crease": c in (inn.striker, inn.non_striker) and not c.out}
                        for c in inn.cards],
            "bowlers": [{"name": f.p.name, "kind": (f.p.bowl_kind or f.p.bowl_type or "").replace("_", " "), "overs": f"{f.balls // 6}.{f.balls % 6}", "maidens": f.maidens,
                         "runs": f.runs, "wkts": f.wkts,
                         # wickets with his last balls running (2: he is on a hat-trick)
                         "streak": inn.streak.get(f.p, 0)} for f in inn.figs.values()],
            "partnership": {"runs": inn.pship["runs"], "balls": inn.pship["balls"],
                            "split": [[inn.pship["a"].p.name, inn.pship["a_runs"]],
                                      [inn.pship["b"].p.name, inn.pship["b_runs"]]]},
            "super_over": bool(inn.super_over), "over_runs": inn.runs - getattr(inn, "over_from", inn.runs),
            "over_balls": over_balls(inn),
            "recent": [{"over": o["over"], "bowler": o["bowler"], "balls": o["balls"], "runs": o["runs"]}
                       for o in inn.overs[-4:]],
            "events": [e["over"] + " " + e["text"] for e in inn.events[-6:]],
        })
        return st

    def innings_so_far(self) -> list:
        return [i for i in (getattr(self, "_i1", None), getattr(self, "_i2", None)) if i is not None]

    def pinfo(self, p: Player, ph: str | None = None) -> dict:
        """What a captain sees about a player: role, career numbers, and expected rates in this phase today
        (p.shown: factors from what he is to what the teams believe, in a career with knowledge "realistic")."""
        r = p.ref or {}
        b, w = r.get("bat") or {}, r.get("bowl") or {}
        if p.keeper:
            role = "WK"
        elif (p.bowl_role or "").startswith("spec"):
            role = ("All-rounder" if p.bat_role in ("top", "middle") else
                    "Spin" if p.bowl_type == "spin" else "Pace")
        else:
            role = "Batter"
        d = {"id": p.id, "name": p.name, "role": role, "hand": p.bat_hand, "overseas": p.overseas,
             "kind": (p.bowl_kind or "").replace("_", " "), "slot": p.usual_slot,
             "bat_avg": b.get("avg"), "bat_sr": b.get("sr"),
             "bowl_econ": w.get("econ") if p.rated_bowl else None, "bowl_avg": w.get("avg") if p.rated_bowl else None,
             "bowl_sr": w.get("sr") if p.rated_bowl else None,
             "overs_per_match": round(p.bowl_overs_per_match, 1),
             **estimate_info(self.fmt, p)}
        if ph:
            bb, bw = self.base[ph], self.base_of(p)[ph]
            d["phase"] = ph
            sb, sw = (p.shown.get("bat") or {}).get("runs", 1.0), (p.shown.get("bowl") or {}).get("runs", 1.0)
            d["phase_sr"] = round(100 * bb["runs"] * p.bat[ph]["runs"] * sb, 1)
            d["phase_econ"] = round(6 * (bw["runs"] * p.bowl[ph]["runs"] * sw + bw["wide"] * p.wide
                                         + bw["noball"] * p.noball), 2)
        return d

    def xi_question(self, team: Team, batting_first: bool, toss: str) -> dict:
        """The XI question after the toss: the squad, the computer's XI, keeper and Impact substitutes."""
        from .impact import N_SUBS
        squad = team.squad or team.players + team.bench
        imp = bool(self.impact_player)
        default = {"xi": [p.id for p in team.order], "keeper": team.keeper.id,
                   "subs": [p.id for p in team.bench] if imp else []}
        return {"options": [self.pinfo(p) for p in squad], "default": default,
                "max_overseas": team.max_overseas, "n_subs": N_SUBS if imp else 0,
                "batting_first": batting_first, "toss": toss}

    def apply_xi(self, team: Team, ans) -> None:
        """The person's XI answer (None or invalid = the computer's XI)."""
        from .impact import N_SUBS
        squad = team.squad or team.players + team.bench
        imp = bool(self.impact_player)
        default = {"xi": [p.id for p in team.order], "keeper": team.keeper.id}
        if not isinstance(ans, dict):
            if self.manual(team, "xi"):
                self.log(team, "xi", "after the toss", "the computer's XI", "the computer's XI", 0.0)
            return
        by = {p.id: p for p in squad}
        xi = [by[i] for i in ans.get("xi") or [] if i in by]
        keeper = by.get(ans.get("keeper"))
        if len(set(xi)) != 11 or len(xi) != 11 or keeper not in xi:
            return
        if team.max_overseas is not None and sum(p.overseas for p in xi) > team.max_overseas:
            return
        before = judge.xi_value(self, team.order, team.keeper)
        same = [p.id for p in xi] == default["xi"] and keeper.id == default["keeper"]
        self.log(team, "xi", "after the toss", "your XI" if not same else "the computer's XI", "the computer's XI",
                 judge.xi_value(self, xi, keeper) - before)
        team.players, team.order, team.keeper = xi, list(xi), keeper
        team.own_order = not same
        if imp:
            subs = [by[i] for i in ans.get("subs") or [] if i in by and by[i] not in xi]
            team.bench = list(dict.fromkeys(subs))[:N_SUBS]
        else:
            team.bench = [p for p in squad if p not in xi]
        if team.captain not in xi:
            team.captain = max(xi, key=lambda p: p.bat_balls + p.bowl_balls)

    def impact_block(self, team: Team, inn: "Innings | None", sugg: dict | None, batting: bool) -> dict:
        """The Impact Player options for a decision screen: who can go out, who can come in, the computer's
        suggestion (None = it would wait)."""
        at_crease = {c.p for c in (inn.striker, inn.non_striker)} if inn is not None and batting else set()
        return {"outs": [self.pinfo(p) for p in team.players if p is not team.keeper and p not in at_crease],
                "ins": [self.pinfo(p) for p in team.bench], "max_overseas": team.max_overseas,
                "overseas_in_xi": sum(p.overseas for p in team.players), "suggestion": sugg}

    def manual_impact(self, team: Team, choice: dict | None, inn: "Innings | None", quota_left: dict | None = None,
                      when: str = "", index: int | None = None) -> bool:
        """Make the person's Impact Player substitution, if allowed. Batting: the new player takes the place of the
        one going out in the order still to come (or goes in next if that player has batted)."""
        from .impact import sub_allowed
        if not isinstance(choice, dict) or team.impact:
            return False
        out = next((p for p in team.players if p.id == choice.get("out")), None)
        new = next((p for p in team.bench if p.id == choice.get("in")), None)
        if out is None or new is None or out is team.keeper or not sub_allowed(team.players, team.max_overseas, new):
            return False
        batting = inn is not None and inn.bat is team
        if batting and any(c.p is out and not c.out for c in (inn.striker, inn.non_striker)):
            return False
        need = choice.get("for") or ("bat" if batting else "bowl")
        self._apply_impact(team, out, new, need, when or (f"after {inn.ball_str()} overs" if inn else "innings break"),
                           float(choice.get("gain") or 0.0), inn)
        team.order = [new if p is out else p for p in team.order]
        if batting:
            rem = [c.p for c in inn.cards[inn.next_in:]]
            if index is None:
                index = rem.index(out) if out in rem else 0
            self.swap_card(inn, out, new, index)
        if quota_left is not None:
            quota_left[new] = rain.quota(inn.max_overs) if inn else FORMATS[self.fmt]["quota"]
            quota_left.pop(out, None)
        return True

    def ask_break_impact(self, team: Team, need: str, i1: "Innings") -> None:
        """Innings break: the person's Impact Player call (the computer's suggestion is its own break swap)."""
        from . import impact
        if team.impact or not team.bench:
            return
        best = impact.best_break_swap(team, need, self.fmt, self.base, self._slot_balls())
        sugg = {"out": best[1].id, "in": best[2].id, "gain": round(best[0], 1), "for": need} if best else None
        ans = self.ask(team, "impact", {"default": sugg, "moment": "innings break", "for": need,
                                        "impact": self.impact_block(team, None, sugg, False)}, i1, skip_inn=False)
        if ans is None:
            self.impact_swap(team, need)          # the computer's choice
            self.log(team, "impact", "innings break", self._sub_text(sugg), self._sub_text(sugg))
        else:
            done = isinstance(ans, dict) and ans.get("in") and \
                self.manual_impact(team, {**ans, "for": need}, None, when="innings break")
            self.log(team, "impact", "innings break", self._sub_text(ans) if done else "wait", self._sub_text(sugg))

    def bowler_turn(self, inn: "Innings", over: int, default: Player, last: Player | None, quota_left: dict,
                    ph: str) -> tuple[Player, bool]:
        """Each over in the field: the person's bowler (and Impact Player substitution, if made). Returns
        (bowler, whether the substitution was made)."""
        team = inn.bowl
        if team.name not in self.control:
            return default, False
        left = inn.max_overs - over

        def valid():
            return self.valid_bowlers(team, quota_left, left, last)
        imp_ok = self.impact_player and not team.impact and team.bench and self.manual(team, "impact", inn)
        sugg = None
        if imp_ok and inn.number == 1:            # the computer's own rule 3 (bowling first)
            pick = self.bowling_pick(inn, quota_left)
            if pick:
                sugg = {"out": pick[1].id, "in": pick[2].id, "gain": round(pick[0], 1), "for": pick[3]}
        opts = valid()
        block = self.impact_block(team, inn, sugg, False) if imp_ok else None
        asked = self.manual(team, "bowler", inn) and (len(opts) > 1 or sugg) and not self.key_skip(team, inn)
        if asked:
            ans = self.ask(team, "bowler", {"options": [dict(self.pinfo(p, ph), quota_left=quota_left.get(p, 0))
                                                        for p in opts],
                                            "default": default.id, "over": over + 1, "impact": block}, inn)
            if ans is None:
                ans = {"bowler": default.id, "impact": sugg}
        elif sugg:                                 # bowler left to the computer: ask only when it would sub now
            a = self.ask(team, "impact", {"default": sugg, "moment": f"before over {over + 1}", "for": sugg["for"],
                                          "impact": block}, inn)
            ans = {"bowler": default.id, "impact": sugg if a is None else a}
        else:
            return default, False
        ans = ans if isinstance(ans, dict) else {}
        changed = self.manual_impact(team, ans.get("impact"), inn, quota_left)
        if changed:
            opts = valid()
        pick = next((p for p in opts if p.id == ans.get("bowler")), None)
        if pick is None:
            pick = default if default in opts else captain.choose_bowler(
                team.players, team.keeper, quota_left, left, last, ph, self.base[ph], self.fmt, self.rng,
                base_of=self.base_of)
        imp = ans.get("impact")
        if self.manual(team, "impact", inn) and (sugg or changed):
            self.log(team, "impact", f"over {over + 1}", self._sub_text(imp) if changed else "wait",
                     self._sub_text(sugg) if sugg else "wait")
        if asked:
            d = None
            if not changed and default in opts:
                d = 0.0 if pick is default else (lambda v: v[pick] - v[default])(
                    judge.bowler_values(self, inn, over, [pick, default], quota_left))
            self.log(team, "bowler", f"over {over + 1}", pick, default, d)
        return pick, changed

    def _sub_text(self, s: dict | None) -> str:
        if not isinstance(s, dict) or not s.get("in"):
            return "wait"
        by = {p.id: p.name for t in self.teams for p in (t.squad or t.players + t.bench)}
        return f"{by.get(s['in'], s['in'])} for {by.get(s.get('out'), s.get('out'))}"

    def batter_turn(self, inn: "Innings", j: int) -> int:
        """At the fall of a wicket: the person's next batter (and Impact Player substitution, if made). Returns
        the index in inn.cards of the batter going in."""
        team = inn.bat
        if team.name not in self.control:
            return j
        ph = phase_at(min(inn.legal // 6, inn.max_overs - 1), self.fmt, inn.max_overs)
        imp_ok = self.impact_player and not team.impact and team.bench and self.manual(team, "impact", inn)
        sugg = None
        if imp_ok:                                 # the computer's own rule 2
            pick = self.batting_pick(inn)
            if pick:
                sugg = {"out": pick[1].id, "in": pick[2].id, "gain": round(pick[0], 1), "for": pick[4],
                        "index": pick[3]}
        rem = inn.cards[inn.next_in:]
        block = self.impact_block(team, inn, sugg, True) if imp_ok else None
        default = inn.cards[j].p
        asked = self.manual(team, "batter", inn) and (len(rem) > 1 or sugg)
        if asked:
            ans = self.ask(team, "batter", {"options": [self.pinfo(c.p, ph) for c in rem], "default": default.id,
                                            "impact": block}, inn)
            if ans is None:
                ans = {"batter": None, "impact": sugg}
        elif sugg:
            a = self.ask(team, "impact", {"default": sugg, "moment": f"after the fall of wicket {inn.wkts}",
                                          "for": sugg["for"], "impact": block}, inn)
            ans = {"batter": None, "impact": sugg if a is None else a}
        else:
            return j
        ans = ans if isinstance(ans, dict) else {}
        imp = ans.get("impact")
        same = bool(sugg and isinstance(imp, dict) and imp.get("out") == sugg["out"] and imp.get("in") == sugg["in"])
        subbed = self.manual_impact(team, imp, inn, index=sugg["index"] if same else None)
        if subbed:
            j = inn.pick_next()
        k = next((i for i in range(inn.next_in, len(inn.cards)) if inn.cards[i].p.id == ans.get("batter")), None)
        k = k if k is not None else j
        when = f"wicket {inn.wkts} ({inn.ball_str()} ov)"
        if self.manual(team, "impact", inn) and (sugg or subbed):
            self.log(team, "impact", when, self._sub_text(imp) if subbed else "wait",
                     self._sub_text(sugg) if sugg else "wait")
        if asked:
            you = inn.cards[k].p
            d = None if subbed else 0.0 if you is default else (lambda v: v[you] - v[default])(
                judge.batter_values(self, inn, [you, default]))
            self.log(team, "batter", when, you, default, d)
        return k

    def play(self) -> dict:
        a, b = self.teams
        toss_winner = {"a": a, "b": b}.get(self.toss_spec) or (a if self.rng.random() < 0.5 else b)
        decision = self.decision_spec or captain.toss_decision(self.fmt, self.rng, self.venue)
        if not self.decision_spec and self.loose(toss_winner):
            decision = "bowl" if decision == "bat" else "bat"
        ans = self.ask(toss_winner, "toss", {"options": ["bat", "bowl"], "default": decision,
                                             "text": f"{toss_winner.name} won the toss."})
        if self.manual(toss_winner, "toss"):
            self.log(toss_winner, "toss", "toss", ans if ans in ("bat", "bowl") else decision, decision)
        if ans in ("bat", "bowl"):
            decision = ans
        first = toss_winner if decision == "bat" else (b if toss_winner is a else a)
        second = b if first is a else a
        toss_text = f"{toss_winner.name} won the toss and chose to {decision}."
        for t, bat_first in ((first, True), (second, False)):
            if self.impact_player:             # XI and substitutes are named after the toss
                from .impact import choose_xi
                choose_xi(t, bat_first, self.fmt, self.base, self._slot_balls())
            if t.name in self.skill:
                self.loose_xi(t)
        xi_q = [(t, "xi", self.xi_question(t, bf, toss_text), None)          # both sides at once
                for t, bf in ((first, True), (second, False)) if t.name in self.control]
        for (t, _, _, _), ans in zip(xi_q, self.ask_all(xi_q)):
            self.apply_xi(t, ans)
        i1 = self._i1 = Innings(self, first, second, 1, None, self.overs)
        i1.play()
        i1.close_partnership()
        self.innings_first_runs = i1.runs
        if self.impact_player:
            for t, need in ((first, "bowl"), (second, "bat")):
                # batted first: the best bowler for the defence; has bowled: the best batter for the chase
                if self.manual(t, "impact"):
                    self.ask_break_impact(t, need, i1)
                else:
                    self.impact_swap(t, need)
        p = self.rain_profile or {}
        if "stop1" in p:                       # washed out during the first innings or at the break
            self.no_result = True
            self.rain_log.append("Rain: no further play possible.")
            self.innings = [i1]
            result = {"type": "no_result", "winner": None, "text": "No result"}
        else:
            m2 = self.chase_overs(i1)
            i2 = self._i2 = Innings(self, second, first, 2, self.dls.target(i1.runs), m2)
            if i2.target != i1.runs + 1:
                self.rain_log.append(f"{second.name} need {i2.target} from {m2} overs (DLS).")
            i2.play()
            i2.close_partnership()
            self.innings = [i1, i2]
            result = self.result(i1, i2)
        if result["type"] == "tie" and not result.get("no_super_over"):
            result = self.play_super_overs(first, second, result)
        card = {
            "format": self.fmt, "competition": self.comp, "year": self.year, "venue": self.venue, "seed": self.seed,
            "overs": self.overs, "teams": [a.name, b.name],
            "xi": {t.name: [{"id": p.id, "name": p.name, "rated": p.rated_bat or p.rated_bowl} for p in t.order]
                   for t in self.teams},
            "impact_player": {t.name: t.impact for t in self.teams if t.impact},
            "rain": self.rain_log,
            "toss": {"winner": toss_winner.name, "decision": decision}, "conditions": self.conditions,
            "innings": [i.to_dict() for i in self.innings],
            "super_overs": [i.to_dict() for i in self.super_overs],
            "result": result,
            "events": [e for i in self.innings + self.super_overs for e in i.events],
        }
        put_impact(card, self.wpa)
        if self.captain_log:
            card["captaincy"] = self.captain_log
        # runs worth one whole win at the break (slope of the chase win model at an average target): converts win
        # probability added into runs for the player of the match
        s = round(self.sit.scale)
        card["runs_per_win"] = round(10 / max(self.sit.win_prob_chase(0, 0, s - 5)
                                              - self.sit.win_prob_chase(0, 0, s + 5), 1e-3), 1)
        card["player_of_match"] = player_of_match(card, self.fmt)
        tp = turning_point(card)
        if tp:
            card["turning_point"] = tp
            card["events"].append({"innings": tp["innings"], "over": str(tp["over"]), "score": tp["score"],
                                   "kind": "turning_point", "text": tp["text"]})
        pause = {"result": result["text"], "winner": result.get("winner"), "pom": card["player_of_match"],
                 "scores": [f"{i.bat.name} {i.score_str()} ({i.over_str()} ov)" for i in self.innings]}
        for c in self.control.values():        # the full scorecard, while the result waits
            c.last_card = card
        # both people see the result at once (two players), each says when to go on
        self.ask_all([(t, "result", {**pause, **self.control[t.name].result(card)}, self.innings[-1]) for t in self.teams if t.name in self.control])
        for t in self.teams:                   # with no such pause, the match's last ball is still shown (webui/run.js)
            if t.name in self.control:
                self.control[t.name].last_balls = self.since(t, self.innings[-1])
        return card

    def chase_overs(self, i1: Innings) -> int:
        """Overs for the chase and DLS resources after the first innings (engine/rain.py)."""
        d, p, sched = self.dls, self.rain_profile or {}, FORMATS[self.fmt]["overs"]
        m1 = i1.max_overs
        d.r1 = d.res(m1 * 6, 0) - (d.res(*self._cut1) if getattr(self, "_cut1", None) else 0.0)
        m2 = m1
        if "o2" in p:
            m2f = min(m1, max(rain.MIN_OVERS[self.fmt], round(p["o2"] * sched)))
            self._m2_final = m2f
            if "cut1" in p or int(p["u"] * m2f) == 0:
                m2 = m2f                       # reduced before the chase starts
                if m2 < m1:
                    self.rain_log.append(f"Rain at the break: the chase is reduced to {m2} overs.")
                    self.shower_at = i1.legal
        d.r2 = d.res(m2 * 6, 0)
        return m2

    def rain_check(self, inn: Innings, over: int):
        """At the start of an over: None, "stop" (no more play in this innings) or "reduce" (overs cut)."""
        p, d, sched = self.rain_profile, self.dls, FORMATS[self.fmt]["overs"]
        if inn.number == 1:
            k = p.get("stop1", p.get("cut1"))
            if k is not None and k < 1 and over == int(k * sched):
                self.shower_at = inn.legal
                if "cut1" in p:
                    self._cut1 = (inn.max_overs * 6 - inn.legal, inn.wkts)
                    inn.event(f"Rain: the innings ends at {inn.score_str()} after {inn.over_str()} overs.", "rain")
                else:
                    inn.event(f"Rain stops play at {inn.score_str()} after {inn.over_str()} overs.", "rain")
                return "stop"
            return None
        m2f = getattr(self, "_m2_final", inn.max_overs)
        if "o2" in p and inn.max_overs > m2f and over == max(1, int(p["u"] * m2f)):
            lost = d.res(inn.max_overs * 6 - inn.legal, inn.wkts) - d.res(m2f * 6 - inn.legal, inn.wkts)
            d.r2 -= lost
            inn.max_overs = m2f
            inn.target = d.target(self.innings_first_runs)
            msg = f"Rain: the chase is reduced to {m2f} overs; revised target {inn.target} (DLS)."
            self.shower_at = self._i1.legal + inn.legal
            inn.event(msg, "rain")
            self.rain_log.append(msg)
            if inn.chase_won():                # already past the revised target: the match is over
                inn.done = True
                return "stop"
            return "reduce"
        if "stop2" in p:
            k2 = max(int(p["stop2"] * m2f), max(1, int(p.get("u", 0) * m2f)) if "o2" in p else 0)
            if over == k2:
                inn.rain_stopped = True
                inn.event(f"Rain stops play at {inn.score_str()} after {inn.over_str()} overs.", "rain")
                self.rain_log.append(f"Rain stopped play in the chase at {inn.score_str()} ({inn.over_str()} ov).")
                return "stop"
        return None

    def result(self, i1: Innings, i2: Innings) -> dict:
        dls = i2.target != i1.runs + 1 or i2.rain_stopped or bool(self.dls.r2 is not None and self.dls.r2 != self.dls.r1)
        tag = " (DLS method)" if dls else ""
        if i2.runs >= i2.target:
            w = 10 - i2.wkts
            left = i2.max_overs * 6 - i2.legal
            return {"type": "win", "winner": i2.bat.name, "loser": i1.bat.name, "by": "wickets", "margin": w,
                    "balls_left": left, "dls": dls,
                    "text": f"{i2.bat.name} won by {w} wicket{'s' if w != 1 else ''} ({left} ball{'s' if left != 1 else ''} left){tag}"}
        if i2.rain_stopped:
            if i2.legal < rain.MIN_OVERS[self.fmt] * 6:
                return {"type": "no_result", "winner": None, "text": "No result"}
            used = self.dls.r2 - self.dls.res(i2.max_overs * 6 - i2.legal, i2.wkts)
            par = int(self.dls.par(i1.runs, used))
            self.rain_log.append(f"DLS par score at the stoppage: {par}.")
            if i2.runs > par:          # ahead of par when play ended: a win by runs, as scorers record it
                r = i2.runs - par
                return {"type": "win", "winner": i2.bat.name, "loser": i1.bat.name, "by": "runs", "margin": r,
                        "dls": True, "par": par,
                        "text": f"{i2.bat.name} won by {r} run{'s' if r != 1 else ''} (DLS method, par {par})"}
            if i2.runs == par:
                return {"type": "tie", "winner": None, "no_super_over": True, "dls": True, "par": par,
                        "text": f"Match tied (DLS method, par {par})"}
            r = par - i2.runs
            return {"type": "win", "winner": i1.bat.name, "loser": i2.bat.name, "by": "runs", "margin": r,
                    "dls": True, "par": par, "text": f"{i1.bat.name} won by {r} run{'s' if r != 1 else ''} (DLS method)"}
        r = i2.target - 1 - i2.runs
        if r > 0:
            return {"type": "win", "winner": i1.bat.name, "loser": i2.bat.name, "by": "runs", "margin": r,
                    "dls": dls, "text": f"{i1.bat.name} won by {r} run{'s' if r != 1 else ''}{tag}"}
        return {"type": "tie", "winner": None, "dls": dls, "text": "Match tied" + tag}

    def play_super_overs(self, first: Team, second: Team, result: dict) -> dict:
        """Super overs until there is a winner; the side that batted second bats first in the super over."""
        bat_first, bat_second = second, first
        out_before = {first.name: set(), second.name: set()}    # dismissed in an earlier super over: can't bat again
        bowled_last = {first.name: None, second.name: None}     # bowled the side's last super over: can't bowl the next
        for n in range(1, 21):
            base = self.base["death"]
            bats1, bowler1 = captain.super_over_picks(bat_first.players, base, self.fmt,
                                                      out_before[bat_first.name], bowled_last[bat_first.name])
            bats2, bowler2 = captain.super_over_picks(bat_second.players, base, self.fmt,
                                                      out_before[bat_second.name], bowled_last[bat_second.name])
            bowled_last[bat_first.name], bowled_last[bat_second.name] = bowler1, bowler2
            s1 = Innings(self, bat_first, bat_second, 100 + 2 * n - 1, None, 1, max_wkts=2, order=bats1,
                         bowlers=[bowler2], super_over=True)
            s1.play()
            s1.close_partnership()
            s2 = Innings(self, bat_second, bat_first, 100 + 2 * n, s1.runs + 1, 1, max_wkts=2, order=bats2,
                         bowlers=[bowler1], super_over=True)
            s2.play()
            s2.close_partnership()
            self.super_overs += [s1, s2]
            for s in (s1, s2):
                out_before[s.bat.name] |= {c.p for c in s.cards if c.out}
            if s1.runs != s2.runs:
                w, l = (s1, s2) if s1.runs > s2.runs else (s2, s1)
                so = "super over" if n == 1 else f"{n} super overs"
                return {"type": "win", "winner": w.bat.name, "loser": l.bat.name, "by": "super_over",
                        "margin": None, "text": f"Match tied; {w.bat.name} won the {so} "
                                                f"({s1.bat.name} {s1.runs}/{s1.wkts}, {s2.bat.name} {s2.runs}/{s2.wkts})"}
            bat_first, bat_second = bat_second, bat_first  # the next super over is batted the other way round
        return result


def player_of_match(card: dict, fmt: str) -> dict:
    """Balanced score (runs and wickets, credit for scoring faster / conceding slower than the match rate,
    catches, a bonus for the winning side; the Test sim's motmscore) plus win probability added converted into
    runs (card["runs_per_win"]). Both count: win probability alone handed the award to a 6 off 3 balls in a close
    finish over the innings that built the win."""
    inns = card["innings"]
    balls = sum(i["balls"] for i in inns) or 1
    rate = sum(i["runs"] for i in inns) / balls          # runs per ball in this match
    wkt_val = 20 if fmt == "t20" else 25
    score: dict = {}                                     # (player id, team): one man can be in both teams
    names = {}
    for i in inns:
        for b in i["batting"]:
            if not b["batted"]:
                continue
            k = b["id"], i["team"]
            names[k] = b["name"]
            score[k] = score.get(k, 0) + b["runs"] + 0.5 * (b["runs"] - b["balls"] * rate)
        for w in i["bowling"]:
            k = w["id"], i["bowling_team"]
            names[k] = w["name"]
            score[k] = score.get(k, 0) + wkt_val * w["wickets"] + 0.5 * (w["balls"] * rate - w["runs"])
        for b in i["batting"]:
            h = b.get("how_out") or {}
            fid = h.get("fielder_id")
            if fid and h["kind"] in ("caught_fielder", "caught_keeper", "stumped", "run_out"):
                k = fid, i["bowling_team"]
                score[k] = score.get(k, 0) + 5
                names.setdefault(k, h["fielder"])
    win = card["result"].get("winner")
    for pid, team in score:
        if win and team == win:
            score[pid, team] += 25
    k = card.get("runs_per_win") or (140 if fmt == "t20" else 270)
    total = {(pid, team): s + k * (impact_of(card, pid, team) or 0.0) for (pid, team), s in score.items()}
    best = max(total, key=total.get)
    return {"id": best[0], "name": names[best], "team": best[1], "score": round(total[best], 1),
            "impact": impact_of(card, *best)}


def turning_point(card: dict) -> dict | None:
    """The over with the biggest swing in the first-batting side's win probability."""
    best = None
    prev = None
    for inn in card["innings"]:
        for o in inn["overs_log"]:
            wp1 = o["win_prob"] if inn["number"] == 1 else 1 - o["win_prob"]
            if prev is not None:
                sw = wp1 - prev
                if best is None or abs(sw) > abs(best[0]):
                    best = (sw, inn, o)
            prev = wp1
    if not best:
        return None
    sw, inn, o = best
    gainer = inn["team"] if (sw > 0) == (inn["number"] == 1) else inn["bowling_team"]
    which = "first" if inn["number"] == 1 else "second"
    runs = f"{o['runs']} run{'' if o['runs'] == 1 else 's'}"
    wk = f", {o['wkts']} wicket{'' if o['wkts'] == 1 else 's'}" if o["wkts"] else ""
    return {"innings": inn["number"], "over": o["over"], "score": f"{o['total']}/{o['wickets']}",
            "swing": round(abs(sw), 3), "bowler": o["bowler"], "runs": o["runs"], "wickets": o["wkts"],
            "towards": gainer, "which": which,
            "text": f"Turning point: over {o['over']} of the {which} innings ({o['bowler']}: {runs}{wk}) swung the "
                    f"match {abs(sw) * 100:.0f}% towards {gainer}"}


def _there(team: dict) -> dict:
    """The side without the men of its squad who cannot play, as long as eleven are left."""
    squad = team.get("squad") or []
    left = [p for p in squad if not getattr(p, "unavailable", False)]
    return {**team, "squad": left} if 11 <= len(left) < len(squad) else team


def simulate_match(team_a: dict, team_b: dict, fmt: str = "t20", comp: str | None = None, year: int = 2025,
                   venue: str | None = None, seed: int | None = None, **kw) -> dict:
    """Play one match. This is the single place that sends a Test to its own controller (engine/test_match.py)."""
    team_a, team_b = _there(team_a), _there(team_b)
    if fmt == "test":
        from .test_match import simulate_test
        return simulate_test(team_a, team_b, comp, year, venue, seed, **kw)
    return Match(fmt, team_a, team_b, comp, year, venue, seed, **kw).play()
