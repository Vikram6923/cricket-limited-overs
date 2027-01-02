"""Made-up names for an app store build (python scripts/build_web.py --names made-up; why: docs/store/guide.md).

The stores take an app down when a league, club or player's agent shows that it uses names it has no right to. This
renames all of them in a copy of what is built (the Rust code, the data, the pages), so a name means the same
everywhere and no club's or league's real name is left in the package. Nothing in the project itself is changed.

    clubs, competitions   the tables below. Countries, states, counties and cities keep their names.
    club colours          each club of TEAM_ID (webui/teams.js) gets those of the next club there
    players               a first name and a surname that are both common in the player's country, never together the
                          name of a player in the data. The same player gets the same name in every build.
    grounds               the few that carry a sponsor's, a board's or a politician's name, or a protected one

What stays: the figures are still the real players' figures.
"""
from __future__ import annotations

import hashlib
import json
import re
from collections import Counter, defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

CLUBS = {
    # India
    "Chennai Super Kings": "Chennai Breakers", "Mumbai Indians": "Mumbai Monsoon",
    "Royal Challengers Bengaluru": "Bengaluru Banyans", "Royal Challengers Bangalore": "Bangalore Banyans",
    "Kolkata Knight Riders": "Kolkata Kestrels", "Sunrisers Hyderabad": "Hyderabad Falconers",
    "Rajasthan Royals": "Rajasthan Ramparts", "Delhi Capitals": "Delhi Meteors", "Delhi Daredevils": "Delhi Comets",
    "Punjab Kings": "Punjab Harvesters", "Kings XI Punjab": "Punjab Plainsmen", "Gujarat Titans": "Gujarat Gales",
    "Gujarat Lions": "Gujarat Lanterns", "Lucknow Super Giants": "Lucknow Larks", "Deccan Chargers": "Deccan Drummers",
    "Kochi Tuskers Kerala": "Kochi Mariners", "Pune Warriors": "Pune Pacers",
    "Rising Pune Supergiants": "Pune Ridgebacks", "Rising Pune Supergiant": "Pune Hilltoppers",
    # Australia
    "Adelaide Strikers": "Adelaide Anchors", "Brisbane Heat": "Brisbane Breakwaters", "Hobart Hurricanes": "Hobart Harriers",
    "Melbourne Renegades": "Melbourne Mavericks", "Melbourne Stars": "Melbourne Kites", "Perth Scorchers": "Perth Pelicans",
    "Sydney Sixers": "Sydney Swells", "Sydney Thunder": "Sydney Sparks",
    # Pakistan
    "Hyderabad Kingsmen": "Hyderabad Rivermen", "Islamabad United": "Islamabad Summits", "Karachi Kings": "Karachi Tides",
    "Lahore Qalandars": "Lahore Gatekeepers", "Multan Sultans": "Multan Orchards", "Peshawar Zalmi": "Peshawar Caravans",
    "Quetta Gladiators": "Quetta Quarrymen", "Rawalpindiz": "Rawalpindi Ridge",
    # the Caribbean
    "Antigua Hawksbills": "Antigua Breeze", "Antigua and Barbuda Falcons": "Antigua and Barbuda Frigates",
    "Barbados Royals": "Barbados Beacons", "Barbados Tridents": "Barbados Sails", "Guyana Amazon Warriors": "Guyana Rivers",
    "Jamaica Kingsmen": "Jamaica Blue Peaks", "Jamaica Tallawahs": "Jamaica Drummers",
    "St Kitts and Nevis Patriots": "St Kitts and Nevis Voyagers", "St Lucia Kings": "St Lucia Pitons",
    "St Lucia Stars": "St Lucia Skylarks", "St Lucia Zouks": "St Lucia Rhythm",
    "Trinbago Knight Riders": "Trinidad Hummingbirds", "Trinidad & Tobago Red Steel": "Trinidad Scarlets",
    # South Africa and the Emirates
    "Durban's Super Giants": "Durban Surfers", "Joburg Super Kings": "Joburg Miners", "MI Cape Town": "Cape Town Cormorants",
    "Paarl Royals": "Paarl Granites", "Pretoria Capitals": "Pretoria Jacarandas",
    "Sunrisers Eastern Cape": "Eastern Cape Lighthouses", "Abu Dhabi Knight Riders": "Abu Dhabi Pearls",
    "Desert Vipers": "Desert Oryx", "Dubai Capitals": "Dubai Dunes", "Gulf Giants": "Gulf Dhows",
    "MI Emirates": "Emirates Sandstorm", "Sharjah Warriors": "Sharjah Sentinels", "Sharjah Warriorz": "Sharjah Sentries",
    # Bangladesh
    "Barisal Bulls": "Barisal Boatmen", "Barisal Burners": "Barisal Bells", "Chattogram Challengers": "Chattogram Harbour",
    "Chattogram Royals": "Chattogram Anchors", "Chittagong Kings": "Chittagong Captains",
    "Chittagong Vikings": "Chittagong Sailors", "Comilla Victorians": "Comilla Weavers", "Cumilla Warriors": "Cumilla Weavers",
    "Dhaka Capitals": "Dhaka Domes", "Dhaka Dominators": "Dhaka Drifters", "Dhaka Dynamites": "Dhaka Dazzlers",
    "Dhaka Gladiators": "Dhaka Griffins", "Dhaka Platoon": "Dhaka Pioneers", "Durbar Rajshahi": "Rajshahi Orchards",
    "Durdanto Dhaka": "Dhaka Daybreak", "Duronto Rajshahi": "Rajshahi Racers", "Fortune Barishal": "Barishal Ferrymen",
    "Khulna Royal Bengals": "Khulna Mangroves", "Khulna Tigers": "Khulna Tides", "Khulna Titans": "Khulna Trawlers",
    "Minister Group Dhaka": "Dhaka Mavericks", "Noakhali Express": "Noakhali Navigators", "Rajshahi Kings": "Rajshahi Silk",
    "Rajshahi Royals": "Rajshahi Ravens", "Rajshahi Warriors": "Rajshahi Rooks", "Rangpur Rangers": "Rangpur Reapers",
    "Rangpur Riders": "Rangpur Rhinos", "Sylhet Royals": "Sylhet Gardeners", "Sylhet Sixers": "Sylhet Swifts",
    "Sylhet Strikers": "Sylhet Stormers", "Sylhet Sunrisers": "Sylhet Skies", "Sylhet Super Stars": "Sylhet Shapers",
    "Sylhet Thunder": "Sylhet Torrents", "Sylhet Titans": "Sylhet Tempest",
    # Sri Lanka
    "B-Love Kandy": "Kandy Crowns", "Colombo Kaps": "Colombo Clippers", "Colombo Kings": "Colombo Coasters",
    "Colombo Stars": "Colombo Corals", "Colombo Strikers": "Colombo Cutters", "Dambulla Aura": "Dambulla Drums",
    "Dambulla Giants": "Dambulla Delvers", "Dambulla Sixers": "Dambulla Dawn", "Dambulla Viiking": "Dambulla Voyagers",
    "Galle Gallants": "Galle Forts", "Galle Gladiators": "Galle Gulls", "Galle Marvels": "Galle Mariners",
    "Galle Titans": "Galle Tritons", "Jaffna Kings": "Jaffna Palms", "Jaffna Stallions": "Jaffna Peacocks",
    "Kandy Falcons": "Kandy Cascades", "Kandy Royals": "Kandy Keepers", "Kandy Tuskers": "Kandy Lakes",
    "Kandy Warriors": "Kandy Climbers",
    # the United States, England, New Zealand
    "Los Angeles Knight Riders": "Los Angeles Comets", "MI New York": "New York Skyliners",
    "San Francisco Unicorns": "San Francisco Fog", "Seattle Orcas": "Seattle Evergreens",
    "Texas Super Kings": "Texas Longriders", "Washington Freedom": "Washington Monuments",
    "Birmingham Bears": "Birmingham Blades", "Auckland Aces": "Auckland Harbour", "Central Stags": "Central Kites",
    "Otago Volts": "Otago Highlands", "Wellington Firebirds": "Wellington Gales",
}
CODES = {                                         # the short names on scoreboards (the first three letters are not enough)
    "Bengaluru Banyans": "BLB", "Bangalore Banyans": "BLB", "Delhi Meteors": "DLM", "Delhi Comets": "DLC",
    "Punjab Harvesters": "PJH", "Punjab Plainsmen": "PJP", "Gujarat Gales": "GJG", "Gujarat Lanterns": "GJL",
    "Rajasthan Ramparts": "RJR", "Mumbai Monsoon": "MBM", "Hyderabad Falconers": "HYF", "Pune Pacers": "PNP",
    "Pune Ridgebacks": "PNR", "Pune Hilltoppers": "PNH", "Melbourne Mavericks": "MLM", "Melbourne Kites": "MLK",
    "Sydney Swells": "SYW", "Sydney Sparks": "SYK", "Cape Town Cormorants": "CTC", "New York Skyliners": "NYS",
    "Eastern Cape Lighthouses": "ECL", "Abu Dhabi Pearls": "ADP", "Los Angeles Comets": "LAC", "Trinidad Hummingbirds": "THB",
}
COMPETITIONS = {
    "Syed Mushtaq Ali Trophy": "State T20 Trophy", "Mushtaq Ali Trophy": "State T20 Trophy", "Mushtaq Ali": "State T20",
    "Vijay Hazare Trophy": "State One-Day Trophy", "Ranji Trophy": "State First-Class Trophy", "Ranji": "State First-Class",
    "Vinoo Mankad Trophy": "Under-19 State Trophy", "Quaid-e-Azam Trophy": "Pakistan First-Class Trophy",
    "Ford Trophy": "New Zealand One-Day Trophy", "Sheffield Shield": "Australian State Shield",
    "Plunket Shield": "New Zealand First-Class Shield", "County Championship": "County First-Class League",
    "Indian Premier League": "India T20 League", "Big Bash League": "Australia T20 League",
    "Pakistan Super League": "Pakistan T20 League", "Caribbean Premier League": "Caribbean T20 League",
    "Bangladesh Premier League": "Bangladesh T20 League", "Lanka Premier League": "Lanka T20 League",
    "Major League Cricket": "America T20 League", "Super Smash": "New Zealand T20 Cup", "T20 Blast": "County T20 Cup",
    "International League T20": "Emirates T20 League",
    "IPL": "ITL", "BBL": "ATL", "PSL": "PTL", "CPL": "CTL", "SA20": "STL", "ILT20": "ETL", "BPL": "BTL", "LPL": "LTL",
    "MLC": "UTL",
    "World Test Championship": "Test World League", "World Cup": "World Trophy",
}
GROUNDS = {
    "Lord's": "St John's Wood Ground", "SuperSport Park": "Centurion Park", "Westpac Stadium": "Wellington Harbour Stadium",
    "Sky Stadium": "Wellington Regional Stadium", "GMHBA Stadium": "Kardinia Park", "Simonds Stadium": "Kardinia Park Stadium",
    "Senwes Park": "Potchefstroom Oval", "National Bank Cricket Arena": "Karachi Cricket Arena", "Mainpower Oval": "Rangiora Oval",
    "De Beers Diamond Oval": "Kimberley Oval", "Aurora Stadium": "Launceston Stadium",
    "ICC Global Cricket Academy": "Dubai Cricket Academy", "ICC Academy Ground No 2": "Dubai Academy Ground No 2",
    "ICC Academy": "Dubai Academy Ground", "Narendra Modi Stadium": "Ahmedabad Stadium", "Arun Jaitley Stadium": "Delhi Stadium",
    "Brian Lara Stadium": "Tarouba Stadium", "Brian Lara Cricket Academy": "Tarouba Cricket Academy",
    "Knight Riders Cricket Ground": "Pomona Cricket Ground",
    "Bharat Ratna Shri Atal Bihari Vajpayee Ekana Cricket Stadium": "Lucknow Cricket Stadium",
}
BRANDS = ("Super Kings", "Knight Riders", "Royal Challengers", "Sunrisers", "Daredevils", "Super Giants", "Qalandars", "Zalmi", "Dream11")
FACTS = ("Jim Laker", "Brian Lara", "Muttiah Muralitharan", "Rohit Sharma", "Yuvraj Singh")      # webui/matchday.js: left out
REMARKS = {"Kohli 27": "Verma 27", "Kepler Wessels": "one man in the data"}                     # in comments only

