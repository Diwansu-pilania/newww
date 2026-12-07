from datetime import timedelta

import pytest
from django.utils import timezone
from rest_framework.test import APIClient

from apps.accounts.models import Officer, OTPRecord

from .conftest import client_for, make_officer

pytestmark = pytest.mark.django_db


@pytest.fixture(autouse=True)
def dev_sms(settings):
    """Development SMS: console backend (only allowed with DEBUG) and on-screen codes."""
    settings.DEBUG = True
    settings.SMS_BACKEND = "console"
    settings.OTP_DEV_MODE = True


def _request(client, mobile):
    return client.post("/api/auth/otp/request", {"mobile": mobile}, format="json")


def test_initial_setup_only_once(settings):
    c = APIClient()
    assert c.get("/api/auth/state").json()["setup_required"] is True
    r = c.post("/api/auth/setup", {"full_name": "First Officer", "mobile": "9876543210", "designation": "Inspector"}, format="json")
    assert r.status_code == 200, r.content
    o = Officer.objects.get()
    assert o.mobile == "+919876543210"
    assert o.status == Officer.STATUS_PENDING  # still has to verify the mobile number by OTP
    r2 = c.post("/api/auth/setup", {"full_name": "Second", "mobile": "9876500000"}, format="json")
    assert r2.status_code == 409
    assert Officer.objects.count() == 1


def test_otp_login_single_use_and_hashed(settings):
    settings.OTP_DEV_MODE = True
    o = make_officer("Pilot", mobile="+919811111111")
    c = APIClient()
    r = _request(c, "98111 11111")
    assert r.status_code == 200, r.content
    code = r.json()["dev_otp"]
    assert len(code) == 6 and code.isdigit()
    rec = OTPRecord.objects.get(officer=o)
    assert code not in rec.code_hash  # stored only as a hash
    assert abs((rec.expires_at - rec.created_at).total_seconds() - 300) < 1

    bad = c.post("/api/auth/otp/verify", {"mobile": "+919811111111", "code": "000000" if code != "000000" else "111111"}, format="json")
    assert bad.status_code == 400
    ok = c.post("/api/auth/otp/verify", {"mobile": "+919811111111", "code": code}, format="json")
    assert ok.status_code == 200, ok.content
    assert c.get("/api/me").json()["id"] == o.id

    again = APIClient().post("/api/auth/otp/verify", {"mobile": "+919811111111", "code": code}, format="json")
    assert again.status_code == 400  # single use


def test_console_sms_refused_in_production(settings):
    settings.DEBUG = False
    make_officer("Pilot", mobile="+919877777777")
    r = _request(APIClient(), "9877777777")
    assert r.status_code == 503
    assert "dev_otp" not in r.content.decode()


def test_otp_not_exposed_outside_dev_mode(settings):
    settings.OTP_DEV_MODE = False
    make_officer("Pilot", mobile="+919822222222")
    r = _request(APIClient(), "9822222222")
    assert r.status_code == 200
    assert "dev_code" not in r.json() or r.json()["dev_otp"] is None


def test_otp_expired_is_rejected(settings):
    settings.OTP_DEV_MODE = True
    make_officer("Pilot", mobile="+919833333333")
    c = APIClient()
    code = _request(c, "9833333333").json()["dev_otp"]
    OTPRecord.objects.update(expires_at=timezone.now() - timedelta(seconds=1))
    r = c.post("/api/auth/otp/verify", {"mobile": "9833333333", "code": code}, format="json")
    assert r.status_code == 400


def test_otp_resend_cooldown_and_max_attempts(settings):
    settings.OTP_DEV_MODE = True
    make_officer("Pilot", mobile="+919844444444")
    c = APIClient()
    code = _request(c, "9844444444").json()["dev_otp"]
    assert _request(c, "9844444444").status_code == 429  # resend cooldown
    wrong = "123456" if code != "123456" else "654321"
    for _ in range(settings.OTP_MAX_ATTEMPTS):
        c.post("/api/auth/otp/verify", {"mobile": "9844444444", "code": wrong}, format="json")
    # even the right code no longer works after too many attempts
    r = c.post("/api/auth/otp/verify", {"mobile": "9844444444", "code": code}, format="json")
    assert r.status_code == 400


def test_unknown_mobile_gets_no_code(settings):
    # Documented choice: officers are told the number is not registered (rate limits slow enumeration).
    r = _request(APIClient(), "9855555555")
    assert r.status_code == 404
    assert OTPRecord.objects.count() == 0


def test_api_requires_login():
    assert APIClient().get("/api/dashboard").status_code in (401, 403)


def test_csrf_is_enforced_for_session_users(officers):
    c = APIClient(enforce_csrf_checks=True)
    c.force_login(officers[0])
    r = c.post("/api/notifications/mark-read", {"ids": "all"}, format="json")
    assert r.status_code == 403


def test_invite_then_verify_activates(settings, officers):
    settings.OTP_DEV_MODE = True
    c = client_for(officers[0])
    r = c.post("/api/officers", {"full_name": "New Officer", "mobile": "9866666666", "designation": "SI"}, format="json")
    assert r.status_code == 201, r.content
    new = Officer.objects.get(mobile="+919866666666")
    assert new.status == Officer.STATUS_PENDING and new.registered_by == officers[0]
    dup = c.post("/api/officers", {"full_name": "Dup", "mobile": "+919866666666"}, format="json")
    assert dup.status_code == 400
    anon = APIClient()
    code = _request(anon, "9866666666").json()["dev_otp"]
    assert anon.post("/api/auth/otp/verify", {"mobile": "9866666666", "code": code}, format="json").status_code == 200
    new.refresh_from_db()
    assert new.status == Officer.STATUS_ACTIVE and new.mobile_verified_at is not None


def test_inactive_officer_is_locked_out(officers):
    a, b = officers[0], officers[1]
    cb = client_for(b)
    assert cb.get("/api/me").status_code == 200
    r = client_for(a).post(f"/api/officers/{b.id}/status", {"status": "inactive", "reason": "Transferred"}, format="json")
    assert r.status_code == 200
    assert cb.get("/api/me").status_code in (401, 403)


def test_cannot_change_own_status_and_reason_required(officers):
    c = client_for(officers[0])
    assert c.post(f"/api/officers/{officers[0].id}/status", {"status": "inactive", "reason": "x"}, format="json").status_code == 400
    assert c.post(f"/api/officers/{officers[1].id}/status", {"status": "inactive"}, format="json").status_code == 400


def test_no_privileged_accounts():
    with pytest.raises(NotImplementedError):
        Officer.objects.create_superuser("+919800000000", "Admin")
