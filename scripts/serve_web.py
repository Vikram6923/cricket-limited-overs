"""Serve the website of scripts/build_web.py (dist/web) to try it: files only, no engine.

    python scripts/serve_web.py [--lan] [--port 8077] [--dir dist/web]

--lan: other devices on the same Wi-Fi can open it too, such as a phone.

Not `python -m http.server`: it lets 5 connections wait and refuses the rest, and a first visit asks for more files than
that at once, so a script could be missing. This one also has the browser ask whether a file has changed, so that a new
build is seen at once.
"""
from __future__ import annotations

import argparse
import socket
import sys
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


class Server(ThreadingHTTPServer):
    request_queue_size = 256
    daemon_threads = True


class Handler(SimpleHTTPRequestHandler):
    extensions_map = {**SimpleHTTPRequestHandler.extensions_map, ".js": "text/javascript", ".wasm": "application/wasm",
                      ".webp": "image/webp", ".webmanifest": "application/manifest+json"}

    def end_headers(self) -> None:
        self.send_header("Cache-Control", "no-cache")
        super().end_headers()

    def log_message(self, *args) -> None:
        pass


def lan_address() -> str:
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
        try:
            s.connect(("192.0.2.1", 9))          # sends nothing: only asks which of our addresses would be used
            return s.getsockname()[0]
        except OSError:
            return "<this computer's IP>"


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--dir", default=str(ROOT / "dist" / "web"))
    ap.add_argument("--port", type=int, default=8077)
    ap.add_argument("--lan", action="store_true")
    o = ap.parse_args()
    if not (Path(o.dir) / "index.html").exists():
        raise SystemExit(f"nothing in {o.dir} yet: python scripts/build_web.py")
    server = Server(("" if o.lan else "127.0.0.1", o.port), partial(Handler, directory=o.dir))
    print(f"http://localhost:{o.port}" + (f"   on the Wi-Fi: http://{lan_address()}:{o.port}" if o.lan else "")
          + "   (Ctrl+C stops it)", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    return 0


if __name__ == "__main__":
    sys.exit(main())
