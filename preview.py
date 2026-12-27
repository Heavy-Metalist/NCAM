"""Start the loopback-only NCAM sandbox. Requires Python 3 and Node.js 24."""
import argparse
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
        target.write_bytes(archive.read(entry))
        return target


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--no-browser", action="store_true")
    parser.add_argument("--terrain", type=Path, help="Private Caeldun PNG or single-image ZIP outside this repository")
    args = parser.parse_args()
    node = shutil.which("node")
    if not node or int(subprocess.check_output([node, "-p", "process.versions.node.split('.')[0]"])) < 24:
        parser.error("Install Node.js 24 LTS and reopen PowerShell.")
    with tempfile.TemporaryDirectory(prefix="ncam-") as directory:
        prepare(Path(directory), module=True)
        script = ROOT / "ncam-api" / "tests" / "preview.mjs"
        command = [node, str(script), directory]
        if args.terrain:
            try:
                image = terrain_path(args.terrain, Path(directory))
            except (OSError, ValueError, zipfile.BadZipFile, RuntimeError) as error:
                parser.error(str(error) if isinstance(error, ValueError) else "Cannot read terrain file.")
            command.append(str(image))
        child = subprocess.Popen(command, stdout=subprocess.PIPE, text=True)
        try:
            url = child.stdout.readline().strip()
            if not url.startswith("http://127.0.0.1:"):
                raise SystemExit("Preview failed to start.")
            if args.terrain and image.parent == Path(directory):
                image.unlink()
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
