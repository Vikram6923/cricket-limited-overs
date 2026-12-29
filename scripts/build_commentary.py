"""Records the commentary (webui/talk/lines.json) with Google's Gemini voices, once: webui/talk/clips.bin holds one small
Opus file per line, one after another, and clips.json says where each is. The game plays them (webui/b3talk.js) and never calls Google.

    python scripts/build_commentary.py --voices                 British voices to choose from (needs the key)
    python scripts/build_commentary.py --sample                 one reading of each mood, to judge a voice by
    python scripts/build_commentary.py                          everything not recorded yet, then the two files
    python scripts/build_commentary.py --paste                  no key: prints the texts to paste into Google AI Studio and
                                                                the name to save each download under; then run --pack
    python scripts/build_commentary.py --pack                   only the two files, from the readings there are

The key is read from GEMINI_API_KEY and sent only to Google (get one at aistudio.google.com; the free tier is enough, but has
a daily limit: when it is reached, run this again the next day and it goes on from there). Several lines are read in one
request, a long pause between them, and cut apart at the pauses; a reading that does not fall into the right number of
lines is thrown out and its lines are read in two halves. Readings are kept in data/raw/talk/ (git-ignored). Needs numpy, soundfile and
ffmpeg, on the computer that makes the files only."""
from __future__ import annotations

import argparse
import base64
import hashlib
import json
import os
import subprocess
import sys
import tempfile
import time
from pathlib import Path

import numpy as np
import requests
import soundfile as sf

ROOT = Path(__file__).resolve().parent.parent
TALK = ROOT / "webui" / "talk"
RAW = ROOT / "data" / "raw" / "talk"
API = "https://generativelanguage.googleapis.com/v1beta/"
MODEL = "gemini-3.8-flash-tts"
CALLER, EXPERT = "Fenrir", "Charon"
# Google's guide: a short style and nothing in it about accent, age or gender (the voice has those); one feeling at a time
STYLE = {
    "calm": "calm, dry, unhurried",
    "lively": "alert, quick, a little surprised",
    "big": {"rise": "sudden alarm, voice climbing", "boundary": "sudden surprise, then delight",
            "wicket": "sharp shock, then triumph", "joy": "proud, warm, full voice"},
    "expert": "quiet, thoughtful, dry",
}
FEELING = {"air": "rise", "appeal": "rise", "ball": "rise", "four": "boundary", "six": "boundary", "out": "wicket"}      # the rest: joy
BATCH = 14                       # lines in a request: enough to save requests, few enough to cut apart safely
PAUSE = " <long pause> "


class Limit(Exception):
    """Google will not take more today."""


