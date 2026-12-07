from datetime import timedelta

from django.db.models import Q
from django.utils import timezone
from django.utils.dateparse import parse_date, parse_datetime
from rest_framework import serializers
from rest_framework.decorators import api_view
from rest_framework.exceptions import ValidationError
from rest_framework.generics import get_object_or_404
from rest_framework.response import Response

from apps.accounts.models import Officer
from apps.accounts.views import officer_brief
from apps.assets import logic
from apps.assets.logic import day_bounds
from apps.assets.models import Battery, Drone
from apps.core.services import get_setting
from apps.operations.models import Flight

from . import engine
from .models import Booking, BookingPersonnel


def _err(e: engine.BookingError):
    if e.field:
        raise ValidationError({e.field: [e.message]})
    raise ValidationError({"detail": e.message})


class PersonnelInput(serializers.Serializer):
    officer = serializers.PrimaryKeyRelatedField(queryset=Officer.objects.filter(status=Officer.STATUS_ACTIVE))
    role = serializers.ChoiceField(choices=BookingPersonnel.ROLE_CHOICES)


class BookingInput(serializers.Serializer):
    drone = serializers.PrimaryKeyRelatedField(queryset=Drone.objects.all())
    batteries = serializers.PrimaryKeyRelatedField(queryset=Battery.objects.select_related("profile"), many=True)
    start_at = serializers.DateTimeField()
    end_at = serializers.DateTimeField()
    responsible_officer = serializers.PrimaryKeyRelatedField(queryset=Officer.objects.filter(status=Officer.STATUS_ACTIVE), required=False)
    personnel = PersonnelInput(many=True, required=False)
    purpose_category = serializers.CharField(max_length=60)
    purpose_remarks = serializers.CharField(required=False, allow_blank=True, max_length=2000)
    location = serializers.CharField(required=False, allow_blank=True, max_length=200)
    flight_plan_ref = serializers.CharField(required=False, allow_blank=True, max_length=120)
    reviewer = serializers.PrimaryKeyRelatedField(queryset=Officer.objects.filter(status=Officer.STATUS_ACTIVE), required=False, allow_null=True)


def booking_row(b, user=None):
    return {
        "id": b.id, "booking_code": b.booking_code, "status": b.status, "status_label": b.get_status_display(),
        "start_at": b.start_at, "end_at": b.end_at, "purpose_category": b.purpose_category, "purpose_remarks": b.purpose_remarks,
        "location": b.location, "drone": {"id": b.drone_id, "drone_id": b.drone.drone_id, "name": b.drone.name, "category": b.drone.category.name},
        "batteries": [{"id": bb.battery_id, "battery_id": bb.battery.battery_id} for bb in b.booking_batteries.all()],
        "requester": officer_brief(b.requester), "responsible_officer": officer_brief(b.responsible_officer), "reviewer": officer_brief(b.reviewer),
        "created_at": b.created_at, "decided_at": b.decided_at,
        "is_overdue": b.status in Booking.RESERVED and b.end_at < timezone.now(),
        "awaiting_me": bool(user and b.reviewer_id == user.pk and b.status == Booking.S_AWAITING_APPROVAL),
        "condition_headline": (b.condition_snapshot or {}).get("headline"),
    }


def base_qs():
    return Booking.objects.select_related("drone__category", "requester", "responsible_officer", "reviewer").prefetch_related("booking_batteries__battery")


