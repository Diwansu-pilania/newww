import asyncio
import hashlib
import json
import mimetypes
from datetime import timedelta
from pathlib import Path

from asgiref.sync import sync_to_async
from django.conf import settings
from django.db import transaction
from django.db.models import Count, Max, Q, Sum
from django.http import FileResponse, HttpResponse, StreamingHttpResponse
from django.utils import timezone
from rest_framework.decorators import api_view
from rest_framework.exceptions import NotFound, ValidationError
from rest_framework.generics import get_object_or_404
from rest_framework.response import Response

from apps.accounts.views import officer_brief

from .jobs import run_periodic_checks
from .models import Attachment, AuditLog, Notification, PushSubscription, SystemSetting
from .services import DEFAULT_SETTINGS, all_settings, audit


# ------------------------------------------------------------------ dashboard
@api_view(["GET"])
def dashboard(request):
    from apps.assets import logic
    from apps.assets.models import Battery, Drone
    from apps.bookings.models import Booking
    from apps.operations.models import ChargingSession, DroneIssue, Flight, FlightBattery

    run_periodic_checks()
    now = timezone.now()
    today = timezone.localdate()
    t0, t1 = logic.day_bounds(today)
    tm0, tm1 = logic.day_bounds(today + timedelta(days=1))

    drones = list(Drone.objects.exclude(status="retired").select_related("category"))
    batteries = list(Battery.objects.exclude(status="retired").select_related("profile"))
    drone_states = [(d, logic.drone_live_state(d, now)) for d in drones]
    battery_states = [(b, logic.battery_live_state(b, now)) for b in batteries]

    def count(states, *names):
        return sum(1 for _, s in states if s["state"] in names)

    insp_needed = [b for b in batteries if b.status == "under_inspection" or (b.next_inspection_due and b.next_inspection_due <= today)]
    failed_insp_ids = {b.id for b in batteries if (li := b.inspections.order_by("-inspected_at").first()) and li.outcome == "fail"}
    insp_needed_ids = {b.id for b in insp_needed} | failed_insp_ids

    flights_today = Flight.objects.filter(start_at__gte=t0, start_at__lt=t1)
    ft = flights_today.aggregate(n=Count("id"), mins=Sum("duration_minutes"))
    pending_bookings = Booking.objects.filter(status__in=Booking.PENDING)
    unreported = Booking.objects.filter(status__in=(Booking.S_RETURNED,), flights__isnull=True)
    past_unreturned = Booking.objects.filter(status__in=Booking.RESERVED, end_at__lt=now)
    awaiting_verification = Flight.objects.filter(verification_status="submitted")
    unresolved = DroneIssue.objects.filter(status__in=DroneIssue.UNRESOLVED).select_related("drone")

    stats = {
        "drones_total": len(drones),
        "batteries_total": len(batteries),
        "drones_available": count(drone_states, "available"),
        "drones_booked": count(drone_states, "booked", "in_use"),
        "drones_maintenance": count(drone_states, "under_maintenance"),
        "batteries_ready": count(battery_states, "available"),
        "batteries_charging": count(battery_states, "charging"),
        "batteries_reserved": count(battery_states, "booked", "in_use"),
        "batteries_inspection": len(insp_needed_ids),
        "flights_today": ft["n"],
        "flight_hours_today": round((ft["mins"] or 0) / 60, 2),
        "pending_bookings": pending_bookings.count(),
        "pending_reports": unreported.count() + awaiting_verification.count(),
    }

    def brow(b):
        return {"id": b.id, "booking_code": b.booking_code, "drone": b.drone.drone_id, "start_at": b.start_at, "end_at": b.end_at, "status": b.status,
                "status_label": b.get_status_display(), "requester": b.requester.full_name, "responsible": b.responsible_officer.full_name,
                "reviewer": b.reviewer.full_name if b.reviewer else None, "purpose": b.purpose_category}

    bq = Booking.objects.select_related("drone", "requester", "responsible_officer", "reviewer")
    today_bookings = bq.filter(start_at__lt=t1, end_at__gt=t0).exclude(status__in=(Booking.S_REJECTED, Booking.S_CANCELLED)).order_by("start_at")
    tomorrow_confirmed = bq.filter(start_at__lt=tm1, end_at__gt=tm0, status__in=Booking.RESERVED).order_by("start_at")
    activity = {
        "bookings_today": today_bookings.count(),
        "flights_completed": ft["n"],
        "drones_used": flights_today.values("drone").distinct().count(),
        "batteries_used": FlightBattery.objects.filter(flight__in=flights_today).values("battery").distinct().count(),
        "charging_sessions": ChargingSession.objects.filter(start_at__gte=t0, start_at__lt=t1).count(),
        "flight_minutes": ft["mins"] or 0,
        "unresolved_issues": unresolved.count(),
        "pending_reports": stats["pending_reports"],
    }

    alerts = []
    for b in pending_bookings.filter(status=Booking.S_AWAITING_APPROVAL, reviewer=request.user).select_related("drone"):
        alerts.append({"level": "action", "kind": "review", "text": f"{b.booking_code} ({b.drone.drone_id}) awaits your approval", "link": f"/bookings/{b.id}"})
    for b in pending_bookings.filter(status=Booking.S_AWAITING_ASSIGNMENT, start_at__lt=now + timedelta(days=2)).select_related("drone"):
        alerts.append({"level": "warning", "kind": "assignment", "text": f"{b.booking_code} ({b.drone.drone_id}) has no reviewer and starts {timezone.localtime(b.start_at):%d %b %H:%M}", "link": f"/bookings/{b.id}"})
    for b in past_unreturned.select_related("drone"):
        alerts.append({"level": "critical", "kind": "overdue", "text": f"{b.booking_code}: {b.drone.drone_id} return overdue since {timezone.localtime(b.end_at):%d %b %H:%M}", "link": f"/bookings/{b.id}"})
    for i in unresolved.filter(Q(severity__in=("high", "critical")) | Q(grounding=True))[:10]:
        alerts.append({"level": "critical" if i.grounding or i.severity == "critical" else "warning", "kind": "issue",
                       "text": f"{i.drone.drone_id}: {i.get_severity_display()} issue – {i.description[:80]}", "link": f"/assets/drones/{i.drone_id}"})
    for b in batteries:
        if b.id in insp_needed_ids:
            why = "failed last inspection" if b.id in failed_insp_ids else ("under inspection" if b.status == "under_inspection" else f"inspection due {b.next_inspection_due:%d %b}")
            alerts.append({"level": "warning", "kind": "battery_inspection", "text": f"Battery {b.battery_id}: {why}", "link": f"/assets/batteries/{b.id}"})
    for d in drones:
        if d.next_inspection_due and d.next_inspection_due <= today:
            alerts.append({"level": "warning", "kind": "maintenance", "text": f"Drone {d.drone_id} inspection due {d.next_inspection_due:%d %b}", "link": f"/assets/drones/{d.id}"})
    n_ver = awaiting_verification.count()
    if n_ver:
        alerts.append({"level": "info", "kind": "verification", "text": f"{n_ver} flight report(s) awaiting verification", "link": "/updates?verification=submitted"})
    for b in unreported.select_related("drone")[:10]:
        alerts.append({"level": "warning", "kind": "missing", "text": f"{b.booking_code}: returned but no flight report linked", "link": f"/bookings/{b.id}"})
    no_compat = [d for d in drones if not d.compatible_battery_profiles.exists()]
    for d in no_compat:
        alerts.append({"level": "info", "kind": "missing", "text": f"Drone {d.drone_id} has no compatible battery types recorded", "link": f"/assets/drones/{d.id}"})
    order = {"critical": 0, "action": 1, "warning": 2, "info": 3}
    alerts.sort(key=lambda a: order[a["level"]])

    return Response({
        "generated_at": now,
        "stats": stats,
        "activity": activity,
        "bookings": {
            "today": [brow(b) for b in today_bookings],
            "tomorrow_confirmed": [brow(b) for b in tomorrow_confirmed],
            "pending_count": stats["pending_bookings"],
            "awaiting_assignment": [brow(b) for b in pending_bookings.filter(status=Booking.S_AWAITING_ASSIGNMENT).select_related("drone", "requester", "responsible_officer", "reviewer").order_by("start_at")[:10]],
            "awaiting_approval": [brow(b) for b in pending_bookings.filter(status=Booking.S_AWAITING_APPROVAL).select_related("drone", "requester", "responsible_officer", "reviewer").order_by("start_at")[:10]],
        },
        "fleet": {
            "drones": [{"id": d.id, "code": d.drone_id, "name": d.name, "category": d.category.name, "state": s["state"], "label": s["label"], "booking": s.get("booking")} for d, s in drone_states],
            "batteries": [{"id": b.id, "code": b.battery_id, "name": b.name, "state": s["state"], "label": s["label"], "booking": s.get("booking")} for b, s in battery_states],
        },
        "alerts": alerts,
    })


