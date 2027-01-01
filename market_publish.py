"""Decide whether a successful market build needs a Pages deployment."""

import os
import sys
import json
from datetime import datetime
from zoneinfo import ZoneInfo
from pathlib import Path

from market_engine import OUTPUT_FILE
from market_input import MAX_MARKET_BYTES, read_json


def needs_publish(previous, candidate):
    # The dashboard uses the UTC generation day for Today, 7D and 30D.
    # Within one day, a newer timestamp alone is just a feed heartbeat.
    day_ms = 86_400_000
    return (previous["generated"] // day_ms != candidate["generated"] // day_ms
            or {**previous, "generated": candidate["generated"]} != candidate)


def slot(created):
    # Use immutable event creation time, not the runner clock after queuing.
    local = datetime.fromisoformat(created).astimezone(ZoneInfo("Europe/Athens"))
    return local.date(), local.hour // 6


def first_in_slot(runs, current):
    by_id = {run["id"]: run["created_at"] for run in runs}
    target = slot(by_id[current])  # Missing run or API failure must stop collection.
    return current == min(key for key, stamp in by_id.items() if slot(stamp) == target)


if __name__ == "__main__" and sys.argv[1:] == ["--slot"]:
    first = first_in_slot(json.load(sys.stdin), int(os.environ["GITHUB_RUN_ID"]))
    print("first=true" if first else "first=false")
elif __name__ == "__main__":
    previous = read_json(Path(os.environ["NCME_PREVIOUS"]), MAX_MARKET_BYTES)
    candidate = read_json(OUTPUT_FILE, MAX_MARKET_BYTES)
    publish = needs_publish(previous, candidate) or os.environ.get("FORCE_DEPLOY") == "true"
    print("publish=true" if publish else "publish=false")
