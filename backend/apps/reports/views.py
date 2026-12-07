import csv
import io
from datetime import timedelta

from django.db.models import Count, Sum
from django.http import HttpResponse
from django.utils import timezone
from django.utils.dateparse import parse_date
from rest_framework.decorators import api_view
from rest_framework.exceptions import ValidationError
from rest_framework.generics import get_object_or_404
from rest_framework.response import Response

from apps.assets import logic
from apps.assets.models import Battery, Drone
from apps.bookings.models import Booking
from apps.core.services import audit
from apps.operations.models import DroneIssue, Flight, FlightCrew

from . import builders


def _range(request):
    p = request.query_params
    if p.get("from") and p.get("to"):
        f, t = parse_date(p["from"]), parse_date(p["to"])
        if not f or not t or t < f:
            raise ValidationError({"detail": "Choose a valid date range."})
        if (t - f).days > 366:
            raise ValidationError({"detail": "Date range is limited to one year."})
        return f, t + timedelta(days=1), "custom"
    period = p.get("period", "daily")
    anchor = parse_date(p.get("date", "")) or timezone.localdate()
    f, t = builders.period_range(period, anchor)
    return f, t, period


@api_view(["GET"])
def fleet(request):
    f, t, period = _range(request)
    s, e = builders.bounds(f, t)
    return Response({"period": period, "from": f, "to": t - timedelta(days=1), "summary": builders.fleet_summary(s, e)})


@api_view(["GET"])
def report_table(request, name):
    if name not in builders.REPORTS:
        raise ValidationError({"detail": "Unknown report."})
    f, t, period = _range(request)
    s, e = builders.bounds(f, t)
    title, cols, rows = builders.REPORTS[name](s, e)
    return Response({"title": title, "columns": cols, "rows": rows, "from": f, "to": t - timedelta(days=1), "period": period})


@api_view(["GET"])
def export(request, name):
    if name not in builders.REPORTS:
        raise ValidationError({"detail": "Unknown report."})
    fmt = request.query_params.get("format", "csv")
    f, t, _ = _range(request)
    s, e = builders.bounds(f, t)
    title, cols, rows = builders.REPORTS[name](s, e)
    to = t - timedelta(days=1)
    fname = f"{name}_{f:%Y%m%d}_{to:%Y%m%d}"
    audit(request.user, "export", "report", name, title, f"Exported {title} ({fmt.upper()}) {f} – {to}", request=request)
    if fmt == "csv":
        buf = io.StringIO()
        buf.write("﻿")  # Excel-friendly UTF-8
        w = csv.writer(buf)
        w.writerow([f"{title} – {f:%d %b %Y} to {to:%d %b %Y}"])
        w.writerow([f"Generated {timezone.localtime():%d %b %Y %H:%M} by {request.user.full_name} ({request.user.officer_id})"])
        w.writerow(cols)
        for r in rows:
            w.writerow([_csv_safe(c) for c in r])
        resp = HttpResponse(buf.getvalue(), content_type="text/csv; charset=utf-8")
        resp["Content-Disposition"] = f'attachment; filename="{fname}.csv"'
        return resp
    if fmt == "pdf":
        pdf = _pdf(title, f, to, cols, rows, request.user)
        resp = HttpResponse(pdf, content_type="application/pdf")
        resp["Content-Disposition"] = f'attachment; filename="{fname}.pdf"'
        return resp
    raise ValidationError({"format": ["Use csv or pdf."]})


def _csv_safe(v):
    # Prevent spreadsheet formula injection from free-text fields.
    if isinstance(v, str) and v[:1] in ("=", "+", "-", "@") and not v.replace(".", "", 1).lstrip("-").isdigit():
        return "'" + v
    return v


def _pdf(title, f, to, cols, rows, user):
    from reportlab.lib import colors
    from reportlab.lib.pagesizes import A4, landscape
    from reportlab.lib.styles import getSampleStyleSheet
    from reportlab.lib.units import mm
    from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

    buf = io.BytesIO()
    doc = SimpleDocTemplate(buf, pagesize=landscape(A4), leftMargin=12 * mm, rightMargin=12 * mm, topMargin=12 * mm, bottomMargin=12 * mm, title=title)
    st = getSampleStyleSheet()
    cell = st["BodyText"].clone("cell", fontSize=7, leading=8.5)
    head = st["BodyText"].clone("head", fontSize=7, leading=8.5, textColor=colors.white, fontName="Helvetica-Bold")
    story = [
        Paragraph(f"Drone Fleet Portal – {title}", st["Title"]),
        Paragraph(f"Period {f:%d %b %Y} to {to:%d %b %Y} · Generated {timezone.localtime():%d %b %Y %H:%M} by {user.full_name} ({user.officer_id})", st["Normal"]),
        Spacer(1, 6),
    ]

    def esc(x):
        return str(x if x is not None else "").replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")

    data = [[Paragraph(esc(c), head) for c in cols]] + [[Paragraph(esc(c), cell) for c in r] for r in rows]
    if not rows:
        data.append([Paragraph("No records in this period.", cell)] + [""] * (len(cols) - 1))
    width = doc.width / len(cols)
    t = Table(data, colWidths=[width] * len(cols), repeatRows=1)
    t.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#14213d")),
        ("GRID", (0, 0), (-1, -1), 0.25, colors.HexColor("#c8ccd4")),
        ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, colors.HexColor("#f3f5f8")]),
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
    ]))
    story.append(t)
    doc.build(story)
    return buf.getvalue()