# ------------------------------------------------------------------ notifications
def _notif(n):
    return {"id": n.id, "category": n.category, "category_label": n.get_category_display(), "title": n.title, "body": n.body, "link": n.link,
            "created_at": n.created_at, "read": n.read_at is not None}


@api_view(["GET"])
def notifications(request):
    run_periodic_checks()
    qs = Notification.objects.filter(recipient=request.user)
    if request.query_params.get("unread") == "1":
        qs = qs.filter(read_at__isnull=True)
    if request.query_params.get("category"):
        qs = qs.filter(category=request.query_params["category"])
    limit = min(int(request.query_params.get("limit", 50)), 200)
    return Response({
        "unread": Notification.objects.filter(recipient=request.user, read_at__isnull=True).count(),
        "results": [_notif(n) for n in qs[:limit]],
    })


@api_view(["POST"])
def notifications_mark(request):
    ids = request.data.get("ids")
    qs = Notification.objects.filter(recipient=request.user, read_at__isnull=True)
    if ids != "all":
        if not isinstance(ids, list):
            raise ValidationError({"ids": ["Provide a list of notification ids or 'all'."]})
        qs = qs.filter(id__in=ids)
    n = qs.update(read_at=timezone.now())
    return Response({"updated": n, "unread": Notification.objects.filter(recipient=request.user, read_at__isnull=True).count()})


