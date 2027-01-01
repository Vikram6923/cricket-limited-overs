//! Fantasy drafts and auctions of one person (server/draft.py, server/auction.py).
//!
//! The server holds them in memory. Here what they were started with and everything done in them is kept, so one goes
//! on where it was after the host was closed: the same moves give the same draft.

use crate::runs::engine;
use crate::{Answer, App, Fail, Host, int, refuse, text, truthy};
use cricket_core::auction::{Auction, Pool, season_pool, years_pool};
use cricket_core::data::{Data, Fmt, Mode};
use cricket_core::draft::{Draft, SQUAD, Setup};
use indexmap::IndexMap;
use serde_json::{Value, json};

const DRAFT: &str = "draft.json";
const AUCTION: &str = "auction.json";
/// squads of the last finished auction, to retain from
const LAST: &str = "auction_last.json";

/// A draft or auction under way, and what it takes to hold it again: its settings, with what was done in it as "ops".
pub(crate) struct Held<T> {
    pub(crate) it: T,
    kept: Value,
}

impl<T> Held<T> {
    /// What the pages are told of one that waits for its next answer or its league: when it was opened, or None once
    /// that league is played.
    fn waits(&self) -> Option<f64> {
        (self.kept["played"] != true).then(|| self.kept["opened"].as_f64().unwrap_or(0.0))
    }
}

type Squads = IndexMap<String, Vec<String>>;
type Prices = IndexMap<String, IndexMap<String, Option<i64>>>;

fn mode(d: &Value) -> Mode {
    text(d, "years_mode").and_then(Mode::parse).unwrap_or_default()
}

fn list(v: &Value) -> Vec<String> {
    let l = v.as_array().into_iter().flatten();
    l.map(|x| x.as_str().map_or_else(|| x.to_string(), |s| s.trim().into()))
        .collect()
}

fn new_draft(data: &Data, k: &Value) -> Result<Draft, String> {
    let mut d = Draft::new(
        data,
        Setup {
            fmt: k["fmt"].as_str().and_then(Fmt::parse).ok_or("no format")?,
            years: (k["y1"].as_i64().unwrap_or(0), k["y2"].as_i64().unwrap_or(0)),
            teams: list(&k["teams"]),
            user: text(k, "user").map(String::from),
            users: Vec::new(),
            source: text(k, "source").unwrap_or("full").into(),
            seed: k["seed"].as_i64().unwrap_or(0),
            squad: SQUAD,
            mode: mode(k),
        },
    )?;
    d.run_cpu();
    Ok(d)
}

/// A pick: a player's id, null for the computer's choice, or "rest" for all that are left.
fn pick(d: &mut Draft, op: &Value) -> Result<(), String> {
    if op["rest"] == true {
        while !d.done() {
            d.auto_pick();
        }
        return Ok(());
    }
    if d.current() != d.user.as_deref() {
        return Err("It is not your pick.".into());
    }
    match op["pick"].as_str() {
        Some(id) => d.pick(id, None)?,
        None => d.auto_pick(),
    }
    d.run_cpu();
    Ok(())
}

fn pool_of(data: &Data, p: &Value) -> Result<Pool, String> {
    if let Some(league) = text(p, "league") {
        let hindsight = p["knowledge"] == "hindsight";
        return season_pool(data, league, text(p, "season").unwrap_or(""), hindsight)
            .ok_or_else(|| "Unknown league or season.".into());
    }
    let fmt = p["fmt"]
        .as_str()
        .and_then(Fmt::parse)
        .ok_or("Choose T20, ODI or Test.")?;
    let (y1, y2) = (p["y1"].as_i64().unwrap_or(0), p["y2"].as_i64().unwrap_or(0));
    let source = text(p, "source").unwrap_or("full");
    years_pool(data, fmt, y1, y2, &list(&p["teams"]), source, text(p, "home"), mode(p))
}

