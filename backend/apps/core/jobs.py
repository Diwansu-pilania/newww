"""Periodic checks that generate notifications. Run by `manage.py fleet_jobs --loop` (a separate
process in Docker Compose) and also opportunistically, at most once a minute, from API traffic, so
nothing is missed when the worker is not running."""
from datetime import timedelta

from django.core.cache import cache
from django.utils import timezone

from .services import notify


def run_periodic_checks(force=False):
    if not force and not cache.add("fleet_jobs_lock", 1, timeout=60):
        return False
    from apps.assets.models import Battery, Drone
    from apps.bookings.models import Booking
    from apps.operations.models import DroneIssue

    now = timezone.now()
    # Equipment ready for handover (approved bookings starting within the next hour).
    for b in Booking.objects.filter(status=Booking.S_BOOKED, start_at__lte=now + timedelta(hours=1), start_at__gte=now - timedelta(hours=1)).select_related("drone", "requester", "responsible_officer"):
        notify([b.requester, b.responsible_officer], "handover", f"{b.booking_code}: equipment ready for handover",
               f"{b.drone.drone_id} booking starts {timezone.localtime(b.start_at):%H:%M}. Check out the equipment in Bookings.",
               link=f"/bookings/{b.id}", dedupe_key=f"handover-{b.id}")
    # Overdue returns.
    for b in Booking.objects.filter(status__in=(Booking.S_CHECKED_OUT, Booking.S_IN_PROGRESS, Booking.S_BOOKED), end_at__lt=now - timedelta(minutes=15)).select_related("drone", "requester", "responsible_officer", "reviewer"):
        notify([b.requester, b.responsible_officer, b.reviewer], "overdue", f"{b.booking_code} return overdue",
               f"{b.drone.drone_id} was due back at {timezone.localtime(b.end_at):%d %b %H:%M}. Record the return or cancel the booking.",
               link=f"/bookings/{b.id}", dedupe_key=f"overdue-{b.id}")
    # Outstanding issues affecting bookings in the next 3 days.
    soon = Booking.objects.filter(start_at__gte=now, start_at__lte=now + timedelta(days=3)).exclude(status__in=Booking.CLOSED).select_related("drone", "requester", "responsible_officer")
    for b in soon:
        issues = DroneIssue.objects.filter(drone=b.drone, status__in=DroneIssue.UNRESOLVED)
        for i in issues:
            notify([b.requester, b.responsible_officer], "issue", f"Unresolved issue on {b.drone.drone_id} before {b.booking_code}",
                   f"{i.get_severity_display()}: {i.description[:160]}", link=f"/bookings/{b.id}", dedupe_key=f"issue-{i.id}-booking-{b.id}")
    # Inspection reminders (custodian or registering officer).
    today = timezone.localdate()
    for bat in Battery.objects.exclude(status="retired").filter(next_inspection_due__lte=today + timedelta(days=3)).select_related("custodian", "registered_by"):
        notify([bat.custodian or bat.registered_by], "issue", f"Battery {bat.battery_id} inspection due",
               f"Due {bat.next_inspection_due:%d %b %Y}.", link=f"/assets/batteries/{bat.id}", dedupe_key=f"insp-bat-{bat.id}-{bat.next_inspection_due}")
    for d in Drone.objects.exclude(status="retired").filter(next_inspection_due__lte=today + timedelta(days=3)).select_related("registered_by"):
        notify([d.registered_by], "issue", f"Drone {d.drone_id} inspection due", f"Due {d.next_inspection_due:%d %b %Y}.",
               link=f"/assets/drones/{d.id}", dedupe_key=f"insp-drone-{d.id}-{d.next_inspection_due}")
    return True