@sync_to_async
def _poll_state(user_id, last_notif_id):
    new = list(Notification.objects.filter(recipient_id=user_id, id__gt=last_notif_id).order_by("id")[:20])
    unread = Notification.objects.filter(recipient_id=user_id, read_at__isnull=True).count()
    change = AuditLog.objects.aggregate(m=Max("id"))["m"] or 0
    return new, unread, change


@sync_to_async
def _initial_ids(user_id):
    return (Notification.objects.filter(recipient_id=user_id).aggregate(m=Max("id"))["m"] or 0, AuditLog.objects.aggregate(m=Max("id"))["m"] or 0)


async def event_stream(request):
    """Server-Sent Events: pushes new notifications and a 'change' signal whenever any record changes.

    The data comes from PostgreSQL, so it works across multiple server processes without Redis.
    """
    user = await request.auser()
    if not user.is_authenticated or not user.is_active:
        return HttpResponse(status=401)

    async def gen():
        last_notif, last_change = await _initial_ids(user.pk)
        yield "retry: 5000\n\n"
        ticks = 0
        try:
            while True:
                new, unread, change = await _poll_state(user.pk, last_notif)
                for n in new:
                    last_notif = n.id
                    yield f"event: notification\ndata: {json.dumps(_notif(n), default=str)}\n\n"
                if new:
                    yield f"event: unread\ndata: {json.dumps({'unread': unread})}\n\n"
                if change != last_change:
                    last_change = change
                    yield f"event: change\ndata: {json.dumps({'version': change})}\n\n"
                ticks += 1
                if ticks % 5 == 0:
                    yield f": keepalive {timezone.now().isoformat()}\n\n"
                await asyncio.sleep(3)
        except asyncio.CancelledError:
            return

    resp = StreamingHttpResponse(gen(), content_type="text/event-stream")
    resp["Cache-Control"] = "no-cache"
    resp["X-Accel-Buffering"] = "no"
    return resp