/// What each player of an auction's squads is paid: the price, or the capped fee.
fn board_prices(board: &Value) -> Prices {
    let pay = |p: &Value| {
        let of = |k: &str| p[k].as_i64().filter(|x| *x != 0);
        (
            p["id"].as_str().unwrap_or("").to_string(),
            of("fee").or(p["price"].as_i64()),
        )
    };
    let team = |ps: &Value| ps.as_array().into_iter().flatten().map(pay).collect();
    board
        .as_object()
        .into_iter()
        .flatten()
        .map(|(t, ps)| (t.clone(), team(ps)))
        .collect()
}

fn read<T: serde::de::DeserializeOwned + Default>(v: &Value) -> T {
    serde_json::from_value(v.clone()).unwrap_or_default()
}

impl<H: Host> App<H> {
    // -------------------------------------------------------------------------------------------- the draft
    /// The draft that is on or just finished, held again if the host was closed on it.
    pub(crate) fn the_draft(&mut self) -> Answer<Option<&mut Held<Draft>>> {
        if self.draft.is_none()
            && let Some(kept) = self.kept_json(DRAFT)?
        {
            let made = (kept["engine"] == engine())
                .then(|| new_draft(self.data, &kept).ok())
                .flatten();
            self.draft = made.map(|mut it| {
                for op in kept["ops"].as_array().into_iter().flatten() {
                    pick(&mut it, op).ok();
                }
                Held { it, kept }
            });
            if self.draft.is_none() {
                self.host.remove(DRAFT);
            }
        }
        Ok(self.draft.as_mut())
    }

    /// The years, teams and pool a draft or auction asks for, checked.
    fn period(&mut self, d: &Value, what: &str) -> Answer<(Fmt, Value)> {
        let Some(fmt) = text(d, "fmt").and_then(Fmt::parse) else {
            return refuse("Choose T20, ODI or Test.");
        };
        let (Some(y1), Some(y2)) = (int(d.get("y1")), int(d.get("y2"))) else {
            return refuse("Years must be numbers.");
        };
        let (lo, hi) = self.years(fmt)?;
        if y1 > y2 || y1 < lo || y2 > hi {
            return refuse(format!("Choose years within {lo}-{hi}, start before end."));
        }
        let names = list(&d["teams"]);
        let long = names.iter().any(|n| n.is_empty() || n.chars().count() > 40);
        if what == "draft" && long {
            return refuse("Every team needs a name (up to 40 characters).");
        }
        if what == "auction" && (long || (1..names.len()).any(|i| names[..i].contains(&names[i]))) {
            return refuse("Every team needs a different name (up to 40 characters).");
        }
        if !(2..=16).contains(&names.len()) {
            return refuse(if what == "draft" {
                "A draft has 2 to 16 teams."
            } else {
                "An auction has 2 to 16 teams."
            });
        }
        let source = text(d, "source")
            .filter(|s| ["full", "intl", "leagues"].contains(s))
            .unwrap_or("full");
        let source = if source == "leagues" && fmt != Fmt::T20 {
            "full"
        } else {
            source
        };
        Ok((
            fmt,
            json!({"fmt": fmt.name(), "y1": y1, "y2": y2, "teams": names, "source": source,
                         "home": text(d, "home"), "years_mode": mode(d).name()}),
        ))
    }

    /// A request's seed, or a new one.
    pub(crate) fn seed_of(&mut self, d: &Value) -> Answer<i64> {
        let none = |v: &Value| !truthy(Some(v)) || v.as_str().is_some_and(|s| s.trim().is_empty());
        let code = match &d["seed"] {
            v if none(v) => return Ok(self.host.new_seed()),
            Value::String(s) => s.trim().parse().ok(),
            v => v.as_i64(),
        };
        code.map_or_else(
            || refuse("The replay code is a whole number, or empty for a new match each time."),
            Ok,
        )
    }

    pub(crate) fn not_busy(&self) -> Answer<()> {
        if self.busy() {
            Err(Fail::Http(409, "A simulation is running.".into()))
        } else {
            Ok(())
        }
    }

    /// POST /api/draft/start
    pub(crate) fn draft_start(&mut self, d: &Value) -> Answer<Value> {
        let (_, mut kept) = self.period(d, "draft")?;
        self.not_busy()?;
        kept["user"] = json!(text(d, "user"));
        kept["seed"] = self.seed_of(d)?.into();
        kept["engine"] = engine().into();
        kept["opened"] = self.host.now().into();
        kept["ops"] = json!([]);
        let it = new_draft(self.data, &kept).or_else(refuse)?;
        self.host.put(DRAFT, kept.to_string());
        self.draft = Some(Held { it, kept });
        self.draft_all()
    }