# surnames and first names that make people think of one man, though others have them too
FAMOUS = set("""Kohli Tendulkar Dhoni Bumrah Dravid Ganguly Gavaskar Kapil Sehwag Yuvraj Ashwin Jadeja Pant Jaiswal Gill Pandya Shami Siraj Kumble
    Sachin Virat Rohit Rishabh Jasprit Hardik Ravindra Shubman Warne Bradman Ponting McGrath Gilchrist Maxwell Starc Cummins Warner Lillee
    Botham Flintoff Stokes Broad Root Buttler Pietersen Gooch Gower Boycott Trueman Grace Lara Gayle Sobers Ambrose Walsh Richards Marshall
    Holding Garner Pollard Narine Bravo Russell Imran Wasim Waqar Afridi Babar Shaheen Inzamam Miandad Akhtar Kallis Steyn Rabada Donald
    Villiers Amla Hadlee McCullum Williamson Boult Southee Jayasuriya Sangakkara Jayawardene Malinga Muralitharan Ranatunga Shakib
    Tamim Mushfiqur Mustafizur Rashid Nabi Flower Streak""".split())

WORDS = {                                         # what the pages and the engine promise, where it would no longer be true
    "with real players and real leagues": "with leagues from around the world",
    "real squads": "full squads", "Real squads for": "Full squads for", "real season": "past season",
    "real league season": "past league season", "Captain a real $": "Captain a $", "real {label} season": "{label} season",
    "real debutants, then made-up youngsters, arrive": "young players arrive", "’ real records": "’ records",
    "Real winner:": "That season's winner:", "Real champions:": "That season's champions:", "`real ${esc(": "`that season, ${esc(",
}

