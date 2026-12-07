from datetime import timedelta

import pytest
from django.utils import timezone

from apps.assets import logic
from apps.operations.models import ChargingSession, Flight

from .conftest import client_for

pytestmark = pytest.mark.django_db


def past(hours_ago=5, minutes=37):
    s = (timezone.now() - timedelta(hours=hours_ago)).replace(second=0, microsecond=0)
    return s, s + timedelta(minutes=minutes)


def flight_payload(fleet, officers, start, end, **kw):
    b1, b2 = fleet["batteries"][:2]
    d = {
        "drone": fleet["drone"].id, "start_at": start.isoformat(), "end_at": end.isoformat(),
        "crew": [{"officer": officers[0].id, "role": "responsible"}, {"officer": officers[1].id, "role": "pilot"}, {"officer": officers[2].id, "role": "observer"}],
        "batteries": [
            {"battery": b1.id, "initial_voltage": "25.1", "final_voltage": "22.4", "initial_soc": "100", "final_soc": "40"},
            {"battery": b2.id, "initial_voltage": "25.0", "final_voltage": "22.6", "consumed_mah": 5000},
        ],
        "outcome": "normal",
    }
    d.update(kw)
    return d


def test_unique_asset_ids_case_insensitive(fleet, officers):
    c = client_for(officers[0])
    r = c.post("/api/drones", {"drone_id": "td1", "name": "Dup", "category": fleet["category"].id}, format="json")
    assert r.status_code == 400
    r = c.post("/api/drones", {"drone_id": "td9", "name": "New", "category": fleet["category"].id, "compatible_profiles": [fleet["profile"].id]}, format="json")
    assert r.status_code == 201, r.content
    assert r.json()["drone_id"] == "TD9"
    r = c.post("/api/batteries", {"battery_id": "tb1", "profile": fleet["profile"].id}, format="json")
    assert r.status_code == 400


def test_assets_cannot_be_deleted(fleet, officers):
    r = client_for(officers[0]).delete(f"/api/drones/{fleet['drone'].id}")
    assert r.status_code == 405


def test_no_record_is_not_reported_as_no_issues(fleet):
    c = logic.drone_condition_summary(fleet["drone"])
    text = str(c).lower()
    assert "no issues" not in text
    assert "no recent report recorded" in text


def test_multi_crew_multi_battery_flight_and_duration(fleet, officers):
    s, e = past(minutes=37)
    r = client_for(officers[0]).post("/api/flights", flight_payload(fleet, officers, s, e), format="json")
    assert r.status_code == 201, r.content
    f = Flight.objects.get()
    assert f.duration_minutes == 37
    assert f.crew.count() == 3 and f.batteries.count() == 2
    assert f.flight_code.startswith("FLT-")
    # the responsible officer (not the reporter) is asked to verify
    assert f.verification_status == "submitted"


def test_flight_validation(fleet, officers):
    c = client_for(officers[0])
    s, e = past()
    no_resp = flight_payload(fleet, officers, s, e, crew=[{"officer": officers[1].id, "role": "pilot"}])
    assert c.post("/api/flights", no_resp, format="json").status_code == 400
    wrong_bat = flight_payload(fleet, officers, s, e, batteries=[{"battery": fleet["incompatible"].id}])
    assert c.post("/api/flights", wrong_bat, format="json").status_code == 400
    fut_s = timezone.now() + timedelta(hours=3)
    assert c.post("/api/flights", flight_payload(fleet, officers, fut_s, fut_s + timedelta(minutes=20)), format="json").status_code == 400
    assert c.post("/api/flights", flight_payload(fleet, officers, s, s - timedelta(minutes=5)), format="json").status_code == 400
    assert c.post("/api/flights", flight_payload(fleet, officers, s, e), format="json").status_code == 201
    # same drone, overlapping time
    assert c.post("/api/flights", flight_payload(fleet, officers, s + timedelta(minutes=10), e + timedelta(minutes=10)), format="json").status_code in (400, 409)


