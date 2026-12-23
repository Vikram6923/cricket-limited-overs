"""Builds the 3D view's sky and the fine surface detail on the pitch, the grass, the pads and the bat
(webui/b3tex/), from free Poly Haven assets (CC0: no conditions; polyhaven.com credits its authors, and so does the
README).

    sky_day.jpg        the day sky behind the stands: Kloofendal 48d Partly Cloudy (Pure Sky), by Greg Zaal and
                       Jarod Guest, the half above the horizon, turned so its sun is where the view's sun is. Not
                       KTX2: the card's formats draw soft cloud in 4 x 4 blocks, which showed over the stands
    sky_env.hdr        the same sky, small (256 x 128) and linear, without the sun's disc: bat3d.js lays it over
                       the stands and the grass for the light all round (envMap)
    <surface>_n.ktx2   a tiling normal map (UASTC, mipmapped): the bumps a surface's own picture cannot show
    <surface>_r.ktx2   its roughness (ETC1S, mipmapped; three.js reads the green channel), for the pads and the bat:
                       the ground has no shine

The colours stay bat3d.js's own (the pitch's wear and cracks, the mowing stripes, the bat's stickers); these add
the relief and the shine on top. KTX2 stays compressed on the graphics card (a quarter to an eighth of the memory
of a JPEG once decoded) and is read by three.js's KTX2Loader.

The encoder is Basis Universal's (Apache-2.0), run under Node from data/raw/tools/basisu_st.wasm, or KTX-Software's
toktx if it is on the PATH. Downloads go to data/raw/surfaces/ and are kept.

    python scripts/build_surfaces.py
"""
from __future__ import annotations

import json
import math
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

import numpy as np
import requests
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
RAW = ROOT / "data" / "raw" / "surfaces"
TOOLS = ROOT / "data" / "raw" / "tools"
OUT = ROOT / "webui" / "b3tex"
BASISU = TOOLS / "basisu_st.wasm"
BASISU_URL = "https://raw.githubusercontent.com/BinomialLLC/basis_universal/master/bin/basisu_st.wasm"

SKY = "kloofendal_48d_partly_cloudy_puresky"
# Poly Haven texture -> (our name, size in pixels)
SURFACES = {
    "dry_ground_01": ("pitch", 512),       # fine cracks in a dry, rolled surface
    "leafy_grass": ("grass", 512),         # turf seen from above
    "leather_white": ("pad", 512),          # the pads' leather
    "fine_grained_wood": ("willow", 512),   # the bat's grain
}
# where bat3d.js's sun is, seen from the middle of the pitch (sun.position less its target): the sky is turned so
# its own sun is at the same bearing, so the clouds' bright side faces the light the players are lit by
SUN = (-38.0, 62.0, -34.0)


def fetch(url: str, path: Path) -> Path:
    if not path.exists():
        r = requests.get(url, timeout=120)
        r.raise_for_status()
        path.write_bytes(r.content)
    return path


def poly_files(asset: str) -> dict:
    p = RAW / f"{asset}.json"
    if not p.exists():
        r = requests.get(f"https://api.polyhaven.com/files/{asset}", timeout=60)
        r.raise_for_status()
        p.write_text(r.text, encoding="utf-8")
    return json.loads(p.read_text(encoding="utf-8"))


# ---------------------------------------------------------------- Radiance .hdr (RGBE)
def read_hdr(path: Path) -> np.ndarray:
    """a Radiance picture as float32 (h, w, 3), row 0 at the top"""
    b = path.read_bytes()
    i = b.index(b"\n\n") + 2
    j = b.index(b"\n", i)
    dims = b[i:j].split()
    h, w = int(dims[1]), int(dims[3])
    pos = j + 1
    out = np.zeros((h, w, 4), np.uint8)
    for y in range(h):
        if b[pos] == 2 and b[pos + 1] == 2 and (b[pos + 2] << 8 | b[pos + 3]) == w:      # run-length rows
            pos += 4
            for c in range(4):
                x = 0
                while x < w:
                    n = b[pos]
                    pos += 1
                    if n > 128:
                        n -= 128
                        out[y, x:x + n, c] = b[pos]
                        pos += 1
                    else:
                        out[y, x:x + n, c] = np.frombuffer(b, np.uint8, n, pos)
                        pos += n
                    x += n
        else:                                                                           # flat rows
            out[y] = np.frombuffer(b, np.uint8, 4 * w, pos).reshape(w, 4)
            pos += 4 * w
    e = out[..., 3].astype(np.int32)
    f = np.where(e > 0, np.ldexp(1.0, e - 136), 0.0).astype(np.float32)
    return out[..., :3].astype(np.float32) * f[..., None]


def write_hdr(path: Path, img: np.ndarray) -> None:
    """flat (not run-length) rows: small pictures only; three.js's HDRLoader reads them"""
    h, w, _ = img.shape
    m = img.max(axis=2)
    e = np.zeros_like(m, np.int32)
    mant, ex = np.frexp(m)
    ok = m > 1e-32
    e[ok] = ex[ok]
    scale = np.where(ok, mant / np.maximum(m, 1e-32) * 256.0, 0.0)
    rgbe = np.zeros((h, w, 4), np.uint8)
    rgbe[..., :3] = np.clip(img * scale[..., None], 0, 255).astype(np.uint8)
    rgbe[..., 3] = np.where(ok, e + 128, 0).astype(np.uint8)
    head = f"#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y {h} +X {w}\n".encode()
    path.write_bytes(head + rgbe.tobytes())


