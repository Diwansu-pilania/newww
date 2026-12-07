"""Optional local AI assistant (Ollama).

Design:
* The model never queries the database itself. The backend selects read-only "fact providers"
  based on the question, runs them under the signed-in officer's session (same permission checks as
  every other API), and passes ONLY those facts to the model.
* The model has no tools that write: it cannot change availability, approve bookings or edit records.
* If Ollama is disabled/unreachable, the retrieved facts are returned directly, so the feature degrades
  to a deterministic records lookup.
"""
import json
import re
from datetime import timedelta

import requests
from django.conf import settings
from django.db.models import Count, Q, Sum
from django.utils import timezone
from rest_framework.decorators import api_view
from rest_framework.exceptions import ValidationError
from rest_framework.response import Response

from apps.assets import logic
from apps.assets.models import Battery, Drone
from apps.bookings.models import Booking
from apps.core.services import audit
from apps.operations.models import ChargingSession, DroneIssue, Flight
from apps.reports import builders

SYSTEM_PROMPT = (
    "You are the read-only records assistant of a drone fleet management portal. Answer ONLY from the FACTS provided. "
    "If the facts do not contain the answer, say that the records do not show it. Never invent measurements, never estimate "
    "battery health, never give flight-safety or airworthiness decisions, and never claim to have changed, approved or booked anything. "
    "Distinguish measured values from estimates exactly as labelled in the facts. Be concise; use short bullet points; cite IDs."
)


def f_today():
    s, e = logic.day_bounds()
    fq = Flight.objects.filter(start_at__gte=s, start_at__lt=e).select_related("drone")
    a = fq.aggregate(n=Count("id"), m=Sum("duration_minutes"))
    return {"flights_today": a["n"], "flight_minutes_today": a["m"] or 0,
            "flights": [f"{f.flight_code} {f.drone.drone_id} {timezone.localtime(f.start_at):%H:%M} {f.duration_minutes}min outcome={f.outcome}" for f in fq],
            "charging_sessions_today": ChargingSession.objects.filter(start_at__gte=s, start_at__lt=e).count()}


def f_issues():
    return {"unresolved_issues": [f"#{i.id} {i.drone.drone_id} severity={i.severity} grounding={i.grounding} status={i.status} observed={timezone.localtime(i.observed_at):%d %b %Y}: {i.description[:200]}"
                                  for i in DroneIssue.objects.filter(status__in=DroneIssue.UNRESOLVED).select_related("drone")[:50]]}


def f_efc():
    rows = []
    for b in Battery.objects.exclude(status="retired").select_related("profile"):
        m = logic.battery_efc(b)
        rows.append((m["value"], b.battery_id, m["basis"]))
    known = sorted([r for r in rows if r[0] is not None], reverse=True)
    return {"batteries_by_efc": [f"{bid}: EFC {v} ({basis})" for v, bid, basis in known[:15]],
            "batteries_without_efc_data": [bid for v, bid, _ in rows if v is None]}


def f_pending():
    return {"pending_requests": [f"{b.booking_code} {b.drone.drone_id} {timezone.localtime(b.start_at):%d %b %H:%M}-{timezone.localtime(b.end_at):%H:%M} status={b.get_status_display()} requester={b.requester.full_name} reviewer={b.reviewer.full_name if b.reviewer else 'unassigned'}"
                                 for b in Booking.objects.filter(status__in=Booking.PENDING).select_related("drone", "requester", "reviewer").order_by("start_at")]}


def f_drone(code):
    d = Drone.objects.filter(Q(drone_id__iexact=code) | Q(name__iexact=code)).first()
    if not d:
        return {"drone_lookup": f"No drone with ID {code} is registered."}
    c = logic.drone_condition_summary(d)
    flights = d.flights.select_related("reported_by").order_by("-start_at")[:10]
    return {"drone": f"{d.drone_id} {d.name} status={d.get_status_display()} live={logic.drone_live_state(d)['label']}",
            "condition_headline": c["headline"],
            "latest_inspection": c["latest_inspection"] and f"{timezone.localtime(c['latest_inspection']['inspected_at']):%d %b %Y} {c['latest_inspection']['outcome_label']}: {c['latest_inspection']['observations'][:200]}",
            "recent_flights": [f"{f.flight_code} {timezone.localtime(f.start_at):%d %b %H:%M} {f.duration_minutes}min {f.outcome} remarks={f.remarks[:120]}" for f in flights],
            "unresolved_issues": [f"#{i['id']} {i['severity']}: {i['description'][:160]}" for i in c["unresolved_issues"]]}


