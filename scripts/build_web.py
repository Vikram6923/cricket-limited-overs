"""The simulator as a website with no server behind it (docs/rust_rewrite_plan.md, phase 9): the pages, the engine as
WebAssembly and the data it reads, in one folder any static host or phone shell can serve from its root.

    python scripts/build_web.py [--out dist/web] [--no-wasm] [--names made-up] [--no-share-alike]

    index.html, ui/        webui/, with webui/offline/page.js first: /api/ calls go to the engine in a web worker, and
                           webui/offline/names.js last: the player names editor
    cricket.wasm           rust/cricket-wasm (needs: rustup target add wasm32-unknown-unknown)
    sw.js                  webui/offline/sw.js with the list of all of this: it keeps the site for when there is no
                           network (https or localhost only)
    data/                  what the engine reads of data/, without the fields it does not; files.json: what is fetched
                           at the start
    build.json             which names it was built with

--names made-up: clubs and competitions get made-up names and players altered ones, for an app store (scripts/app_names.py).
--no-share-alike: without the recordings and captured strokes under CC BY-SA, whose terms an App Store copy may break
(docs/store/guide.md). The game then makes the sounds and the strokes itself, as it does where a file is missing.
--no-wasm: only the pages and data, to try them with scripts/offline_bridge.py.
"""
from __future__ import annotations

import argparse
import gzip
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
from pathlib import Path

import app_names

ROOT = Path(__file__).resolve().parent.parent
FMTS = ("t20", "odi", "test")
WHOLE = ("league_seasons.json", "domestic_seasons.json", "first_class_seasons.json", "home_grounds.json",
         "venue_hosts.json", "teams_default.json", "ratings_t20_comps.json")
TEXTS = (".js", ".html", ".css", ".json", ".webmanifest")
SHARE_ALIKE = ("sounds", "b3capture.js", "b3appeal.json")
STYLE = ("matches", "runs", "bat_avg", "balls", "wkts", "bowl_avg")


def career(r: dict) -> dict:
    """What the engine reads of a player's raw figures: a year's matches, balls bowled, places in the order and teams
    (his places in all are in engine/positions_*.json)."""
    years = {y: {k: v for k, v in (("m", x.get("m")), ("pos", x.get("pos")), ("teams", x.get("teams")),
                                   ("bowl", {"balls": x["bowl"]["balls"]} if (x.get("bowl") or {}).get("balls") else None))
                 if v is not None} for y, x in (r.get("by_year") or {}).items()}
    return {"by_year": years} if years else {}


def styles(r: dict) -> dict:
    out = {c: {k: r[c][k] for k in STYLE if r[c].get(k) is not None} for c in ("first_class", "list_a") if r.get(c)}
    return out | ({"dob": r["dob"]} if r.get("dob") else {})


def slim(name: str, d):
    if name.startswith("raw_stats/players_"):
        return {p: career(r) for p, r in d.items()}
    if name == "raw_stats/styles.json":
        return {p: s for p, r in d.items() if (s := styles(r))}
    if name == "raw_stats/pre2002_players.json":
        return {p: {k: r.get(k) for k in ("nation", "first", "last", "matches", "nations") if k in r} for p, r in d.items()}
    if name == "raw_stats/afghanistan_players.json":
        return [{"cricsheet_id": r["cricsheet_id"]} for r in d if r.get("cricsheet_id")]
    return d


def data_files() -> list[str]:
    """The data files the three formats read."""
    out = [*WHOLE, "raw_stats/styles.json", "raw_stats/pre2002_players.json", "raw_stats/players_t20_league.json",
           "raw_stats/test_careers.json", "raw_stats/afghanistan_players.json",
           "engine/super_over.json"]
    out += [f"engine/{p.name}" for p in sorted((ROOT / "data" / "engine").glob("test_*.json"))]
    for f in FMTS:
        out += [f"ratings_{f}.json", f"ratings_{f}_years.json", f"raw_stats/players_{f}.json"]
        out += [f"engine/{p.name}" for p in sorted((ROOT / "data" / "engine").glob(f"*_{f}.json"))]
    return out


def write_data(out: Path, made_up: bool = False) -> None:
    files = data_files()
    new = app_names.players() if made_up else {}
    raw = zipped = 0
    for name in files:
        d = json.loads((ROOT / "data" / name).read_text(encoding="utf-8"))
        d = slim(name, d)
        s = json.dumps(app_names.data(name, d, new) if made_up else d, ensure_ascii=False, separators=(",", ":"))
        b = (app_names.text(s) if made_up else s).encode("utf-8")
        p = out / name
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_bytes(b)
        raw, zipped = raw + len(b), zipped + len(gzip.compress(b, 6))
    (out / "files.json").write_text(json.dumps(files), encoding="utf-8")
    print(f"data: {len(files)} files, {raw / 1e6:.1f} MB ({zipped / 1e6:.1f} MB gzipped)")


