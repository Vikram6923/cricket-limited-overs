"""Try the website of scripts/build_web.py (--no-wasm will do) without WebAssembly: a static file server that passes
the worker's messages to `cricket app`, the same Rust code built for this computer. Everything else is as on the real
site: the pages, the worker, what the browser keeps; but not the service worker (sw.js), which would keep the real
engine.js. (For the same reason its port is not the one the README gives for the real site.) No Python engine or Flask
is involved. For development only.

    python scripts/offline_bridge.py [--dir dist/web] [--port 8079] [--cli PATH]
"""
from __future__ import annotations

import argparse
import subprocess
import sys
import threading
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
EXE = ROOT / "rust" / "target" / "release" / ("cricket.exe" if sys.platform == "win32" else "cricket")
ENGINE = b"""'use strict';
/* scripts/offline_bridge.py's engine.js: the messages go to a process on this computer */
async function openEngine() {
  await fetch('/bridge/new', {method: 'POST'});
  return {message: async m => { const r = await fetch('/bridge', {method: 'POST', body: m}); if (!r.ok) throw new Error(await r.text()); return r.text(); }};
}
"""


class Engine:
    """`cricket app`, one message at a time."""

    def __init__(self, exe: str, data: str):
        self.args, self.p, self.lock = [exe, "app", "--data", data], None, threading.Lock()

    def new(self) -> None:
        with self.lock:
            if self.p:
                self.p.stdin.close()
                self.p.wait()
            self.p = subprocess.Popen(self.args, stdin=subprocess.PIPE, stdout=subprocess.PIPE)

    def message(self, m: bytes) -> bytes:
        with self.lock:
            self.p.stdin.write(m + b"\n")
            self.p.stdin.flush()
            return self.p.stdout.readline()


class Handler(SimpleHTTPRequestHandler):
    engine: Engine
    extensions_map = {**SimpleHTTPRequestHandler.extensions_map, ".js": "text/javascript", ".wasm": "application/wasm"}

    def answer(self, body: bytes, kind: str, status: int = 200) -> None:
        self.send_response(status)
        self.send_header("Content-Type", kind)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def end_headers(self) -> None:
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def do_GET(self) -> None:
        if self.path == "/ui/offline/engine.js":
            self.answer(ENGINE, "text/javascript")
        elif self.path == "/sw.js":
            self.answer(b"", "text/plain", 404)
        else:
            super().do_GET()

    def do_POST(self) -> None:
        body = self.rfile.read(int(self.headers.get("Content-Length") or 0))
        if self.path == "/bridge/new":
            self.engine.new()
            self.answer(b"", "text/plain")
        elif self.path == "/bridge":
            try:
                out = self.engine.message(body)
            except OSError as e:
                out = b""
                print("the engine stopped:", e)
            self.answer(out or b"the engine stopped", "application/json", 200 if out else 500)
        else:
            self.answer(b"", "text/plain", 404)

    def log_message(self, *args) -> None:
        pass


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--dir", default=str(ROOT / "dist" / "web"))
    ap.add_argument("--port", type=int, default=8079)
    ap.add_argument("--cli", default=str(EXE))
    o = ap.parse_args()
    Handler.engine = Engine(str(Path(o.cli).resolve()), str(Path(o.dir) / "data"))
    print(f"http://localhost:{o.port}", flush=True)
    ThreadingHTTPServer(("127.0.0.1", o.port), partial(Handler, directory=o.dir)).serve_forever()
    return 0


if __name__ == "__main__":
    sys.exit(main())
