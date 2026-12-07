"""Derived asset information: live availability state, condition summaries and battery metrics.

Rules:
* Recorded status (maintenance, restricted...) is independent of booking availability.
* Never invent data: where nothing has been recorded we return None and the UI shows
  "No recent report recorded" / "Not measured".
"""
from datetime import datetime, time, timedelta
from decimal import Decimal

from django.db.models import Q
from django.utils import timezone

from .models import Battery, Drone


def day_bounds(d=None):
    d = d or timezone.localdate()
    tz = timezone.get_current_timezone()
    start = timezone.make_aware(datetime.combine(d, time.min), tz)
    return start, start + timedelta(days=1)


# ---------------------------------------------------------------- live state
def drone_live_state(drone, now=None):
    """Returns dict(state, label, booking_code, until)."""
    from apps.bookings.models import Booking

    now = now or timezone.now()
    if drone.status != "available":
        return {"state": drone.status, "label": drone.get_status_display(), "booking": None}
    active = (
        Booking.objects.filter(drone=drone, status__in=(Booking.S_CHECKED_OUT, Booking.S_IN_PROGRESS))
        .order_by("start_at").first()
    )
    if active:
        return {"state": "in_use", "label": "In use", "booking": active.booking_code, "until": active.end_at}
    _, day_end = day_bounds()
    booked = (
        Booking.objects.filter(drone=drone, status=Booking.S_BOOKED, end_at__gt=now, start_at__lt=day_end)
        .order_by("start_at").first()
    )
    if booked:
        return {"state": "booked", "label": "Booked", "booking": booked.booking_code, "from": booked.start_at, "until": booked.end_at}
    return {"state": "available", "label": "Available", "booking": None}


def battery_live_state(battery, now=None):
    from apps.bookings.models import Booking

    now = now or timezone.now()
    if battery.status != "available":
        return {"state": battery.status, "label": battery.get_status_display(), "booking": None}
    if battery.charging_sessions.filter(end_at__isnull=True).exists():
        return {"state": "charging", "label": "Charging", "booking": None}
    active = Booking.objects.filter(booking_batteries__battery=battery, status__in=(Booking.S_CHECKED_OUT, Booking.S_IN_PROGRESS)).first()
    if active:
        return {"state": "in_use", "label": "In use", "booking": active.booking_code, "until": active.end_at}
    _, day_end = day_bounds()
    booked = (
        Booking.objects.filter(booking_batteries__battery=battery, status=Booking.S_BOOKED, end_at__gt=now, start_at__lt=day_end)
        .order_by("start_at").first()
    )
    if booked:
        return {"state": "booked", "label": "Booked", "booking": booked.booking_code, "from": booked.start_at, "until": booked.end_at}
    return {"state": "available", "label": "Available", "booking": None}