# ------------------------------------------------------------------ push
@api_view(["GET"])
def push_key(request):
    return Response({"public_key": settings.VAPID_PUBLIC_KEY or None, "enabled": bool(settings.VAPID_PUBLIC_KEY and settings.VAPID_PRIVATE_KEY),
                     "subscriptions": PushSubscription.objects.filter(officer=request.user).count()})


@api_view(["POST"])
def push_subscribe(request):
    sub = request.data.get("subscription") or {}
    endpoint, keys = sub.get("endpoint"), sub.get("keys") or {}
    if not endpoint or not keys.get("p256dh") or not keys.get("auth"):
        raise ValidationError({"subscription": ["Invalid push subscription."]})
    PushSubscription.objects.update_or_create(endpoint=endpoint, defaults={"officer": request.user, "p256dh": keys["p256dh"], "auth": keys["auth"],
                                                                           "user_agent": request.META.get("HTTP_USER_AGENT", "")[:300], "failure_count": 0})
    return Response({"detail": "Push notifications enabled on this device."})


@api_view(["POST"])
def push_unsubscribe(request):
    PushSubscription.objects.filter(officer=request.user, endpoint=request.data.get("endpoint", "")).delete()
    return Response({"detail": "Push notifications disabled on this device."})


@api_view(["POST"])
def push_test(request):
    from .services import notify

    with transaction.atomic():
        notify([request.user], "system", "Test notification", "If you see this as a system notification, push is working on this device.", link="/")
    return Response({"detail": "Test notification created."})


# ------------------------------------------------------------------ attachments
MAGIC = {b"%PDF": ".pdf", b"\x89PNG": ".png", b"\xff\xd8\xff": ".jpg"}


def _entity_exists(entity_type, entity_id):
    from apps.assets.models import Battery, BatteryProfile, Charger, Drone
    from apps.bookings.models import Booking
    from apps.operations.models import ChargingSession, DroneIssue, Flight, Inspection, MaintenanceRecord

    m = {"drone": Drone, "battery": Battery, "battery_profile": BatteryProfile, "charger": Charger, "flight": Flight, "issue": DroneIssue,
         "inspection": Inspection, "maintenance": MaintenanceRecord, "charging": ChargingSession, "booking": Booking}.get(entity_type)
    return m is not None and m.objects.filter(pk=entity_id).exists()


def _att(a):
    return {"id": a.id, "entity_type": a.entity_type, "entity_id": a.entity_id, "name": a.original_name, "size": a.size, "content_type": a.content_type,
            "description": a.description, "uploaded_by": officer_brief(a.uploaded_by), "uploaded_at": a.uploaded_at, "url": f"/api/attachments/{a.id}/download"}


