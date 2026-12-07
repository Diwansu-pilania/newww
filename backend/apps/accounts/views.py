import hashlib

from django.conf import settings

from django.contrib.auth import login, logout
from django.db import transaction
from django.db.models import Q
from django.utils import timezone
from django.views.decorators.csrf import ensure_csrf_cookie
from rest_framework import serializers, status
from rest_framework.decorators import api_view, permission_classes, throttle_classes
from rest_framework.exceptions import ValidationError
from rest_framework.generics import get_object_or_404
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.throttling import SimpleRateThrottle

from apps.core.services import audit, client_ip

from .models import LoginSession, Officer
from .otp import OTPError, normalize_mobile, request_otp, verify_otp


class IPRateThrottle(SimpleRateThrottle):
    def get_cache_key(self, request, view):
        return self.cache_format % {"scope": self.scope, "ident": self.get_ident(request)}


class OTPRequestThrottle(IPRateThrottle):
    scope = "otp_request"


class OTPVerifyThrottle(IPRateThrottle):
    scope = "otp_verify"


class OfficerSerializer(serializers.ModelSerializer):
    class Meta:
        model = Officer
        fields = ["id", "officer_id", "full_name", "designation", "mobile", "department", "status", "mobile_verified_at", "date_registered", "registered_by"]
        read_only_fields = ["id", "status", "mobile_verified_at", "date_registered", "registered_by"]
        extra_kwargs = {"officer_id": {"required": False, "allow_blank": True}}

    def validate_mobile(self, v):
        try:
            v = normalize_mobile(v)
        except OTPError as e:
            raise serializers.ValidationError(e.message)
        qs = Officer.objects.filter(mobile=v)
        if self.instance:
            qs = qs.exclude(pk=self.instance.pk)
        if qs.exists():
            raise serializers.ValidationError("Another officer is already registered with this mobile number.")
        return v

    def validate_officer_id(self, v):
        v = (v or "").strip().upper()
        if v:
            qs = Officer.objects.filter(officer_id=v)
            if self.instance:
                qs = qs.exclude(pk=self.instance.pk)
            if qs.exists():
                raise serializers.ValidationError("This Officer ID is already in use.")
        return v

    def validate_full_name(self, v):
        v = v.strip()
        if len(v) < 2:
            raise serializers.ValidationError("Enter the officer's full name.")
        return v


def next_officer_id():
    n = Officer.objects.count() + 1
    while Officer.objects.filter(officer_id=f"OFF-{n:04d}").exists():
        n += 1
    return f"OFF-{n:04d}"


def officer_brief(o):
    if o is None:
        return None
    return {"id": o.id, "officer_id": o.officer_id, "full_name": o.full_name, "designation": o.designation}


def _otp_response(rec, dev_code, mobile):
    data = {
        "detail": "A 6-digit code has been sent to your mobile.",
        "mobile": mobile,
        "expires_at": rec.expires_at,
        "resend_after_seconds": settings.OTP_RESEND_COOLDOWN_SECONDS,
    }
    if dev_code:  # only possible with console SMS and (DEBUG + OTP_DEV_MODE, or DEMO_MODE)
        data["dev_otp"] = dev_code
        data["detail"] = "Development mode: SMS is not sent. The code is shown on screen."
    return Response(data)


def _otp_error(e: OTPError):
    data = {"detail": e.message, "code": e.code}
    if e.retry_after:
        data["retry_after"] = e.retry_after
    return Response(data, status=e.status)


@api_view(["GET"])
@permission_classes([AllowAny])
@ensure_csrf_cookie
def auth_state(request):
    user = request.user
    return Response({
        "setup_required": not Officer.objects.exists(),
        "authenticated": bool(user.is_authenticated and user.is_active),
        "officer": OfficerSerializer(user).data if user.is_authenticated and user.is_active else None,
        "server_time": timezone.now(),
        "timezone": settings.TIME_ZONE,
    })