@api_view(["GET", "POST"])
def bookings(request):
    if request.method == "POST":
        inp = BookingInput(data=request.data)
        inp.is_valid(raise_exception=True)
        d = dict(inp.validated_data)
        d.setdefault("responsible_officer", request.user)
        if d["purpose_category"] not in (get_setting("purpose_categories") or []):
            raise ValidationError({"purpose_category": ["Choose a purpose from the list."]})
        try:
            b, warnings = engine.create_booking(request.user, d, request=request)
        except engine.BookingError as e:
            _err(e)
        return Response({"booking": booking_row(b, request.user), "warnings": warnings}, status=201)

    qs = base_qs()
    p = request.query_params
    scope = p.get("scope", "all")
    u = request.user
    if scope == "queue":
        qs = qs.filter(status__in=Booking.PENDING)
    elif scope == "mine":
        qs = qs.filter(Q(requester=u) | Q(responsible_officer=u) | Q(personnel__officer=u)).distinct()
    elif scope == "review":
        qs = qs.filter(reviewer=u, status=Booking.S_AWAITING_APPROVAL)
    elif scope == "active":
        qs = qs.filter(status__in=Booking.RESERVED)
    if p.get("status"):
        qs = qs.filter(status__in=p["status"].split(","))
    if p.get("drone"):
        qs = qs.filter(drone_id=p["drone"])
    if p.get("battery"):
        qs = qs.filter(booking_batteries__battery_id=p["battery"])
    if p.get("officer"):
        o = p["officer"]
        qs = qs.filter(Q(requester_id=o) | Q(responsible_officer_id=o) | Q(personnel__officer_id=o) | Q(reviewer_id=o)).distinct()
    if p.get("date"):
        s, e = day_bounds(parse_date(p["date"]))
        qs = qs.filter(start_at__lt=e, end_at__gt=s)
    if p.get("q"):
        q = p["q"]
        qs = qs.filter(Q(booking_code__icontains=q) | Q(drone__drone_id__icontains=q) | Q(purpose_category__icontains=q) | Q(requester__full_name__icontains=q))
    order = "start_at" if scope in ("queue", "active", "review") else "-start_at"
    rows = [booking_row(b, u) for b in qs.order_by(order)[: int(p.get("limit", 200))]]
    return Response(rows)


@api_view(["GET"])
def booking_detail(request, pk):
    return Response(detail_data(pk, request.user))


def detail_data(pk, u):
    b = get_object_or_404(base_qs().prefetch_related("personnel__officer", "assignments__reviewer", "assignments__assigned_by", "events__actor"), pk=pk)
    batteries = [bb.battery for bb in b.booking_batteries.select_related("battery__profile")]
    data = booking_row(b, u)
    data.update({
        "flight_plan_ref": b.flight_plan_ref,
        "condition_snapshot": b.condition_snapshot,
        "decided_by": officer_brief(b.decided_by), "decision_reason": b.decision_reason,
        "checked_out_at": b.checked_out_at, "checked_out_by": officer_brief(b.checked_out_by),
        "returned_at": b.returned_at, "returned_by": officer_brief(b.returned_by), "return_condition": b.return_condition, "return_observations": b.return_observations,
        "cancelled_by": officer_brief(b.cancelled_by), "cancelled_at": b.cancelled_at, "cancel_reason": b.cancel_reason,
        "personnel": [{"officer": officer_brief(p.officer), "role": p.role, "role_label": p.get_role_display()} for p in b.personnel.all()],
        "assignments": [{"reviewer": officer_brief(a.reviewer), "assigned_by": officer_brief(a.assigned_by), "assigned_at": a.assigned_at, "note": a.note, "active": a.active} for a in b.assignments.all()],
        "events": [{"at": e.at, "actor": officer_brief(e.actor), "action": e.action, "from_status": e.from_status, "to_status": e.to_status, "note": e.note} for e in b.events.all()],
        "drone_condition": logic.drone_condition_summary(b.drone),
        "drone_live": logic.drone_live_state(b.drone),
        "drone_blockers": logic.drone_booking_blockers(b.drone),
        "battery_details": [{
            "id": x.id, "battery_id": x.battery_id, "name": x.name, "profile": x.profile.name, "live": logic.battery_live_state(x),
            "metrics": logic.battery_metrics(x), "blockers": logic.battery_booking_blockers(x),
        } for x in batteries],
        "flights": [{"id": f.id, "flight_code": f.flight_code, "start_at": f.start_at, "duration_minutes": f.duration_minutes, "outcome": f.outcome} for f in b.flights.all()],
        "pending_overlaps": engine.pending_overlaps(b.drone, batteries, b.start_at, b.end_at, exclude_booking=b) if b.status in Booking.PENDING else [],
        "reservation_conflicts": engine.reservation_conflicts(b.drone, batteries, b.start_at, b.end_at, exclude_booking=b) if b.status in Booking.PENDING else [],
    })
    self_ok = get_setting("booking_allow_self_approval")
    involved = u.pk in (b.requester_id, b.responsible_officer_id)
    data["can"] = {
        "assign": b.status in Booking.PENDING,
        "decide": b.status == Booking.S_AWAITING_APPROVAL and b.reviewer_id == u.pk and (b.requester_id != u.pk or self_ok),
        "cancel": b.status in Booking.PENDING + (Booking.S_BOOKED,) and involved,
        "checkout": b.status == Booking.S_BOOKED,
        "start": b.status == Booking.S_CHECKED_OUT,
        "return": b.status in (Booking.S_CHECKED_OUT, Booking.S_IN_PROGRESS),
        "link_flight": b.status in (Booking.S_BOOKED, Booking.S_CHECKED_OUT, Booking.S_IN_PROGRESS, Booking.S_RETURNED),
    }
    data["decide_blocked_reason"] = (
        None if data["can"]["decide"] or b.status != Booking.S_AWAITING_APPROVAL else
        ("You submitted this request; another officer must review it." if b.requester_id == u.pk and b.reviewer_id == u.pk else "Only the assigned reviewer can approve or reject.")
    )
    return data


