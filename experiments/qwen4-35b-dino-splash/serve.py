#!/usr/bin/env python3
"""
Tiny dev server for the DINO 3D experiment.

three.js is loaded from the repo's shared vendor folder
(`../../assets/vendor/three.module.js`), and ES modules can't be imported from
`file://` (CORS), so we serve over HTTP from the repo root — the folder that
contains both `assets/` and `experiments/` — which makes that relative
import-map path resolve. The server binds to localhost only.

Usage:
    python3 serve.py          # starts the server and opens your browser
"""
import http.server
import os
import socket
import socketserver
import sys
import threading
import webbrowser

HERE = os.path.dirname(os.path.abspath(__file__))
# repo root: the folder that contains both assets/ and experiments/
ROOT = os.path.abspath(os.path.join(HERE, "..", ".."))
VENDOR = os.path.join(ROOT, "assets", "vendor")

if not os.path.isdir(VENDOR):
    sys.exit(f"error: vendor folder not found at {VENDOR}\n"
             f"       (looked under {ROOT})")


class Handler(http.server.SimpleHTTPRequestHandler):
    """Serve the repo root, with a guaranteed JS MIME type for modules."""

    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=ROOT, **kwargs)

    def guess_type(self, path):
        base, ext = os.path.splitext(path)
        if ext in (".js", ".mjs"):
            return "text/javascript"
        return super().guess_type(path)

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        self.send_header("Access-Control-Allow-Origin", "*")
        super().end_headers()

    def log_message(self, fmt, *args):  # keep the console clean
        pass


def free_port(start=8765):
    for p in range(start, start + 50):
        with socket.socket() as s:
            try:
                s.bind(("127.0.0.1", p))
                return p
            except OSError:
                continue
    return start


def main():
    port = free_port()
    rel = os.path.relpath(HERE, ROOT).replace(os.sep, "/")
    url = f"http://127.0.0.1:{port}/{rel}/"

    socketserver.TCPServer.allow_reuse_address = True
    httpd = socketserver.ThreadingTCPServer(("127.0.0.1", port), Handler)

    print("\n  🦖  DINO 3D — endless runner")
    print(" " + "─" * 46)
    print(f"  serving : {ROOT}")
    print(f"  vendor  : {VENDOR}")
    print(f"  url     : {url}")
    print("  controls: SPACE/↑/tap = jump · ↓/swipe = duck · M = mute")
    print("  press ctrl-c here to stop the server\n")

    threading.Timer(0.35, lambda: webbrowser.open(url)).start()
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\n  server stopped.")
    finally:
        httpd.server_close()


if __name__ == "__main__":
    main()