@api_view(["GET"])
def drone_analytics(request, pk):
    d = get_object_or_404(Drone, pk=pk)
    today = timezone.localdate()
    start = today - timedelta(days=89)
    s, _ = logic.day_bounds(start)
    per_day = {str(r["flight_date"]): r for r in d.flights.filter(start_at__gte=s).values("flight_date").annotate(n=Count("id"), m=Sum("duration_minutes"))}
    series = []
    for i in range(90):
        day = start + timedelta(days=i)
        r = per_day.get(str(day))
        series.append({"date": str(day), "flights": r["n"] if r else 0, "minutes": (r["m"] or 0) if r else 0})
    crew = FlightCrew.objects.filter(flight__drone=d).values("officer__full_name", "officer__officer_id").annotate(n=Count("id"), m=Sum("flight__duration_minutes")).order_by("-n")
    return Response({
        "daily": series,
        "crew": [{"name": c["officer__full_name"], "officer_id": c["officer__officer_id"], "flights": c["n"], "hours": round((c["m"] or 0) / 60, 2)} for c in crew],
        "issues_by_severity": list(d.issues.values("severity").annotate(n=Count("id"))),
        "open_issues": d.issues.filter(status__in=DroneIssue.UNRESOLVED).count(),
        "bookings_upcoming": Booking.objects.filter(drone=d, start_at__gte=timezone.now()).exclude(status__in=Booking.CLOSED).count(),
    })


@api_view(["GET"])
def battery_analytics(request, pk):
    b = get_object_or_404(Battery.objects.select_related("profile"), pk=pk)
    voltage = []
    for c in b.charging_sessions.order_by("start_at"):
        if c.initial_voltage is not None:
            voltage.append({"at": c.start_at, "voltage": float(c.initial_voltage), "event": f"{c.session_code} start", "kind": "charge_start"})
        if c.final_voltage is not None and c.end_at:
            voltage.append({"at": c.end_at, "voltage": float(c.final_voltage), "event": f"{c.session_code} end", "kind": "charge_end"})
    for u in b.flight_usages.select_related("flight"):
        if u.initial_voltage is not None:
            voltage.append({"at": u.flight.start_at, "voltage": float(u.initial_voltage), "event": f"{u.flight.flight_code} start", "kind": "flight_start"})
        if u.final_voltage is not None:
            voltage.append({"at": u.flight.end_at, "voltage": float(u.final_voltage), "event": f"{u.flight.flight_code} end", "kind": "flight_end"})
    voltage.sort(key=lambda x: x["at"])
    durations = [{"at": c.start_at, "minutes": c.duration_minutes, "session": c.session_code} for c in b.charging_sessions.filter(duration_minutes__isnull=False).order_by("start_at")]
    soh = [{"at": h.measured_at, "soh": float(h.soh_percent), "method": h.get_method_display()} for h in b.health_measurements.order_by("measured_at")]
    return Response({
        "voltage_history": voltage, "charge_durations": durations, "soh_history": soh,
        "profile": {"max_charge_voltage": float(b.profile.max_charge_voltage), "nominal_voltage": float(b.profile.nominal_voltage),
                    "min_voltage": float(b.profile.min_voltage) if b.profile.min_voltage is not None else None},
        "metrics": logic.battery_metrics(b),
    })


@api_view(["GET"])
def overview(request):
    """Per-asset analytic tables for the Reports tab."""
    now = timezone.now()
    drones = []
    for d in Drone.objects.select_related("category").order_by("drone_id"):
        fq = d.flights.all()
        all_a = fq.aggregate(n=Count("id"), m=Sum("duration_minutes"))
        row = {"id": d.id, "drone_id": d.drone_id, "name": d.name, "category": d.category.name, "status": d.get_status_display(),
               "flights": all_a["n"], "hours": round((all_a["m"] or 0) / 60, 2),
               "avg_minutes": round((all_a["m"] or 0) / all_a["n"], 1) if all_a["n"] else None,
               "open_issues": d.issues.filter(status__in=DroneIssue.UNRESOLVED).count(),
               "upcoming_bookings": Booking.objects.filter(drone=d, start_at__gte=now).exclude(status__in=Booking.CLOSED).count(),
               "last_flight": fq.order_by("-start_at").values_list("start_at", flat=True).first()}
        for days in (7, 30, 90):
            a = fq.filter(start_at__gte=now - timedelta(days=days)).aggregate(n=Count("id"), m=Sum("duration_minutes"))
            row[f"flights_{days}d"] = a["n"]
            row[f"hours_{days}d"] = round((a["m"] or 0) / 60, 2)
        drones.append(row)
    batteries = []
    for b in Battery.objects.select_related("profile").order_by("battery_id"):
        m = logic.battery_metrics(b)
        batteries.append({"id": b.id, "battery_id": b.battery_id, "name": b.name, "profile": b.profile.name, "status": b.get_status_display(),
                          "charging_sessions": m["charging_session_count"], "flights": m["flight_count"], "efc": m["efc"]["value"], "efc_basis": m["efc"]["basis"],
                          "soh": m["soh"]["soh_percent"] if m["soh"] else None, "cycle_life_pct": m["cycle_life_estimate"]["percent"] if m["cycle_life_estimate"] else None,
                          "last_voltage": m["last_voltage"]})
    return Response({"drones": drones, "batteries": batteries, "flight_total": Flight.objects.count()})