def batches(lines: dict) -> list[dict]:
    """The lines in the lots they are read in: one mood and one feeling in each, BATCH at most, about as many in each."""
    lots: dict = {}
    for m in STYLE:
        for key, k in lines.items():
            if k["mood"] == m:
                f = FEELING.get(key.split(".")[0], "joy") if m == "big" else ""
                lots.setdefault((m, f), []).extend(k["lines"])
    out = []
    for (m, f), texts in lots.items():
        n = -(-len(texts) // BATCH)
        ends = [round(i * len(texts) / n) for i in range(n + 1)]
        out += [{"mood": m, "style": STYLE[m][f] if f else STYLE[m], "texts": texts[a:b]} for a, b in zip(ends, ends[1:])]
    return out


def path_of(b: dict, voice: str) -> Path:
    h = hashlib.sha1("|".join([voice, *b["texts"]]).encode()).hexdigest()[:8]
    return RAW / f"{b['mood']}-{len(b['texts'])}-{h}.wav"


def key() -> str:
    k = os.environ.get("GEMINI_API_KEY", "")
    if not k:
        sys.exit("Set GEMINI_API_KEY first (a key from aistudio.google.com), or use --paste.")
    return k


def read(b: dict, voice: str) -> bytes:
    """One request to Google: the WAV of these lines, a long pause between them."""
    body = {
        "model": MODEL,
        "input": [{"type": "user_input", "content": [{
            "type": "text", "text": PAUSE.join(b["texts"]),
            "annotations": [{"type": "speech_metadata", "style": b["style"]}]}]}],
        "response_format": {"type": "audio"},
        "generation_config": {"speech_config": [{"voice": voice}]},
    }
    for wait in (20, 60, None):
        r = requests.post(API + "interactions", json=body, headers={"x-goog-api-key": key()}, timeout=240)
        if r.status_code == 429 or r.status_code >= 500:
            if wait is None:
                raise Limit(f"Google answered {r.status_code}: {r.text[:300]}")
            time.sleep(wait)
            continue
        if not r.ok:
            sys.exit(f"Google answered {r.status_code}: {r.text[:600]}")
        for step in r.json().get("steps", []):
            for c in step.get("content", []) if step.get("type") == "model_output" else []:
                if c.get("type") == "audio":
                    return base64.b64decode(c["data"])
        sys.exit("No audio in Google's answer: " + r.text[:600])


def piece(x: np.ndarray, sr: int, a: int, b: int) -> np.ndarray:
    """From a to b, in hundredths of a second, with a little air at the end (consonants are quiet) and soft edges."""
    hop = sr // 100
    c = x[max(0, (a - 3) * hop):(b + 12) * hop].copy()
    k = min(len(c) // 2, hop)
    c[:k] *= np.linspace(0, 1, k)
    c[-k:] *= np.linspace(1, 0, k)
    return c


def cut(x: np.ndarray, sr: int, n: int) -> list[np.ndarray] | None:
    """The n lines of a reading, cut at its n - 1 longest silences; None if those do not stand out from the rest."""
    hop = sr // 100
    m = len(x) // hop
    level = np.sqrt((x[:m * hop].reshape(m, hop) ** 2).mean(1))
    loud = np.flatnonzero(level > max(0.004, 0.03 * np.percentile(level, 98)))
    if not len(loud):
        return None
    gaps = sorted(((b - a, a, b) for a, b in zip(loud, loud[1:]) if b - a > 12), reverse=True)
    if len(gaps) < n - 1:
        return None
    if n > 1 and (gaps[n - 2][0] < 45 or (len(gaps) >= n and gaps[n - 1][0] > 0.8 * gaps[n - 2][0])):
        return None
    marks = sorted((a, b) for _, a, b in gaps[:n - 1])
    ends = [loud[0], *(v for g in marks for v in g), loud[-1]]
    out = []
    for a, b in zip(ends[::2], ends[1::2]):
        out.append(piece(x, sr, a, b))
    # a line far too short or long for its place is a wrong cut
    return out if all(0.2 < len(c) / sr < 9 for c in out) else None


def fits(clips: list[np.ndarray], sr: int, texts: list[str]) -> bool:
    """Is each clip about as long as its words? (two lines run together and one split in two would pass the count)"""
    pace = np.array([len(c) / sr / (6 + len(t)) for c, t in zip(clips, texts)])
    return bool((pace < 2.6 * np.median(pace)).all() and (pace > np.median(pace) / 2.6).all())


def load(b: dict, voice: str) -> tuple[list[np.ndarray], int] | None:
    p = path_of(b, voice)
    if not p.exists():
        return None
    x, sr = sf.read(p, always_2d=True)
    clips = cut(x.mean(1), sr, len(b["texts"]))
    return (clips, sr) if clips and fits(clips, sr, b["texts"]) else None


def record(b: dict, voice: str) -> None:
    """Has these lines read, in halves if the whole does not cut well."""
    if load(b, voice):
        return
    half, p = len(b["texts"]) // 2, path_of(b, voice)
    if not p.exists():
        print(f"  {b['mood']}: {len(b['texts'])} lines", flush=True)
        p.write_bytes(read(b, voice))
        if load(b, voice):
            return
    if half:
        for part in (b["texts"][:half], b["texts"][half:]):
            record({**b, "texts": part}, voice)
    else:
        print("  cannot use the reading of:", b["texts"][0])


def found(b: dict, voice: str) -> dict:
    """The clips there are of these lines: {text: (samples, rate)}."""
    got = load(b, voice)
    if got:
        return {t: (c, got[1]) for t, c in zip(b["texts"], got[0])}
    half = len(b["texts"]) // 2
    return {**found({**b, "texts": b["texts"][:half]}, voice), **found({**b, "texts": b["texts"][half:]}, voice)} if half else {}


OPUS = ["-c:a", "libopus", "-b:a", "16k", "-application", "voip", "-frame_duration", "60", "-map_metadata", "-1",
        "-fflags", "+bitexact", "-flags:a", "+bitexact"]     # 16 kbit/s: under half the size of a 40 kbit/s MP3, the voice as clear


def opus(x: np.ndarray, sr: int, loud: float) -> bytes:
    rms = np.sqrt((x[abs(x) > 0.02 * abs(x).max()] ** 2).mean())
    x = np.tanh(x / rms * loud * 1.1) / 1.1                               # all lines as loud as their mood, peaks rounded off
    with tempfile.TemporaryDirectory() as d:
        sf.write(Path(d) / "a.wav", x, sr)
        subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", str(Path(d) / "a.wav"), "-ac", "1", "-ar", "24000", *OPUS,
                        str(Path(d) / "a.ogg")], check=True)
        return (Path(d) / "a.ogg").read_bytes()


