"""Cross-cutting helpers: audit logging, notifications, web push, system settings."""
import json
import logging
from datetime import date, datetime
from decimal import Decimal

from django.conf import settings
from django.db import transaction
from django.utils import timezone

from .models import AuditLog, Notification, PushSubscription, SystemSetting

log = logging.getLogger(__name__)


def client_ip(request):
    if request is None:
        return None
    # Only trust X-Forwarded-For when behind our own reverse proxy (SECURE_HTTPS deployments).
    if settings.SECURE_HTTPS:
        fwd = request.META.get("HTTP_X_FORWARDED_FOR")
        if fwd:
            return fwd.split(",")[0].strip()
    return request.META.get("REMOTE_ADDR")


def _jsonable(v):
    if isinstance(v, (datetime, date)):
        return v.isoformat()
    if isinstance(v, Decimal):
        return str(v)
    if hasattr(v, "pk"):
        return v.pk
    if isinstance(v, (list, tuple)):
        return [_jsonable(x) for x in v]
    return v


def snapshot(instance, fields):
    return {f: _jsonable(getattr(instance, f)) for f in fields}


def diff(before: dict, after: dict):
    return {k: [before.get(k), after.get(k)] for k in after if before.get(k) != after.get(k)}


def audit(actor, action, entity_type, entity_id, label="", summary="", changes=None, reason="", request=None):
    return AuditLog.objects.create(
        actor=actor if (actor and actor.is_authenticated) else None,
        action=action,
        entity_type=entity_type,
        entity_id=str(entity_id),
        entity_label=label[:200],
        summary=summary,
        changes=json.loads(json.dumps(changes or {}, default=str)),
        reason=reason or "",
        ip=client_ip(request),
    )


def notify(recipients, category, title, body="", link="", dedupe_key="", exclude=None):
    """Create persistent in-app notifications (and best-effort web push after commit).

    `recipients` may contain duplicates/None; `exclude` is an officer not to notify (usually the actor).
    """
    seen = set()
    created = []
    for r in recipients:
        if r is None or r.pk in seen or (exclude is not None and r.pk == exclude.pk):
            continue
        seen.add(r.pk)
        if dedupe_key and Notification.objects.filter(recipient=r, dedupe_key=dedupe_key).exists():
            continue
        created.append(
            Notification.objects.create(recipient=r, category=category, title=title, body=body, link=link, dedupe_key=dedupe_key)
        )
    if created:
        ids = [n.id for n in created]
        transaction.on_commit(lambda: send_push_for(ids))
    return created


def send_push_for(notification_ids):
    if not (settings.VAPID_PUBLIC_KEY and settings.VAPID_PRIVATE_KEY):
        return
    try:
        from pywebpush import WebPushException, webpush
    except ImportError:  # pragma: no cover
        return
    for n in Notification.objects.filter(id__in=notification_ids).select_related("recipient"):
        if (n.recipient.notification_prefs or {}).get("push_muted", {}).get(n.category):
            continue  # officer muted push for this category (in-app record still kept)
        payload = json.dumps({"title": n.title, "body": n.body, "link": n.link, "id": n.id})
        for sub in PushSubscription.objects.filter(officer=n.recipient):
            try:
                webpush(
                    subscription_info={"endpoint": sub.endpoint, "keys": {"p256dh": sub.p256dh, "auth": sub.auth}},
                    data=payload,
                    vapid_private_key=settings.VAPID_PRIVATE_KEY,
                    vapid_claims={"sub": settings.VAPID_SUBJECT},
                    timeout=10,
                )
                sub.last_success_at = timezone.now()
                sub.failure_count = 0
                sub.save(update_fields=["last_success_at", "failure_count"])
            except WebPushException as exc:  # expired or invalid subscription
                status = getattr(getattr(exc, "response", None), "status_code", None)
                if status in (404, 410):
                    sub.delete()
                else:
                    sub.failure_count += 1
                    sub.save(update_fields=["failure_count"])
                log.warning("Web push failed for subscription %s: %s", sub.id, status)
            except Exception as exc:  # network unavailable etc. In-app inbox still has the record.
                log.warning("Web push error: %s", exc.__class__.__name__)


DEFAULT_SETTINGS = {
    "booking_handover_buffer_min": (lambda: settings.BOOKING_HANDOVER_BUFFER_MIN, "Minutes reserved before a booking for handover"),
    "booking_return_buffer_min": (lambda: settings.BOOKING_RETURN_BUFFER_MIN, "Minutes reserved after a booking for return"),
    "booking_allow_self_approval": (lambda: settings.BOOKING_ALLOW_SELF_APPROVAL, "Allow a requester to approve their own booking"),
    "battery_inspection_interval_days": (lambda: 90, "Default days between battery inspections"),
    "drone_inspection_interval_days": (lambda: 60, "Default days between drone inspections"),
    "purpose_categories": (lambda: ["Survey / mapping", "Inspection", "Training", "Surveillance", "Demonstration", "Testing", "Other"], "Booking purpose categories"),
    "issue_categories": (lambda: ["Airframe", "Propulsion", "Flight controller", "GNSS / navigation", "Camera / payload", "Communication link", "Battery", "Software", "Other"], "Issue categories"),
}


def get_setting(key):
    try:
        return SystemSetting.objects.get(key=key).value
    except SystemSetting.DoesNotExist:
        default = DEFAULT_SETTINGS.get(key)
        return default[0]() if default else None


def all_settings():
    stored = {s.key: s.value for s in SystemSetting.objects.all()}
    return {k: stored.get(k, v[0]()) for k, v in DEFAULT_SETTINGS.items()}
