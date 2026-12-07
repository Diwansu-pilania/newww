"""Booking & approval engine.

Conflict prevention has three layers:
1. Validation at request time (hard conflicts with approved reservations are refused; overlapping
   *pending* requests are shown as warnings because they are not confirmed bookings).
2. At approval, inside one transaction: rows for the booking, drone and batteries are locked
   (SELECT ... FOR UPDATE, in a fixed order to avoid deadlocks) and every rule is re-checked.
3. PostgreSQL EXCLUDE constraints on the reservation tables make overlapping active reservations
   physically impossible even if application code were bypassed.
"""
from datetime import timedelta

from django.db import IntegrityError, transaction
from django.db.backends.postgresql.psycopg_any import DateTimeTZRange
from django.utils import timezone

from apps.assets.logic import battery_booking_blockers, drone_booking_blockers, drone_condition_summary
from apps.assets.models import Battery, Drone
from apps.core.codes import next_code
from apps.core.exceptions import Conflict
from apps.core.services import audit, get_setting, notify

from .models import Booking, BookingBattery, BookingEvent, BookingPersonnel, BatteryReservation, DroneReservation, ReviewerAssignment


class BookingError(Exception):
    def __init__(self, message, field=None):
        super().__init__(message)
        self.message = message
        self.field = field


def buffered_window(start, end):
    hb = int(get_setting("booking_handover_buffer_min") or 0)
    rb = int(get_setting("booking_return_buffer_min") or 0)
    return start - timedelta(minutes=hb), end + timedelta(minutes=rb)


def _fmt(dt):
    return timezone.localtime(dt).strftime("%d %b %H:%M")


def reservation_conflicts(drone, batteries, start, end, exclude_booking=None):
    """Hard conflicts with *active reservations* (approved bookings) in the buffered window."""
    s, e = buffered_window(start, end)
    rng = DateTimeTZRange(s, e, "[)")
    out = []
    dq = DroneReservation.objects.filter(drone=drone, released_at__isnull=True, period__overlap=rng).select_related("booking")
    if exclude_booking:
        dq = dq.exclude(booking=exclude_booking)
    for r in dq:
        out.append({"resource": drone.drone_id, "type": "drone", "booking": r.booking.booking_code, "booking_id": r.booking_id,
                    "window": f"{_fmt(r.booking.start_at)} – {_fmt(r.booking.end_at)}"})
    if batteries:
        bq = BatteryReservation.objects.filter(battery__in=batteries, released_at__isnull=True, period__overlap=rng).select_related("booking", "battery")
        if exclude_booking:
            bq = bq.exclude(booking=exclude_booking)
        for r in bq:
            out.append({"resource": r.battery.battery_id, "type": "battery", "booking": r.booking.booking_code, "booking_id": r.booking_id,
                        "window": f"{_fmt(r.booking.start_at)} – {_fmt(r.booking.end_at)}"})
    return out


def pending_overlaps(drone, batteries, start, end, exclude_booking=None):
    """Overlapping requests that are not yet approved (visible, but not blocking)."""
    s, e = buffered_window(start, end)
    qs = Booking.objects.filter(status__in=Booking.PENDING, start_at__lt=e, end_at__gt=s).select_related("drone", "requester")
    if exclude_booking:
        qs = qs.exclude(pk=exclude_booking.pk)
    out = []
    bat_ids = {b.pk for b in batteries or []}
    for b in qs.prefetch_related("booking_batteries__battery"):
        shared = []
        if b.drone_id == drone.pk:
            shared.append(drone.drone_id)
        shared += [bb.battery.battery_id for bb in b.booking_batteries.all() if bb.battery_id in bat_ids]
        if shared:
            out.append({"booking": b.booking_code, "booking_id": b.id, "requester": b.requester.full_name, "status": b.get_status_display(),
                        "window": f"{_fmt(b.start_at)} – {_fmt(b.end_at)}", "resources": shared})
    return out


