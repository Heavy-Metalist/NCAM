"""Start the loopback-only NCAM sandbox. Requires Python 3 and Node.js 24."""
import argparse
import shutil
import subprocess
import sys
import tempfile
import webbrowser
from pathlib import Path

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT / "tests"))
from browser_ci import prepare


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--no-browser", action="store_true")
    args = parser.parse_args()
    node = shutil.which("node")
    if not node or int(subprocess.check_output([node, "-p", "process.versions.node.split('.')[0]"])) < 24:
        parser.error("Install Node.js 24 LTS and reopen PowerShell.")
    with tempfile.TemporaryDirectory(prefix="ncam-") as directory:
        prepare(Path(directory), module=True)
        script = ROOT / "ncam-api" / "tests" / "preview.mjs"
        child = subprocess.Popen([node, str(script), directory], stdout=subprocess.PIPE, text=True)
        try:
            url = child.stdout.readline().strip()
            if not url.startswith("http://127.0.0.1:"):
                raise SystemExit("Preview failed to start.")
            print(f"\nNCAM local preview  {url}\nCtrl+C stops the preview and resets all accounts.", flush=True)
            if not args.no_browser:
                webbrowser.open(url)
            raise SystemExit(child.wait())
        except KeyboardInterrupt:
            pass
        finally:
            if child.poll() is None:
                child.terminate()
            child.wait()


if __name__ == "__main__":
    main()