LEAGUE_NATION = {"sma": "India", "ipl": "India", "ntb": "England", "cch": "England", "bbl": "Australia", "ssh": "Australia",
                 "ssm": "New Zealand", "pks": "New Zealand", "cpl": "West Indies", "psl": "Pakistan", "bpl": "Bangladesh",
                 "lpl": "Sri Lanka", "sat": "South Africa", "ilt": "United Arab Emirates", "mlc": "United States of America"}


def ground_key(name: str) -> str:
    """conditions.rs: venue_key"""
    return " ".join(re.sub(r"[^a-z0-9]", " ", name.split(",")[0].lower()).split())


def _table() -> dict[str, str]:
    new = CLUBS | COMPETITIONS | GROUNDS | REMARKS
    new |= {f'"{ground_key(a)}"': f'"{ground_key(b)}"' for a, b in GROUNDS.items()}
    for a, b in list(new.items()):                 # inside 'a JS text' and "a \\"text\\""
        if "'" in a:
            new[a.replace("'", "\\'")] = b.replace("'", "\\'")
    return new


_NEW = _table()


def _find(s: str) -> re.Pattern | None:
    """The names to look for in `s`: those that are in it at all, the longest first (the data is 60 MB, mostly figures)."""
    some = [re.escape(a) for a in sorted(_NEW, key=len, reverse=True) if a in s]
    return re.compile(rf"(?<![A-Za-z0-9_])(?=[{''.join(sorted({a[0] for a in _NEW}))}])(?:{'|'.join(some)})(?![A-Za-z0-9_])") if some else None


