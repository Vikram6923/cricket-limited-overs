//! The player creator: how a player looks in the 3D view (server/runs.py's `/api/look/...`). What is set is kept under
//! "looks.json" and every match after it reads it (`Data::set_looks`).

use crate::{Answer, App, Host, Query, refuse, unescape};
use cricket_core::data::Mode;
use cricket_core::look;
use serde_json::{Map, Value, json};

const LOOKS: &str = "looks.json";

impl<H: Host> App<H> {
    /// The looks kept, given to the engine; once, at the start.
    pub(crate) fn load_looks(&mut self) {
        if let Ok(Some(all)) = self.kept_json(LOOKS) {
            self.data.set_looks(all);
        }
    }

    /// GET /api/look/<id>: his look as made from his id, what has been set, the two together, and what may be set.
    pub(crate) fn look(&self, id: &str, q: &Query) -> Answer<Value> {
        let id = player_id(id);
        let p = self.data.player(q.fmt()?, &id, None, None, None, Mode::default());
        Ok(
            json!({"id": id, "name": p.name, "team": p.team, "made": look::made(self.data, &p),
            "own": self.data.looks().get(&id), "look": look::look(self.data, &p), "options": look::options(),
            "editable": true}),
        )
    }

    /// POST /api/look/<id> and /api/look/<id>/reset
    pub(crate) fn look_save(&mut self, path: &str, b: &Value) -> Answer<Value> {
        if let Some(id) = path.strip_suffix("/reset") {
            self.set_look(&player_id(id), Map::new());
            return Ok(json!({"ok": true}));
        }
        let id = player_id(path);
        match look::clean(&b["look"]) {
            Ok(own) => self.set_look(&id, own),
            Err(e) => return refuse(e),
        }
        Ok(json!({"ok": true, "own": self.data.looks().get(&id)}))
    }

    /// `look.save`, or `look.forget` if nothing is his own.
    fn set_look(&mut self, id: &str, own: Map<String, Value>) {
        let mut all = self.data.looks().as_object().cloned().unwrap_or_default();
        if own.is_empty() {
            if all.remove(id).is_none() {
                return;
            }
        } else {
            all.insert(id.into(), own.into());
        }
        let all = Value::Object(all);
        self.host.put(LOOKS, all.to_string());
        self.data.set_looks(all);
    }
}

/// An id in a path, where a "+" is a "+".
fn player_id(s: &str) -> String {
    unescape(&s.replace('+', "%2B"))
}
