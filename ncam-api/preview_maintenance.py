"""Loopback preview rehearsal only. No Cloudflare client, HTTP endpoint or credentials."""
import argparse
from pathlib import Path
import sqlite3

from release import integrity, require


def simulate(directory, action):
    directory = directory.resolve(strict=True)
    file = directory / "preview.sqlite"
    require((directory / "preview-identity").is_file() and file.is_file() and not file.is_symlink())
    conn = sqlite3.connect(file.as_uri() + "?mode=rw", uri=True)
    conn.row_factory = sqlite3.Row
    try:
        with conn:
            conn.execute("BEGIN IMMEDIATE")
            row, = conn.execute("SELECT * FROM maintenance_status WHERE job=''")
            phase = row["phase"]
            if action == "expire":
                require(phase == "scheduled")
                conn.execute("UPDATE maintenance SET phase='active',deadline=NULL,revision=revision+1")
            elif action == "fail":
                require(phase == "active")
                conn.execute("UPDATE maintenance SET phase='failed',deadline=NULL,revision=revision+1")
            elif action == "verify":
                require(phase in ("active", "failed"))
                conn.execute("UPDATE maintenance SET phase='verifying',deadline=NULL,revision=revision+1")
                files = sorted(Path(__file__).with_name("migrations").glob("*.sql"))
                integrity(lambda sql: [dict(r) for r in conn.execute(sql)], files)
                conn.execute("UPDATE maintenance SET phase='normal',revision=revision+1,epoch=epoch+1")
            print("Local preview", conn.execute("SELECT phase FROM maintenance_status").fetchone()[0])
    finally:
        conn.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("directory", type=Path)
    parser.add_argument("action", choices=["status", "expire", "fail", "verify"])
    args = parser.parse_args()
    simulate(args.directory, args.action)
