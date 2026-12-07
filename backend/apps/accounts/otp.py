"""OTP generation, delivery and verification.

* Codes are 6 digits from `secrets`, stored only as HMAC-SHA256(SECRET_KEY, mobile:code).
* Valid for OTP_TTL_SECONDS (default 300s), single use, max OTP_MAX_ATTEMPTS wrong tries.
* Requesting a new code invalidates older unused codes for that mobile.
* Resend cooldown and an hourly cap per mobile and per IP.
"""
import hashlib
import hmac
import json
import logging
import re
import secrets
from datetime import timedelta

import requests
from django.conf import settings
from django.db.models import F
from django.utils import timezone

from .models import Officer, OTPRecord

log = logging.getLogger(__name__)


class OTPError(Exception):
    def __init__(self, message, code="otp_error", retry_after=None, status=400):
        super().__init__(message)
        self.message = message
        self.code = code
        self.retry_after = retry_after
        self.status = status


def normalize_mobile(raw: str) -> str:
    """Return +<country><number>. Accepts '98765 43210', '+91-98765-43210', '09876543210'."""
    if not raw:
        raise OTPError("Enter your registered mobile number.", "invalid_mobile")
    s = re.sub(r"[\s\-().]", "", str(raw))
    if s.startswith("00"):
        s = "+" + s[2:]
    if not s.startswith("+"):
        s = s.lstrip("0")
        s = settings.DEFAULT_COUNTRY_CODE + s
    if not re.fullmatch(r"\+\d{8,15}", s):
        raise OTPError("Mobile number should contain 10 digits (with an optional country code).", "invalid_mobile")
    return s


def hash_code(mobile, code):
    return hmac.new(settings.SECRET_KEY.encode(), f"{mobile}:{code}".encode(), hashlib.sha256).hexdigest()


# ---------------- SMS delivery adapters ----------------
class SMSBackend:
    name = "base"

    def send(self, mobile: str, message: str) -> None:  # pragma: no cover
        raise NotImplementedError


class ConsoleSMSBackend(SMSBackend):
    """Development only. Prints the message to the server console. Refuses to run unless DEBUG or DEMO_MODE is on."""

    name = "console"

    def send(self, mobile, message):
        if not (settings.DEBUG or settings.DEMO_MODE):
            raise OTPError("SMS delivery is not configured on this server. Contact the system maintainer.", "sms_unconfigured", status=503)
        print(f"[DEV SMS] to {mobile}: {message}", flush=True)


class HTTPSMSBackend(SMSBackend):
    """Generic HTTP(S) SMS gateway (e.g. an internal telecom/SMPP bridge exposing an HTTP API).

    Configure SMS_HTTP_URL, SMS_HTTP_METHOD, SMS_HTTP_AUTH_HEADER ("Header-Name: value") and
    SMS_HTTP_BODY_TEMPLATE (JSON with {mobile}, {message}, {sender} placeholders).
    """

    name = "http"

    def send(self, mobile, message):
        if not settings.SMS_HTTP_URL:
            raise OTPError("SMS gateway URL is not configured.", "sms_unconfigured", status=503)
        body = settings.SMS_HTTP_BODY_TEMPLATE
        for k, v in {"mobile": mobile, "message": message, "sender": settings.SMS_SENDER_ID}.items():
            body = body.replace("{" + k + "}", json.dumps(v)[1:-1])
        headers = {"Content-Type": "application/json"}
        if settings.SMS_HTTP_AUTH_HEADER and ":" in settings.SMS_HTTP_AUTH_HEADER:
            hk, hv = settings.SMS_HTTP_AUTH_HEADER.split(":", 1)
            headers[hk.strip()] = hv.strip()
        try:
            r = requests.request(settings.SMS_HTTP_METHOD, settings.SMS_HTTP_URL, data=body.encode(), headers=headers, timeout=15)
        except requests.RequestException as exc:
            log.error("SMS gateway unreachable: %s", exc.__class__.__name__)
            raise OTPError("Could not reach the SMS gateway. Try again shortly.", "sms_failed", status=503)
        if r.status_code >= 300:
            log.error("SMS gateway returned HTTP %s", r.status_code)
            raise OTPError("The SMS gateway rejected the message. Try again shortly.", "sms_failed", status=503)


class DisabledSMSBackend(SMSBackend):
    name = "disabled"

    def send(self, mobile, message):
        raise OTPError("SMS delivery is disabled on this server.", "sms_unconfigured", status=503)


def get_backend() -> SMSBackend:
    return {"console": ConsoleSMSBackend, "http": HTTPSMSBackend}.get(settings.SMS_BACKEND, DisabledSMSBackend)()


