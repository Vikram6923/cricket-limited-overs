"""The recorded sounds of the 3D view (webui/sounds, scripts/build_sounds.py): the files are small, whole and served,
every cue lies inside them, the credits their licences ask for are in the README, and webui/b3sound.js plays them (and
the made sounds without them: tests/sounds.js)."""
from __future__ import annotations

import ast
import json
import subprocess
import sys
import wave
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
HERE = ROOT / "webui" / "sounds"


def test_files() -> None:
    cues = json.loads((HERE / "cues.json").read_text(encoding="utf-8"))
    with wave.open(str(HERE / "hits.wav")) as w:
        sr, n, raw = w.getframerate(), w.getnframes(), w.readframes(w.getnframes())
        assert w.getnchannels() == 1 and w.getsampwidth() == 2
    x = memoryview(raw).cast("h")
    assert {k: len(v) for k, v in cues["hits"].items()} == {"middle": 6, "block": 5, "edge": 1}
    for kind, list_ in cues["hits"].items():
        for at, length in list_:
            a, b = round(at * sr), round((at + length) * sr)
            assert b <= n, kind
            clip = [abs(v) for v in x[a:b]]
            peak = max(clip)
            assert 8000 < peak < 32700, (kind, peak)                       # loud enough, not clipped
            assert clip.index(peak) < 0.008 * sr, kind                     # heard at once: the bat's on the ball now
            assert max(clip[-20:]) < 0.02 * peak, kind                     # no click at its end
    assert (HERE / "crowd.mp3").read_bytes()[:3] == b"ID3"
    assert sum(f.stat().st_size for f in HERE.iterdir()) < 700_000
    # 64 kbit/s: the length follows from the size
    length = (HERE / "crowd.mp3").stat().st_size * 8 / 64000
    assert set(cues["crowd"]) == {"bed", "roar", "cheer", "rise", "ooh", "clap", "horns"}
    spans = sorted((at, at + dur) for v in cues["crowd"].values() for at, dur in v)
    assert spans[-1][1] <= length + 0.2
    assert all(b0 <= a1 for (_, b0), (a1, _) in zip(spans, spans[1:]))


def test_credits() -> None:
    tree = ast.parse((ROOT / "scripts" / "build_sounds.py").read_text(encoding="utf-8"))
    names = {"AC": "Acabashi", "BY_SA": "CC BY-SA 4.0"}
    node = next(n for n in tree.body if isinstance(n, ast.Assign) and getattr(n.targets[0], "id", "") == "SOURCES")
    readme = (ROOT / "README.md").read_text(encoding="utf-8")
    doc = (ROOT / "docs" / "sound.md").read_text(encoding="utf-8")
    for v in node.value.values:
        _, title, author, licence = [names[e.id] if isinstance(e, ast.Name) else e.value for e in v.elts]
        assert title in doc, title
        assert author in readme and licence.lower() in readme.lower(), title
    assert "`webui/sounds/`" in readme.split("Code licence:")[1].split("\n\n")[0]


def test_served() -> None:
    from web_ui import app
    c = app.test_client()
    for f in HERE.iterdir():
        r = c.get(f"/ui/sounds/{f.name}")
        assert r.status_code == 200 and r.data == f.read_bytes(), f.name


def test_player() -> None:
    subprocess.run(["node", str(ROOT / "tests" / "sounds.js")], check=True, timeout=60)


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            fn()
            print("ok", name)
