"""Made-up names for an app store build (python scripts/build_web.py --names made-up; why: docs/store/guide.md).

The stores take an app down when a league, club or player's agent shows that it uses names it has no right to. This
renames all of them in a copy of what is built (the Rust code, the data, the pages), so a name means the same
everywhere and no club's or league's real name is left in the package. Nothing in the project itself is changed.

    clubs, competitions   the tables below. Countries, states, counties and cities keep their names.
    club colours          each club of TEAM_ID (webui/teams.js) gets those of the next club there
    players               the real name with a letter or two changed, so that you can tell who it is meant to be: V Kohli is
                          V Kohri. A word is changed the same way everywhere (every Sharma is a Sherma), and never into
                          one that is part of a real player's name in the data
    grounds               the few that carry a sponsor's, a board's or a politician's name, or a protected one

What stays: the figures are still the real players' figures, and the names still point at them (docs/store/guide.md, 1).
"""
from __future__ import annotations

import hashlib
import json
import re
from collections import Counter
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

# the best-known names, changed by hand: a rule would hit some of them badly. The others: alter()
STARS = dict(x.split(":") for x in """Kohli:Kohri Virat:Virot Tendulkar:Tandulker Sachin:Sachen Dhoni:Dhonu Bumrah:Bumrar Jasprit:Jaspret
    Dravid:Drovid Ganguly:Gangoly Gavaskar:Gavasker Kapil:Kapol Sehwag:Sehwak Yuvraj:Yuvrej Ashwin:Ashwen Jadeja:Jadega Ravindra:Ravindro
    Pant:Panth Rishabh:Rishobh Jaiswal:Jaiswol Gill:Gell Shubman:Shubmen Pandya:Pandyo Hardik:Hardek Shami:Shemi Siraj:Siroj Kumble:Kumbla
    Rohit:Rohet Sharma:Sherma Yadav:Yadov Rahul:Rahol Iyer:Iyar Kishan:Kishun Samson:Samsen
    Warne:Warna Bradman:Bradmen Ponting:Pontang McGrath:McGroth Gilchrist:Gilchrest Maxwell:Maxwoll Starc:Sterc Cummins:Cummens
    Warner:Warnor Lillee:Lilleo Smith:Smeth Hazlewood:Hezlewood Labuschagne:Labuschogne Head:Heed Clarke:Clerke Latham:Lathum
    Botham:Bothem Flintoff:Flintaff Stokes:Stakes Broad:Broard Root:Rooth Buttler:Battler Pietersen:Peetersen Gooch:Goosh Gower:Gowar
    Boycott:Boycatt Trueman:Truemen Grace:Grase Anderson:Andersen Archer:Archar Brook:Broak Bairstow:Bairstaw Cook:Coak
    Lara:Laro Gayle:Goyle Sobers:Sobars Ambrose:Ambrase Walsh:Walshe Richards:Richerds Marshall:Marsholl Holding:Holdeng Garner:Garnor
    Pollard:Pollerd Narine:Narene Bravo:Brava Russell:Russill
    Imran:Imren Wasim:Wasem Waqar:Waqer Afridi:Afredi Babar:Babur Azam:Azem Shaheen:Shaheem Inzamam:Inzamem Miandad:Mianded Akhtar:Akhtor
    Rizwan:Rizwen Kallis:Kallas Steyn:Stayn Rabada:Rabado Donald:Donold Villiers:Villiars Amla:Amlo Klaasen:Kloosen
    Hadlee:Hodlee McCullum:McCullam Williamson:Williamsen Boult:Boalt Southee:Southea
    Jayasuriya:Jayasureya Sangakkara:Sangakkera Jayawardene:Jayawardone Malinga:Malingo Muralitharan:Muralitheran Ranatunga:Ranatonga
    Shakib:Shakeb Tamim:Tamem Mushfiqur:Mushfequr Mustafizur:Mustafezur Rashid:Rashed Nabi:Nabu Flower:Flover Streak:Streek""".split())
COMMON = 12                                       # a word this many players have, or a short one (Joe, Pat), is left as it is if
                                                  # another of the name changes
SWAP = {"a": "eou", "e": "aio", "i": "eau", "o": "aue", "u": "oai",
        "l": "r", "r": "l", "m": "n", "n": "m", "d": "t", "t": "d", "b": "p", "p": "b", "k": "g", "g": "k", "v": "w", "w": "v", "s": "z", "z": "s"}
NOT_A_NAME = re.compile("""cock|cunt|dick|fuck|fuk|shit|piss|slut|whor|rape|anal|anus|arse|ass$|tit$|tits|cum|fag|gay|homo|nig[ge]r|negr|paki|coon|
    kike|jew|spic|chink|porn|sex|poo|turd|wank|twat|boob|peni|vagin|semen|lund|chut|gand|bhos|rand[iy]|madar|haram|kutt|suar|tatti|laud|lod[aeu]$|
    hijr|kafir|kunt|dik|puta|puke|nazi|hitl|satan|devil|dead|kill|bitch|bastard|hell$|slave|dalit|chamar""".replace("\n", "").replace(" ", ""))