def validate_resources(drone, batteries, start, end, exclude_booking=None):
    """Raises BookingError for anything that makes the request impossible. Returns warnings list."""
    if end <= start:
        raise BookingError("Expected end time must be after the start time.", "end_at")
    if end - start > timedelta(days=7):
        raise BookingError("A single booking cannot exceed 7 days.", "end_at")
    blockers = drone_booking_blockers(drone)
    if blockers:
        raise BookingError(f"{drone.drone_id} cannot be booked: {'; '.join(blockers)}.", "drone")
    compatible = set(drone.compatible_battery_profiles.values_list("id", flat=True))
    for b in batteries:
        if b.profile_id not in compatible:
            raise BookingError(f"Battery {b.battery_id} ({b.profile.name}) is not compatible with {drone.drone_id}.", "batteries")
        bb = battery_booking_blockers(b)
        if bb:
            raise BookingError(f"Battery {b.battery_id} cannot be booked: {'; '.join(bb)}.", "batteries")
    hard = reservation_conflicts(drone, batteries, start, end, exclude_booking)
    if hard:
        c = hard[0]
        raise Conflict(f"{c['resource']} is already reserved by booking {c['booking']} ({c['window']}), including handover/return buffers.", hard)
    warnings = []
    if drone.next_inspection_due and drone.next_inspection_due < timezone.localtime(start).date():
        warnings.append(f"{drone.drone_id} inspection was due on {drone.next_inspection_due:%d %b %Y}.")
    from apps.operations.models import DroneIssue

    open_issues = drone.issues.filter(status__in=DroneIssue.UNRESOLVED).count()
    if open_issues:
        warnings.append(f"{drone.drone_id} has {open_issues} unresolved issue(s). Review the condition summary.")
    for b in batteries:
        if b.status == "charging" or b.charging_sessions.filter(end_at__isnull=True).exists():
            warnings.append(f"Battery {b.battery_id} is currently charging.")
        if b.next_inspection_due and b.next_inspection_due < timezone.localtime(start).date():
            warnings.append(f"Battery {b.battery_id} inspection was due on {b.next_inspection_due:%d %b %Y}.")
    return warnings


def event(booking, actor, action, from_status, to_status, note=""):
    BookingEvent.objects.create(booking=booking, actor=actor, action=action, from_status=from_status or "", to_status=to_status or "", note=note or "")


@transaction.atomic
def create_booking(requester, data, request=None):
    drone = data["drone"]
    batteries = list(data.get("batteries") or [])
    if not batteries:
        raise BookingError("Select at least one compatible battery.", "batteries")
    start, end = data["start_at"], data["end_at"]
    if start < timezone.now() - timedelta(minutes=5):
        raise BookingError("The booking start time is in the past.", "start_at")
    warnings = validate_resources(drone, batteries, start, end)
    personnel = data.get("personnel") or []
    responsible = data["responsible_officer"]
    snapshot = drone_condition_summary(drone)
    booking = Booking.objects.create(
        booking_code=next_code(Booking, "booking_code", "BKG"), requester=requester, responsible_officer=responsible, drone=drone,
        start_at=start, end_at=end, purpose_category=data["purpose_category"], purpose_remarks=data.get("purpose_remarks", ""),
        location=data.get("location", ""), flight_plan_ref=data.get("flight_plan_ref", ""), status=Booking.S_AWAITING_ASSIGNMENT,
        condition_snapshot={"headline": snapshot["headline"], "unresolved_issues": len(snapshot["unresolved_issues"]), "warnings": warnings},
    )
    for b in batteries:
        BookingBattery.objects.create(booking=booking, battery=b)
    seen = {responsible.pk}
    BookingPersonnel.objects.create(booking=booking, officer=responsible, role="responsible")
    for p in personnel:
        if p["officer"].pk in seen:
            continue
        seen.add(p["officer"].pk)
        BookingPersonnel.objects.create(booking=booking, officer=p["officer"], role=p["role"] if p["role"] != "responsible" else "pilot")
    event(booking, requester, "requested", "", Booking.S_REQUESTED, data.get("purpose_remarks", ""))
    event(booking, requester, "queued", Booking.S_REQUESTED, Booking.S_AWAITING_ASSIGNMENT, "Placed in the shared request queue")
    audit(requester, "create", "booking", booking.pk, booking.booking_code,
          f"Booking request for {drone.drone_id} + {len(batteries)} batteries, {_fmt(start)} – {_fmt(end)}", request=request)

    from apps.accounts.models import Officer

    link = f"/bookings/{booking.id}"
    # Shared queue: everyone can see it; tell active officers there is a request needing a reviewer.
    notify(Officer.objects.filter(status=Officer.STATUS_ACTIVE), "booking", f"New booking request {booking.booking_code} needs a reviewer",
           f"{requester.full_name} requested {drone.drone_id} for {_fmt(start)} – {_fmt(end)} ({booking.purpose_category}).", link=link, exclude=requester)
    crew = [p.officer for p in booking.personnel.select_related("officer")]
    notify(crew, "crew", f"You are on the crew for {booking.booking_code}", f"{drone.drone_id}, {_fmt(start)} – {_fmt(end)}. Status: awaiting approval.",
           link=link, exclude=requester, dedupe_key=f"crew-{booking.id}")
    if data.get("reviewer"):
        assign_reviewer(booking.pk, data["reviewer"], requester, note="Suggested by requester", request=request)
        booking.refresh_from_db()
    return booking, warnings