@api_view(["GET", "POST"])
def attachments(request):
    if request.method == "GET":
        qs = Attachment.objects.select_related("uploaded_by").filter(entity_type=request.query_params.get("entity_type", ""), entity_id=request.query_params.get("entity_id") or 0)
        return Response([_att(a) for a in qs])
    f = request.FILES.get("file")
    et, eid = request.data.get("entity_type", ""), request.data.get("entity_id")
    if not f:
        raise ValidationError({"file": ["Choose a file to upload."]})
    try:
        eid = int(eid)
    except (TypeError, ValueError):
        raise ValidationError({"entity_id": ["Missing record reference."]})
    if not _entity_exists(et, eid):
        raise ValidationError({"entity_id": ["The record this file belongs to was not found."]})
    ext = Path(f.name).suffix.lower()
    if ext not in settings.UPLOAD_ALLOWED_EXTENSIONS:
        raise ValidationError({"file": [f"File type {ext or '(none)'} is not allowed. Allowed: {', '.join(sorted(settings.UPLOAD_ALLOWED_EXTENSIONS))}."]})
    if f.size > settings.UPLOAD_MAX_BYTES:
        raise ValidationError({"file": [f"File is larger than {settings.UPLOAD_MAX_BYTES // (1024 * 1024)} MB."]})
    head = f.read(8)
    f.seek(0)
    for magic, mext in MAGIC.items():
        if ext in (".pdf", ".png") and ext == mext and not head.startswith(magic):
            raise ValidationError({"file": ["File content does not match its extension."]})
    if ext in (".jpg", ".jpeg") and not head.startswith(b"\xff\xd8\xff"):
        raise ValidationError({"file": ["File content does not match its extension."]})
    h = hashlib.sha256()
    for chunk in f.chunks():
        h.update(chunk)
    f.seek(0)
    safe_name = Path(f.name).name[:200]
    with transaction.atomic():
        a = Attachment.objects.create(entity_type=et, entity_id=eid, file=f, original_name=safe_name, size=f.size,
                                      content_type=mimetypes.guess_type(safe_name)[0] or "application/octet-stream", sha256=h.hexdigest(),
                                      description=(request.data.get("description") or "")[:255], uploaded_by=request.user)
        audit(request.user, "attach", et, eid, safe_name, f"Attached file {safe_name}", request=request)
    return Response(_att(a), status=201)


@api_view(["GET"])
def attachment_download(request, pk):
    a = get_object_or_404(Attachment, pk=pk)
    try:
        fh = a.file.open("rb")
    except FileNotFoundError:
        raise NotFound("The stored file is missing. Restore it from backup.")
    inline = a.content_type in ("application/pdf", "image/png", "image/jpeg", "image/webp")
    resp = FileResponse(fh, as_attachment=not inline, filename=a.original_name, content_type=a.content_type)
    resp["X-Content-Type-Options"] = "nosniff"
    resp["Content-Security-Policy"] = "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox"
    return resp


# ------------------------------------------------------------------ audit, settings, search
@api_view(["GET"])
def audit_log(request):
    qs = AuditLog.objects.select_related("actor")
    p = request.query_params
    if p.get("entity_type"):
        qs = qs.filter(entity_type=p["entity_type"])
    if p.get("entity_id"):
        qs = qs.filter(entity_id=str(p["entity_id"]))
    if p.get("actor"):
        qs = qs.filter(actor_id=p["actor"])
    if p.get("action"):
        qs = qs.filter(action=p["action"])
    if p.get("q"):
        qs = qs.filter(Q(summary__icontains=p["q"]) | Q(entity_label__icontains=p["q"]) | Q(reason__icontains=p["q"]))
    limit = min(int(p.get("limit", 100)), 500)
    offset = int(p.get("offset", 0))
    total = qs.count()
    return Response({"total": total, "results": [{
        "id": a.id, "at": a.at, "actor": officer_brief(a.actor), "action": a.action, "entity_type": a.entity_type, "entity_id": a.entity_id,
        "entity_label": a.entity_label, "summary": a.summary, "changes": a.changes, "reason": a.reason,
    } for a in qs[offset:offset + limit]]})