def resize(img: np.ndarray, w: int, h: int) -> np.ndarray:
    """a float picture made smaller by averaging (area), per channel"""
    return np.stack([np.asarray(Image.fromarray(img[..., c]).resize((w, h), Image.BOX)) for c in range(3)], axis=2)


# ---------------------------------------------------------------- the encoder
def encode(src: Path, dst: Path, *opts: str) -> None:
    toktx = shutil.which("toktx")
    if toktx:
        mode = ["--encode", "uastc", "--zcmp", "18"] if "-uastc" in opts else ["--encode", "basis-lz"]
        cs = ["--assign_oetf", "linear"] if "-linear" in opts else ["--assign_oetf", "srgb"]
        subprocess.run([toktx, "--t2", "--genmipmap", *mode, *cs, str(dst), str(src)], check=True)
        return
    fetch(BASISU_URL, BASISU)
    run = Path(__file__).resolve().parent / "wasi_run.mjs"
    with tempfile.TemporaryDirectory() as tmp:
        shutil.copy(src, Path(tmp) / "in.png")
        subprocess.run(["node", "--no-warnings", str(run), str(BASISU), tmp, "-ktx2", "-mipmap", *opts,
                        "-output_file", "out.ktx2", "in.png"], check=True, stdout=subprocess.DEVNULL)
        shutil.copy(Path(tmp) / "out.ktx2", dst)


# ---------------------------------------------------------------- the sky
def sky() -> None:
    url = poly_files(SKY)["hdri"]["2k"]["hdr"]["url"]
    img = read_hdr(fetch(url, RAW / f"{SKY}_2k.hdr"))
    h, w, _ = img.shape
    # its sun: the brightest spot; turned (a whole number of columns) to the view's sun's bearing. three.js reads an
    # equirectangular picture with its middle column looking along +x and u growing towards +z
    lum = img @ np.array([0.2126, 0.7152, 0.0722], np.float32)
    sy, sx = np.unravel_index(np.argmax(lum), lum.shape)
    s = np.array(SUN) / np.linalg.norm(SUN)
    u_want = math.atan2(s[2], s[0]) / (2 * math.pi) + 0.5
    img = np.roll(img, int(round(u_want * w - (sx + 0.5))) % w, axis=1)
    lum = np.roll(lum, int(round(u_want * w - (sx + 0.5))) % w, axis=1)
    el = (0.5 - (sy + 0.5) / h) * 180
    print(f"sky: sun {el:.0f} degrees up (the view's {math.degrees(math.asin(s[1])):.0f}), turned to u {u_want:.3f}")
    # the light all round: small, the sun's disc taken out (bat3d.js's own sun does that, with its shadows)
    sun_free = img.copy()
    sky_level = np.percentile(lum[: h // 2], 99.0)
    hot = lum > sky_level
    sun_free[hot] *= (sky_level / lum[hot])[:, None]
    # scaled so the sky from 15 degrees up averages what bat3d.js's lighting was tuned for (envMap's drawn sky,
    # about 0.62 in linear light), so the light all round changes colour and shape, not strength
    small = resize(sun_free, 256, 128)
    band = small[: int(128 * (0.5 - 15 / 180))] @ np.array([0.2126, 0.7152, 0.0722], np.float32)
    rows = (np.arange(band.shape[0]) + 0.5) / 128
    wgt = np.cos((0.5 - rows) * math.pi)[:, None]                       # each row's share of the sphere
    small *= 0.62 / float((band * wgt).sum() / (wgt.sum() * band.shape[1]))
    write_hdr(OUT / "sky_env.hdr", small)
    # the picture behind the stands: exposed so the open sky reads as a clear afternoon blue, the sun's glow
    # rolled off, sRGB; only the half above the horizon (none of the rest is ever seen)
    top = img[: h // 2]
    expose = 0.72 / np.percentile(top @ np.array([0.2126, 0.7152, 0.0722], np.float32), 60)
    x = top * expose
    x = x / (1 + 0.25 * x)
    srgb = np.where(x <= 0.0031308, 12.92 * x, 1.055 * np.power(np.maximum(x, 0), 1 / 2.4) - 0.055)
    pic = (np.clip(srgb, 0, 1) * 255 + 0.5).astype(np.uint8)
    Image.fromarray(pic).save(OUT / "sky_day.jpg", quality=93, subsampling=0)


# ---------------------------------------------------------------- the surfaces
def surfaces() -> None:
    for asset, (name, size) in SURFACES.items():
        files = poly_files(asset)
        with tempfile.TemporaryDirectory() as tmp:
            for key, suffix, opts in (("nor_gl", "n", ("-uastc", "-uastc_rdo_l", "1.0", "-linear", "-normal_map")),
                                      ("Rough", "r", ("-linear", "-q", "160"))):
                if suffix == "r" and name in ("pitch", "grass"):
                    continue
                url = files[key]["1k"]["jpg"]["url"]
                src = fetch(url, RAW / url.rsplit("/", 1)[1])
                im = Image.open(src).convert("RGB")
                if im.width != size:
                    im = im.resize((size, size), Image.LANCZOS)
                p = Path(tmp) / f"{name}_{suffix}.png"
                im.save(p)
                encode(p, OUT / f"{name}_{suffix}.ktx2", *opts)


def main() -> None:
    RAW.mkdir(parents=True, exist_ok=True)
    TOOLS.mkdir(parents=True, exist_ok=True)
    sky()
    surfaces()
    for p in sorted(OUT.glob("*.ktx2")) + [OUT / "sky_env.hdr", OUT / "sky_day.jpg"]:
        print(f"{p.name:18s} {p.stat().st_size / 1024:7.0f} KB")


if __name__ == "__main__":
    sys.exit(main())