@transaction.atomic
def assign_reviewer(booking_id, reviewer, actor, note="", request=None):
    booking = Booking.objects.select_for_update().get(pk=booking_id)
    if booking.status not in (Booking.S_REQUESTED, Booking.S_AWAITING_ASSIGNMENT, Booking.S_AWAITING_APPROVAL):
        raise BookingError(f"Booking is {booking.get_status_display().lower()}; a reviewer can no longer be assigned.")
    if not reviewer.is_active:
        raise BookingError("The selected reviewer's account is not active.", "reviewer")
    if reviewer.pk == booking.requester_id and not get_setting("booking_allow_self_approval"):
        raise BookingError("The requester cannot review their own booking. Choose another officer.", "reviewer")
    previous = booking.reviewer
    ReviewerAssignment.objects.filter(booking=booking, active=True).update(active=False)
    ReviewerAssignment.objects.create(booking=booking, reviewer=reviewer, assigned_by=actor, note=note)
    old_status = booking.status
    booking.reviewer = reviewer
    booking.status = Booking.S_AWAITING_APPROVAL
    booking.save(update_fields=["reviewer", "status", "updated_at"])
    action = "reassigned" if previous else "assigned"
    event(booking, actor, f"reviewer_{action}", old_status, booking.status,
          f"Reviewer: {reviewer.full_name}" + (f" (was {previous.full_name})" if previous else "") + (f". {note}" if note else ""))
    audit(actor, f"reviewer_{action}", "booking", booking.pk, booking.booking_code, f"Reviewer {action}: {reviewer.full_name}",
          changes={"reviewer": [previous.full_name if previous else None, reviewer.full_name]}, request=request)
    link = f"/bookings/{booking.id}"
    notify([reviewer], "review", f"Please review booking {booking.booking_code}",
           f"Assigned by {actor.full_name}. {booking.drone.drone_id}, {_fmt(booking.start_at)} – {_fmt(booking.end_at)}, requested by {booking.requester.full_name}.", link=link)
    if previous and previous.pk != reviewer.pk:
        notify([previous], "review", f"Review of {booking.booking_code} reassigned", f"Now assigned to {reviewer.full_name}.", link=link, exclude=actor)
    notify([booking.requester], "booking", f"{reviewer.full_name} will review {booking.booking_code}", "", link=link, exclude=actor)
    return booking


def approve(booking_id, actor, note="", request=None):
    """Atomically re-check everything and reserve drone + all batteries, or refuse with an explanation."""
    try:
        with transaction.atomic():
            booking = Booking.objects.select_for_update().select_related("drone").get(pk=booking_id)
            _check_decider(booking, actor)
            # Lock resources in a deterministic order to avoid deadlocks between concurrent approvals.
            drone = Drone.objects.select_for_update().get(pk=booking.drone_id)
            bat_ids = sorted(booking.booking_batteries.values_list("battery_id", flat=True))
            batteries = list(Battery.objects.select_for_update().select_related("profile").filter(pk__in=bat_ids).order_by("pk"))
            try:
                validate_resources(drone, batteries, booking.start_at, booking.end_at, exclude_booking=booking)
            except BookingError as e:
                raise Conflict(f"Cannot approve: {e.message}")
            except Conflict as c:
                raise Conflict(f"Cannot approve {booking.booking_code}: {c.detail} Reject this request or ask the requester to choose other equipment/time.", c.conflicts)
            s, e = buffered_window(booking.start_at, booking.end_at)
            rng = DateTimeTZRange(s, e, "[)")
            DroneReservation.objects.create(booking=booking, drone=drone, period=rng)
            for b in batteries:
                BatteryReservation.objects.create(booking=booking, battery=b, period=rng)
            old = booking.status
            booking.status = Booking.S_BOOKED
            booking.decided_by, booking.decided_at, booking.decision_reason = actor, timezone.now(), note or ""
            booking.save()
            event(booking, actor, "approved", old, booking.status, note)
            audit(actor, "approve", "booking", booking.pk, booking.booking_code,
                  f"Approved; reserved {drone.drone_id} and {', '.join(b.battery_id for b in batteries)} ({_fmt(s)} – {_fmt(e)} incl. buffers)", reason=note, request=request)
            link = f"/bookings/{booking.id}"
            notify([booking.requester], "booking", f"Booking {booking.booking_code} approved", f"Approved by {actor.full_name}. {drone.drone_id} is reserved for {_fmt(booking.start_at)} – {_fmt(booking.end_at)}.", link=link, exclude=actor)
            notify([p.officer for p in booking.personnel.select_related("officer")], "crew", f"Booking {booking.booking_code} confirmed",
                   f"{drone.drone_id}, {_fmt(booking.start_at)} – {_fmt(booking.end_at)}.", link=link, exclude=actor, dedupe_key=f"crew-approved-{booking.id}")
            return booking
    except IntegrityError:
        # The exclusion constraint caught a race that slipped past the checks above.
        raise Conflict("Another booking reserved this equipment at the same moment. Refresh to see the current availability; this request was not approved.")