# ---------------------------------------------------------------- drone condition
def drone_condition_summary(drone):
    from apps.operations.models import DroneIssue

    latest_flight = drone.flights.select_related("reported_by").order_by("-end_at").first()
    latest_inspection = drone.inspections.select_related("inspected_by").order_by("-inspected_at").first()
    latest_maint = drone.maintenance.order_by("-created_at").first()
    unresolved = list(drone.issues.filter(status__in=DroneIssue.UNRESOLVED).select_related("reported_by").order_by("-observed_at"))
    resolved = list(drone.issues.exclude(status__in=DroneIssue.UNRESOLVED).order_by("-observed_at")[:5])
    grounding = [i for i in unresolved if i.grounding or i.severity == "critical"]

    def issue_dict(i):
        return {
            "id": i.id, "description": i.description, "severity": i.severity, "category": i.category,
            "status": i.status, "status_label": i.get_status_display(), "grounding": i.grounding,
            "observed_at": i.observed_at, "reported_by": i.reported_by.full_name if i.reported_by_id else None,
            "resolution_notes": i.resolution_notes, "resolved_at": i.resolved_at,
        }

    today = timezone.localdate()
    inspection_status = "not_recorded"
    if drone.next_inspection_due:
        inspection_status = "overdue" if drone.next_inspection_due < today else ("due_soon" if drone.next_inspection_due <= today + timedelta(days=7) else "current")
    elif latest_inspection:
        inspection_status = "recorded"

    if latest_flight is None and latest_inspection is None:
        headline = "No recent report recorded"
    elif grounding:
        headline = f"Grounded: {len(grounding)} unresolved critical/grounding issue(s)"
    elif unresolved:
        headline = f"{len(unresolved)} unresolved issue(s)"
    elif latest_inspection and latest_inspection.outcome == "fail":
        headline = "Last inspection failed"
    else:
        latest_dt = max([d for d in [latest_flight and latest_flight.end_at, latest_inspection and latest_inspection.inspected_at] if d])
        headline = f"No open issues recorded (last record {timezone.localtime(latest_dt):%d %b %Y})"

    return {
        "headline": headline,
        "latest_flight": None if not latest_flight else {
            "id": latest_flight.id, "flight_code": latest_flight.flight_code, "end_at": latest_flight.end_at,
            "outcome": latest_flight.outcome, "remarks": latest_flight.remarks, "reported_by": latest_flight.reported_by.full_name,
            "duration_minutes": latest_flight.duration_minutes,
        },
        "latest_inspection": None if not latest_inspection else {
            "id": latest_inspection.id, "inspected_at": latest_inspection.inspected_at, "outcome": latest_inspection.outcome,
            "outcome_label": latest_inspection.get_outcome_display(), "condition": latest_inspection.get_condition_display(),
            "observations": latest_inspection.observations, "inspected_by": latest_inspection.inspected_by.full_name,
        },
        "latest_maintenance": None if not latest_maint else {
            "id": latest_maint.id, "title": latest_maint.title, "status": latest_maint.status, "completed_at": latest_maint.completed_at, "created_at": latest_maint.created_at,
        },
        "unresolved_issues": [issue_dict(i) for i in unresolved],
        "resolved_issues": [issue_dict(i) for i in resolved],
        "grounded": bool(grounding),
        "inspection_status": inspection_status,
        "next_inspection_due": drone.next_inspection_due,
    }


def drone_booking_blockers(drone):
    """Reasons a drone cannot ordinarily be booked (independent of time window)."""
    from apps.operations.models import DroneIssue

    reasons = []
    if drone.status in Drone.BLOCKING_STATUSES:
        r = f"Drone is {drone.get_status_display().lower()}"
        if drone.status_reason:
            r += f": {drone.status_reason}"
        reasons.append(r)
    g = drone.issues.filter(status__in=DroneIssue.UNRESOLVED).filter(Q(grounding=True) | Q(severity="critical")).count()
    if g:
        reasons.append(f"{g} unresolved grounding/critical issue(s)")
    return reasons


def battery_booking_blockers(battery):
    reasons = []
    if battery.status in Battery.BLOCKING_STATUSES:
        r = f"Battery is {battery.get_status_display().lower()}"
        if battery.status_reason:
            r += f": {battery.status_reason}"
        reasons.append(r)
    last_insp = battery.inspections.order_by("-inspected_at").first()
    if last_insp and last_insp.outcome == "fail":
        reasons.append("Last battery inspection failed")
    return reasons


# ---------------------------------------------------------------- battery metrics
def _d(v):
    return None if v is None else float(v)


def battery_last_voltage(battery):
    candidates = []
    cs = battery.charging_sessions.filter(final_voltage__isnull=False, end_at__isnull=False).order_by("-end_at").first()
    if cs:
        candidates.append((cs.end_at, cs.final_voltage, "Charging session " + cs.session_code))
    fb = battery.flight_usages.filter(final_voltage__isnull=False).select_related("flight").order_by("-flight__end_at").first()
    if fb:
        candidates.append((fb.flight.end_at, fb.final_voltage, "Flight " + fb.flight.flight_code))
    ins = battery.inspections.filter(measured_voltage__isnull=False).order_by("-inspected_at").first()
    if ins:
        candidates.append((ins.inspected_at, ins.measured_voltage, "Inspection"))
    if not candidates:
        return None
    at, v, src = max(candidates, key=lambda c: c[0])
    return {"voltage": _d(v), "at": at, "source": src}


