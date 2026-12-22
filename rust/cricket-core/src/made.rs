//! A player as a career has made him: a real player's career ratings, aged and in this season's form, perhaps under
//! another name (Python hands the match a `Player` object; here he is part of the team's JSON, so a run can be kept).

use crate::data::{Data, Fmt, METRICS, Mode, Player, Refs, scale_indexes};
use indexmap::IndexMap;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Made {
    pub id: String,
    /// the real player whose ratings he has
    pub src: String,
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub team: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub caps: Option<i64>,
    #[serde(default)]
    pub overseas: bool,
    /// batting and bowling: multiplier on each metric's career rating
    pub factors: [[f64; METRICS.len()]; 2],
    /// what a captain is shown of him, when that is what the teams believe and not how good he is
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub seen: Option<Shown>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Shown {
    refs: Map<String, Value>,
    shown: IndexMap<String, IndexMap<String, f64>>,
}

impl Shown {
    pub fn of(p: &Player) -> Shown {
        let sides = [("bat", &p.refs.bat), ("bowl", &p.refs.bowl)];
        let refs = sides
            .into_iter()
            .filter_map(|(k, r)| Some((k.to_string(), r.clone()?)))
            .collect();
        Shown {
            refs,
            shown: p.shown.clone(),
        }
    }
}

impl Made {
    pub fn player(&self, data: &Data, fmt: Fmt) -> Player {
        let mut p = data.player(fmt, &self.src, None, None, None, Mode::Blend);
        p.id = self.id.clone();
        p.made_up = self.id != self.src;
        p.name = self.name.clone();
        p.overseas = self.overseas;
        if let Some(t) = &self.team {
            p.team = t.clone();
        }
        if let Some(c) = self.caps {
            p.caps = c;
        }
        let [bat, bowl] = self.factors.map(|f| f.map(Some));
        scale_indexes(&mut p, Some(&bat), Some(&bowl), &[]);
        if let Some(s) = &self.seen {
            p.refs = Refs {
                bat: s.refs.get("bat").cloned(),
                bowl: s.refs.get("bowl").cloned(),
            };
            p.shown = s.shown.clone();
        }
        p
    }
}