@api_view(["POST"])
@permission_classes([AllowAny])
@throttle_classes([OTPRequestThrottle])
def initial_setup(request):
    """One-time creation of the first officer. Disabled as soon as any officer exists."""
    with transaction.atomic():
        # Serialise concurrent setup attempts.
        from django.db import connection

        with connection.cursor() as c:
            c.execute("SELECT pg_advisory_xact_lock(424242)")
        if Officer.objects.exists():
            return Response({"detail": "Initial setup has already been completed. Sign in instead."}, status=409)
        ser = OfficerSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        officer = Officer.objects.create_officer(
            mobile=ser.validated_data["mobile"],
            full_name=ser.validated_data["full_name"],
            officer_id=ser.validated_data.get("officer_id") or "OFF-0001",
            designation=ser.validated_data.get("designation", ""),
            department=ser.validated_data.get("department", ""),
        )
        audit(None, "initial_setup", "officer", officer.pk, str(officer), "First officer registered via initial setup", request=request)
    try:
        rec, dev = request_otp(officer.mobile, client_ip(request))
    except OTPError as e:
        return _otp_error(e)
    return _otp_response(rec, dev, officer.mobile)


@api_view(["POST"])
@permission_classes([AllowAny])
@throttle_classes([OTPRequestThrottle])
def otp_request(request):
    try:
        rec, dev = request_otp(request.data.get("mobile", ""), client_ip(request))
    except OTPError as e:
        return _otp_error(e)
    return _otp_response(rec, dev, rec.mobile)


@api_view(["POST"])
@permission_classes([AllowAny])
@throttle_classes([OTPVerifyThrottle])
def otp_verify(request):
    try:
        officer = verify_otp(request.data.get("mobile", ""), request.data.get("code", ""))
    except OTPError as e:
        return _otp_error(e)
    login(request, officer, backend="django.contrib.auth.backends.ModelBackend")
    request.session.cycle_key()
    LoginSession.objects.create(
        officer=officer,
        session_key_hash=hashlib.sha256(request.session.session_key.encode()).hexdigest(),
        ip=client_ip(request),
        user_agent=request.META.get("HTTP_USER_AGENT", "")[:300],
    )
    audit(officer, "login", "officer", officer.pk, str(officer), "Signed in with OTP", request=request)
    return Response({"detail": "Signed in.", "officer": OfficerSerializer(officer).data})


@api_view(["POST"])
@permission_classes([AllowAny])
def logout_view(request):
    if request.user.is_authenticated:
        key = request.session.session_key
        if key:
            LoginSession.objects.filter(session_key_hash=hashlib.sha256(key.encode()).hexdigest(), ended_at__isnull=True).update(ended_at=timezone.now())
        audit(request.user, "logout", "officer", request.user.pk, str(request.user), "Signed out", request=request)
    logout(request)
    return Response({"detail": "Signed out."})


@api_view(["GET", "PATCH"])
def me(request):
    if request.method == "PATCH":
        prefs = request.data.get("notification_prefs")
        if prefs is not None:
            from apps.core.models import Notification

            valid = dict(Notification.CATEGORY_CHOICES)
            muted = prefs.get("push_muted", {}) if isinstance(prefs, dict) else None
            if not isinstance(muted, dict) or any(k not in valid for k in muted):
                raise ValidationError({"notification_prefs": ["Invalid notification preferences."]})
            request.user.notification_prefs = {"push_muted": {k: bool(v) for k, v in muted.items() if v}}
            request.user.save(update_fields=["notification_prefs"])
        allowed = {k: v for k, v in request.data.items() if k in ("full_name", "designation", "department")}
        if allowed:
            ser = OfficerSerializer(request.user, data=allowed, partial=True)
            ser.is_valid(raise_exception=True)
            before = {k: getattr(request.user, k) for k in allowed}
            ser.save()
            changes = {k: [before[k], getattr(request.user, k)] for k in allowed if before[k] != getattr(request.user, k)}
            if changes:
                audit(request.user, "update", "officer", request.user.pk, str(request.user), "Updated own profile", changes=changes, request=request)
    data = OfficerSerializer(request.user).data
    data["notification_prefs"] = request.user.notification_prefs or {}
    return Response(data)