def battery_last_soc(battery):
    fb = battery.flight_usages.filter(final_soc__isnull=False).select_related("flight").order_by("-flight__end_at").first()
    if not fb:
        return None
    return {"soc": _d(fb.final_soc), "at": fb.flight.end_at, "source": "Flight " + fb.flight.flight_code}


def battery_efc(battery):
    """Equivalent full cycles.

    Priority: (1) latest BMS-reported cycle count (source stored), (2) measured discharge throughput
    (consumed mAh, or SOC drop × rated capacity where SOC was recorded) ÷ rated capacity.
    Charging-session count is NEVER used as a cycle count.
    """
    rated = battery.profile.rated_capacity_mah
    bms = battery.cycle_readings.order_by("-recorded_at").first()
    usages = list(battery.flight_usages.all())
    measured_mah = 0.0
    with_data = 0
    for u in usages:
        if u.consumed_mah is not None:
            measured_mah += u.consumed_mah
            with_data += 1
        elif u.initial_soc is not None and u.final_soc is not None and u.initial_soc >= u.final_soc:
            measured_mah += float(u.initial_soc - u.final_soc) / 100.0 * rated
            with_data += 1
    calc = None
    if with_data:
        calc = {
            "value": round(measured_mah / rated, 2),
            "basis": "Measured discharge throughput ÷ rated capacity",
            "flights_with_data": with_data,
            "flights_total": len(usages),
            "complete": with_data == len(usages),
        }
    result = {
        "bms": None if not bms else {"value": bms.cycle_count, "source": bms.source, "recorded_at": bms.recorded_at},
        "calculated": calc,
    }
    if bms:
        result["value"], result["basis"] = float(bms.cycle_count), f"BMS reported ({bms.source})"
    elif calc:
        result["value"], result["basis"] = calc["value"], calc["basis"] + ("" if calc["complete"] else f" (data for {with_data} of {len(usages)} flights)")
    else:
        result["value"], result["basis"] = None, "Insufficient measured discharge data"
    return result


def battery_soh(battery):
    m = battery.health_measurements.select_related("measured_by").order_by("-measured_at").first()
    if not m:
        return None
    return {
        "soh_percent": _d(m.soh_percent), "measured_at": m.measured_at, "method": m.get_method_display(),
        "measured_capacity_mah": m.measured_capacity_mah, "reference_capacity_mah": m.reference_capacity_mah,
        "measured_by": m.measured_by.full_name,
    }


def battery_cycle_life_estimate(battery, efc=None):
    efc = efc or battery_efc(battery)
    rated = battery.profile.rated_cycle_life
    if not rated or efc.get("value") is None:
        return None
    return {"percent": round(efc["value"] / rated * 100, 1), "rated_cycle_life": rated, "label": "Estimate from EFC vs. manufacturer rated cycle life (not SOH)"}


def battery_metrics(battery):
    efc = battery_efc(battery)
    last_insp = battery.inspections.select_related("inspected_by").order_by("-inspected_at").first()
    return {
        "charging_session_count": battery.charging_sessions.count(),
        "last_voltage": battery_last_voltage(battery),
        "last_soc": battery_last_soc(battery),
        "efc": efc,
        "soh": battery_soh(battery),
        "cycle_life_estimate": battery_cycle_life_estimate(battery, efc),
        "last_inspection": None if not last_insp else {
            "inspected_at": last_insp.inspected_at, "outcome": last_insp.outcome, "outcome_label": last_insp.get_outcome_display(),
            "observations": last_insp.observations, "inspected_by": last_insp.inspected_by.full_name,
        },
        "flight_count": battery.flight_usages.count(),
    }


def soh_from(measured, reference):
    return (Decimal(measured) / Decimal(reference) * 100).quantize(Decimal("0.1"))
