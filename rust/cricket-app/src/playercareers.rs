//! A career as one player (server/player_career.py). It is kept as "careers/<id>/player.json", its line in the list
//! as "careers/<id>/player/meta.json", and the matches of the competition being played one by one under
//! "careers/<id>/cards/<year>-<competition>/", as each ends, so that nothing played is ever lost. When a competition is
//! over, the figures of its best players stay under "careers/<id>/awards/", and his own matches under cards/ until the
//! season after it is over too.

use crate::careers::{folder, safe, unknown};
use crate::mine::{created_record, look_of, new};
use crate::runs::{ANSWERS, Game, Job, LIFE, RUNNING, engine};
use crate::{Answer, App, Fail, Host, Query, UNREADABLE, int, refuse, text, truthy};
use cricket_core::control::Card;
use cricket_core::data::Data;
use cricket_core::growth::{self, New};
use cricket_core::home_league;
use cricket_core::leagues::LEAGUES;
use cricket_core::player_career::{Cards, PlayerCareer, Playing, START_AGE, StartPlayer, starts};
use cricket_core::state_career::ME;
use cricket_core::test_series::test_stats;
use cricket_core::tournament::{tournament_stats, wins};
use serde_json::{Value, json};
use std::collections::HashSet;

/// his level when he skips the early years
const LATER_START: f64 = 42.0;
/// How hard a career is (`growth::DIFFICULTY`), in words.
const DIFFICULTIES: [(&str, &str, &str); 3] = [
    (
        "real",
        "Realistic",
        "Most reach a state side, usually at about 20. About one Indian in three plays in the IPL, and luck decides a good \
         deal of how far he can go.",
    ),
    (
        "easy",
        "Easier",
        "He starts better and has more in him: a state side at about 19, then an even chance of the IPL and of India.",
    ),
    (
        "star",
        "Future star",
        "A rare talent: a state side at about 18, and most play for India. The matches are as hard as ever.",
    ),
];

/// A stretch of a career being played.
pub(crate) struct Stretch {
    id: String,
    /// where the cards of its competition are kept
    dir: String,
    pub career: PlayerCareer,
    pub playing: Playing<'static>,
    /// it is over, and what comes before the first match of his next competition is played
    pub ahead: bool,
}

fn save<H: Host>(host: &mut H, data: &Data, id: &str, c: &PlayerCareer) {
    let dir = folder(id);
    let mut head = c.head(data);
    (head["id"], head["updated"]) = (safe(id).into(), host.now().into());
    host.put(
        &format!("{dir}player.json"),
        serde_json::to_string(c).expect("a career can be written"),
    );
    host.put(&format!("{dir}player/meta.json"), head.to_string());
}

/// `_cards_dir`: where the cards of the open competition are kept.
fn cards_dir(id: &str, c: &PlayerCareer) -> String {
    let e = c.event.as_ref().expect("a competition");
    format!("{}cards/{}-{}/", folder(id), c.year(), e.key())
}

/// Of each ranking, whose figures are kept.
const BEST_N: i64 = 25;

/// `best_players`: the best players of a competition that is over, by both rankings, and him: what the comparison needs.
/// None after fewer than three matches.
fn best_players(cards: &[Card]) -> Option<Value> {
    if cards.len() < 3 {
        return None;
    }
    let st = if cards[0]["format"] == "test" {
        test_stats(cards)
    } else {
        tournament_stats(cards, &wins(cards))
    };
    let of = |r: &Value| (r["id"].to_string(), r["team"].to_string());
    let rows = |v: &Value| v.as_array().cloned().unwrap_or_default();
    let mut mvp = st["mvp"].clone();
    let mut keep = HashSet::new();
    for r in ["official", "balanced"].iter().flat_map(|k| rows(&mvp[k])) {
        if r["rank"].as_i64().is_some_and(|n| n <= BEST_N) || r["id"] == ME {
            keep.insert(of(&r));
        }
    }
    let some = |v: &Value| -> Value { rows(v).into_iter().filter(|r| keep.contains(&of(r))).collect() };
    for k in ["official", "balanced"] {
        mvp[k] = some(&mvp[k]);
    }
    Some(
        json!({"format": cards[0]["format"], "matches": cards.len(), "batting": some(&st["batting"]),
                "bowling": some(&st["bowling"]), "mvp": mvp}),
    )
}