def test_reporter_cannot_verify_own_flight(fleet, officers):
    s, e = past()
    r = client_for(officers[1]).post("/api/flights", flight_payload(fleet, officers, s, e), format="json")
    fid = r.json()["flight"]["id"]
    assert client_for(officers[1]).post(f"/api/flights/{fid}/verify").status_code == 403
    assert client_for(officers[0]).post(f"/api/flights/{fid}/verify").status_code == 200


def test_flight_correction_requires_reason_and_keeps_history(fleet, officers):
    c = client_for(officers[0])
    s, e = past()
    fid = c.post("/api/flights", flight_payload(fleet, officers, s, e), format="json").json()["flight"]["id"]
    assert c.patch(f"/api/flights/{fid}", {"remarks": "fixed"}, format="json").status_code == 400
    r = c.patch(f"/api/flights/{fid}", {"remarks": "fixed", "change_reason": "Typo"}, format="json")
    assert r.status_code == 200, r.content
    audit = c.get(f"/api/audit?entity_type=flight&entity_id={fid}").json()["results"]
    assert any(a["action"] == "correct" and a["reason"] == "Typo" for a in audit)


def test_charging_sessions_are_not_cycles(fleet, officers):
    c = client_for(officers[0])
    bat = fleet["batteries"][0]
    for i in range(3):  # three partial top-up charges
        s = timezone.now() - timedelta(days=3 - i, hours=2)
        r = c.post("/api/charging", {"battery": bat.id, "start_at": s.isoformat(), "end_at": (s + timedelta(minutes=25)).isoformat(),
                                     "initial_voltage": "23.9", "final_voltage": "25.1"}, format="json")
        assert r.status_code == 201, r.content
        assert r.json()["duration_minutes"] == 25
    m = logic.battery_metrics(bat)
    assert m["charging_session_count"] == 3
    assert m["efc"]["value"] is None  # no discharge data -> not fabricated from session count
    assert m["soh"] is None  # not measured

    s, e = past()
    c.post("/api/flights", flight_payload(fleet, officers, s, e), format="json")
    m = logic.battery_metrics(bat)
    assert m["efc"]["value"] == 0.6  # 60 % SOC drop of rated capacity
    m2 = logic.battery_metrics(fleet["batteries"][1])
    assert m2["efc"]["value"] == 0.5  # 5000 mAh / 10000 mAh


def test_in_progress_charge_then_complete(fleet, officers):
    c = client_for(officers[0])
    bat = fleet["batteries"][2]
    s = timezone.now() - timedelta(minutes=50)
    r = c.post("/api/charging", {"battery": bat.id, "start_at": s.isoformat(), "initial_voltage": "22.0"}, format="json")
    assert r.status_code == 201
    bat.refresh_from_db()
    assert bat.status == "charging"
    sid = r.json()["id"]
    # a second overlapping session on the same battery is refused
    assert c.post("/api/charging", {"battery": bat.id, "start_at": (s + timedelta(minutes=5)).isoformat()}, format="json").status_code == 400
    done = c.post(f"/api/charging/{sid}/complete", {"end_at": (s + timedelta(minutes=48)).isoformat(), "final_voltage": "25.2"}, format="json")
    assert done.status_code == 200, done.content
    assert done.json()["duration_minutes"] == 48
    bat.refresh_from_db()
    assert bat.status == "available"
    assert ChargingSession.objects.get(pk=sid).end_at is not None


def test_implausible_voltage_rejected(fleet, officers):
    r = client_for(officers[0]).post("/api/charging", {"battery": fleet["batteries"][0].id, "start_at": (timezone.now() - timedelta(hours=1)).isoformat(),
                                                       "end_at": timezone.now().isoformat(), "final_voltage": "52.0"}, format="json")
    assert r.status_code == 400
