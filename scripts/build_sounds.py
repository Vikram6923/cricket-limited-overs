"""Builds the recorded sounds of the 3D view (webui/sounds/) from free recordings on Wikimedia Commons.

    python scripts/build_sounds.py          # needs ffmpeg, numpy and scipy (this script only; the game needs none)

hits.wav    the ball on the bat, cut out of films of club matches: middled shots, blocks and one real edge. Which knock
            in a film is the bat was checked against its pictures (docs/sound.md). A WAV, because MP3 smears an attack.
crowd.mp3   a murmur that loops, cheers, a crowd rising, oohs, applause, and the trumpets of a World Cup semi-final.
cues.json   where each sound is in those two files, in seconds.

The recordings are kept in data/raw/sound/src (downloaded if they are not there). They are CC BY-SA 4.0, CC BY 4.0,
CC BY 3.0 and public domain (SOURCES below, README "Data, credits and licences"), so the files in webui/sounds are
CC BY-SA 4.0, not MIT like the code."""
import json
import subprocess
import sys
import time
import urllib.parse
import urllib.request
import wave
from pathlib import Path

import numpy as np
from scipy import signal

ROOT = Path(__file__).resolve().parents[1]
SRC, OUT = ROOT / "data/raw/sound/src", ROOT / "webui/sounds"
SR, HIT_SR = 48000, 32000
AC, BY_SA = "Acabashi", "CC BY-SA 4.0"
# file kept as, title on Commons, author, licence
SOURCES = {
    "aythorpe": ("10.webm", "Aythorpe Roding CC v Terling CC, Essex, England Video 4 bowler hit for six.webm", AC, BY_SA),
    "bayford": ("55.webm", "Old Markonians CC v Bucks Cricket select XI at Bayford, Herts, England 199.webm", AC, BY_SA),
    "willingale": ("65.webm", "Willingale CC v Willow Herbs Mountnessing CC at Willingale, Essex 080.webm", AC, BY_SA),
    "epping": ("37.webm", "Epping Foresters CC v High Beach CC at Epping, Essex, England 085.webm", AC, BY_SA),
    "hatfield": ("43.webm", "Hatfield Heath CC v Potter Street & Church Langley CC Video 4 pull shot.webm", AC, BY_SA),
    "bohemians": ("13.webm", "Bohemians CC v Pimlico Strollers CC at Crouch End, London, England 58.webm", AC, BY_SA),
    "crouchend": ("29.webm", "Crouch End CC v North London CC at Crouch End, Haringey London Video 1.webm", AC, BY_SA),
    "maccabi": ("27.webm", "Crouch End CC v London Maccabi Vale CC at Crouch End, Haringey, London 03.webm", AC, BY_SA),
    "middlesex": ("52.webm", "North Middlesex CC v Tetherdown Trundlers CC at Crouch End, Haringey, London 056.webm", AC, BY_SA),
    "acton": ("50.webm", "North London CC v Acton CC at Crouch End, Haringey, London, England Video 3.webm", AC, BY_SA),
    "vienna": ("62.ogg", "WWS FootballAustriavs.Sweden.ogg", "Work With Sounds / Torsten Nilsson", "CC BY 4.0"),
    "mohali": ("00.webm", "2011-03-30 - India v Pakistan.ogv", "Veronica Lee", "CC BY 3.0"),
    "applause1": ("04.ogg", "Applause i.ogg", "thore", "public domain"),
    "applause2": ("05.ogg", "Applause ii.ogg", "thore", "public domain"),
    "ohhh": ("54.ogg", "Ohhh ahhh.ogg", "starlite", "public domain"),
}
# kind, recording, when the knock is heard (s), how much of what follows to keep (s): Bayford's has a real echo off the
# trees; the others are cut before the next noise (an echo, the keeper's gloves, a voice)
HITS = [("middle", "aythorpe", 3.083, .10), ("middle", "bayford", 23.551, .16), ("middle", "bayford", 52.464, .16),
        ("middle", "willingale", 1.664, .05), ("middle", "epping", 3.788, .045), ("middle", "hatfield", 4.487, .05),
        ("block", "bayford", 124.899, .12), ("block", "bohemians", 3.618, .05), ("block", "crouchend", 32.859, .036),
        ("block", "maccabi", 4.813, .034), ("block", "middlesex", 9.684, .05), ("edge", "acton", 22.371, .06)]