def pack(lines: dict, voices: dict, out: Path = TALK) -> int:
    clips, blob = {}, b""
    for b in batches(lines):
        got: dict = {}
        for i, v in enumerate(voices[b["mood"]].split(",")):                 # (several callers: the first who has the line)
            got = {**{t: (*c, i) for t, c in found(b, v).items()}, **got}
        for text, (x, sr, who) in got.items():
            data = opus(x, sr, {"calm": 0.13, "lively": 0.16, "big": 0.2, "expert": 0.13}[b["mood"]])
            clips[text] = [len(blob), len(data), round(len(x) / sr, 2), *([who] if who else [])]
            blob += data
    (out / "clips.bin").write_bytes(blob)
    head = json.dumps({"model": MODEL, "caller": voices["big"], "expert": voices["expert"]})[1:-1]
    rows = ",\n".join(f"  {json.dumps(t)}: {json.dumps(v)}" for t, v in clips.items())
    (out / "clips.json").write_text(f'{{{head}, "clips": {{\n{rows}\n}}}}\n', encoding="utf-8", newline="\n")
    return len(clips)


def main() -> None:
    a = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    a.add_argument("--caller", default=CALLER)
    a.add_argument("--expert", default=EXPERT)
    for f in ("voices", "sample", "paste", "pack"):
        a.add_argument("--" + f, action="store_true")
    o = a.parse_args()
    RAW.mkdir(parents=True, exist_ok=True)
    lines = json.loads((TALK / "lines.json").read_text(encoding="utf-8"))
    voices = {m: o.expert if m == "expert" else o.caller for m in STYLE}
    todo = batches(lines)
    total = sum(len(b["texts"]) for b in todo)
    if o.voices:
        r = requests.get(API + "voices", params={"language_code": "en-GB"}, headers={"x-goog-api-key": key()}, timeout=60)
        print(r.text[:20000])
        return
    if o.sample:
        for m in STYLE:
            b = next(b for b in todo if b["mood"] == m)
            b = {**b, "texts": b["texts"][:5]}
            p = RAW / f"sample-{voices[m]}-{m}.wav"
            p.write_bytes(read(b, voices[m]))
            print(p)
        return
    if o.paste:
        for b in todo:
            if len(found(b, voices[b["mood"]])) < len(b["texts"]):
                print(f"\n=== voice {voices[b['mood']]}, save as {path_of(b, voices[b['mood']])}\nstyle: {b['style']}\n{PAUSE.join(b['texts'])}")
        return
    if not o.pack:
        try:
            for i, b in enumerate(todo, 1):
                print(f"{i} of {len(todo)}")
                record(b, voices[b["mood"]])
        except Limit as e:
            print(f"{e}\nStopped at today's limit. Run this again tomorrow: it goes on from here.")
    n = pack(lines, voices)
    print(f"{n} of {total} lines recorded, {(TALK / 'clips.bin').stat().st_size / 1e6:.1f} MB")


if __name__ == "__main__":
    main()