/// `_keep_awards`: the best players of the competition whose matches are kept in `dir`: the n-th he has been through.
fn keep_awards<H: Host>(host: &mut H, id: &str, dir: &str, cards: &[Card], n: usize) {
    if let Some(got) = best_players(cards) {
        let name = dir.trim_end_matches('/').rsplit('/').next().unwrap_or("");
        host.put(&format!("{}awards/{n:04}-{name}.json", folder(id)), got.to_string());
    }
}

/// A competition's cards in the order of its matches.
fn in_order(cards: &Cards) -> Vec<Card> {
    let mut all: Vec<(&i64, &Card)> = cards.iter().collect();
    all.sort_by_key(|x| x.0);
    all.into_iter().map(|x| x.1.clone()).collect()
}

fn keep<H: Host>(host: &mut H, dir: &str, card: &Value) {
    let no = card["match_no"].as_i64().unwrap_or(0);
    host.put(&format!("{dir}{no:04}.json"), card.to_string());
}

/// Has a competition of his begun, with nothing played yet of what comes before his first match?
fn at_the_start(data: &Data, c: &mut PlayerCareer) -> Answer<bool> {
    let t = c.todo(data).map_err(|e| Fail::Http(500, e))?;
    let next = c.event.as_ref().is_some_and(|e| truthy(Some(&e.next)));
    Ok(t["kind"] == "comp" && truthy(t.get("team")) && !next)
}

impl Stretch {
    /// A match is over: its card is kept, and after one of his side the career, from which the rest goes on.
    pub fn keep<H: Host>(&self, host: &mut H, data: &Data, record: &mut Value, card: &Value, his: bool) {
        keep(host, &self.dir, card);
        if his {
            save(host, data, &self.id, &self.career);
            if let Some(n) = record["args"]["matches"].as_i64() {
                record["args"]["matches"] = (n - 1).into();
            }
            host.put(RUNNING, record.to_string());
            host.remove(ANSWERS);
        }
    }
}

impl<H: Host> App<H> {
    fn load_player(&self, id: &str) -> Answer<Option<PlayerCareer>> {
        let Some(v) = self.kept_json(&format!("{}player.json", folder(id)))? else {
            return Ok(None);
        };
        PlayerCareer::from_json(&v).map(Some).map_err(|e| Fail::Http(500, e))
    }

    /// The career a call is about, if nothing of it is being played.
    fn his(&self, d: &Value) -> Answer<(String, PlayerCareer)> {
        let id = text(d, "id").unwrap_or("");
        self.season_on(id)?;
        match self.load_player(id)? {
            Some(c) => Ok((id.into(), c)),
            None => unknown(),
        }
    }

    /// `players_list`: the one played last first.
    fn players_list(&self) -> Answer<Vec<Value>> {
        let mut out = Vec::new();
        for k in self.host.keys("careers/") {
            if k.ends_with("/player/meta.json") {
                out.extend(self.kept_json(&k)?);
            }
        }
        let when = |v: &Value| v["updated"].as_f64().unwrap_or(0.0);
        out.sort_by(|a, b| when(b).total_cmp(&when(a)));
        Ok(out)
    }

    /// The cards kept in `dir`. What was read stays at hand, so a call made again for the next text goes on from there.
    fn load_cards(&mut self, dir: &str) -> Answer<Cards> {
        if self.cards.as_ref().is_none_or(|c| c.0 != dir) {
            self.cards = Some((dir.into(), Cards::new()));
        }
        for k in self.host.keys(dir) {
            let Some(no) = k[dir.len()..].strip_suffix(".json").and_then(|n| n.parse().ok()) else {
                continue;
            };
            if self.cards.as_ref().is_some_and(|c| !c.1.contains_key(&no)) {
                let card = self.kept_json(&k)?;
                if let Some((c, card)) = self.cards.as_mut().zip(card) {
                    c.1.insert(no, Card::new(card));
                }
            }
        }
        Ok(self.cards.take().map(|c| c.1).unwrap_or_default())
    }

    /// The folders of the competitions whose matches are kept: (folder, year, competition).
    fn kept_comps(&self, id: &str) -> Vec<(String, String, String)> {
        let all = format!("{}cards/", folder(id));
        let mut out = Vec::new();
        for k in self.host.keys(&all) {
            let Some((name, _)) = k[all.len()..].split_once('/') else {
                continue;
            };
            let (year, comp) = name.split_once('-').unwrap_or((name, ""));
            let one = (format!("{all}{name}/"), year.to_string(), comp.to_string());
            if out.last() != Some(&one) {
                out.push(one);
            }
        }
        out
    }