    /// GET /api/draft
    pub(crate) fn draft_all(&mut self) -> Answer<Value> {
        let Some(h) = self.the_draft()? else {
            return Err(Fail::Http(404, "No draft.".into()));
        };
        let pool: Vec<Value> = h.it.pool.iter().map(|p| p.row()).collect();
        Ok(json!({"state": h.it.state(), "pool": pool}))
    }

    /// POST /api/draft/pick: {"id"}, or {"auto": true, or "rest"}: the computer's choice, for all picks left.
    pub(crate) fn draft_pick(&mut self, d: &Value) -> Answer<Value> {
        let Some(h) = self.the_draft()?.filter(|h| !h.it.done()) else {
            return refuse("No draft in progress.");
        };
        let op = if d["auto"] == "rest" {
            json!({"rest": true})
        } else if truthy(d.get("auto")) {
            json!({"pick": null})
        } else {
            json!({"pick": d["id"].as_str().unwrap_or("")})
        };
        pick(&mut h.it, &op).or_else(refuse)?;
        let state = h.it.state();
        h.kept["ops"].as_array_mut().expect("a list").push(op);
        let kept = h.kept.to_string();
        self.host.put(DRAFT, kept);
        Ok(json!({"state": state}))
    }

    // -------------------------------------------------------------------------------------------- the auction
    /// The auction that is on or just finished, held again if the host was closed on it.
    pub(crate) fn the_auction(&mut self) -> Answer<Option<&mut Held<Auction>>> {
        if self.auction.is_none()
            && let Some(kept) = self.kept_json(AUCTION)?
        {
            let made = if kept["engine"] == engine() {
                self.open_auction(&kept, None)?
            } else {
                Err(String::new())
            };
            match made {
                Ok(mut it) => {
                    for op in kept["ops"].as_array().into_iter().flatten() {
                        it.step(op).ok();
                    }
                    self.auction = Some(Held { it, kept });
                }
                Err(_) => self.host.remove(AUCTION),
            }
        }
        Ok(self.auction.as_mut())
    }

    /// An auction from its settings: "pool" (or "career": the one a career's season waits for), "user", "prev", "kept",
    /// "seed". pool: the same, if it is made already.
    fn open_auction(&mut self, k: &Value, pool: Option<Pool>) -> Answer<Result<Auction, String>> {
        if let Some(id) = text(k, "career") {
            // held again: only while it is still that season's
            let c = self
                .load_career(id)?
                .filter(|c| k["season"].is_null() || k["season"] == c.season_label());
            return Ok(c.ok_or("Unknown career.".into()).and_then(|c| c.auction(self.data)));
        }
        let made = match pool {
            Some(p) => Ok(p),
            None => pool_of(self.data, &k["pool"]),
        };
        Ok(made.and_then(|mut pool| {
            pool.kept = read(&k["kept"]);
            let user: Vec<String> = text(k, "user").map(String::from).into_iter().collect();
            let a = Auction::new(
                self.data,
                pool,
                &user,
                read(&k["prev"]),
                k["seed"].as_i64().unwrap_or(0),
            )?;
            Ok(a.start())
        }))
    }

    fn hold_auction(&mut self, mut kept: Value, pool: Option<Pool>) -> Answer<Value> {
        kept["engine"] = engine().into();
        kept["opened"] = self.host.now().into();
        kept["ops"] = json!([]);
        let it = self.open_auction(&kept, pool)?.or_else(refuse)?;
        self.host.put(AUCTION, kept.to_string());
        self.auction = Some(Held { it, kept });
        self.auction_reply(true)
    }

    /// The auction of a career, in the auction room.
    pub(crate) fn career_auction_room(&mut self, id: &str, season: &str) -> Answer<Value> {
        self.hold_auction(json!({"career": id, "season": season}), None)
    }

