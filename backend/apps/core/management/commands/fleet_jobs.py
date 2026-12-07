import time

from django.core.management.base import BaseCommand

from apps.core.jobs import run_periodic_checks


class Command(BaseCommand):
    help = "Run periodic notification checks (handover ready, overdue returns, inspection reminders)."

    def add_arguments(self, parser):
        parser.add_argument("--loop", action="store_true", help="Keep running every --interval seconds")
        parser.add_argument("--interval", type=int, default=60)

    def handle(self, *args, **opts):
        while True:
            run_periodic_checks(force=True)
            if not opts["loop"]:
                break
            time.sleep(opts["interval"])