@api_view(["POST"])
def booking_action(request, pk, action):
    get_object_or_404(Booking, pk=pk)
    d = request.data
    try:
        if action == "assign":
            reviewer = Officer.objects.filter(pk=d.get("reviewer")).first()
            if not reviewer:
                raise ValidationError({"reviewer": ["Select an officer to review this request."]})
            engine.assign_reviewer(pk, reviewer, request.user, note=(d.get("note") or "")[:300], request=request)
        elif action == "approve":
            engine.approve(pk, request.user, note=d.get("note", ""), request=request)
        elif action == "reject":
            engine.reject(pk, request.user, d.get("reason", ""), request=request)
        elif action == "cancel":
            engine.cancel(pk, request.user, d.get("reason", ""), request=request)
        elif action == "checkout":
            engine.checkout(pk, request.user, d.get("note", ""), request=request)
        elif action == "start":
            engine.mark_in_progress(pk, request.user, request=request)
        elif action == "return":
            cond = d.get("condition")
            if cond not in dict(Drone.CONDITION_CHOICES) or cond == "unknown":
                raise ValidationError({"condition": ["Select the condition of the equipment at return."]})
            flight = Flight.objects.filter(pk=d.get("flight")).first() if d.get("flight") else None
            ret = parse_datetime(d["returned_at"]) if d.get("returned_at") else None
            engine.record_return(pk, request.user, cond, d.get("observations", ""), ret, flight, request=request)
        elif action == "link_flight":
            flight = Flight.objects.filter(pk=d.get("flight")).first()
            if not flight:
                raise ValidationError({"flight": ["Select the flight report to link."]})
            engine.link_flight(pk, flight, request.user, request=request)
        else:
            raise ValidationError({"detail": "Unknown action."})
    except engine.BookingError as e:
        _err(e)
    return Response(detail_data(pk, request.user))


def _window(request):
    s = parse_datetime(request.query_params.get("start_at", ""))
    e = parse_datetime(request.query_params.get("end_at", ""))
    if not s or not e:
        raise ValidationError({"detail": "Select the booking date, start time and expected end time."})
    if e <= s:
        raise ValidationError({"end_at": ["Expected end time must be after the start time."]})
    return s, e


@api_view(["GET"])
def available_drones(request):
    s, e = _window(request)
    qs = Drone.objects.exclude(status="retired").select_related("category")
    if request.query_params.get("category"):
        qs = qs.filter(category_id=request.query_params["category"])
    out = []
    for d in qs:
        blockers = logic.drone_booking_blockers(d)
        conflicts = engine.reservation_conflicts(d, [], s, e)
        reasons = blockers + [f"Reserved by {c['booking']} ({c['window']})" for c in conflicts]
        cond = logic.drone_condition_summary(d)
        out.append({
            "id": d.id, "drone_id": d.drone_id, "name": d.name, "category": d.category.name, "category_id": d.category_id, "model": d.model,
            "status": d.status, "status_label": d.get_status_display(), "live": logic.drone_live_state(d),
            "available": not reasons, "unavailable_reasons": reasons,
            "condition_headline": cond["headline"], "open_issues": len(cond["unresolved_issues"]), "grounded": cond["grounded"],
            "inspection_status": cond["inspection_status"], "pending_requests": engine.pending_overlaps(d, [], s, e),
            "compatible_battery_count": Battery.objects.filter(profile__compatible_drones=d).exclude(status="retired").count(),
        })
    out.sort(key=lambda r: (not r["available"], r["drone_id"]))
    return Response(out)