WORDS = {                                         # what the pages and the engine promise, where it would no longer be true
    "with real players and real leagues": "with leagues from around the world",
    "real squads": "full squads", "Real squads for": "Full squads for", "real season": "past season",
    "real league season": "past league season", "Captain a real $": "Captain a $", "real {label} season": "{label} season",
    "real debutants, then made-up youngsters, arrive": "young players arrive", "’ real records": "’ records",
    "Real winner:": "That season's winner:", "Real champions:": "That season's champions:", "`real ${esc(": "`that season, ${esc(",
}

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


def _changed(part: str):
    """`part` with one letter changed, every way that can still be said aloud, the best first: late in the word, so it
    begins like the real one."""
    vowel = lambda i: 0 <= i < len(low) and low[i] in "aeiouy"                                          # noqa: E731
    low, ways = part.lower(), []
    for i in range(1, len(low)):
        for to in SWAP.get(low[i], ""):
            if low[i] in "aeiou":
                good = not vowel(i - 1) and not vowel(i + 1) and not (low[i] == "e" and i == len(low) - 1)      # Lance
            else:
                good = vowel(i - 1) and vowel(i + 1)
            order = hashlib.sha256(f"{part} {i} {to}".encode()).hexdigest()
            ways.append((not good, 2 * i < len(low) - 1, order, part[:i] + to + part[i + 1:]))
    yield from (w[-1] for w in sorted(ways) if not w[0])
    yield from (part + x for x in "eaoh" if part[-1].lower() != x)
    yield from (w[-1] for w in sorted(ways) if w[0])


def alter(word: str, taken: set[str]) -> str:
    """Another spelling of one word of a name (the longest part of Inzamam-ul-Haq), not among `taken` (in small letters)."""
    parts = re.split(r"(['-])", word)
    at = max(range(len(parts)), key=lambda i: len(parts[i]))
    options = [STARS[parts[at]]] if parts[at] in STARS else []
    for x in (*options, *_changed(parts[at])):
        new = "".join((*parts[:at], x, *parts[at + 1:]))
        if new.casefold() not in taken and not NOT_A_NAME.search(x.lower()):
            return new
        if options and NOT_A_NAME.search(parts[at].lower()) and new.casefold() not in taken:
            return new                                                                                  # Cummins
    raise SystemExit(f"no other spelling found for {word}")


def _is_word(w: str) -> bool:
    """A part of a name that can be changed: not initials (RG, V.), not a particle (de, van, ul, Jr)."""
    return len(w) > 2 and w[0].isupper() and not w.isupper() and w not in ("Jnr", "Snr", "Van", "Der", "Den", "Bin", "Mac", "Saif-Ul")


def players(data: Path | None = None) -> dict[str, tuple[str, str]]:
    """Each player's (short name, full name) in the app, by id."""
    data = data or ROOT / "data"
    who: dict[str, list] = {}
    for f in ("ratings_t20", "ratings_odi", "ratings_test", "raw_stats/test_careers"):
        d = json.loads((data / f"{f}.json").read_text(encoding="utf-8"))
        for pid, r in d.get("players", d).items():
            w = who.setdefault(pid, [r["name"], None])
            w[1] = w[1] or r.get("full_name")
    clean = lambda n: [w for w in re.sub(r"\s*\(\d+\)$", "", n.strip()).split() if w]                 # noqa: E731
    held = Counter(w for short, full in who.values() for w in {*clean(short), *clean(full or "")})
    taken, new = {w.casefold() for w in held}, {}
    for w in sorted(held, key=lambda w: (w not in STARS, -held[w], w)):                                 # the well known choose first
        if _is_word(w):
            new[w] = alter(w, taken)
            taken.add(new[w].casefold())

    def change(words: list[str], settled: dict[str, bool]) -> dict[str, bool]:
        """Which words change: all but the very common and the short ones; of those the last, if nothing else does."""
        can = [w for w in words if _is_word(w)]
        out = {w: settled.get(w, w in STARS or held[w] < COMMON and len(w) > 4) for w in can}
        if can and not any(out.values()):
            out[can[-1]] = True
        return settled | out

    out = {}
    for pid, (short, full) in who.items():
        a, b = clean(short), clean(full or short)
        which = change(a, {})
        both = change(b, which)
        name, whole = (" ".join(new[w] if s.get(w) else w for w in ws) for ws, s in ((a, which), (b, both)))
        if name == " ".join(a):                    # only initials and particles, or two letters: Xu, D Oh
            name += "e" if name[-1] not in "aeiouy" else "h"
        out[pid] = (name, whole if whole != " ".join(b) else name)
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