# ---------------- Issue / verify ----------------
def request_otp(mobile_raw, ip=None):
    """Returns (otp_record, dev_code_or_None). Raises OTPError."""
    mobile = normalize_mobile(mobile_raw)
    now = timezone.now()
    officer = Officer.objects.filter(mobile=mobile).first()
    if officer is None or officer.status == Officer.STATUS_INACTIVE:
        raise OTPError("This mobile number is not registered to an active officer account.", "not_registered", status=404)

    last = OTPRecord.objects.filter(mobile=mobile).order_by("-created_at").first()
    if last and (now - last.created_at).total_seconds() < settings.OTP_RESEND_COOLDOWN_SECONDS:
        wait = settings.OTP_RESEND_COOLDOWN_SECONDS - int((now - last.created_at).total_seconds())
        raise OTPError(f"Please wait {wait} seconds before requesting another code.", "cooldown", retry_after=wait, status=429)
    hour_ago = now - timedelta(hours=1)
    if OTPRecord.objects.filter(mobile=mobile, created_at__gte=hour_ago).count() >= settings.OTP_MAX_PER_HOUR:
        raise OTPError("Too many codes requested for this number. Try again in an hour.", "rate_limited", retry_after=3600, status=429)
    if ip and OTPRecord.objects.filter(ip=ip, created_at__gte=hour_ago).count() >= settings.OTP_MAX_PER_HOUR * 5:
        raise OTPError("Too many code requests from this device. Try again later.", "rate_limited", retry_after=3600, status=429)

    code = f"{secrets.randbelow(1_000_000):06d}"
    backend = get_backend()
    OTPRecord.objects.filter(mobile=mobile, used_at__isnull=True, invalidated=False).update(invalidated=True)
    rec = OTPRecord.objects.create(
        officer=officer,
        mobile=mobile,
        code_hash=hash_code(mobile, code),
        expires_at=now + timedelta(seconds=settings.OTP_TTL_SECONDS),
        ip=ip,
        delivery_backend=backend.name,
    )
    try:
        backend.send(mobile, settings.SMS_MESSAGE_TEMPLATE.replace("{otp}", code))
    except OTPError:
        rec.invalidated = True
        rec.save(update_fields=["invalidated"])
        raise
    return rec, (code if settings.OTP_DEV_MODE else None)


def verify_otp(mobile_raw, code):
    mobile = normalize_mobile(mobile_raw)
    code = (code or "").strip()
    if not re.fullmatch(r"\d{6}", code):
        raise OTPError("Enter the 6-digit code sent to your mobile.", "invalid_code")
    now = timezone.now()
    rec = OTPRecord.objects.filter(mobile=mobile, used_at__isnull=True, invalidated=False).order_by("-created_at").first()
    if rec is None:
        raise OTPError("No active code for this number. Request a new code.", "no_code")
    if rec.expires_at <= now:
        rec.invalidated = True
        rec.save(update_fields=["invalidated"])
        raise OTPError("This code has expired. Request a new code.", "expired")
    if rec.attempts >= settings.OTP_MAX_ATTEMPTS:
        rec.invalidated = True
        rec.save(update_fields=["invalidated"])
        raise OTPError("Too many incorrect attempts. Request a new code.", "too_many_attempts", status=429)
    # Atomic, conditional increment: parallel guesses cannot exceed the attempt limit.
    if not OTPRecord.objects.filter(pk=rec.pk, attempts__lt=settings.OTP_MAX_ATTEMPTS, invalidated=False).update(attempts=F("attempts") + 1):
        raise OTPError("Too many incorrect attempts. Request a new code.", "too_many_attempts", status=429)
    rec.refresh_from_db(fields=["attempts"])
    if not hmac.compare_digest(rec.code_hash, hash_code(mobile, code)):
        remaining = settings.OTP_MAX_ATTEMPTS - rec.attempts
        if remaining <= 0:
            OTPRecord.objects.filter(pk=rec.pk).update(invalidated=True)
            raise OTPError("Too many incorrect attempts. Request a new code.", "too_many_attempts", status=429)
        raise OTPError(f"Incorrect code. {remaining} attempt(s) left.", "wrong_code")
    # Single use: only one concurrent request can flip used_at.
    if OTPRecord.objects.filter(pk=rec.pk, used_at__isnull=True).update(used_at=now) != 1:
        raise OTPError("This code has already been used. Request a new code.", "used")
    officer = rec.officer
    if officer.status == Officer.STATUS_INACTIVE:
        raise OTPError("This officer account is deactivated.", "inactive", status=403)
    if officer.status == Officer.STATUS_PENDING or officer.mobile_verified_at is None:
        officer.status = Officer.STATUS_ACTIVE
        officer.mobile_verified_at = now
        officer.save(update_fields=["status", "mobile_verified_at"])
    return officer