    /// `_last_awards`: the competition he has just been through, where its best players were not kept (a career of an
    /// older version): worked out from its matches, which stay until the next one is played.
    fn last_awards(&mut self, id: &str, c: &PlayerCareer) -> Answer<()> {
        let Some(last) = c.history().last() else { return Ok(()) };
        let now = c.event.as_ref().map(|_| cards_dir(id, c));
        let season = last["season"].as_str().unwrap_or("");
        let done = self.host.keys(&format!("{}awards/", folder(id)));
        for (dir, year, comp) in self.kept_comps(id) {
            let key = last.get("key").filter(|k| !k.is_null());
            let other = key.is_some_and(|k| *k != comp.as_str()) || !season.starts_with(&year);
            if now.as_ref() == Some(&dir) || other || done.iter().any(|k| k.ends_with(&format!("-{year}-{comp}.json")))
            {
                continue;
            }
            let mut cards = Vec::new();
            for k in self.host.keys(&dir) {
                cards.extend(self.kept_json(&k)?.map(Card::new));
            }
            keep_awards(&mut self.host, id, &dir, &cards, c.history().len());
        }
        Ok(())
    }

    /// `_tidy`: of the competitions that are over, the scorecards of his own matches stay for this season and the last
    /// one. The rest go: nothing opens them, and the best players are kept.
    fn tidy(&mut self, id: &str, c: &PlayerCareer, now: &str) {
        for (dir, year, comp) in self.kept_comps(id).into_iter().filter(|x| x.0 != now) {
            let year = year.parse().unwrap_or(0);
            let his = c.his_matches(year, &comp);
            if year < c.year() - 1 || his.is_empty() {
                self.host.remove(&dir);
                continue;
            }
            for k in self.host.keys(&dir) {
                let no = k[dir.len()..].strip_suffix(".json").and_then(|n| n.parse().ok());
                if !no.is_some_and(|n| his.contains(&n)) {
                    self.host.remove(&k);
                }
            }
        }
    }

    /// `_to_first`: a competition of his has just begun: what comes before his first match is played, so that the
    /// match can be shown.
    fn play_ahead(&mut self, id: &str, c: &mut PlayerCareer) -> Answer<()> {
        if at_the_start(self.data, c)? {
            let dir = cards_dir(id, c);
            let mut cards = self.load_cards(&dir)?;
            let host = &mut self.host;
            c.play_out(self.data, &mut cards, Some(0), |card| keep(host, &dir, card))
                .map_err(|e| Fail::Http(500, e))?;
            self.cards = Some((dir, cards));
        }
        Ok(())
    }

    fn pc_reply(&self, id: &str, c: &mut PlayerCareer) -> Answer<Value> {
        let state = c.view(self.data).map_err(|e| Fail::Http(500, e))?;
        Ok(json!({"id": id, "state": state, "careers": self.players_list()?}))
    }

    /// GET /api/pc?id=
    pub(crate) fn pc(&mut self, id: &str) -> Answer<Value> {
        match self.load_player(id)? {
            Some(mut c) => self.pc_reply(id, &mut c),
            None => unknown(),
        }
    }

