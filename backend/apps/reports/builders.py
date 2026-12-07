"""Report builders. Every figure is computed from stored records; nothing is hard-coded or estimated
unless explicitly labelled as an estimate."""
from datetime import timedelta

from django.db.models import Avg, Count, Q, Sum
from django.utils import timezone

from apps.accounts.models import Officer
from apps.assets import logic
from apps.assets.logic import day_bounds
from apps.assets.models import Battery, Drone
from apps.bookings.models import Booking
from apps.operations.models import ChargingSession, DroneIssue, Flight, FlightBattery, FlightCrew, Inspection, MaintenanceRecord


def period_range(period, anchor):
    """daily: that day; weekly: Monday–Sunday week containing anchor; monthly: calendar month."""
    if period == "weekly":
        start = anchor - timedelta(days=anchor.weekday())
        end = start + timedelta(days=7)
    elif period == "monthly":
        start = anchor.replace(day=1)
        end = (start + timedelta(days=32)).replace(day=1)
    elif period == "quarterly":
        start = anchor.replace(month=(anchor.month - 1) // 3 * 3 + 1, day=1)
        end = start
        for _ in range(3):
            end = (end + timedelta(days=32)).replace(day=1)
    elif period == "yearly":
        start = anchor.replace(month=1, day=1)
        end = start.replace(year=start.year + 1)
    else:
        start, end = anchor, anchor + timedelta(days=1)
    return start, end


def bounds(d_from, d_to_exclusive):
    return day_bounds(d_from)[0], day_bounds(d_to_exclusive)[0]


def fmt_dt(dt):
    return timezone.localtime(dt).strftime("%d-%m-%Y %H:%M") if dt else ""


def _v(x):
    return "" if x is None else (float(x) if hasattr(x, "as_tuple") else x)


def flights_report(s, e):
    qs = Flight.objects.filter(start_at__gte=s, start_at__lt=e).select_related("drone", "reported_by").prefetch_related("crew__officer", "batteries__battery").order_by("start_at")
    rows = []
    for f in qs:
        rows.append([f.flight_code, fmt_dt(f.start_at), fmt_dt(f.end_at), f.drone.drone_id, f.duration_minutes, f.get_outcome_display(),
                     "; ".join(f"{c.officer.full_name} ({c.get_role_display()})" for c in f.crew.all()),
                     ", ".join(b.battery.battery_id for b in f.batteries.all()), f.location, f.reported_by.full_name, f.get_verification_status_display(), f.remarks])
    return "Flight log", ["Flight", "Start", "End", "Drone", "Minutes", "Outcome", "Crew", "Batteries", "Location", "Reported by", "Verification", "Remarks"], rows


def drone_usage_report(s, e):
    rows = []
    for d in Drone.objects.select_related("category").order_by("drone_id"):
        fq = d.flights.filter(start_at__gte=s, start_at__lt=e)
        a = fq.aggregate(n=Count("id"), m=Sum("duration_minutes"), avg=Avg("duration_minutes"))
        all_a = d.flights.aggregate(n=Count("id"), m=Sum("duration_minutes"))
        rows.append([d.drone_id, d.name, d.category.name, d.get_status_display(), a["n"], round((a["m"] or 0) / 60, 2), round(a["avg"], 1) if a["avg"] else "",
                     all_a["n"], round((all_a["m"] or 0) / 60, 2), d.issues.filter(status__in=DroneIssue.UNRESOLVED).count()])
    return "Drone-wise usage", ["Drone", "Name", "Category", "Status", "Flights (period)", "Hours (period)", "Avg min (period)", "Flights (all time)", "Hours (all time)", "Open issues"], rows


def battery_charging_report(s, e):
    qs = ChargingSession.objects.filter(start_at__gte=s, start_at__lt=e).select_related("battery", "operator", "charger").order_by("battery__battery_id", "start_at")
    rows = [[c.session_code, c.battery.battery_id, fmt_dt(c.start_at), fmt_dt(c.end_at), c.duration_minutes or "in progress", _v(c.initial_voltage), _v(c.final_voltage),
             _v(c.charge_current_a), _v(c.charge_voltage_v), c.charger.charger_id if c.charger else "", c.operator.full_name, c.remarks] for c in qs]
    return "Battery-wise charging history", ["Session", "Battery", "Start", "End", "Minutes", "Initial V", "Final V", "Current A", "Charge V", "Charger", "Operator", "Remarks"], rows


def battery_health_report(s=None, e=None):
    rows = []
    for b in Battery.objects.select_related("profile").order_by("battery_id"):
        m = logic.battery_metrics(b)
        efc, soh, cle, lv = m["efc"], m["soh"], m["cycle_life_estimate"], m["last_voltage"]
        rows.append([b.battery_id, b.profile.name, b.get_status_display(), m["charging_session_count"], m["flight_count"],
                     "" if efc["value"] is None else efc["value"], efc["basis"],
                     f"{soh['soh_percent']}% ({timezone.localtime(soh['measured_at']):%d-%m-%Y})" if soh else "Not measured",
                     f"{cle['percent']}% (estimate)" if cle else "", f"{lv['voltage']} V @ {fmt_dt(lv['at'])}" if lv else "No reading"])
    return "Battery health", ["Battery", "Profile", "Status", "Charging sessions", "Flights", "EFC", "EFC basis", "Measured SOH", "Cycle-life used (est.)", "Last voltage"], rows


def officer_activity_report(s, e):
    rows = []
    for o in Officer.objects.order_by("full_name"):
        crew = FlightCrew.objects.filter(officer=o, flight__start_at__gte=s, flight__start_at__lt=e)
        mins = crew.aggregate(m=Sum("flight__duration_minutes"))["m"] or 0
        rows.append([o.officer_id, o.full_name, o.designation, crew.count(), crew.filter(role="responsible").count(), round(mins / 60, 2),
                     Flight.objects.filter(reported_by=o, start_at__gte=s, start_at__lt=e).count(),
                     ChargingSession.objects.filter(operator=o, start_at__gte=s, start_at__lt=e).count(),
                     Inspection.objects.filter(inspected_by=o, inspected_at__gte=s, inspected_at__lt=e).count(),
                     Booking.objects.filter(requester=o, created_at__gte=s, created_at__lt=e).count(),
                     Booking.objects.filter(decided_by=o, decided_at__gte=s, decided_at__lt=e).count()])
    return "Officer-wise activity", ["Officer ID", "Name", "Designation", "Flights (crew)", "As responsible", "Flight hours", "Reports filed", "Charging sessions", "Inspections", "Bookings requested", "Bookings decided"], rows


def booking_utilisation_report(s, e):
    window_h = (e - s).total_seconds() / 3600
    rows = []
    for d in Drone.objects.exclude(status="retired").order_by("drone_id"):
        bq = Booking.objects.filter(drone=d, start_at__lt=e, end_at__gt=s)
        reserved = bq.filter(status__in=Booking.RESERVED + (Booking.S_RETURNED, Booking.S_COMPLETED))
        hours = sum(((min(b.end_at, e) - max(b.start_at, s)).total_seconds() / 3600) for b in reserved)
        flown = d.flights.filter(start_at__gte=s, start_at__lt=e).aggregate(m=Sum("duration_minutes"))["m"] or 0
        rows.append([d.drone_id, bq.count(), reserved.count(), bq.filter(status=Booking.S_REJECTED).count(), bq.filter(status=Booking.S_CANCELLED).count(),
                     bq.filter(status__in=Booking.PENDING).count(), round(hours, 2), round(hours / window_h * 100, 1) if window_h else 0, round(flown / 60, 2)])
    return "Booking utilisation", ["Drone", "Requests", "Approved/used", "Rejected", "Cancelled", "Pending", "Reserved hours", "Reserved % of period", "Flown hours"], rows


def maintenance_inspection_report(s, e):
    rows = []
    for i in Inspection.objects.filter(inspected_at__gte=s, inspected_at__lt=e).select_related("drone", "battery", "charger", "inspected_by"):
        asset = i.drone or i.battery or i.charger
        rows.append(["Inspection", fmt_dt(i.inspected_at), str(asset), i.get_outcome_display(), i.get_condition_display(), i.observations, i.corrective_action, i.inspected_by.full_name])
    for m in MaintenanceRecord.objects.filter(Q(created_at__gte=s, created_at__lt=e) | Q(completed_at__gte=s, completed_at__lt=e)).select_related("drone", "battery", "charger", "performed_by"):
        asset = m.drone or m.battery or m.charger
        rows.append(["Maintenance", fmt_dt(m.completed_at or m.created_at), str(asset), m.get_status_display(), "", m.title + (": " + m.description if m.description else ""), m.work_done, m.performed_by.full_name])
    rows.sort(key=lambda r: r[1])
    return "Maintenance & inspection", ["Type", "Date", "Asset", "Outcome / status", "Condition", "Details", "Corrective action / work", "Officer"], rows


def unresolved_issues_report(s=None, e=None):
    qs = DroneIssue.objects.filter(status__in=DroneIssue.UNRESOLVED).select_related("drone", "reported_by").order_by("-severity", "observed_at")
    now = timezone.now()
    rows = [[f"#{i.id}", i.drone.drone_id, i.get_severity_display(), "Yes" if i.grounding else "", i.category, i.get_status_display(), fmt_dt(i.observed_at),
             (now - i.observed_at).days, i.reported_by.full_name, i.description, i.follow_up] for i in qs]
    return "Unresolved equipment issues", ["Issue", "Drone", "Severity", "Grounding", "Category", "Status", "Observed", "Age (days)", "Reported by", "Description", "Follow-up"], rows


REPORTS = {
    "flights": flights_report,
    "drone_usage": drone_usage_report,
    "battery_charging": battery_charging_report,
    "battery_health": battery_health_report,
    "officer_activity": officer_activity_report,
    "booking_utilisation": booking_utilisation_report,
    "maintenance_inspection": maintenance_inspection_report,
    "unresolved_issues": unresolved_issues_report,
}


def fleet_summary(s, e):
    fq = Flight.objects.filter(start_at__gte=s, start_at__lt=e)
    a = fq.aggregate(n=Count("id"), m=Sum("duration_minutes"))
    by_day = {}
    for f in fq.values("flight_date").annotate(n=Count("id"), m=Sum("duration_minutes")).order_by("flight_date"):
        by_day[str(f["flight_date"])] = {"flights": f["n"], "hours": round((f["m"] or 0) / 60, 2)}
    days = []
    d = timezone.localtime(s).date()
    while d < timezone.localtime(e).date():
        days.append({"date": str(d), **by_day.get(str(d), {"flights": 0, "hours": 0})})
        d += timedelta(days=1)
    cq = ChargingSession.objects.filter(start_at__gte=s, start_at__lt=e)
    bq = Booking.objects.filter(created_at__gte=s, created_at__lt=e)
    return {
        "flights": a["n"], "flight_hours": round((a["m"] or 0) / 60, 2), "issue_flights": fq.filter(outcome="issue").count(),
        "drones_used": fq.values("drone").distinct().count(),
        "batteries_used": FlightBattery.objects.filter(flight__in=fq).values("battery").distinct().count(),
        "charging_sessions": cq.count(), "charging_hours": round((cq.aggregate(m=Sum("duration_minutes"))["m"] or 0) / 60, 2),
        "bookings_requested": bq.count(), "bookings_approved": bq.filter(decided_at__isnull=False, status__in=Booking.RESERVED + (Booking.S_RETURNED, Booking.S_COMPLETED)).count(),
        "bookings_rejected": bq.filter(status=Booking.S_REJECTED).count(), "bookings_cancelled": bq.filter(status=Booking.S_CANCELLED).count(),
        "issues_reported": DroneIssue.objects.filter(observed_at__gte=s, observed_at__lt=e).count(),
        "issues_resolved": DroneIssue.objects.filter(resolved_at__gte=s, resolved_at__lt=e).count(),
        "inspections": Inspection.objects.filter(inspected_at__gte=s, inspected_at__lt=e).count(),
        "unresolved_issues_now": DroneIssue.objects.filter(status__in=DroneIssue.UNRESOLVED).count(),
        "by_day": days,
    }
