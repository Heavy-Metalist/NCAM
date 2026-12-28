"""Start the loopback-only NCAM sandbox. Requires Python 3 and Node.js 24."""
import argparse
import os
import re
import shutil
import subprocess
import sys
import tempfile
import webbrowser
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT / "tests"))
from browser_ci import prepare
from market_input import MAX_MARKET_BYTES, read_json
from market_engine import validate_aggregate_bounds


def terrain_path(source, directory):
    source = source.resolve()
    if source.is_relative_to(ROOT) or directory.resolve().is_relative_to(ROOT):
        raise ValueError("Keep the terrain and temporary files outside the repository.")
    if not source.is_file() or source.stat().st_size > 32*1024*1024:
        raise ValueError("Expected a PNG or ZIP up to 32 MiB.")
    if source.suffix.lower() != ".zip":
        return source
    with zipfile.ZipFile(source) as archive:
        entries = archive.infolist()
        if len(entries) != 1:
            raise ValueError("Expected one Xaero PNG in the ZIP.")
        entry = entries[0]
        if (entry.file_size > 32*1024*1024 or entry.flag_bits & 1
                or entry.compress_type not in (zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED)
                or not entry.filename.lower().endswith(".png")
                or any(c in entry.filename for c in "/\\:")):
            raise ValueError("Invalid terrain archive entry.")
        # Never extract an archive path. Only retain the coordinate suffix.
        suffix = re.search(r"_x-?[0-9]+_z-?[0-9]+\.png\Z", entry.filename, re.I)
        if not suffix:
            raise ValueError("Expected an Xaero filename ending in _x<X>_z<Z>.png.")
        target = directory / ("preview" + suffix.group())
        with archive.open(entry) as stream:
            data = stream.read(32*1024*1024+1)
        if len(data) != entry.file_size or len(data)>32*1024*1024:
            raise ValueError("Invalid archive expansion.")
        target.write_bytes(data)
        return target


def prepare_preview(directory, node, live_market=False):
    if not live_market:
        prepare(directory, module=True)
        return
    target = directory / "data" / "published.json"
    target.parent.mkdir(parents=True)
    downloader = ROOT / "ncam-api" / "tests" / "published-market.mjs"
    subprocess.run([node, str(downloader), str(target)], check=True, timeout=22,
                   env={**os.environ, "NODE_USE_ENV_PROXY": "1"})
    # Reject duplicate keys and unsafe aggregate numbers before starting the server.
    market = read_json(target, MAX_MARKET_BYTES)
    validate_aggregate_bounds(market)
    if set(market) != {"version", "source", "generated", "currency", "reference_quantity",
                       "valuation_days", "methodology", "summary", "items", "history",
                       "period_valuations", "listing_averages", "trends"}:
        raise ValueError("Unexpected export schema")
    print(f"Live published snapshot loaded ({len(market['items'])} commodities). Restart to update.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--no-browser", action="store_true")
    parser.add_argument("--live-market", action="store_true",
                        help="Download the published NCME aggregate snapshot once at startup")
    parser.add_argument("--terrain", type=Path, help="Private Caeldun PNG or single-image ZIP outside this repository")
    parser.add_argument("--state-dir",type=Path,help="Optional persistent private loopback-only state directory outside the repository")
    args = parser.parse_args()
    state = None
    if args.state_dir:
        state = args.state_dir.expanduser().resolve()
        if state.is_relative_to(ROOT) or ROOT.is_relative_to(state):
            parser.error("Use a dedicated private state directory outside the repository.")
        state.mkdir(mode=0o700,parents=True,exist_ok=True)
        if not state.is_dir():
            parser.error("Invalid state directory.")
    node = shutil.which("node")
    if not node or int(subprocess.check_output([node, "-p", "process.versions.node.split('.')[0]"])) < 24:
        parser.error("Install Node.js 24 LTS and reopen PowerShell.")
    with tempfile.TemporaryDirectory(prefix="ncam-") as directory:
        try:
            prepare_preview(Path(directory), node, args.live_market)
        except (ValueError, OSError, subprocess.SubprocessError, RecursionError):
            if not args.live_market:
                raise
            parser.error("Published NCME snapshot unavailable or invalid. Retry or omit --live-market for synthetic data.")
        script = ROOT / "ncam-api" / "tests" / "preview.mjs"
        command = [node, str(script), directory]
        if args.terrain:
            try:
                image = terrain_path(args.terrain, Path(directory))
            except (OSError, ValueError, zipfile.BadZipFile, RuntimeError) as error:
                parser.error(str(error) if isinstance(error, ValueError) else "Cannot read terrain file.")
            command.append(str(image))
        child = subprocess.Popen(command, stdout=subprocess.PIPE, text=True,
                                 env={**os.environ, "NCAM_PREVIEW_STATE":str(state or directory)})
        try:
            url = child.stdout.readline().strip()
            if not url.startswith("http://127.0.0.1:"):
                raise SystemExit("Preview failed to start.")
            if args.terrain and image.parent == Path(directory):
                image.unlink()
            print(f"\nNCAM local preview  {url}\nCtrl+C stops the preview. State is retained only with --state-dir; otherwise temporary.", flush=True)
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
