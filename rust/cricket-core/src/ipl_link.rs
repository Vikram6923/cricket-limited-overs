//! Port of engine/ipl_link.py: the IPL alongside a state career, as a `Club` that shares the state career's players,
//! the computer deciding for every franchise.

use crate::aging::{everyone, seasons};
use crate::career::{Career, Club, Players, Start, UNSOLD_LEAVE};
use crate::data::Data;
use crate::tournament::{int, list, s};
use indexmap::IndexMap;
use serde_json::Value;
use std::collections::HashSet;

const LEAGUE: &str = "ipl";
const MEGA_EVERY: i64 = 3;
const MEGA_YEARS: [i64; 6] = [2008, 2011, 2014, 2018, 2022, 2025];
pub(crate) const RENAMES: [(&str, &str); 4] = [
    ("Delhi Daredevils", "Delhi Capitals"),
    ("Kings XI Punjab", "Punjab Kings"),
    ("Royal Challengers Bangalore", "Royal Challengers Bengaluru"),
    ("Rising Pune Supergiants", "Rising Pune Supergiant"),
];
/// real seasons: Trophy performers added to the real debutants
const SCOUTED: usize = 6;
/// older uncapped players are not noticed
const SCOUT_AGE: i64 = 32;

/// What a year of the IPL brought.
pub(crate) struct Year {
    pub noticed: Vec<String>,
    pub mega: bool,
    pub joined: Vec<String>,
    pub left: Vec<String>,
}

/// `LinkedIpl.start`: the real IPL season of `year` (the nearest one outside the data), its players merged into
/// `players`: one already there keeps his record.
pub(crate) fn start(data: &Data, players: &mut Players, year: i64, seed: i64, realistic: bool) -> Result<Club, String> {
    let ss = seasons(data, LEAGUE);
    let last = ss[ss.len() - 1];
    let near = if year > int(&last["year"]) { last } else { ss[0] };
    let x = ss.iter().find(|x| int(&x["year"]) == year).copied().unwrap_or(near);
    let c = Career::new(
        data,
        &Start {
            league: LEAGUE.into(),
            season: s(&x["season"]),
            user: None,
            mega_every: MEGA_EVERY,
            seed,
            name: Some("IPL".into()),
            knowledge: Some(crate::career::knowledge_name(realistic).into()),
        },
    )?;
    for (pid, r) in c.players {
        players.entry(pid).or_insert(r);
    }
    Ok(Club { linked: true, ..c.club })
}

impl Club {
    fn mega(&self, year: i64) -> bool {
        let last = MEGA_YEARS[MEGA_YEARS.len() - 1];
        MEGA_YEARS.contains(&year) || (year > last && (year - last) % self.mega_every == 0)
    }

    /// `next_teams`: how many franchises the next IPL season has.
    pub(crate) fn next_teams(&self, data: &Data) -> usize {
        let ss = seasons(data, LEAGUE);
        if self.phase == "season" || self.real_i + 1 >= ss.len() {
            return self.franchises.len();
        }
        list(&ss[self.real_i + 1]["teams"]).len()
    }

