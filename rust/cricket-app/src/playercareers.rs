//! A career as one player (server/player_career.py). It is kept as "careers/<id>/player.json", its line in the list
//! as "careers/<id>/player/meta.json", and the matches of the competition being played one by one under
//! "careers/<id>/cards/<year>-<competition>/", as each ends, so that nothing played is ever lost.

use crate::careers::{folder, safe, unknown};
use crate::mine::{created_record, look_of, new};
use crate::runs::{ANSWERS, Game, Job, LIFE, RUNNING, engine};
use crate::{Answer, App, Fail, Host, Query, int, refuse, text, truthy};
use cricket_core::data::Data;
use cricket_core::growth::{self, New};
use cricket_core::home_league;
use cricket_core::leagues::LEAGUES;
use cricket_core::player_career::{Cards, PlayerCareer, Playing, START_AGE, StartPlayer, starts};
use cricket_core::state_career::{ME, has_season, start_seasons};
use serde_json::{Value, json};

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
    host.put(&format!("{dir}player.json"), c.to_json().to_string());
    host.put(&format!("{dir}player/meta.json"), head.to_string());
}

/// `_cards_dir`: where the cards of the open competition are kept.
fn cards_dir(id: &str, c: &PlayerCareer) -> String {
    let e = c.event.as_ref().expect("a competition");
    let league = e.league.as_deref().unwrap_or("");
    format!(
        "{}cards/{}-{league}{}/",
        folder(id),
        c.year(),
        e.leg.as_deref().unwrap_or(&e.comp)
    )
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
                    c.1.insert(no, card);
                }
            }
        }
        Ok(self.cards.take().map(|c| c.1).unwrap_or_default())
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
    pub(crate) fn pc_all(&self) -> Answer<Value> {
        let got = self.players_list()?;
        let newest = start_seasons(self.data).into_iter().max();
        let all = self.data.cup_data()["sma"]["seasons"].as_array().into_iter().flatten();
        let season = all.clone().find(|s| s["season"].as_str() == newest.as_deref());
        let teams = season.map_or(&Value::Null, |s| &s["teams"]);
        let mut states = crate::names(teams);
        states.sort_unstable();
        let mut nations = vec![json!({"id": "India", "league": "Mushtaq Ali Trophy", "sides": states})];
        for (n, code) in home_league::HOME {
            let label = LEAGUES.iter().find(|l| l.code == code).map(|l| l.label);
            nations.push(
                json!({"id": n, "league": label, "sides": home_league::sides(self.data, code),
                                "ipl": n != home_league::NO_IPL}),
            );
        }
        let began = starts(self.data);
        let season = |(i, x): (usize, &String)| {
            let label = if i == 0 {
                format!("{x}, today's players")
            } else {
                x.clone()
            };
            json!({"id": x, "label": label, "between": !has_season(self.data, x)})
        };
        let seasons: Vec<Value> = began.iter().enumerate().map(season).collect();
        let up = |k: &str| growth::start_level(k).unwrap_or(growth::START) - growth::START;
        let hard = DIFFICULTIES.map(|(k, label, words)| json!({"id": k, "label": label, "text": words, "up": up(k)}));
        Ok(
            json!({"skip": got.iter().any(|h| h["reached_state"] == true), "careers": got, "nations": nations,
                 "seasons": seasons, "difficulties": hard,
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
        let look = look_of(d)?;
        let start = StartPlayer {
            me,
            state: text(d, "state").unwrap_or("").into(),
            season: text(d, "season")
                .filter(|x| world.is_none() && *x != starts(self.data)[0])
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
        let cards = self.load_cards(&dir)?;
        // an earlier competition's matches: over and counted
        let all = format!("{}cards/", folder(&id));
        let mut old: Vec<String> = self.host.keys(&all);
        old.retain(|k| !k.starts_with(&dir));
        for k in &mut old {
            let end = k[all.len()..].find('/').map_or(k.len(), |i| all.len() + i + 1);
            k.truncate(end);
        }
        old.dedup();
        old.iter().for_each(|d| self.host.remove(d));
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
