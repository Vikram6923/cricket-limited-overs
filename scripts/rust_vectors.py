"""Test vectors for the Rust port of Python's random module and number rules (docs/rust_rewrite_plan.md, phase 1).

    python scripts/rust_vectors.py                 write rust/cricket-core/tests/data/{pyrandom,pynumbers}.tsv
    python scripts/rust_vectors.py --dump-gauss D  also write every gauss() value to D/gauss.bin (not committed)

Python is the reference: rust/cricket-core/tests/pyrandom.rs replays the same programs and must produce the same
bytes. Each random case is one seed (every kind the engine uses: ints from 0 to beyond 2**64, crc32 seeds of the
engine's streams, the auction's str seeds) and a program of calls in about the mix the engine makes (random,
choice, uniform, gauss, randrange, randint, choices with and without weights, shuffle, getrandbits). The call
arguments come from a small 64-bit LCG of the case's number, so Rust can make the same program without Python.
Every result is written to a byte stream (b"F" + the float's 8 bytes, b"I" + the int's 16 bytes, little-endian)
and the file keeps its SHA-256. gauss() results go to a stream of their own: they depend on the platform's
cos/sin/log, the rest on nothing but the generator.

The numbers file checks round(x, n), round(x), // and % (ints and floats), sum() and zlib.crc32 the same way.
"""
from __future__ import annotations

import argparse
import hashlib
import math
import platform
import random
import struct
import sys
import zlib
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "rust" / "cricket-core" / "tests" / "data"
M64 = (1 << 64) - 1
OPS = 5000                       # calls per random case


class Args:
    """The arguments of a program: a 64-bit LCG, 31 bits out per call (Rust: tests/pyrandom.rs, `Args`)."""
    def __init__(self, case: int):
        self.s = (case * 0x9E3779B97F4A7C15 + 1) & M64

    def __call__(self) -> int:
        self.s = (self.s * 6364136223846793005 + 1442695040888963407) & M64
        return self.s >> 33


class Stream:
    """Results as bytes, hashed as they go."""
    def __init__(self):
        self.h, self.buf, self.n = hashlib.sha256(), bytearray(), 0

    def f(self, x: float) -> None:
        self.buf += b"F" + struct.pack("<d", x)
        self.n += 1
        self._flush()

    def i(self, v: int) -> None:
        self.buf += b"I" + v.to_bytes(16, "little", signed=True)
        self.n += 1
        self._flush()

    def _flush(self, force: bool = False) -> None:
        if force or len(self.buf) > 1 << 20:
            self.h.update(self.buf)
            self.buf = bytearray()

    def hexdigest(self) -> str:
        self._flush(True)
        return self.h.hexdigest()


def seeds() -> list[tuple[str, int | str]]:
    """(kind, seed): every kind of seed the engine passes to random.Random."""
    out: list[tuple[str, int | str]] = [("int", s) for s in range(200)]
    out += [("int", -s) for s in range(1, 51)]
    out += [("int", v) for v in (2**31 - 1, 2**31, 2**32 - 1, 2**32, 2**32 + 1, 2**53, 2**53 + 1, 2**63 - 1, 2**63,
                                 2**64 - 1, 2**64, 2**64 + 12345, 2**100 + 7, 10**30, -(2**70), 1 << 30)]
    for s in range(120):              # the engine's own streams (match.py, rain.py, conditions.py, test_match.py)
        for key in (f"xi|{s}", f"loose|{s}", f"react|{s}|1", f"react|{s}|2", f"rain|{s}", f"spin|{s}",
                    f"test-captain|{s}", f"test-injury|{s}"):
            out.append(("int", zlib.crc32(key.encode())))
    out += [("int", zlib.crc32(f"900|{n}".encode()) & 0x7FFFFFFF) for n in range(40)]       # tournament._seed
    out += [("int", (zlib.crc32(f"era|1950|{k}".encode()) & 0x7FFFFFFF) ^ 0x5EED) for k in range(20)]  # test_era
    for s in (1, 2, 12345):           # auction.py: f"{seed}|{t}|{id}" and f"{seed}|report"
        for t in ("Mumbai Indians", "Chennai Super Kings", "Punjab Kings"):
            for pid in ("ba607b88", "462411b3", "8a75e999", "dbe50b21"):
                out.append(("str", f"{s}|{t}|{pid}"))
    out += [("str", f"{s}|report") for s in range(20)]
    out += [("str", ""), ("str", "Zahir Khan|Ålborg|ü|é"), ("str", "x" * 300)]
    return out


def program(rng: random.Random, a: Args, main: Stream, gauss: Stream, dump: bytearray | None) -> None:
    """OPS calls in about the engine's mix; the same program in Rust: tests/pyrandom.rs, `program`."""
    for _ in range(OPS):
        r = a() % 100
        if r < 35:
            main.f(rng.random())
        elif r < 50:
            main.i(rng.choice(range(1 + a() % 30)))
        elif r < 57:
            lo = (a() % 2001 - 1000) * 0.37
            hi = lo + (a() % 4001) * 0.0625
            main.f(rng.uniform(lo, hi))
        elif r < 66:
            mu = (a() % 201 - 100) * 0.25
            sigma = (a() % 40 + 1) * 0.125
            g = rng.gauss(mu, sigma)
            gauss.f(g)
            if dump is not None:
                dump += struct.pack("<d", g)
        elif r < 70:
            main.i(rng.randrange(1 + a() % 1000))
        elif r < 72:
            start = a() % 2001 - 1000
            main.i(rng.randrange(start, start + 1 + a() % 500))
        elif r < 74:
            start = a() % 201 - 100
            step = (1 + a() % 7) * (1 if a() % 2 else -1)
            main.i(rng.randrange(start, start + step * (1 + a() % 40), step))
        elif r < 77:
            lo = a() % 21 - 10
            main.i(rng.randint(lo, lo + a() % 50))
        elif r < 84:
            n, k = 1 + a() % 25, 1 + a() % 6
            w = []
            for _ in range(n):
                if a() % 4 == 0:
                    w.append(0.0)
                else:
                    x = a() * 2.0 ** -31
                    w.append(x * (1 + a() % 8))
            if not any(w):
                w[0] = 1.0
            for v in rng.choices(range(n), weights=w, k=k):
                main.i(v)
        elif r < 87:
            n, k = 1 + a() % 40, 1 + a() % 6
            for v in rng.choices(range(n), k=k):
                main.i(v)
        elif r < 91:
            lst = list(range(a() % 25))
            rng.shuffle(lst)
            for v in lst:
                main.i(v)
        elif r < 96:
            main.i(rng.getrandbits(1 + a() % 64))
        elif r < 98:
            hi_ = a()
            main.i(rng.randrange(1 + ((hi_ << 31) | a())))
        else:
            main.i(rng.choice(range(1 + a() % 100000)))


