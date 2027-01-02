"""The names of an app store build (scripts/app_names.py): none real is left, and the same name everywhere."""
import json
import re
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))

import app_names as A  # noqa: E402
import build_web  # noqa: E402


def read(name):
    return json.loads((ROOT / "data" / name).read_text(encoding="utf-8"))


def test_every_club_has_a_name_of_its_own():
    for table in (A.CLUBS, A.GROUNDS):
        assert len(set(table.values())) == len(table)
    clubs = {re.sub(r" \d{4}(-\d\d)?$", "", t["name"]) for lg in (*read("league_seasons.json").values(), *read("first_class_seasons.json").values())
             for s in lg["seasons"] for t in s["teams"]}
    # what is not renamed is a place: a county, a state, a province
    places = {"Auckland", "Canterbury", "Central Districts", "Northern Districts", "Otago", "Wellington", "Durham", "Essex", "Glamorgan",
              "Kent", "Somerset", "Surrey", "Sussex", "Middlesex", "New South Wales", "Queensland", "South Australia", "Tasmania",
              "Victoria", "Western Australia"}
    assert not {c for c in clubs - set(A.CLUBS) - places if not c.endswith("shire")}
    assert not clubs & set(A.CLUBS.values())


def test_players():
    new = A.players()
    assert new == A.players()                                              # the same in every build
    real = {n.casefold() for f in ("t20", "odi", "test") for r in read(f"ratings_{f}.json")["players"].values()
            for n in (r["name"], r.get("full_name")) if n}
    assert not {n.casefold() for pair in new.values() for n in pair} & real
    assert [new[p][0] for p in ("ba607b88", "a343262c", "e087956b", "8a75e999")] == ["V Kohri", "JE Rooth", "BA Stakes", "Babur Azem"]
    assert new["ba607b88"][1] == "Virot Kohri"
    known = {w for r in real for w in r.split()} | {w.casefold() for w in A.STARS.values()}
    changed = {w for pair in new.values() for n in pair for w in n.split() if w.casefold() not in known}
    assert len(changed) > 5000 and not [w for w in changed if A.NOT_A_NAME.search(w.lower())]
    for f in ("t20", "odi", "test"):
        d = A.data(f"ratings_{f}.json", read(f"ratings_{f}.json"), new)
        for pid, r in d["players"].items():
            assert r["name"] == new[pid][0] and "cricinfo_id" not in r and (not r.get("dob") or r["dob"].endswith("-07-01")), pid


def test_altered_words():
    taken = {"kohli", "sharma", "haq"}
    assert A.alter("Kohli", taken) == "Kohri" and A.alter("Kohli", taken | {"kohri"}) not in ("Kohli", "Kohri")
    for w in ("Inzamam-ul-Haq", "O'Brien", "Lee", "Fry", "Morné"):
        new = A.alter(w, {w.casefold()})
        assert new != w and new[0] == w[0] and abs(len(new) - len(w)) <= 1, (w, new)
    assert not A._is_word("RG") and not A._is_word("de") and not A._is_word("V.") and A._is_word("Ali")


def test_text():
    assert A.text("Chennai Super Kings 2024 v Rising Pune Supergiants 2016") == "Chennai Breakers 2024 v Pune Ridgebacks 2016"
    assert A.text("IPL, the Syed Mushtaq Ali Trophy, IPL_X") == "ITL, the State T20 Trophy, IPL_X"
    assert A.text("'Durban\\'s Super Giants'") == "'Durban Surfers'"
    for a, b in A.GROUNDS.items():                                         # a ground's key follows its name
        assert A.text(json.dumps({A.ground_key(a): a}, ensure_ascii=False)) == json.dumps({A.ground_key(b): b}, ensure_ascii=False)
    assert A.left("the IPL") == ["IPL"] and not A.left("the ITL")


def test_words():
    """Each of the sentences is still there to be changed."""
    src = [p for p in (ROOT / "webui").rglob("*") if p.suffix in (".js", ".html")] + list((ROOT / "rust").glob("cricket-*/src/*.rs"))
    whole = "\n".join(p.read_text(encoding="utf-8") for p in src)
    assert not [w for w in A.WORDS if w not in whole]


def test_pages():
    with tempfile.TemporaryDirectory() as d:
        build_web.write_pages(Path(d), made_up=True, share_alike=False)
        for p in Path(d).rglob("*"):
            if p.suffix in build_web.TEXTS:
                assert not A.left(p.read_text(encoding="utf-8")), p.name
        ui = Path(d) / "ui"
        teams = (ui / "teams.js").read_text(encoding="utf-8")
        assert "'Chennai Breakers': ['CHE'" in teams and "'India': ['IND'" in teams
        assert "ABOUT_NAMES = 'made-up'" in (ui / "about.js").read_text(encoding="utf-8")
        for name in build_web.SHARE_ALIKE:
            assert not (ui / name).exists(), name
        assert "b3capture" not in (Path(d) / "index.html").read_text(encoding="utf-8")
        credits = (ui / "credits.html").read_text(encoding="utf-8")
        assert "Acabashi" not in credits and "Cricsheet" in credits


def test_the_project_keeps_its_names():
    with tempfile.TemporaryDirectory() as d:
        build_web.write_pages(Path(d))
        ui = Path(d) / "ui"
        assert "Chennai Super Kings" in (ui / "teams.js").read_text(encoding="utf-8") and (ui / "b3capture.js").exists()
        assert not (ui / "b3bowl.json").exists() and "Acabashi" in (ui / "credits.html").read_text(encoding="utf-8")


if __name__ == "__main__":
    for name, f in list(globals().items()):
        if name.startswith("test_"):
            f()
            print("ok", name)