    /// `_auction_reply`
    fn auction_reply(&mut self, pool: bool) -> Answer<Value> {
        let Some(h) = self.the_auction()? else {
            return Err(Fail::Http(404, "No auction.".into()));
        };
        let career = h.kept["career"].clone();
        let mut last = None;
        if h.it.done() && h.it.user.is_some() && career.is_null() && h.kept["last"] != true {
            // retain from it next time
            h.kept["last"] = true.into();
            last = Some(
                json!({"label": h.it.label, "fmt": h.it.fmt.name(), "squads": h.it.squad,
                               "prices": board_prices(&h.it.board())}),
            );
        }
        let mut state = h.it.state(None);
        state["career"] = career;
        let mut out = json!({"state": state, "to_you": h.it.to_you()});
        if pool {
            out["pool"] = h.it.lots.values().map(|x| x.row()).collect();
        } else {
            let row = |x: &cricket_core::auction::Lot| json!({"status": x.status, "buyer": x.buyer, "price": x.price, "set": x.set, "fee": x.fee});
            out["changes"] = Value::Object(h.it.lots.iter().map(|(i, x)| (i.clone(), row(x))).collect());
        }
        if let Some(l) = last {
            let kept = h.kept.to_string();
            self.host.put(AUCTION, kept);
            self.host.put(LAST, l.to_string());
        }
        Ok(out)
    }

    /// GET /api/auction
    pub(crate) fn auction_all(&mut self) -> Answer<Value> {
        self.auction_reply(true)
    }

    /// GET /api/auction/last
    pub(crate) fn auction_last(&self) -> Answer<Value> {
        let d = self.kept_json(LAST)?.unwrap_or(Value::Null);
        let mut teams: Vec<&String> = d["squads"].as_object().into_iter().flat_map(|s| s.keys()).collect();
        teams.sort();
        Ok(json!({"label": d["label"], "fmt": d["fmt"], "teams": teams}))
    }

    /// POST /api/auction/start (server/auction.py says what it takes)
    pub(crate) fn auction_start(&mut self, d: &Value) -> Answer<Value> {
        self.not_busy()?;
        let seed = self.seed_of(d)?;
        let from = if d["pool"] == "season" {
            json!({"league": d["league"], "season": d["season"], "knowledge": d["knowledge"]})
        } else {
            self.period(d, "auction")?.1
        };
        let mut pool = pool_of(self.data, &from).or_else(refuse)?;
        let retain = text(d, "retain").unwrap_or("none");
        let mini = d["kind"] == "mini";
        if mini && retain == "none" {
            return refuse("A mini auction needs squads to keep: choose where they come from.");
        }
        let (mut prev, mut prices): (Option<Squads>, Prices) = (Some(Squads::new()), Prices::new());
        if retain == "previous" {
            prev = mini.then(|| pool.prev.clone()); // else the pool's own previous season
            if mini && pool.prev.is_empty() {
                return refuse("There is no previous season to keep squads from.");
            }
        } else if retain == "last" {
            let last = self.kept_json(LAST)?.unwrap_or(Value::Null);
            (prev, prices) = (Some(read(&last["squads"])), read(&last["prices"]));
            if !prev.iter().flatten().any(|(t, _)| pool.teams.contains(t)) {
                return refuse("Your last auction had none of these teams.");
            }
        } else if let Some(id) = retain.strip_prefix("saved:") {
            let Some((squads, board)) = self.saved_squads(id)? else {
                return refuse("That saved run no longer exists.");
            };
            (prev, prices) = (Some(read(&squads)), board_prices(&board));
            if !prev.iter().flatten().any(|(t, _)| pool.teams.contains(t)) {
                return refuse("That saved run has none of these teams.");
            }
        }
        let mut kept = None;
        if mini {
            // keep at the prices paid (None: the engine estimates a contract)
            let paid = |t: &String, i: &String| prices.get(t).and_then(|p| p.get(i)).copied().flatten();
            let squad = |(t, ids): (&String, &Vec<String>)| {
                (
                    t.clone(),
                    ids.iter().map(|i| (i.clone(), paid(t, i))).collect::<IndexMap<_, _>>(),
                )
            };
            let mine = prev.iter().flatten().filter(|(t, _)| pool.teams.contains(t));
            kept = Some(mine.map(squad).collect::<Prices>());
            prev = Some(Squads::new());
        }
        pool.kept = None;
        let setup = json!({"pool": from, "user": text(d, "user"), "prev": prev, "kept": kept, "seed": seed});
        self.hold_auction(setup, Some(pool))
    }