def magnitude_hex(v: int) -> str:
    v = abs(v)
    return v.to_bytes(max(1, (v.bit_length() + 7) // 8), "big").hex()


def write_random(dump_dir: Path | None) -> None:
    rows = []
    dump = bytearray() if dump_dir else None
    total = 0
    for case, (kind, seed) in enumerate(seeds()):
        rng = random.Random(seed)
        probe = random.Random(seed)
        first = [struct.pack("<d", probe.random()).hex() for _ in range(3)] + [str(probe.getrandbits(32))
                                                                               for _ in range(3)]
        main, gauss = Stream(), Stream()
        program(rng, Args(case), main, gauss, dump)
        total += main.n + gauss.n
        seed_txt = seed if kind == "str" else ("-" if seed < 0 else "") + magnitude_hex(seed)
        rows.append("\t".join([kind, str(seed_txt), str(main.n), main.hexdigest(), str(gauss.n), gauss.hexdigest(),
                               ",".join(first)]))
    head = [f"# written by scripts/rust_vectors.py with Python {platform.python_version()} on {platform.system()} "
            f"({sys.platform}); {len(rows)} cases, {OPS} calls each, {total} results",
            "# kind\tseed (int: sign + big-endian hex of |seed|; str: as is)\tresults\tsha256\tgauss results\t"
            "gauss sha256\tfirst three random() as f64 hex (LE), then three getrandbits(32)"]
    (OUT / "pyrandom.tsv").write_text("\n".join(head + rows) + "\n", encoding="utf-8")
    print(f"pyrandom.tsv: {len(rows)} cases, {total} results")
    if dump_dir:
        dump_dir.mkdir(parents=True, exist_ok=True)
        (dump_dir / "gauss.bin").write_bytes(bytes(dump))
        print(f"gauss.bin: {len(dump) // 8} values")


def write_numbers() -> None:
    a = Args(10**6)
    out = []

    # round(x, n) and round(x): ordinary doubles, exact ties at n digits, and decimal-looking values (2.675)
    s = Stream()
    n_round = 10_000_000
    for _ in range(n_round):
        kind, d = a() % 3, a() % 7
        if kind == 0:
            m = (a() << 21) ^ a()
            m &= (1 << 52) - 1
            x = math.ldexp(1 + m / 2**52, a() % 61 - 30)
        elif kind == 1:
            x = a() % 1000 + (2 * (a() % 2**d) + 1) / 2 ** (d + 1)
        else:
            x = (a() % 100000) / 10 ** (d + 1)
        if a() % 2:
            x = -x
        s.f(round(x, d))
        s.i(round(x))
    out.append(("round", n_round, s.n, s.hexdigest()))

    # // and % on ints and floats, with negative numbers and zero
    s = Stream()
    n_div = 1_000_000
    for _ in range(n_div):
        p, q = a() % 20001 - 10000, a() % 199 - 99
        q = q or 7
        s.i(p // q)
        s.i(p % q)
        x, y = (a() % 20001 - 10000) * 0.13, (a() % 2001 - 1000) * 0.07
        y = y or 0.5
        s.f(x // y)
        s.f(x % y)
    out.append(("divmod", n_div, s.n, s.hexdigest()))

    # sum() of floats (Python 3.10 adds left to right)
    s = Stream()
    n_sum = 100_000
    for _ in range(n_sum):
        xs = [(a() % 2000001 - 1000000) * 1e-3 * (a() % 9 + 1) for _ in range(1 + a() % 20)]
        s.f(sum(xs))
    out.append(("sum", n_sum, s.n, s.hexdigest()))

    # zlib.crc32 of the engine's seed strings
    s = Stream()
    n_crc = 20_000
    for k in range(n_crc):
        s.i(zlib.crc32(f"react|{k}|{k % 3}é".encode()))
    out.append(("crc32", n_crc, s.n, s.hexdigest()))

    head = [f"# written by scripts/rust_vectors.py with Python {platform.python_version()} on {platform.system()} "
            f"({sys.platform})",
            "# check\tcases\tresults\tsha256"]
    (OUT / "pynumbers.tsv").write_text("\n".join(head + ["\t".join(map(str, r)) for r in out]) + "\n",
                                       encoding="utf-8")
    print("pynumbers.tsv: " + ", ".join(f"{r[0]} {r[1]}" for r in out))


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--dump-gauss", type=Path, help="also write every gauss() value to DIR/gauss.bin")
    args = ap.parse_args()
    OUT.mkdir(parents=True, exist_ok=True)
    write_random(args.dump_gauss)
    write_numbers()


if __name__ == "__main__":
    main()