    /// GET /api/pc: the careers there are, and what a new one can be.
    pub(crate) fn pc_all(&self, q: &Query) -> Answer<Value> {
        let got = self.players_list()?;
        let world = match q.get("world").filter(|w| !w.is_empty()) {
            Some(id) => match self.load_player(id)? {
                Some(c) => c.world.franchises().into(),
                None => return unknown(),
            },
            None => Value::Null,
        };
        let presets = self.data.cup_data()["sma"]["seasons"].as_array();
        let seasons = |n: &str| -> Vec<Value> {
            let one = |(i, x): (usize, &String)| {
                let label = if i == 0 {
                    format!("{x}, today's players")
                } else {
                    x.clone()
                };
                let (mut listed, mut sides) = (false, Vec::new());
                if n == "India" {
                    if let Some(s) = presets.into_iter().flatten().find(|s| s["season"] == x.as_str()) {
                        listed = s["squads"] == "listed";
                        sides.extend(crate::names(&s["teams"]).into_iter().map(String::from));
                        sides.sort_unstable();
                    }
                } else {
                    sides = home_league::sides(self.data, n, x[..4].parse().unwrap_or(0));
                }
                json!({"id": x, "label": label, "listed": listed, "sides": sides})
            };
            starts(self.data, n).iter().enumerate().map(one).collect()
        };
        let mut nations = vec![json!({"id": "India", "league": "Mushtaq Ali Trophy", "seasons": seasons("India")})];
        for (n, code) in home_league::HOME {
            let label = LEAGUES.iter().find(|l| l.code == code).map(|l| l.label);
            nations.push(json!({"id": n, "league": label, "seasons": seasons(n), "ipl": n != home_league::NO_IPL}));
        }
        let up = |k: &str| growth::start_level(k).unwrap_or(growth::START) - growth::START;
        let hard = DIFFICULTIES.map(|(k, label, words)| json!({"id": k, "label": label, "text": words, "up": up(k)}));
        Ok(
            json!({"skip": got.iter().any(|h| h["reached_state"] == true), "careers": got, "nations": nations,
                 "world_sides": world, "difficulties": hard,
                 "paces": [{"id": "fast", "label": "Quickly"},
                           {"id": "normal", "label": "Normally"},
                           {"id": "slow", "label": "Slowly"}]}),
        )
    }

    /// POST /api/pc/new
    pub(crate) fn pc_new(&mut self, d: &Value) -> Answer<Value> {
        self.not_busy()?;
        let seed = self.seed_of(d)?;
        let later = truthy(d.get("skip")) && self.players_list()?.iter().any(|h| h["reached_state"] == true);
        let world = match text(d, "world") {
            Some(id) => match self.load_player(id)? {
                Some(c) => Some(c),
                None => return refuse(id),
            },
            None => None,
        };
        let nation = world
            .as_ref()
            .map_or(text(d, "nation").unwrap_or("India"), |w| &w.nation);
        let known = home_league::league_of(nation).map_or("India", |_| nation);
        let hard = text(d, "difficulty").unwrap_or("real");
        let Some(level) = growth::start_level(hard) else {
            return refuse("Choose how hard the career is.");
        };
        let mut more = New {
            seed,
            difficulty: hard.into(),
            nation: known.into(),
            ..new()
        };
        if later {
            more.start = Some(LATER_START + level - growth::START);
        }
        let me = created_record(d, more)?;
        if known != nation && world.is_none() {
            return refuse(UNREADABLE);
        }
        let look = look_of(d)?;
        let start = StartPlayer {
            me,
            state: text(d, "state").unwrap_or("").into(),
            season: text(d, "season")
                .filter(|x| world.is_none() && *x != starts(self.data, nation)[0])
                .map(String::from),
            seed,
            pace: text(d, "pace").unwrap_or("normal").into(),
            age: if later { 19 } else { START_AGE },
            at_state: later,
            nation: nation.into(),
            world: match &world {
                Some(w) => Some(w.next_world(self.data).or_else(refuse)?),
                None => None,
            },
        };
        let mut c = PlayerCareer::new(self.data, start).or_else(refuse)?;
        c.set_look(look, None);
        c.todo(self.data).map_err(|e| Fail::Http(500, e))?;
        let now = self.host.now();
        let time: String = self.host.local_time(now).chars().filter(char::is_ascii_digit).collect();
        let (day, minute) = time.split_at(time.len().min(8));
        let sec = now.rem_euclid(60.0) as i64;
        let tail = self.host.new_seed() & 0xffff;
        let id = format!("player-{day}-{minute}{sec:02}-{tail:04x}");
        save(&mut self.host, self.data, &id, &c);
        self.pc_reply(&id, &mut c)
    }

    /// POST /api/pc/answer: what he does in a step without matches: training {focus, effort}, a choice, or reading on.
    pub(crate) fn pc_answer(&mut self, d: &Value) -> Answer<Value> {
        let (id, mut c) = self.his(d)?;
        let did = c.answer(self.data, d).or_else(refuse)?;
        self.play_ahead(&id, &mut c)?;
        save(&mut self.host, self.data, &id, &c);
        let mut out = self.pc_reply(&id, &mut c)?;
        out["did"] = did;
        Ok(out)
    }