@api_view(["GET", "PATCH"])
def system_settings(request):
    if request.method == "PATCH":
        current = all_settings()
        with transaction.atomic():
            for k, v in request.data.items():
                if k not in DEFAULT_SETTINGS:
                    raise ValidationError({k: ["Unknown setting."]})
                if k.endswith("_min") or k.endswith("_days"):
                    try:
                        v = int(v)
                    except (TypeError, ValueError):
                        raise ValidationError({k: ["Enter a whole number."]})
                    if not 0 <= v <= 1440 * 365:
                        raise ValidationError({k: ["Value out of range."]})
                if k == "booking_allow_self_approval":
                    v = bool(v)
                if k.endswith("_categories"):
                    if not isinstance(v, list) or not all(isinstance(x, str) and x.strip() for x in v):
                        raise ValidationError({k: ["Provide a list of names."]})
                    v = [x.strip()[:60] for x in v]
                if current.get(k) != v:
                    SystemSetting.objects.update_or_create(key=k, defaults={"value": v, "updated_by": request.user, "description": DEFAULT_SETTINGS[k][1]})
                    audit(request.user, "setting_change", "setting", k, k, f"Setting {k} changed", changes={k: [current.get(k), v]}, reason=request.data.get("change_reason", ""), request=request)
    return Response({"values": all_settings(), "descriptions": {k: v[1] for k, v in DEFAULT_SETTINGS.items()},
                     "timezone": settings.TIME_ZONE, "sms_backend": settings.SMS_BACKEND, "ai_enabled": settings.AI_ENABLED})


@api_view(["GET"])
def search(request):
    from apps.accounts.models import Officer
    from apps.assets.models import Battery, Charger, Drone
    from apps.bookings.models import Booking
    from apps.operations.models import ChargingSession, Flight

    q = (request.query_params.get("q") or "").strip()
    if len(q) < 2:
        return Response({"results": []})
    res = []
    for d in Drone.objects.filter(Q(drone_id__icontains=q) | Q(name__icontains=q) | Q(serial_number__icontains=q) | Q(model__icontains=q))[:8]:
        res.append({"type": "Drone", "label": f"{d.drone_id} – {d.name}", "sub": d.get_status_display(), "link": f"/assets/drones/{d.id}"})
    for b in Battery.objects.filter(Q(battery_id__icontains=q) | Q(name__icontains=q) | Q(serial_number__icontains=q))[:8]:
        res.append({"type": "Battery", "label": str(b), "sub": b.get_status_display(), "link": f"/assets/batteries/{b.id}"})
    for c in Charger.objects.filter(Q(charger_id__icontains=q) | Q(name__icontains=q))[:5]:
        res.append({"type": "Charger", "label": str(c), "sub": c.get_status_display(), "link": f"/assets/chargers/{c.id}"})
    for b in Booking.objects.filter(Q(booking_code__icontains=q) | Q(purpose_remarks__icontains=q)).select_related("drone")[:8]:
        res.append({"type": "Booking", "label": f"{b.booking_code} – {b.drone.drone_id}", "sub": b.get_status_display(), "link": f"/bookings/{b.id}"})
    for f in Flight.objects.filter(Q(flight_code__icontains=q) | Q(location__icontains=q)).select_related("drone")[:8]:
        res.append({"type": "Flight", "label": f"{f.flight_code} – {f.drone.drone_id}", "sub": f"{f.duration_minutes} min", "link": f"/updates/flights/{f.id}"})
    for c in ChargingSession.objects.filter(session_code__icontains=q).select_related("battery")[:5]:
        res.append({"type": "Charging", "label": f"{c.session_code} – {c.battery.battery_id}", "sub": "", "link": f"/assets/batteries/{c.battery_id}"})
    for o in Officer.objects.filter(Q(full_name__icontains=q) | Q(officer_id__icontains=q))[:8]:
        res.append({"type": "Officer", "label": f"{o.full_name} ({o.officer_id})", "sub": o.designation, "link": f"/officers/{o.id}"})
    return Response({"results": res})


@api_view(["GET"])
def health(request):
    from django.db import connection

    try:
        with connection.cursor() as c:
            c.execute("SELECT 1")
        db = "ok"
    except Exception:
        db = "unavailable"
    return Response({"status": "ok" if db == "ok" else "degraded", "database": db, "time": timezone.now()}, status=200 if db == "ok" else 503)


health.cls.permission_classes = []
health.cls.authentication_classes = []