# kind, recording, from, to, fade in, fade out
CROWD = [("roar", "vienna", 58.25, 67.2, .05, 1.8), ("cheer", "vienna", 130.45, 136.4, .05, 1.6),
         ("cheer", "vienna", 126.1, 130.3, .15, 1.2), ("rise", "vienna", 48.4, 52.9, .4, .6),
         ("clap", "applause2", 1.5, 10.2, .1, 2.5), ("clap", "applause1", .9, 10.4, .1, 1.5), ("horns", "mohali", 1.0, 10.0, .4, 1.5)]


def fetch(name):
    file, title, *_ = SOURCES[name]
    p = SRC / file
    if not p.exists():
        SRC.mkdir(parents=True, exist_ok=True)
        print("downloading", title)
        url = "https://commons.wikimedia.org/wiki/Special:FilePath/" + urllib.parse.quote(title.replace(" ", "_"))
        req = urllib.request.Request(url, headers={"User-Agent": "cricket-sim-sounds/1.0 (build script)"})
        with urllib.request.urlopen(req, timeout=300) as r:
            p.write_bytes(r.read())
        time.sleep(5)
    return p


def load(name, _seen={}):
    if name not in _seen:
        raw = subprocess.run(["ffmpeg", "-v", "error", "-i", str(fetch(name)), "-vn", "-ac", "1", "-ar", str(SR), "-f", "f32le", "-"],
                             capture_output=True, check=True).stdout
        _seen[name] = np.frombuffer(raw, "<f4").astype(float)
    return _seen[name]


def highpass(x, f):
    return signal.sosfiltfilt(signal.butter(2, f, "high", fs=SR, output="sos"), x)


def hit(name, t, dur, pre=.002, gate=1.6):
    """one knock: from where its attack starts, without the wind and voices heard in the half second before it"""
    x = highpass(load(name), 110)
    y = np.abs(signal.sosfilt(signal.butter(4, [700, 9000], "band", fs=SR, output="sos"), x))
    a = int((t - .012) * SR)
    p = a + int(np.argmax(y[a:int((t + .02) * SR)]))
    s = p
    while s > p - int(.006 * SR) and y[max(0, s - 24):s].max() > .12 * y[p]:
        s -= 12
    lo = max(0, s - int(.5 * SR))
    f, tt, Z = signal.stft(x[lo:s + int((dur + .1) * SR)], SR, nperseg=256, noverlap=192)
    back = np.sqrt((np.abs(Z[:, tt < (s - lo) / SR - .02]) ** 2).mean(1, keepdims=True))
    M = np.abs(Z)
    _, o = signal.istft(Z * np.clip((M ** 2 - (gate * back) ** 2) / (M ** 2 + 1e-12), 0, 1) ** .5, SR, nperseg=256, noverlap=192)
    q = s - lo - int(pre * SR)
    o = o[q:q + int(dur * SR)].copy()
    k, m = int(.0012 * SR), int(dur * .45 * SR)
    o[:k] *= np.linspace(0, 1, k)
    o[-m:] *= np.cos(np.linspace(0, np.pi / 2, m)) ** 2
    o = signal.resample_poly(o, 2, 3)                          # 48 to 32 kHz: nothing is heard above 14 kHz in these
    o *= .16 / np.sqrt((o[:int(.012 * HIT_SR)] ** 2).mean())    # equally loud, as near as their peaks allow
    return o * min(1, .97 / np.abs(o).max())


def level(x, rms=.1):
    return x * rms / np.sqrt((x ** 2).mean())


def fades(x, a, b):
    x = x.copy()
    a, b = int(a * SR), int(b * SR)
    x[:a] *= np.sin(np.linspace(0, np.pi / 2, a)) ** 2
    x[-b:] *= np.cos(np.linspace(0, np.pi / 2, b)) ** 2
    return x