    /// POST /api/pc/staff: takes somebody on for money, or lets him go.
    pub(crate) fn pc_staff(&mut self, d: &Value) -> Answer<Value> {
        let (id, mut c) = self.his(d)?;
        if truthy(Some(&c.over)) {
            return refuse("His career is over.");
        }
        c.staff(text(d, "who").unwrap_or("")).or_else(refuse)?;
        save(&mut self.host, self.data, &id, &c);
        self.pc_reply(&id, &mut c)
    }

    /// POST /api/pc/look
    pub(crate) fn pc_look(&mut self, d: &Value) -> Answer<Value> {
        let (id, mut c) = self.his(d)?;
        let look = look_of(d)?;
        let face = match d.get("face").filter(|f| truthy(Some(f))) {
            None => None,
            Some(f) => match int(Some(f)) {
                Some(n) => Some(format!("{}@{}", n.clamp(1, 1_000_000_000), c.nation)),
                None => return refuse("That is not a face."),
            },
        };
        c.set_look(look, face);
        save(&mut self.host, self.data, &id, &c);
        self.pc_reply(&id, &mut c)
    }

    /// POST /api/pc/delete
    pub(crate) fn pc_delete(&mut self, d: &Value) -> Answer<Value> {
        let id = text(d, "id").unwrap_or("");
        self.season_on(id)?;
        let dir = folder(id);
        if !self.host.keys(&format!("{dir}player.json")).is_empty() {
            self.host.remove(&dir);
            self.cards = None;
        }
        Ok(json!({"careers": self.players_list()?}))
    }

    /// GET /api/pc/card?id=&comp=&no=&season=: a scorecard of the competition being played, or of the last one.
    pub(crate) fn pc_card(&self, q: &Query) -> Answer<Value> {
        let id = q.get("id").unwrap_or("");
        if self.host.keys(&format!("{}player.json", folder(id))).is_empty() {
            return unknown();
        }
        let comp = safe(q.get("comp").unwrap_or(""));
        let no = q.get("no").and_then(|n| n.parse().ok()).unwrap_or(0);
        let asked: String = q.get("season").unwrap_or("").chars().take(4).collect();
        let digits = !asked.is_empty() && asked.chars().all(|c| c.is_ascii_digit());
        let asked = if digits { format!("{asked}-") } else { String::new() };
        let (dir, file) = (format!("{}cards/", folder(id)), format!("/{no:04}.json"));
        for k in self.host.keys(&dir) {
            let year = k[dir.len()..].strip_suffix(&file).and_then(|d| d.strip_suffix(&comp));
            if year.is_some_and(|y| y.contains('-') && y.starts_with(&asked)) {
                return Ok(json!({"card": self.kept_json(&k)?}));
            }
        }
        Err(Fail::Http(404, "That scorecard is not kept any more.".into()))
    }

    /// GET /api/pc/awards?id=&n=: the best players of one competition he has been through (n), or the list of those that
    /// are kept, newest first.
    pub(crate) fn pc_awards(&mut self, q: &Query) -> Answer<Value> {
        let id = q.get("id").unwrap_or("");
        let dir = format!("{}awards/", folder(id));
        if let Some(n) = q.get("n").filter(|n| !n.is_empty()) {
            let n: Option<usize> = n.parse().ok();
            let key = n.and_then(|n| self.host.keys(&format!("{dir}{n:04}-")).into_iter().next());
            return match key {
                Some(k) => Ok(self.kept_json(&k)?.unwrap_or(Value::Null)),
                None => Err(Fail::Http(
                    404,
                    "The best players of that competition are not kept.".into(),
                )),
            };
        }
        let Some(c) = self.load_player(id)? else {
            return unknown();
        };
        if self.season_on(id).is_ok() {
            self.last_awards(id, &c)?;
        }
        let mut rows = Vec::new();
        for k in self.host.keys(&dir).iter().rev() {
            let n: usize = k[dir.len()..].get(..4).and_then(|n| n.parse().ok()).unwrap_or(0);
            if let Some(h) = n.checked_sub(1).and_then(|i| c.history().get(i)) {
                rows.push(json!({"n": n, "label": h["label"], "season": h["season"], "comp": h["comp"], "m": h["m"]}));
            }
        }
        Ok(json!({"awards": rows}))
    }