@api_view(["GET"])
def available_batteries(request):
    s, e = _window(request)
    drone = get_object_or_404(Drone, pk=request.query_params.get("drone"))
    compatible = Battery.objects.filter(profile__compatible_drones=drone).exclude(status="retired").select_related("profile").distinct()
    out = []
    for b in compatible:
        blockers = logic.battery_booking_blockers(b)
        conflicts = engine.reservation_conflicts(drone, [b], s, e)
        conflicts = [c for c in conflicts if c["type"] == "battery"]
        reasons = blockers + [f"Reserved by {c['booking']} ({c['window']})" for c in conflicts]
        metrics = logic.battery_metrics(b)
        notes = []
        live = logic.battery_live_state(b)
        if live["state"] == "charging":
            notes.append("Currently charging")
        if b.next_inspection_due and b.next_inspection_due < timezone.localtime(s).date():
            notes.append(f"Inspection overdue since {b.next_inspection_due:%d %b %Y}")
        out.append({
            "id": b.id, "battery_id": b.battery_id, "name": b.name, "profile": b.profile.name, "live": live,
            "available": not reasons, "unavailable_reasons": reasons, "notes": notes, "metrics": metrics,
            "pending_requests": [p for p in engine.pending_overlaps(drone, [b], s, e) if b.battery_id in p["resources"]],
        })
    out.sort(key=lambda r: (not r["available"], r["battery_id"]))
    per_flight = drone.dronebatterycompatibility_set.order_by("-batteries_per_flight").values_list("batteries_per_flight", flat=True).first() or 1
    return Response({"drone": {"id": drone.id, "drone_id": drone.drone_id, "batteries_per_flight": per_flight}, "batteries": out})


@api_view(["GET"])
def calendar(request):
    """Resource timeline: every drone/battery with its booking segments in the window."""
    p = request.query_params
    start = parse_date(p.get("start", "")) or timezone.localdate()
    days = max(1, min(int(p.get("days", 1)), 31))
    s, _ = day_bounds(start)
    e = s + timedelta(days=days)
    statuses = p.get("status", "").split(",") if p.get("status") else list(Booking.PENDING + Booking.RESERVED + (Booking.S_RETURNED, Booking.S_COMPLETED))
    bookings_qs = base_qs().filter(start_at__lt=e, end_at__gt=s, status__in=statuses)
    drones = Drone.objects.exclude(status="retired").select_related("category")
    if p.get("category"):
        drones = drones.filter(category_id=p["category"])
    if p.get("asset"):
        drones = drones.filter(Q(drone_id__icontains=p["asset"]) | Q(name__icontains=p["asset"]))
    resources = []
    for d in drones:
        segs = [_seg(b) for b in bookings_qs if b.drone_id == d.id]
        resources.append({"type": "drone", "id": d.id, "code": d.drone_id, "name": d.name, "category": d.category.name, "status": d.status, "segments": segs})
    if p.get("include_batteries", "1") == "1":
        bats = Battery.objects.exclude(status="retired")
        if p.get("asset"):
            bats = bats.filter(Q(battery_id__icontains=p["asset"]) | Q(name__icontains=p["asset"]))
        if p.get("category"):
            bats = bats.filter(profile__compatible_drones__category_id=p["category"]).distinct()
        for bt in bats:
            segs = [_seg(b) for b in bookings_qs if any(x.battery_id == bt.id for x in b.booking_batteries.all())]
            resources.append({"type": "battery", "id": bt.id, "code": bt.battery_id, "name": bt.name, "status": bt.status, "segments": segs})
    if p.get("availability") == "free":
        resources = [r for r in resources if not r["segments"]]
    elif p.get("availability") == "booked":
        resources = [r for r in resources if r["segments"]]
    return Response({"start": s, "end": e, "days": days, "resources": resources,
                     "buffers": {"handover": get_setting("booking_handover_buffer_min"), "return": get_setting("booking_return_buffer_min")}})


def _seg(b):
    return {"booking_id": b.id, "booking_code": b.booking_code, "start_at": b.start_at, "end_at": b.end_at, "status": b.status,
            "status_label": b.get_status_display(), "requester": b.requester.full_name, "purpose": b.purpose_category}


@api_view(["GET"])
def booking_meta(request):
    return Response({
        "purpose_categories": get_setting("purpose_categories"),
        "roles": BookingPersonnel.ROLE_CHOICES,
        "statuses": Booking.STATUS_CHOICES,
        "handover_buffer_min": get_setting("booking_handover_buffer_min"),
        "return_buffer_min": get_setting("booking_return_buffer_min"),
        "allow_self_approval": get_setting("booking_allow_self_approval"),
    })