def _check_decider(booking, actor):
    if booking.status != Booking.S_AWAITING_APPROVAL:
        raise BookingError(f"Booking {booking.booking_code} is {booking.get_status_display().lower()}, not awaiting approval.")
    if booking.reviewer_id != actor.pk:
        raise BookingError("Only the officer assigned to review this booking can approve or reject it.")
    if booking.requester_id == actor.pk and not get_setting("booking_allow_self_approval"):
        raise BookingError("You cannot approve or reject your own booking request.")


@transaction.atomic
def reject(booking_id, actor, reason, request=None):
    booking = Booking.objects.select_for_update().get(pk=booking_id)
    _check_decider(booking, actor)
    if not (reason or "").strip():
        raise BookingError("Give a reason for rejecting this request.", "reason")
    old = booking.status
    booking.status = Booking.S_REJECTED
    booking.decided_by, booking.decided_at, booking.decision_reason = actor, timezone.now(), reason.strip()
    booking.save()
    event(booking, actor, "rejected", old, booking.status, reason)
    audit(actor, "reject", "booking", booking.pk, booking.booking_code, "Rejected booking request", reason=reason, request=request)
    notify([booking.requester], "booking", f"Booking {booking.booking_code} rejected", f"{actor.full_name}: {reason[:200]}", link=f"/bookings/{booking.id}", exclude=actor)
    return booking


def _release(booking, why):
    now = timezone.now()
    DroneReservation.objects.filter(booking=booking, released_at__isnull=True).update(released_at=now, release_reason=why)
    BatteryReservation.objects.filter(booking=booking, released_at__isnull=True).update(released_at=now, release_reason=why)


@transaction.atomic
def cancel(booking_id, actor, reason, request=None):
    booking = Booking.objects.select_for_update().get(pk=booking_id)
    if booking.status not in Booking.PENDING + (Booking.S_BOOKED,):
        raise BookingError(f"A {booking.get_status_display().lower()} booking cannot be cancelled.")
    involved = {booking.requester_id, booking.responsible_officer_id}
    if actor.pk not in involved:
        raise BookingError("Only the requester or the responsible officer can cancel this booking.")
    if not (reason or "").strip():
        raise BookingError("Give a reason for the cancellation.", "reason")
    old = booking.status
    booking.status = Booking.S_CANCELLED
    booking.cancelled_by, booking.cancelled_at, booking.cancel_reason = actor, timezone.now(), reason.strip()
    booking.save()
    _release(booking, "cancelled")
    event(booking, actor, "cancelled", old, booking.status, reason)
    audit(actor, "cancel", "booking", booking.pk, booking.booking_code, "Cancelled booking; reservations released", reason=reason, request=request)
    people = [booking.requester, booking.reviewer] + [p.officer for p in booking.personnel.select_related("officer")]
    notify(people, "booking", f"Booking {booking.booking_code} cancelled", f"By {actor.full_name}: {reason[:200]}", link=f"/bookings/{booking.id}", exclude=actor)
    return booking