    /// POST /api/pc/play: "how": "play" (his next match, his balls asked), "sim" (his next match) or "rest" (the
    /// competition).
    pub(crate) fn pc_play(&mut self, d: &Value) -> Answer<Value> {
        if self.busy() {
            return Err(Fail::Http(409, "A simulation is already running.".into()));
        }
        let (id, mut c) = self.his(d)?;
        let t = c.todo(self.data).map_err(|e| Fail::Http(500, e))?;
        let Some(e) = c.event.as_ref().filter(|_| t["kind"] == "comp") else {
            return refuse("There is no match to play now.");
        };
        let how = text(d, "how").unwrap_or("");
        let mut record = json!({"engine": engine(), "call": LIFE, "mode": LIFE, "title": e.label, "total": e.total,
            "done": e.played, "career": safe(&id), "args": {"control": null, "matches": null}});
        if let Some(team) = &e.team {
            record["title"] = format!("{} - {}, {team}", e.label, c.name).into();
            if how == "play" || how == "sim" {
                record["args"]["matches"] = 1.into();
            }
            if how == "play" {
                let more: &[&str] = if c.leads_now() {
                    &["toss", "xi", "bowler", "batter", "impact"]
                } else {
                    &[]
                };
                let kinds: Vec<&str> = ["ball", "catch"].iter().chain(more).copied().collect();
                record["args"]["control"] = json!({"manual": kinds, "ready": true});
                record["captain"] = team.as_str().into();
                record["player"] = json!({"id": ME, "name": c.name});
            }
        }
        let text = record.to_string();
        if !self.live(record, Vec::new())? {
            return refuse("There is no match to play now.");
        }
        self.host.remove(ANSWERS);
        self.host.put(RUNNING, text);
        Ok(json!({"ok": true}))
    }

    /// Begin the stretch of a career that `record` describes, or go on with it. False: there is nothing to play.
    pub(crate) fn live(&mut self, record: Value, answers: Vec<Value>) -> Answer<bool> {
        let id = record["career"].as_str().unwrap_or("").to_string();
        let Some(mut c) = self.load_player(&id)? else {
            return Ok(false);
        };
        if c.todo(self.data).map_err(|e| Fail::Http(500, e))?["kind"] != "comp" {
            return Ok(false);
        }
        let dir = cards_dir(&id, &c);
        self.last_awards(&id, &c)?;
        self.tidy(&id, &c, &dir);
        let cards = self.load_cards(&dir)?;
        let a = &record["args"];
        let control = Some(a["control"].clone()).filter(|c| !c.is_null());
        let playing = c
            .play(self.data, cards, control, a["matches"].as_i64())
            .map_err(|e| Fail::Http(500, e))?;
        let game = Game::Life(Box::new(Stretch {
            id,
            dir,
            career: c,
            playing,
            ahead: false,
        }));
        self.job = Some(Job::living(record, answers, game, self.host.now()));
        Ok(true)
    }

    /// The stretch is over: his next competition may begin at once.
    pub(crate) fn there(&mut self) {
        let Some(mut job) = self.job.take() else { return };
        if let Err(e) = self.go_ahead(&mut job) {
            job.trouble(e, self.host.now());
        }
        if !job.running() {
            self.forget();
        }
        self.job = Some(job);
    }

    fn go_ahead(&mut self, job: &mut Job) -> Result<(), String> {
        let Some(mut x) = job.stretch() else { return Ok(()) };
        let words = |f| match f {
            Fail::Http(_, e) | Fail::Need(e) => e,
        };
        if !x.ahead && x.career.event.is_none() {
            let n = x.career.history().len();
            keep_awards(&mut self.host, &x.id, &x.dir, &in_order(&x.playing.cards), n);
        }
        if !x.ahead && at_the_start(self.data, &mut x.career).map_err(words)? {
            x.dir = cards_dir(&x.id, &x.career);
            let cards = self.load_cards(&x.dir).map_err(words)?;
            x.playing = x.career.play(self.data, cards, None, Some(0))?;
            x.ahead = true;
            job.go_on_with(x);
            return Ok(());
        }
        save(&mut self.host, self.data, &x.id, &x.career);
        if x.career.event.is_some() && cards_dir(&x.id, &x.career) == x.dir {
            self.cards = Some((x.dir, std::mem::take(&mut x.playing.cards)));
        }
        job.over(&x.career, self.host.now());
        Ok(())
    }
}