@api_view(["GET", "POST"])
def officers(request):
    if request.method == "GET":
        qs = Officer.objects.all()
        q = request.query_params.get("q", "").strip()
        if q:
            qs = qs.filter(Q(full_name__icontains=q) | Q(officer_id__icontains=q) | Q(designation__icontains=q) | Q(mobile__icontains=q) | Q(department__icontains=q))
        st = request.query_params.get("status")
        if st:
            qs = qs.filter(status=st)
        return Response(OfficerSerializer(qs, many=True).data)
    ser = OfficerSerializer(data=request.data)
    ser.is_valid(raise_exception=True)
    with transaction.atomic():
        officer = Officer.objects.create_officer(
            mobile=ser.validated_data["mobile"],
            full_name=ser.validated_data["full_name"],
            officer_id=ser.validated_data.get("officer_id") or next_officer_id(),
            designation=ser.validated_data.get("designation", ""),
            department=ser.validated_data.get("department", ""),
            registered_by=request.user,
        )
        audit(request.user, "register", "officer", officer.pk, str(officer), f"Registered officer {officer.full_name}; pending OTP verification", request=request)
    return Response(OfficerSerializer(officer).data, status=status.HTTP_201_CREATED)


@api_view(["GET", "PATCH"])
def officer_detail(request, pk):
    officer = get_object_or_404(Officer, pk=pk)
    if request.method == "PATCH":
        fields = ("full_name", "designation", "department", "officer_id")
        data = {k: v for k, v in request.data.items() if k in fields}
        ser = OfficerSerializer(officer, data=data, partial=True)
        ser.is_valid(raise_exception=True)
        before = {k: getattr(officer, k) for k in data}
        ser.save()
        audit(request.user, "update", "officer", officer.pk, str(officer), "Updated officer details",
              changes={k: [before[k], getattr(officer, k)] for k in data if before[k] != getattr(officer, k)}, request=request)
    from apps.core.models import AuditLog

    activity = AuditLog.objects.filter(actor=officer).order_by("-at")[:30]
    data = OfficerSerializer(officer).data
    data["recent_activity"] = [{"at": a.at, "action": a.action, "entity_type": a.entity_type, "entity_label": a.entity_label, "summary": a.summary} for a in activity]
    return Response(data)


@api_view(["POST"])
def officer_set_status(request, pk):
    officer = get_object_or_404(Officer, pk=pk)
    new = request.data.get("status")
    reason = (request.data.get("reason") or "").strip()
    if new not in (Officer.STATUS_ACTIVE, Officer.STATUS_INACTIVE):
        raise ValidationError({"status": ["Use 'active' or 'inactive'."]})
    if officer.pk == request.user.pk:
        raise ValidationError({"status": ["You cannot change the status of your own account."]})
    if not reason:
        raise ValidationError({"reason": ["Give a reason for this change."]})
    if new == Officer.STATUS_ACTIVE and officer.mobile_verified_at is None:
        new = Officer.STATUS_PENDING  # must still verify mobile by OTP
    old = officer.status
    officer.status = new
    officer.save(update_fields=["status"])
    if new == Officer.STATUS_INACTIVE:
        from django.contrib.sessions.models import Session

        # End any live sessions of the deactivated officer.
        for s in Session.objects.filter(expire_date__gt=timezone.now()):
            if str(s.get_decoded().get("_auth_user_id")) == str(officer.pk):
                s.delete()
    audit(request.user, "status_change", "officer", officer.pk, str(officer), f"Account status {old} → {new}", changes={"status": [old, new]}, reason=reason, request=request)
    return Response(OfficerSerializer(officer).data)