def text(s: str) -> str:
    """The same text with every club, competition and ground renamed."""
    find = _find(s)
    return find.sub(lambda m: _NEW[m[0]], s) if find else s


def _parts(name: str) -> tuple[str, str]:
    name = re.sub(r"\s*\(\d+\)$|,? (?:jnr|snr|Jr|Sr|junior|senior)\.?$", "", name.strip())
    first, _, rest = name.partition(" ")
    return (first, rest) if rest else ("", first)


def players(data: Path | None = None) -> dict[str, tuple[str, str]]:
    """Each player's made-up (short name, full name), by id."""
    data = data or ROOT / "data"
    who: dict[str, dict] = {}
    for f in ("ratings_t20", "ratings_odi", "ratings_test", "raw_stats/test_careers"):
        d = json.loads((data / f"{f}.json").read_text(encoding="utf-8"))
        for pid, r in d.get("players", d).items():
            w = who.setdefault(pid, {"names": set(), "nation": None, "full": None})
            w["names"] |= {n for n in (r["name"], r.get("full_name")) if n}
            w["name"], w["full"] = w.get("name") or r["name"], w["full"] or r.get("full_name")
            team = r.get("nation") or r.get("team") or ""
            nation = LEAGUE_NATION.get(team.split(":")[1]) if team.startswith("league:") else team
            if nation and (not w["nation"] or not team.startswith("league:")):
                w["nation"] = nation
    real = {n.casefold() for w in who.values() for n in w["names"]}
    firsts, lasts = defaultdict(Counter), defaultdict(Counter)
    for w in who.values():
        for pool in (w["nation"], None):
            lasts[pool][_parts(w["name"])[1]] += 1
            given = _parts(w["full"] or w["name"])[0]
            if len(given) > 2 and not given.isupper():
                firsts[pool][given] += 1

    def common(c: Counter, all_of: Counter) -> list[str]:
        """Those several players have, as many as the country can give: nobody is known by one of them alone."""
        c, all_of = ({n: k for n, k in x.items() if not FAMOUS & set(re.split(r"[ -]", n))} for x in (c, all_of))
        for least in (6, 5, 4, 3):
            some = sorted(n for n, k in c.items() if k >= least)
            if len(some) >= 40:
                return some
        some = sorted(n for n, k in c.items() if k > 1)
        return some if len(some) >= 25 else sorted(set(some) | {n for n in c if all_of[n] > 1}) if len(c) >= 25 else \
            sorted(n for n, k in all_of.items() if k > 2)

    pools = {n: (common(firsts[n], firsts[None]), common(lasts[n], lasts[None])) for n in {w["nation"] for w in who.values()}}
    out, used = {}, set()
    for pid in sorted(who):
        w = who[pid]
        first, last = pools[w["nation"]]
        old_first, old_last = _parts(w["name"])
        for n in range(10_000):
            h = int(hashlib.sha256(f"{pid} {n}".encode()).hexdigest(), 16)
            g, s = first[h % len(first)], last[(h >> 64) % len(last)]
            short = g if not old_first.isupper() else g[0] + ("ABCDEGHJKLMNPRSTVW"[(h >> 128) % 18] if len(old_first) > 1 else "")
            name, full = f"{short} {s}", f"{g} {s}"
            if s != old_last and not {name.casefold(), full.casefold()} & real and (name not in used or n > 200):
                break
        else:
            raise SystemExit(f"no made-up name found for {pid}")
        used.add(name)
        out[pid] = (name, full)
    return out


