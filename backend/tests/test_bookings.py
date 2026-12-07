from datetime import timedelta

import pytest
from django.utils import timezone

from apps.bookings.models import Booking, BatteryReservation, DroneReservation
from apps.core.models import Notification
from apps.operations.models import Flight, FlightCrew

from .conftest import booking_payload, client_for, future

pytestmark = pytest.mark.django_db


def create(fleet, officer, start, end, **kw):
    r = client_for(officer).post("/api/bookings", booking_payload(fleet, start, end, **kw), format="json")
    assert r.status_code == 201, r.content
    return r.json()["booking"]["id"]


def assign(by, booking_id, reviewer):
    return client_for(by).post(f"/api/bookings/{booking_id}/assign", {"reviewer": reviewer.id}, format="json")


def test_request_enters_shared_queue_visible_to_all(fleet, officers):
    a, b, c, d = officers
    s, e = future()
    bid = create(fleet, a, s, e)
    assert Booking.objects.get(pk=bid).status == "awaiting_assignment"
    for o in officers:
        rows = client_for(o).get("/api/bookings?scope=queue").json()
        assert [x["id"] for x in rows] == [bid]
    # every other active officer is notified of the new request
    assert Notification.objects.filter(category="booking", recipient__in=[b, c, d]).count() >= 3


def test_any_officer_assigns_only_reviewer_decides(fleet, officers):
    a, b, c, d = officers
    s, e = future()
    bid = create(fleet, a, s, e)
    assert assign(c, bid, b).status_code == 200  # a third officer assigns
    assert Booking.objects.get(pk=bid).status == "awaiting_approval"
    assert Notification.objects.filter(recipient=b, category="review").exists()
    assert client_for(d).post(f"/api/bookings/{bid}/approve").status_code == 400  # not the reviewer
    assert client_for(a).post(f"/api/bookings/{bid}/approve").status_code == 400  # requester
    r = client_for(b).post(f"/api/bookings/{bid}/approve", {"note": "ok"}, format="json")
    assert r.status_code == 200, r.content
    assert r.json()["status"] == "booked"
    assert DroneReservation.objects.filter(booking_id=bid, released_at__isnull=True).count() == 1
    assert BatteryReservation.objects.filter(booking_id=bid, released_at__isnull=True).count() == 2


def test_no_self_approval(fleet, officers):
    a = officers[0]
    s, e = future()
    bid = create(fleet, a, s, e)
    assert assign(officers[1], bid, a).status_code == 400  # requester cannot be made reviewer
    assert Booking.objects.get(pk=bid).reviewer is None


def test_reject_needs_reason(fleet, officers):
    a, b = officers[:2]
    s, e = future()
    bid = create(fleet, a, s, e)
    assign(a, bid, b)
    assert client_for(b).post(f"/api/bookings/{bid}/reject", {}, format="json").status_code == 400
    r = client_for(b).post(f"/api/bookings/{bid}/reject", {"reason": "Airspace closed"}, format="json")
    assert r.json()["status"] == "rejected"


def test_overlap_blocked_at_approval_including_buffers(settings, fleet, officers):
    a, b, c = officers[:3]
    s, e = future(hours=30, length=2)
    first = create(fleet, a, s, e)
    # second request starts 10 min after the first ends: inside the 15+15 min buffers
    second = create(fleet, c, e + timedelta(minutes=10), e + timedelta(hours=1), batteries=[fleet["batteries"][2].id])
    assign(a, first, b)
    assign(a, second, b)
    assert client_for(b).post(f"/api/bookings/{first}/approve").status_code == 200
    r = client_for(b).post(f"/api/bookings/{second}/approve")
    assert r.status_code == 409
    assert r.json()["conflicts"]
    assert Booking.objects.get(pk=second).status == "awaiting_approval"
    # a request well clear of the buffers is fine
    third = create(fleet, c, e + timedelta(hours=2), e + timedelta(hours=3), batteries=[fleet["batteries"][2].id])
    assign(a, third, b)
    assert client_for(b).post(f"/api/bookings/{third}/approve").status_code == 200


def test_shared_battery_conflict_across_drones(fleet, officers):
    a, b = officers[:2]
    s, e = future(hours=50)
    bat = fleet["batteries"][0].id
    one = create(fleet, a, s, e, batteries=[bat])
    two = create(fleet, a, s, e, batteries=[bat], drone=fleet["drone2"].id)
    for x in (one, two):
        assign(b, x, officers[2])
    assert client_for(officers[2]).post(f"/api/bookings/{one}/approve").status_code == 200
    assert client_for(officers[2]).post(f"/api/bookings/{two}/approve").status_code == 409