def write_pages(out: Path, made_up: bool = False, share_alike: bool = True) -> None:
    # b3bowl.json: made from a Unity Asset Store pack, which may not be given on as a file (README, Credits)
    shutil.copytree(ROOT / "webui", out / "ui", ignore=shutil.ignore_patterns("index.html", "sw.js", "b3bowl.json",
                                                                              *(() if share_alike else SHARE_ALIKE)))
    page = (ROOT / "webui" / "index.html").read_text(encoding="utf-8")
    first = '<script src="/ui/teams.js"></script>'
    if page.count(first) != 1:
        raise SystemExit("webui/index.html: the first script has changed; update scripts/build_web.py")
    page = page.replace(first, '<script src="/ui/offline/page.js"></script>\n' + first)
    last = '<script src="/ui/app.js"></script>'
    if page.count(last) != 1:
        raise SystemExit("webui/index.html: the last script has changed; update scripts/build_web.py")
    page = page.replace(last, last + '\n<script src="/ui/offline/names.js"></script>')
    if not share_alike:
        tag = '<script src="/ui/b3capture.js"></script>'
        if page.count(tag) != 1:
            raise SystemExit("webui/index.html: b3capture.js has moved; update scripts/build_web.py")
        page = page.replace(tag, "")
        p = out / "ui" / "credits.html"
        whole = p.read_text(encoding="utf-8")
        short = re.sub(r"<section data-share-alike>.*?</section>\n?", "", whole, flags=re.S)
        if short == whole:
            raise SystemExit("webui/credits.html: no share-alike part; update scripts/build_web.py")
        p.write_text(short, encoding="utf-8", newline="\n")
    if made_up:
        page = app_names.page("index.html", page)
        for p in (out / "ui").rglob("*"):
            if p.suffix in TEXTS:
                p.write_text(app_names.page(p.name, p.read_text(encoding="utf-8")), encoding="utf-8", newline="\n")
    (out / "index.html").write_text(page, encoding="utf-8", newline="\n")


def renamed_rust() -> Path:
    """A copy of the engine's source with the made-up names, which the data of such a build needs."""
    to = ROOT / "rust" / "target" / "made-up-names"
    for p in (ROOT / "rust").rglob("*"):
        rel = p.relative_to(ROOT / "rust")
        if rel.parts[0] == "target" or not p.is_file():
            continue
        b = app_names.words(app_names.text(p.read_text(encoding="utf-8"))).encode("utf-8") if p.suffix == ".rs" else p.read_bytes()
        q = to / rel
        if not q.exists() or q.read_bytes() != b:             # an untouched file is not compiled again
            q.parent.mkdir(parents=True, exist_ok=True)
            q.write_bytes(b)
    return to


def check_names(out: Path) -> None:
    """No real name may be left anywhere in a build with made-up ones."""
    bad = {}
    for p in out.rglob("*"):
        if p.suffix in TEXTS or p.suffix == ".wasm":
            s = p.read_bytes().decode("utf-8", errors="replace")
            # the engine's texts lie in the file without a gap between them, so no word ends are asked for there
            found = [n for n in (*app_names.CLUBS, *app_names.BRANDS) if n in s] if p.suffix == ".wasm" else app_names.left(s)
            if found:
                bad[p.relative_to(out).as_posix()] = found[:5]
    if bad:
        raise SystemExit(f"real names are left in the build: {bad}")


def write_wasm(out: Path, made_up: bool = False) -> bool:
    cargo = shutil.which("cargo") or str(Path.home() / ".cargo" / "bin" / ("cargo.exe" if os.name == "nt" else "cargo"))
    src = renamed_rust() if made_up else ROOT / "rust"
    r = subprocess.run([cargo, "build", "-p", "cricket-wasm", "--lib", "--profile", "web", "--target",
                        "wasm32-unknown-unknown"], cwd=src)
    if r.returncode:
        print("\nThe WebAssembly build failed. If the target is missing: rustup target add wasm32-unknown-unknown")
        return False
    built = src / "target" / "wasm32-unknown-unknown" / "web" / "cricket_wasm.wasm"
    shutil.copyfile(built, out / "cricket.wasm")
    b = built.read_bytes()
    print(f"cricket.wasm: {len(b) / 1e6:.2f} MB ({len(gzip.compress(b, 6)) / 1e6:.2f} MB gzipped)")
    return True


def write_sw(out: Path) -> None:
    """Last: the service worker, with every file there is and a hash of it. The page itself is "/" (some hosts send
    /index.html elsewhere, and a browser does not open a page from a kept answer that was sent on)."""
    files = {"/" + p.relative_to(out).as_posix(): hashlib.sha256(p.read_bytes()).hexdigest()[:12]
             for p in sorted(out.rglob("*")) if p.is_file() and p.name != "sw.js"}
    files["/"] = files.pop("/index.html")
    code, empty = (ROOT / "webui" / "offline" / "sw.js").read_text(encoding="utf-8"), "const FILES = {};"
    if code.count(empty) != 1:
        raise SystemExit("webui/offline/sw.js: no place for the files; update scripts/build_web.py")
    (out / "sw.js").write_text(code.replace(empty, f"const FILES = {json.dumps(files, indent=1)};"), encoding="utf-8",
                               newline="\n")


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--out", default=str(ROOT / "dist" / "web"))
    ap.add_argument("--no-wasm", action="store_true")
    ap.add_argument("--names", choices=("real", "made-up"), default="real")
    ap.add_argument("--no-share-alike", action="store_true")
    o = ap.parse_args()
    made_up = o.names == "made-up"
    out = Path(o.out)
    if out.exists() and any(out.iterdir()):
        if not (out / "data" / "files.json").exists():
            raise SystemExit(f"{out} is not a build of this script's: give an empty folder")
        shutil.rmtree(out)
    out.mkdir(parents=True, exist_ok=True)
    write_data(out / "data", made_up)
    write_pages(out, made_up, not o.no_share_alike)
    (out / "build.json").write_text(json.dumps({"names": o.names, "share_alike": not o.no_share_alike}), encoding="utf-8")
    if not o.no_wasm:
        if not write_wasm(out, made_up):
            return 1
    if made_up:
        check_names(out)
    if not o.no_wasm:
        write_sw(out)
    print(f"written to {out}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