def murmur():
    """the crowd between balls: 9.5 seconds that join up with themselves, their swells levelled out"""
    x, a, b, k = highpass(load("vienna"), 90), int(24.5 * SR), int(37 * SR), int(.7 * SR)
    e = np.sqrt(signal.fftconvolve(x[a - k:b + k] ** 2, np.hanning(2 * k + 1) / k, "valid"))       # how loud it is, over 0.7 s
    x = x[a:b] / e
    n = int(3 * SR)
    w = np.linspace(0, np.pi / 2, n)
    loop = np.concatenate([x[-n:] * np.cos(w) + x[:n] * np.sin(w), x[n:-n]])
    return level(loop)


def ooh():
    """a few people going "ohhh", heard again from a few dozen places at a few dozen pitches: a stand of them"""
    a = highpass(load("ohhh"), 120)
    rng, out = np.random.default_rng(7), np.zeros(int(3.2 * SR))
    for k in range(36):
        v = a[int(.02 * SR):int(2.1 * SR)] if k % 3 else a[int(2.8 * SR):int(4.35 * SR)]
        r = 2 ** rng.normal(-.06, .16)
        v = np.interp(np.arange(0, len(v) - 1, r), np.arange(len(v)), v)
        d = int(SR * abs(rng.normal(.12, .12)))
        v = v[:len(out) - d] * rng.uniform(.4, 1)
        out[d:d + len(v)] += v
    out = signal.sosfilt(signal.butter(1, 3200, fs=SR, output="sos"), out)      # they are on the far side of a ground
    return level(fades(out, .05, .8))


def save_wav(path, x, sr):
    with wave.open(str(path), "wb") as f:
        f.setparams((1, 2, sr, 0, "NONE", ""))
        f.writeframes((np.clip(x, -1, 1) * 32767).astype("<i2").tobytes())


def build(out=OUT):
    out.mkdir(parents=True, exist_ok=True)
    cues, parts, at = {"hits": {}, "crowd": {}}, [], 0
    for kind, name, t, dur in HITS:
        o = hit(name, t, dur)
        cues["hits"].setdefault(kind, []).append([round(at / HIT_SR, 5), round(len(o) / HIT_SR, 5)])
        parts += [o, np.zeros(int(.02 * HIT_SR))]
        at += len(o) + len(parts[-1])
    save_wav(out / "hits.wav", np.concatenate(parts), HIT_SR)

    gap, parts = np.zeros(int(.25 * SR)), [np.zeros(int(.1 * SR))]
    m, wrap = murmur(), int(.4 * SR)
    # with 0.4 s of itself before and after, the loop joins up even where a decoder leaves MP3's padding in
    parts += [m[-wrap:], m, m[:wrap], gap]
    at = int(.1 * SR) + wrap
    cues["crowd"]["bed"] = [[round(at / SR, 5), round(len(m) / SR, 5)]]
    at += len(m) + wrap + len(gap)
    clips = [(k, level(fades(highpass(load(n), 90)[int(a * SR):int(b * SR)], i, o))) for k, n, a, b, i, o in CROWD]
    for kind, x in clips + [("ooh", ooh())]:
        cues["crowd"].setdefault(kind, []).append([round(at / SR, 5), round(len(x) / SR, 5)])
        parts += [x, gap]
        at += len(x) + len(gap)
    x = np.concatenate(parts)
    x = np.tanh(x / .8) * .8                                    # the odd clap that stands out
    raw = (np.clip(x, -1, 1) * 32767).astype("<i2").tobytes()
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "s16le", "-ar", str(SR), "-ac", "1", "-i", "-", "-ar", "32000", "-b:a", "64k",
                    "-metadata", "title=Cricket crowd sounds", "-metadata", "copyright=CC BY-SA 4.0, sources in README.md",
                    str(out / "crowd.mp3")], input=raw, check=True)
    (out / "cues.json").write_text(json.dumps(cues, separators=(",", ":")) + "\n", encoding="utf-8")
    for f in sorted(out.iterdir()):
        print(f"{f.name:10} {f.stat().st_size / 1024:6.0f} KB")
    print(json.dumps(cues))


if __name__ == "__main__":
    sys.exit(build())
