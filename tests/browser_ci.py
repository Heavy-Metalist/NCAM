"""Run browser regressions with runner Chrome, loopback and synthetic data only."""
import os
import shutil
import subprocess
import sys
import tempfile
import threading
import time
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

import market_engine as engine
from market_input import validate_market
from test_market import feed


class QuietHandler(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


def prepare(root, *, module=False):
    if not module:
        for name in ("index.html", "style.css", "app.js", "tests/browser.html", "tests/snapshot.js"):
            (root / name).parent.mkdir(exist_ok=True)
            shutil.copyfile(ROOT / name, root / name)
        shutil.copytree(ROOT / "assets", root / "assets")
    now = time.time_ns() // 1_000_000
    source = feed(now)
    if module:
        # Keep the existing Iron Ingot fixture intact. Populate the other charts.
        for i, name in enumerate(("diamond", "coal", "copper_ingot")):
            key = "minecraft:" + name
            source["items"][key] = name
            for day, price in enumerate((16, 14, 17, 15, 11, 12, 14, 10, 13, 9, 8, 11, 7, 9)):
                source["trades"].append([now // 1000 - day * 86400, key, 1, "s",
                                         64, price * (i + 1) + day % (i + 2), "fixture"])
    data = validate_market(source, now)
    periods = engine.build_period_valuations(data)
    values = engine.build_market_valuations(data, periods)
    with patch.object(engine, "OUTPUT_FILE", root / "data/market.json"):
        engine.export_market_data(data, values, engine.build_price_history(data),
                                  engine.build_market_trends(periods, values), periods)


def run():
    chrome = shutil.which("google-chrome") or shutil.which("chromium")
    if not chrome:
        raise SystemExit("Chrome required")
    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp) / "NCAM"
        root.mkdir()
        prepare(root)
        # Isolate the project site so an accidental /assets or /data request
        # cannot succeed against a second copy at the origin root.
        for directory in (root, root.parent):
            prefix = "" if directory == root else "/" + root.name
            handler = partial(QuietHandler, directory=directory)
            with ThreadingHTTPServer(("127.0.0.1", 0), handler) as server:
                threading.Thread(target=server.serve_forever, daemon=True).start()
                with tempfile.TemporaryDirectory() as profile:
                    subprocess.run(["node", str(ROOT / "tests/chrome.mjs"), chrome,
                                    f"http://127.0.0.1:{server.server_port}{prefix}", profile],
                                   timeout=50, check=True, env={**os.environ, "HOME": profile})
                server.shutdown()
    with tempfile.TemporaryDirectory() as profile:
        prepare(Path(profile), module=True)
        subprocess.run(["node", str(ROOT / "ncam-api/tests/browser.mjs"), chrome, profile],
                       timeout=150, check=True, env={**os.environ, "HOME": profile})
    interactive(chrome)


def interactive(chrome):
    with tempfile.TemporaryDirectory(prefix="NCAM preview #") as profile:
        prepare(Path(profile), module=True)
        subprocess.run(["node", str(ROOT / "ncam-api/tests/interactive.mjs"), chrome, profile],
                       timeout=240, check=True, env={**os.environ, "HOME": profile})


if __name__ == "__main__":
    if len(sys.argv) == 3 and sys.argv[1] == "--interactive":
        interactive(sys.argv[2])
    else:
        run()
