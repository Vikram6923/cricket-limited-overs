// Port of engine/leagues.py: the T20 leagues and first-class competitions the game uses, by Cricsheet code.

/// A competition (`League`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct League {
    pub code: &'static str,
    /// short name ("IPL", "T20 Blast")
    pub label: &'static str,
    /// the competition's name in the conditions menu
    pub long: &'static str,
    /// home country: players capped by another country are "overseas"
    pub home: &'static str,
    /// first month of a season (1: a calendar year; 7: July-June)
    pub start: u32,
    /// UI badge: text, background, text colour, accent, country as shown under the name
    pub badge: [&'static str; 5],
    /// League Season offers it
    pub league_season: bool,
    /// players are shrunk toward their own side's level
    pub side_level: bool,
}

const fn lg(
    code: &'static str,
    label: &'static str,
    long: &'static str,
    home: &'static str,
    start: u32,
    badge: [&'static str; 5],
) -> League {
    League {
        code,
        label,
        long,
        home,
        start,
        badge,
        league_season: true,
        side_level: false,
    }
}

/// The T20 leagues, in order (`LEAGUES`).
pub const LEAGUES: [League; 12] = [
    lg(
        "ipl",
        "IPL",
        "Indian Premier League",
        "India",
        1,
        ["IPL", "#1d2c6b", "#fff", "#f28b00", "India"],
    ),
    lg(
        "bbl",
        "BBL",
        "Big Bash League",
        "Australia",
        7,
        ["BBL", "#f26522", "#000", "#000", "Australia"],
    ),
    lg(
        "psl",
        "PSL",
        "Pakistan Super League",
        "Pakistan",
        1,
        ["PSL", "#00843d", "#fff", "#c9a227", "Pakistan"],
    ),
    lg(
        "cpl",
        "CPL",
        "Caribbean Premier League",
        "West Indies",
        1,
        ["CPL", "#e4002b", "#fff", "#ffd100", "West Indies"],
    ),
    lg(
        "sat",
        "SA20",
        "SA20",
        "South Africa",
        7,
        ["SA20", "#00a3e0", "#000", "#1d1d1b", "South Africa"],
    ),
    lg(
        "ilt",
        "ILT20",
        "International League T20",
        "United Arab Emirates",
        7,
        ["ILT20", "#5b2c83", "#fff", "#f6c453", "UAE"],
    ),
    lg(
        "bpl",
        "BPL",
        "Bangladesh Premier League",
        "Bangladesh",
        7,
        ["BPL", "#006a4e", "#fff", "#f42a41", "Bangladesh"],
    ),
    lg(
        "lpl",
        "LPL",
        "Lanka Premier League",
        "Sri Lanka",
        1,
        ["LPL", "#1b3a8a", "#fff", "#ffbe29", "Sri Lanka"],
    ),
    lg(
        "mlc",
        "MLC",
        "Major League Cricket",
        "United States of America",
        1,
        ["MLC", "#002868", "#fff", "#bf0a30", "USA"],
    ),
    lg(
        "ntb",
        "T20 Blast",
        "T20 Blast (England)",
        "England",
        1,
        ["BLAST", "#0b1e5b", "#fff", "#e30613", "England"],
    ),
    lg(
        "ssm",
        "Super Smash",
        "Super Smash (New Zealand)",
        "New Zealand",
        7,
        ["SMASH", "#111", "#fff", "#2ee88a", "New Zealand"],
    ),
    League {
        league_season: false,
        side_level: true,
        ..lg(
            "sma",
            "SMAT",
            "Syed Mushtaq Ali Trophy (India)",
            "India",
            7,
            ["SMAT", "#0b3d91", "#fff", "#f7a823", "India"],
        )
    },
];

const fn fc(
    code: &'static str,
    label: &'static str,
    long: &'static str,
    home: &'static str,
    start: u32,
    badge: [&'static str; 5],
) -> League {
    League {
        code,
        label,
        long,
        home,
        start,
        badge,
        league_season: false,
        side_level: true,
    }
}

/// Domestic first-class competitions, rated with the Tests (`FIRST_CLASS`).
pub const FIRST_CLASS: [League; 3] = [
    fc(
        "cch",
        "County Championship",
        "County Championship (England)",
        "England",
        1,
        ["COUNTY", "#14365d", "#fff", "#c8102e", "England"],
    ),
    fc(
        "ssh",
        "Sheffield Shield",
        "Sheffield Shield (Australia)",
        "Australia",
        7,
        ["SHIELD", "#00543c", "#fff", "#ffcd00", "Australia"],
    ),
    fc(
        "pks",
        "Plunket Shield",
        "Plunket Shield (New Zealand)",
        "New Zealand",
        7,
        ["PLUNKET", "#111", "#fff", "#9bc4e2", "New Zealand"],
    ),
];

/// A T20 league or a first-class competition by its Cricsheet code (`competition`).
pub fn competition(code: &str) -> Option<&'static League> {
    LEAGUES.iter().chain(FIRST_CLASS.iter()).find(|l| l.code == code)
}

/// A league's home country (`HOME`).
pub fn home(code: &str) -> Option<&'static str> {
    LEAGUES.iter().find(|l| l.code == code).map(|l| l.home)
}