def test_restricted_and_incompatible_equipment_blocked(fleet, officers):
    a = officers[0]
    s, e = future()
    c = client_for(a)
    assert c.post("/api/bookings", booking_payload(fleet, s, e, batteries=[fleet["incompatible"].id]), format="json").status_code == 400
    fleet["batteries"][0].status = "restricted"
    fleet["batteries"][0].save()
    assert c.post("/api/bookings", booking_payload(fleet, s, e), format="json").status_code == 400
    fleet["drone"].status = "under_maintenance"
    fleet["drone"].save()
    assert c.post("/api/bookings", booking_payload(fleet, s, e, batteries=[fleet["batteries"][1].id]), format="json").status_code == 400
    assert c.post("/api/bookings", booking_payload(fleet, s, e, batteries=[]), format="json").status_code == 400  # batteries required


def test_past_and_inverted_windows_rejected(fleet, officers):
    c = client_for(officers[0])
    s = timezone.now() - timedelta(hours=3)
    assert c.post("/api/bookings", booking_payload(fleet, s, s + timedelta(hours=1)), format="json").status_code == 400
    s, e = future()
    assert c.post("/api/bookings", booking_payload(fleet, e, s), format="json").status_code == 400


def test_cancel_releases_reservation(fleet, officers):
    a, b, c = officers[:3]
    s, e = future()
    first = create(fleet, a, s, e)
    assign(c, first, b)
    client_for(b).post(f"/api/bookings/{first}/approve")
    assert client_for(c).post(f"/api/bookings/{first}/cancel", {"reason": "x"}, format="json").status_code == 400  # not involved
    assert client_for(a).post(f"/api/bookings/{first}/cancel", {"reason": "Weather"}, format="json").status_code == 200
    assert not DroneReservation.objects.filter(booking_id=first, released_at__isnull=True).exists()
    second = create(fleet, c, s, e)
    assign(a, second, b)
    assert client_for(b).post(f"/api/bookings/{second}/approve").status_code == 200


def test_completion_requires_linked_flight(fleet, officers):
    a, b = officers[:2]
    s = (timezone.now() + timedelta(minutes=20)).replace(microsecond=0)
    e = s + timedelta(hours=1)
    bid = create(fleet, a, s, e)
    assign(a, bid, b)
    client_for(b).post(f"/api/bookings/{bid}/approve")
    ca = client_for(a)
    assert ca.post(f"/api/bookings/{bid}/checkout", {}, format="json").status_code == 200
    r = ca.post(f"/api/bookings/{bid}/return", {"condition": "serviceable"}, format="json")
    assert r.status_code == 200, r.content
    assert r.json()["status"] == "returned"  # not completed: no flight yet
    assert not DroneReservation.objects.filter(booking_id=bid, released_at__isnull=True).exists()
    fs = timezone.now() - timedelta(minutes=40)
    f = Flight.objects.create(flight_code="FLT-T-1", drone=fleet["drone"], flight_date=fs.date(), start_at=fs, end_at=fs + timedelta(minutes=20),
                              duration_minutes=20, reported_by=a)
    FlightCrew.objects.create(flight=f, officer=a, role="responsible")
    r = ca.post(f"/api/bookings/{bid}/link_flight", {"flight": f.id}, format="json")
    assert r.status_code == 200, r.content
    assert r.json()["status"] == "completed"


def test_unserviceable_return_grounds_drone(fleet, officers):
    a, b = officers[:2]
    s = (timezone.now() + timedelta(minutes=20)).replace(microsecond=0)
    bid = create(fleet, a, s, s + timedelta(hours=1))
    assign(a, bid, b)
    client_for(b).post(f"/api/bookings/{bid}/approve")
    ca = client_for(a)
    ca.post(f"/api/bookings/{bid}/checkout", {}, format="json")
    ca.post(f"/api/bookings/{bid}/return", {"condition": "unserviceable", "observations": "Cracked arm"}, format="json")
    assert fleet["drone"].issues.filter(grounding=True).exists()
    s2, e2 = future(hours=70)
    assert ca.post("/api/bookings", booking_payload(fleet, s2, e2), format="json").status_code == 400


def test_availability_endpoint_explains_reasons(fleet, officers):
    a, b = officers[:2]
    s, e = future()
    bid = create(fleet, a, s, e)
    assign(a, bid, b)
    client_for(b).post(f"/api/bookings/{bid}/approve")
    r = client_for(a).get("/api/bookings/available-drones", {"start_at": s.isoformat(), "end_at": e.isoformat()})
    row = next(x for x in r.json() if x["id"] == fleet["drone"].id)
    assert row["available"] is False and row["unavailable_reasons"]


def test_reports_export_csv_and_pdf(fleet, officers):
    c = client_for(officers[0])
    r = c.get("/api/reports/export/flights?period=monthly&format=csv")
    assert r.status_code == 200 and r["Content-Type"].startswith("text/csv")
    r = c.get("/api/reports/export/unresolved_issues?period=monthly&format=pdf")
    assert r.status_code == 200 and r.content[:4] == b"%PDF"


def test_csv_formula_injection_guard():
    from apps.reports.views import _csv_safe

    assert _csv_safe("=HYPERLINK(1)") == "'=HYPERLINK(1)"
    assert _csv_safe("-12.5") == "-12.5"
