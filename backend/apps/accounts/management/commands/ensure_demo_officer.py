"""Make sure a known officer can sign in on a hosted demo/test deployment.

Runs only when DEMO_MODE=true (the entrypoint calls it on every start). Creates the officer
given by DEMO_OFFICER_MOBILE (default 9800000001) if missing, and re-activates it otherwise.
"""
from django.conf import settings
from django.core.management.base import BaseCommand
from django.utils import timezone

from apps.accounts.models import Officer
from apps.accounts.otp import normalize_mobile
from apps.accounts.views import next_officer_id


class Command(BaseCommand):
    help = "DEMO_MODE only: ensure a demo officer exists and is active."

    def handle(self, *args, **options):
        if not settings.DEMO_MODE:
            self.stdout.write("DEMO_MODE is off: nothing to do.")
            return
        import os

        mobile = normalize_mobile(os.environ.get("DEMO_OFFICER_MOBILE", "9800000001"))
        name = os.environ.get("DEMO_OFFICER_NAME", "Demo Officer")
        officer = Officer.objects.filter(mobile=mobile).first()
        if officer is None:
            officer = Officer.objects.create_officer(
                mobile=mobile,
                full_name=name,
                officer_id=next_officer_id(),
                status=Officer.STATUS_ACTIVE,
                mobile_verified_at=timezone.now(),
            )
            self.stdout.write(f"Demo officer created: {officer.full_name}, {mobile}")
        elif officer.status != Officer.STATUS_ACTIVE:
            officer.status = Officer.STATUS_ACTIVE
            officer.save(update_fields=["status"])
            self.stdout.write(f"Demo officer re-activated: {officer.full_name}, {mobile}")
        else:
            self.stdout.write(f"Demo officer ready: {officer.full_name}, {mobile}")
