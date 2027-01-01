"""Scheduler worker for Notifications.

Usage (from ``backend``):
    python -m app.modules.notifications.worker           # process due work once
    python -m app.modules.notifications.worker --loop    # keep running

Publishes due scheduled campaigns and delivers queued web push logs. Safe to run
alongside the throttled lazy processing in the API.
"""

from __future__ import annotations

import argparse
import json
import logging
import sys
import time
from typing import Any, Sequence

from app.modules.notifications import config as cfg
from app.modules.notifications import service

logger = logging.getLogger(__name__)


def run_once() -> dict[str, Any]:
    return service.process_due_notifications()


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Notification scheduler worker")
    parser.add_argument("--loop", action="store_true", help="Keep running until stopped")
    parser.add_argument(
        "--interval",
        type=float,
        default=None,
        help="Seconds between runs when looping (default: NOTIFICATION_LAZY_PROCESS_SECONDS or 30)",
    )
    args = parser.parse_args(list(argv) if argv is not None else None)
    logging.basicConfig(level=logging.INFO)
    interval = max(1.0, float(args.interval if args.interval is not None else cfg.LAZY_PROCESS_INTERVAL_SECONDS))
    try:
        while True:
            result = run_once()
            print(json.dumps(result, default=str))
            sys.stdout.flush()
            if not args.loop:
                return 0
            time.sleep(interval)
    except KeyboardInterrupt:
        return 0


if __name__ == "__main__":
    raise SystemExit(main())
