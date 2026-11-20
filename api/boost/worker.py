"""Long work that runs outside the web server.

python -m boost.worker meeting <uid> <meeting_id> [--notes-only]
    Speech to text and notes for one recording (what a Cloud Run Job runs for each upload).
python -m boost.worker jobs
    Reminders, clean-up and calendar sync, once (another way to run them on a schedule).
"""

import argparse
import json
import logging
import sys

from .account.service import profile_path
from .jobs.runner import run_all
from .meetings.service import meeting_path, process
from .store import get_store


def main(argv: list[str] | None = None) -> int:
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(name)s: %(message)s")
    parser = argparse.ArgumentParser(prog="python -m boost.worker")
    commands = parser.add_subparsers(dest="command", required=True)
    meeting = commands.add_parser("meeting", help="turn one recording into a transcript and notes")
    meeting.add_argument("uid")
    meeting.add_argument("meeting_id")
    meeting.add_argument("--notes-only", action="store_true", help="make the notes again from the transcript")
    commands.add_parser("jobs", help="run reminders, clean-up and calendar sync once")
    args = parser.parse_args(argv)

    store = get_store()
    if args.command == "meeting":
        profile = store.get(profile_path(args.uid)) or {}
        process(store, args.uid, args.meeting_id, profile, args.notes_only)
        doc = store.get(meeting_path(args.uid, args.meeting_id)) or {}
        logging.getLogger("boost.worker").info("Meeting %s is %s", args.meeting_id, doc.get("status", "gone"))
        return 0
    print(json.dumps(run_all(store)))
    return 0


if __name__ == "__main__":
    sys.exit(main())