@transaction.atomic
def checkout(booking_id, actor, note="", request=None):
    booking = Booking.objects.select_for_update().get(pk=booking_id)
    if booking.status != Booking.S_BOOKED:
        raise BookingError("Only approved bookings can be checked out.")
    if timezone.now() < booking.start_at - timedelta(hours=2):
        raise BookingError(f"Too early to check out; booking starts {_fmt(booking.start_at)}.")
    blockers = drone_booking_blockers(booking.drone)
    if blockers:
        raise BookingError(f"Cannot hand over {booking.drone.drone_id}: {'; '.join(blockers)}.")
    old = booking.status
    booking.status = Booking.S_CHECKED_OUT
    booking.checked_out_at, booking.checked_out_by = timezone.now(), actor
    booking.save()
    from apps.operations.models import BatteryHandover

    for bb in booking.booking_batteries.select_related("battery"):
        b = bb.battery
        BatteryHandover.objects.create(battery=b, from_officer=b.custodian, to_officer=booking.responsible_officer, at=timezone.now(), booking=booking, recorded_by=actor, remarks="Booking checkout")
        b.custodian = booking.responsible_officer
        b.save(update_fields=["custodian", "updated_at"])
    event(booking, actor, "checked_out", old, booking.status, note)
    audit(actor, "checkout", "booking", booking.pk, booking.booking_code, "Equipment handed over", reason=note, request=request)
    notify([booking.requester, booking.responsible_officer], "handover", f"{booking.booking_code} equipment checked out", f"Handed over by {actor.full_name}.", link=f"/bookings/{booking.id}", exclude=actor)
    return booking


@transaction.atomic
def mark_in_progress(booking_id, actor, request=None):
    booking = Booking.objects.select_for_update().get(pk=booking_id)
    if booking.status != Booking.S_CHECKED_OUT:
        raise BookingError("Only checked-out bookings can be marked in progress.")
    old = booking.status
    booking.status = Booking.S_IN_PROGRESS
    booking.save(update_fields=["status", "updated_at"])
    event(booking, actor, "in_progress", old, booking.status)
    audit(actor, "in_progress", "booking", booking.pk, booking.booking_code, "Operation in progress", request=request)
    return booking


@transaction.atomic
def record_return(booking_id, actor, condition, observations="", returned_at=None, flight=None, request=None):
    booking = Booking.objects.select_for_update().get(pk=booking_id)
    if booking.status not in (Booking.S_CHECKED_OUT, Booking.S_IN_PROGRESS):
        raise BookingError("Only checked-out bookings can be returned.")
    returned_at = returned_at or timezone.now()
    if returned_at > timezone.now() + timedelta(minutes=10):
        raise BookingError("Return time cannot be in the future.", "returned_at")
    old = booking.status
    booking.returned_at, booking.returned_by = returned_at, actor
    booking.return_condition, booking.return_observations = condition, observations
    # A booking only becomes "completed" once an actual flight record is linked.
    if flight is not None:
        if flight.drone_id != booking.drone_id:
            raise BookingError("Selected flight report is for a different drone.", "flight")
        flight.booking = booking
        flight.save(update_fields=["booking"])
    has_flight = booking.flights.exists()
    booking.status = Booking.S_COMPLETED if has_flight else Booking.S_RETURNED
    booking.save()
    # Release the remainder of the reservation from the actual return time.
    _release(booking, "returned")
    event(booking, actor, "returned", old, booking.status, f"Condition: {condition}. {observations}".strip())
    audit(actor, "return", "booking", booking.pk, booking.booking_code, f"Equipment returned ({condition})", request=request)
    if condition == "unserviceable":
        from apps.operations.views import _create_issue

        _create_issue(booking.drone, {"description": f"Returned unserviceable after {booking.booking_code}: {observations or 'no details'}", "severity": "high",
                                      "category": "Other", "grounding": True, "observed_at": returned_at}, actor, request=request)
    return booking


@transaction.atomic
def link_flight(booking_id, flight, actor, request=None):
    booking = Booking.objects.select_for_update().get(pk=booking_id)
    if flight.drone_id != booking.drone_id:
        raise BookingError("Selected flight report is for a different drone.", "flight")
    if booking.status not in (Booking.S_BOOKED, Booking.S_CHECKED_OUT, Booking.S_IN_PROGRESS, Booking.S_RETURNED, Booking.S_COMPLETED):
        raise BookingError("Flights can only be linked to approved bookings.")
    flight.booking = booking
    flight.save(update_fields=["booking"])
    old = booking.status
    if booking.status == Booking.S_RETURNED:
        booking.status = Booking.S_COMPLETED
        booking.save(update_fields=["status", "updated_at"])
    event(booking, actor, "flight_linked", old, booking.status, f"Flight {flight.flight_code}")
    audit(actor, "link_flight", "booking", booking.pk, booking.booking_code, f"Linked flight {flight.flight_code}", request=request)
    return booking