def data(name: str, d, new: dict[str, tuple[str, str]]):
    """One data file's contents with the players renamed (text() then does the rest). Changes `d`."""
    def one(pid: str, r: dict) -> None:
        r["name"] = new[pid][0]
        if r.get("full_name"):
            r["full_name"] = new[pid][1]
        r.pop("cricinfo_id", None)
        if r.get("dob"):                           # the year is all the engine reads
            r["dob"] = r["dob"][:4] + "-07-01"

    if name.startswith("ratings_") and isinstance(d.get("players"), dict):
        for pid, r in d["players"].items():
            if isinstance(r, dict) and "name" in r:
                one(pid, r)
    elif name == "raw_stats/test_careers.json":
        for pid, r in d.items():
            one(pid, r)
    elif name == "raw_stats/styles.json":
        for r in d.values():
            if r.get("dob"):
                r["dob"] = r["dob"][:4] + "-07-01"
    elif name == "teams_default.json":
        for t in d:
            for p in t["players"]:
                p["name"] = new[p["id"]][0]
    return d


def team_table(js: str) -> str:
    """webui/teams.js: each club there gets a code of its own and the colours of the next one. Before text()."""
    row = re.compile(r"""(['"])((?:(?!\1).)+)\1: \['([^']+)', ('[^]]+)\]""")
    clubs = [m for m in row.finditer(js) if m[2] in CLUBS]
    if len(clubs) < 40:
        raise SystemExit("webui/teams.js: the clubs are not where they were; update scripts/app_names.py")
    colours = {m[2]: clubs[(i + 2) % len(clubs)][4] for i, m in enumerate(clubs)}
    codes = {m[2]: CODES.get(CLUBS[m[2]], CLUBS[m[2]][:3].upper()) for m in clubs}
    return row.sub(lambda m: f"{m[1]}{m[2]}{m[1]}: ['{codes[m[2]]}', {colours[m[2]]}]" if m[2] in colours else m[0], js)


def words(s: str) -> str:
    for a, b in WORDS.items():
        s = s.replace(a, b)
    return s


def page(name: str, s: str) -> str:
    """One file of webui/."""
    s = words(s)
    if name == "about.js":
        if s.count("ABOUT_NAMES = 'real'") != 1:
            raise SystemExit("webui/about.js: ABOUT_NAMES has moved; update scripts/app_names.py")
        s = s.replace("ABOUT_NAMES = 'real'", "ABOUT_NAMES = 'made-up'")
    if name == "teams.js":
        s = team_table(s)
    if name == "matchday.js":
        lines = s.split("\n")
        kept = [x for x in lines if not any(p in x for p in FACTS)]
        if len(lines) - len(kept) != len(FACTS):
            raise SystemExit("webui/matchday.js: the facts about players have changed; update scripts/app_names.py")
        s = "\n".join(kept)
    return text(s)


def left(s: str) -> list[str]:
    """Real names still in a text: must be none."""
    find = _find(s)
    return sorted(({m[0] for m in find.finditer(s)} if find else set()) | {p for p in (*FACTS, *BRANDS) if p in s})