def f_missing():
    out = []
    for d in Drone.objects.exclude(status="retired"):
        if not d.compatible_battery_profiles.exists():
            out.append(f"Drone {d.drone_id}: no compatible battery profiles")
        if not d.inspections.exists():
            out.append(f"Drone {d.drone_id}: no inspection recorded")
    for b in Battery.objects.exclude(status="retired"):
        if not b.health_measurements.exists():
            out.append(f"Battery {b.battery_id}: SOH not measured")
    for bk in Booking.objects.filter(status=Booking.S_RETURNED, flights__isnull=True):
        out.append(f"Booking {bk.booking_code}: returned without linked flight report")
    for f in Flight.objects.filter(batteries__isnull=True):
        out.append(f"Flight {f.flight_code}: no batteries recorded")
    return {"missing_or_incomplete": out[:80]}


def f_week():
    today = timezone.localdate()
    s, e = builders.bounds(today - timedelta(days=6), today + timedelta(days=1))
    return {"last_7_days": builders.fleet_summary(s, e)}


def select_facts(q):
    ql = q.lower()
    facts = {}
    m = re.search(r"\b(?:drone\s+)?([A-Z]{1,4}-?\d{1,4})\b", q, re.I)
    if "drone" in ql and m:
        facts.update(f_drone(m.group(1).upper()))
    if any(w in ql for w in ("today", "daily")):
        facts.update(f_today())
    if any(w in ql for w in ("issue", "problem", "defect", "unresolved", "grounded")):
        facts.update(f_issues())
    if any(w in ql for w in ("efc", "cycle", "battery health", "batteries")):
        facts.update(f_efc())
    if any(w in ql for w in ("pending", "approval", "awaiting", "request", "booking")):
        facts.update(f_pending())
    if any(w in ql for w in ("missing", "incomplete", "gap")):
        facts.update(f_missing())
    if any(w in ql for w in ("week", "summary", "summar")):
        facts.update(f_week())
    if not facts:
        facts.update(f_today())
        facts.update(f_pending())
        facts.update(f_issues())
    return facts


def call_ollama(question, facts):
    payload = {
        "model": settings.OLLAMA_MODEL,
        "stream": False,
        "options": {"temperature": 0.1},
        "messages": [
            {"role": "system", "content": SYSTEM_PROMPT},
            {"role": "user", "content": f"FACTS (from the portal database, {timezone.localtime():%d %b %Y %H:%M}):\n{json.dumps(facts, indent=1, default=str)}\n\nQUESTION: {question}"},
        ],
    }
    r = requests.post(f"{settings.OLLAMA_URL.rstrip('/')}/api/chat", json=payload, timeout=settings.OLLAMA_TIMEOUT)
    r.raise_for_status()
    return r.json()["message"]["content"]


@api_view(["GET"])
def status(request):
    info = {"enabled": settings.AI_ENABLED, "model": settings.OLLAMA_MODEL, "reachable": False}
    if settings.AI_ENABLED:
        try:
            r = requests.get(f"{settings.OLLAMA_URL.rstrip('/')}/api/tags", timeout=3)
            models = [m["name"] for m in r.json().get("models", [])]
            info["reachable"] = True
            info["model_installed"] = settings.OLLAMA_MODEL in models
        except Exception:
            pass
    return Response(info)


@api_view(["POST"])
def ask(request):
    q = (request.data.get("question") or "").strip()
    if not q or len(q) > 500:
        raise ValidationError({"question": ["Ask a question of up to 500 characters."]})
    facts = select_facts(q)
    answer, source = None, "records"
    if settings.AI_ENABLED:
        try:
            answer = call_ollama(q, facts)
            source = f"ollama:{settings.OLLAMA_MODEL}"
        except Exception as exc:
            answer = None
            source = f"records (AI unavailable: {exc.__class__.__name__})"
    audit(request.user, "ai_query", "ai", "-", "AI assistant", q[:200], request=request)
    return Response({"question": q, "answer": answer, "facts": facts, "source": source,
                     "note": "Answers are generated only from the records shown. The assistant cannot change any record."})