    /// Do something in the auction, and keep that it was done.
    fn auction_do(&mut self, op: Value) -> Answer<()> {
        let Some(h) = self.the_auction()? else { return Ok(()) };
        h.it.step(&op).or_else(refuse)?;
        h.kept["ops"].as_array_mut().expect("a list").push(op);
        let kept = h.kept.to_string();
        self.host.put(AUCTION, kept);
        Ok(())
    }

    /// POST /api/auction/act: {"answer"}, or {"auto": "set" | "all" | "wish" | "ask"}
    pub(crate) fn auction_act(&mut self, d: &Value) -> Answer<Value> {
        if self.the_auction()?.is_none_or(|h| h.it.done()) {
            return refuse("No auction in progress.");
        }
        let auto = text(d, "auto").filter(|a| ["set", "all", "wish", "ask"].contains(a));
        let answer = || {
            if truthy(d.get("answer")) {
                d["answer"].clone()
            } else {
                json!({})
            }
        };
        self.auction_do(auto.map_or_else(|| json!({"act": answer()}), |a| json!({"auto": a})))?;
        self.auction_reply(false)
    }

    /// POST /api/auction/wish: {"id", "max", "ask"} for one player, and / or {"pause"}
    pub(crate) fn auction_wish(&mut self, d: &Value) -> Answer<Value> {
        if self.the_auction()?.is_none_or(|h| h.it.done() || h.it.user.is_none()) {
            return refuse("No auction in progress.");
        }
        if let Some(id) = text(d, "id") {
            let top = d.get("max").filter(|m| !m.is_null() && **m != "");
            let max = int(top);
            if top.is_some() && max.is_none() {
                return refuse("A top bid is a number.");
            }
            self.auction_do(json!({"wish": [id, max, truthy(d.get("ask"))]}))?;
        }
        if let Some(on) = d.get("pause") {
            self.auction_do(json!({"pause": truthy(Some(on))}))?;
        }
        Ok(self.the_auction()?.map_or(Value::Null, |h| h.it.wish_state()))
    }

    /// The auction or the draft that waits for its next answer or its league (after the page was closed).
    pub(crate) fn waiting(&mut self) -> Answer<Value> {
        let (mut open, mut last) = (Value::Null, 0.0);
        if let Some(h) = self.the_auction()?
            && let (Some(t), Some(user)) = (h.waits().filter(|_| h.kept["career"].is_null()), &h.it.user)
        {
            last = t;
            open = json!({"t": t, "kind": "auction", "done": h.it.done(), "team": user, "label": h.it.label});
        }
        if let Some(h) = self.the_draft()?
            && let (Some(t), Some(user)) = (h.waits().filter(|t| open.is_null() || *t > last), &h.it.user)
        {
            let label = format!("players from {}-{}", h.it.y1, h.it.y2);
            open = json!({"t": t, "kind": "draft", "done": h.it.done(), "team": user, "label": label});
        }
        Ok(open)
    }

    /// The league of the auction or the draft is played: nothing waits any more.
    pub(crate) fn squads_played(&mut self, mode: &str) {
        let (key, kept) = match mode {
            "auction" => (AUCTION, self.auction.as_mut().map(|h| &mut h.kept)),
            "draft" => (DRAFT, self.draft.as_mut().map(|h| &mut h.kept)),
            _ => return,
        };
        if let Some(k) = kept {
            k["played"] = true.into();
            let text = k.to_string();
            self.host.put(key, text);
        }
    }

    /// The finished auction before a career's season, if that is the one held.
    pub(crate) fn career_auction(&mut self, id: &str) -> Answer<Option<(&Auction, &Value)>> {
        let held = self.the_auction()?;
        let held = held.filter(|h| h.it.done() && h.kept["career"] == id);
        Ok(held.map(|h| (&h.it, &h.kept["season"])))
    }
}