    /// `_follow`: franchises as in the real season x: renamed ones take their new name, new ones join, and the men of those
    /// that are gone go into the auction. Returns the new and the gone.
    fn follow(&mut self, x: &Value) -> (Vec<String>, Vec<String>) {
        let teams: Vec<(String, Option<String>)> = list(&x["teams"])
            .iter()
            .map(|t| (s(&t["franchise"]), t["home_venue"].as_str().map(String::from)))
            .collect();
        for (old, new) in RENAMES {
            let has = |c: &Club, n: &str| c.franchises.iter().any(|f| f == n);
            if has(self, old) && teams.iter().any(|t| t.0 == new) && !has(self, new) {
                for f in self.franchises.iter_mut().filter(|f| *f == old) {
                    *f = new.into();
                }
                let q = self.squads.shift_remove(old).unwrap_or_default();
                self.squads.insert(new.into(), q);
                let h = self.homes.shift_remove(old).flatten();
                self.homes.insert(new.into(), h);
            }
        }
        let gone = |t: &&String| !teams.iter().any(|x| x.0 == **t);
        let left: Vec<String> = self.franchises.iter().filter(gone).cloned().collect();
        for t in &left {
            self.franchises.retain(|x| x != t);
            self.homes.shift_remove(t);
            let men = self.squads.shift_remove(t).unwrap_or_default();
            self.free.extend(men.into_keys().map(|p| (p, 0)));
        }
        let mut added = Vec::new();
        for (t, home) in teams
            .iter()
            .filter(|t| !self.franchises.contains(&t.0))
            .cloned()
            .collect::<Vec<_>>()
        {
            self.franchises.push(t.clone());
            self.squads.insert(t.clone(), IndexMap::new());
            self.homes.insert(t.clone(), home);
            added.push(t);
        }
        for (t, home) in teams {
            if let Some(h) = home.filter(|h| !h.is_empty()) {
                self.homes.insert(t, Some(h));
            } else {
                self.homes.entry(t).or_insert(None);
            }
        }
        self.max_overseas = x["max_overseas"].as_i64();
        (added, left)
    }

    /// `contracted`: player -> (franchise, contract in lakh) for everyone in an IPL squad.
    pub(crate) fn contracted(&self) -> IndexMap<String, (String, i64)> {
        let squad = |t: &String| {
            self.squads[t]
                .iter()
                .map(|(p, v)| (p.clone(), (t.clone(), *v)))
                .collect::<Vec<_>>()
        };
        self.franchises.iter().flat_map(squad).collect()
    }

    /// `LinkedIpl.advance`: departures, newcomers (real debutants, Trophy performers in order of merit, made-up
    /// overseas players); then an auction is due.
    pub(crate) fn advance_ipl(&mut self, data: &Data, players: &mut Players, performers: &[String]) -> Year {
        self.year += 1;
        self.season_no += 1;
        for q in self.squads.values_mut() {
            q.retain(|pid, _| players[pid].retired.is_none());
        }
        self.free
            .retain(|pid, n| players[pid].retired.is_none() && *n < UNSOLD_LEAVE);
        let ss = seasons(data, LEAGUE);
        let (mut joined, mut left) = (Vec::new(), Vec::new());
        let n = if self.real_i + 1 < ss.len() {
            self.real_i += 1;
            let x = ss[self.real_i];
            self.season_label = s(&x["season"]);
            (joined, left) = self.follow(x);
            let before = everyone(&ss[..self.real_i]);
            let here: HashSet<String> = self.active().into_iter().collect();
            for t in list(&x["teams"]) {
                for id in list(&t["players"]) {
                    let pid = s(id);
                    if before.contains(&pid) || here.contains(&pid) {
                        continue;
                    }
                    self.add_real(data, players, &pid, list(&t["overseas"]).contains(id));
                    if players[&pid].retired.is_none() {
                        self.free.insert(pid, 0);
                    }
                }
            }
            SCOUTED
        } else {
            self.season_label = self.year.to_string();
            self.make_up(data, players, Some(true));
            self.debut_rate(data, Some(false))
        };
        let here: HashSet<String> = self.active().into_iter().collect();
        let mut noticed = Vec::new();
        for pid in performers {
            if noticed.len() >= n {
                break;
            }
            let good = players.get(pid).is_some_and(|r| {
                let new = !r.overseas && !self.capped(r) && !here.contains(pid);
                r.retired.is_none() && new && self.age(r) <= SCOUT_AGE
            });
            if good {
                self.free.insert(pid.clone(), 0);
                noticed.push(pid.clone());
            }
        }
        let mega = !joined.is_empty() || self.mega(self.year);
        self.auction_kind = Some(if mega { "mega" } else { "mini" }.into());
        self.phase = "auction".into();
        Year {
            noticed,
            mega,
            joined,
            left,
        }
    }
}
