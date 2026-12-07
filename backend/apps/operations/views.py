from datetime import timedelta

from django.db import transaction
from django.db.models import Q
from django.utils import timezone
from rest_framework import mixins, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.response import Response

from apps.assets.logic import soh_from
from apps.assets.models import Battery, Charger, Drone
from apps.core.codes import next_code
from apps.core.services import audit, diff, notify, snapshot

from .models import (
    BatteryCycleReading, BatteryHealthMeasurement, ChargingSession, DroneIssue, Flight, FlightBattery, FlightCrew,
    Inspection, MaintenanceRecord,
)
from .serializers import (
    ChargingInput, ChargingSerializer, CycleReadingSerializer, DroneIssueSerializer, FlightInput, FlightSerializer,
    HealthSerializer, InspectionSerializer, MaintenanceSerializer, charging_flags, minutes_between,
)

FLIGHT_FIELDS = ("start_at", "end_at", "outcome", "remarks", "location", "flight_plan_ref", "equipment_observations", "temperature_c",
                 "detailed_observations", "lessons_learned")


def _require_reason(request):
    reason = (request.data.get("change_reason") or "").strip()
    if len(reason) < 3:
        raise ValidationError({"change_reason": ["Corrections to submitted records need a reason (kept in the audit history)."]})
    return reason


def notify_issue_affects_bookings(issue, actor):
    """An outstanding issue on a drone with upcoming bookings must reach the people involved."""
    from apps.bookings.models import Booking

    upcoming = Booking.objects.filter(drone=issue.drone, end_at__gte=timezone.now()).exclude(status__in=Booking.CLOSED)
    for b in upcoming:
        notify(
            [b.requester, b.responsible_officer, b.reviewer],
            "issue",
            f"Issue reported on {issue.drone.drone_id} affects booking {b.booking_code}",
            f"{issue.get_severity_display()} issue: {issue.description[:180]}",
            link=f"/bookings/{b.id}",
            dedupe_key=f"issue-{issue.id}-booking-{b.id}",
            exclude=actor,
        )


def _create_issue(drone, data, actor, flight=None, request=None):
    issue = DroneIssue.objects.create(
        drone=drone, flight=flight, description=data["description"], category=data.get("category", ""), severity=data.get("severity", "medium"),
        grounding=data.get("grounding", False), observed_at=data.get("observed_at") or (flight.end_at if flight else timezone.now()),
        reported_by=actor, immediate_action=data.get("immediate_action", ""), follow_up=data.get("follow_up", ""), status=data.get("status", "open"),
    )
    audit(actor, "create", "issue", issue.pk, f"{drone.drone_id} issue #{issue.pk}", f"{issue.get_severity_display()} issue reported on {drone.drone_id}", request=request)
    transaction.on_commit(lambda: notify_issue_affects_bookings(issue, actor))
    return issue


class FlightViewSet(mixins.ListModelMixin, mixins.RetrieveModelMixin, viewsets.GenericViewSet):
    serializer_class = FlightSerializer

    def get_queryset(self):
        qs = Flight.objects.select_related("drone", "reported_by", "verified_by", "booking").prefetch_related("crew__officer", "batteries__battery", "issues")
        p = self.request.query_params
        if p.get("drone"):
            qs = qs.filter(drone_id=p["drone"])
        if p.get("battery"):
            qs = qs.filter(batteries__battery_id=p["battery"])
        if p.get("officer"):
            qs = qs.filter(crew__officer_id=p["officer"])
        if p.get("date_from"):
            qs = qs.filter(flight_date__gte=p["date_from"])
        if p.get("date_to"):
            qs = qs.filter(flight_date__lte=p["date_to"])
        if p.get("outcome"):
            qs = qs.filter(outcome=p["outcome"])
        if p.get("verification"):
            qs = qs.filter(verification_status=p["verification"])
        if p.get("q"):
            q = p["q"]
            qs = qs.filter(Q(flight_code__icontains=q) | Q(remarks__icontains=q) | Q(drone__drone_id__icontains=q) | Q(location__icontains=q))
        return qs.distinct()

    def _apply_children(self, flight, data):
        FlightCrew.objects.filter(flight=flight).delete()
        FlightBattery.objects.filter(flight=flight).delete()
        for c in data["crew"]:
            FlightCrew.objects.create(flight=flight, officer=c["officer"], role=c["role"])
        for i, b in enumerate(data.get("batteries") or [], start=1):
            FlightBattery.objects.create(
                flight=flight, battery=b["battery"], sequence=i, initial_voltage=b.get("initial_voltage"), final_voltage=b.get("final_voltage"),
                initial_soc=b.get("initial_soc"), final_soc=b.get("final_soc"), consumed_mah=b.get("consumed_mah"),
                temperature_after_c=b.get("temperature_after_c"), remarks=b.get("remarks", ""),
            )

    def _check_overlap(self, drone, s, e, exclude=None):
        qs = Flight.objects.filter(drone=drone, start_at__lt=e, end_at__gt=s)
        if exclude:
            qs = qs.exclude(pk=exclude.pk)
        clash = qs.first()
        if clash:
            raise ValidationError({"start_at": [f"{drone.drone_id} already has flight {clash.flight_code} recorded in this time window."]})

    def _booking(self, data, drone):
        from apps.bookings.models import Booking

        bid = data.get("booking")
        if not bid:
            return None
        b = Booking.objects.filter(pk=bid).first()
        if not b:
            raise ValidationError({"booking": ["Booking not found."]})
        if b.drone_id != drone.pk:
            raise ValidationError({"booking": [f"Booking {b.booking_code} is for {b.drone.drone_id}, not {drone.drone_id}."]})
        if b.status not in (Booking.S_BOOKED, Booking.S_CHECKED_OUT, Booking.S_IN_PROGRESS, Booking.S_RETURNED, Booking.S_COMPLETED):
            raise ValidationError({"booking": [f"Booking {b.booking_code} is {b.get_status_display().lower()} and cannot be linked to a flight."]})
        return b

    def create(self, request):
        inp = FlightInput(data=request.data)
        inp.is_valid(raise_exception=True)
        d = inp.validated_data
        drone = d["drone"]
        if drone.status == "retired":
            raise ValidationError({"drone": ["This drone is retired."]})
        with transaction.atomic():
            Drone.objects.select_for_update().get(pk=drone.pk)
            self._check_overlap(drone, d["start_at"], d["end_at"])
            booking = self._booking(d, drone)
            flight = Flight.objects.create(
                flight_code=next_code(Flight, "flight_code", "FLT"),
                drone=drone, booking=booking, flight_date=timezone.localtime(d["start_at"]).date(),
                start_at=d["start_at"], end_at=d["end_at"], duration_minutes=minutes_between(d["start_at"], d["end_at"]),
                reported_by=request.user, **{k: d.get(k) if k == "temperature_c" else d.get(k, "") for k in FLIGHT_FIELDS if k not in ("start_at", "end_at")},
            )
            self._apply_children(flight, d)
            issue = None
            if d.get("outcome") == "issue" and d.get("issue"):
                issue = _create_issue(drone, d["issue"], request.user, flight=flight, request=request)
            if booking and booking.status == booking.S_RETURNED:
                booking.status = booking.S_COMPLETED
                booking.save(update_fields=["status", "updated_at"])
            audit(request.user, "create", "flight", flight.pk, flight.flight_code,
                  f"Flight report for {drone.drone_id}: {flight.duration_minutes} min, {len(d['crew'])} crew, {len(d.get('batteries') or [])} batteries", request=request)
            responsible = next(c["officer"] for c in d["crew"] if c["role"] == "responsible")
            notify([responsible], "verification", f"Flight report {flight.flight_code} awaits your verification",
                   f"{drone.drone_id} flight on {timezone.localtime(flight.start_at):%d %b %H:%M} reported by {request.user.full_name}.",
                   link=f"/updates/flights/{flight.id}", exclude=request.user)
        return Response({"flight": FlightSerializer(flight).data, "issue_id": issue.id if issue else None}, status=201)

    def partial_update(self, request, pk=None):
        """Correction of a submitted flight. Previous values are kept in the audit log."""
        flight = self.get_object()
        reason = _require_reason(request)
        payload = FlightSerializer(flight).data
        merged = {
            "drone": flight.drone_id, "booking": flight.booking_id, "crew": [{"officer": c["officer"]["id"], "role": c["role"]} for c in payload["crew"]],
            "batteries": [{k: v for k, v in b.items() if k not in ("battery_code",)} for b in payload["batteries"]],
            **{k: payload[k] for k in FLIGHT_FIELDS}, "change_reason": reason,
        }
        merged.update({k: v for k, v in request.data.items() if k in FLIGHT_FIELDS or k in ("crew", "batteries")})
        inp = FlightInput(data=merged)
        inp.is_valid(raise_exception=True)
        d = inp.validated_data
        with transaction.atomic():
            self._check_overlap(flight.drone, d["start_at"], d["end_at"], exclude=flight)
            before = snapshot(flight, FLIGHT_FIELDS)
            before["crew"] = sorted([f"{c['officer']['officer_id']}:{c['role']}" for c in payload["crew"]])
            before["batteries"] = sorted([b["battery_code"] for b in payload["batteries"]])
            for k in FLIGHT_FIELDS:
                if k in d:
                    setattr(flight, k, d[k])
            flight.duration_minutes = minutes_between(flight.start_at, flight.end_at)
            flight.flight_date = timezone.localtime(flight.start_at).date()
            flight.revision += 1
            was_verified = flight.verification_status == "verified"
            flight.verification_status, flight.verified_by, flight.verified_at = "submitted", None, None
            flight.save()
            if "crew" in request.data or "batteries" in request.data:
                self._apply_children(flight, d)
            after = snapshot(flight, FLIGHT_FIELDS)
            after["crew"] = sorted([f"{c.officer.officer_id}:{c.role}" for c in flight.crew.select_related("officer")])
            after["batteries"] = sorted([b.battery.battery_id for b in flight.batteries.select_related("battery")])
            audit(request.user, "correct", "flight", flight.pk, flight.flight_code,
                  f"Corrected flight report (revision {flight.revision})" + ("; verification reset" if was_verified else ""),
                  changes=diff(before, after), reason=reason, request=request)
        return Response(FlightSerializer(flight).data)

    @action(detail=True, methods=["post"])
    def verify(self, request, pk=None):
        flight = self.get_object()
        if flight.reported_by_id == request.user.pk:
            raise PermissionDenied("A flight report must be verified by an officer other than the one who submitted it.")
        if flight.verification_status == "verified":
            raise ValidationError({"detail": ["Already verified."]})
        flight.verification_status, flight.verified_by, flight.verified_at = "verified", request.user, timezone.now()
        flight.save(update_fields=["verification_status", "verified_by", "verified_at"])
        audit(request.user, "verify", "flight", flight.pk, flight.flight_code, "Verified flight report", request=request)
        return Response(FlightSerializer(flight).data)

    @action(detail=False, methods=["get"])
    def suggestions(self, request):
        """Smart defaults for the quick report: the current officer's booking that should be reported."""
        from apps.bookings.models import Booking

        now = timezone.now()
        mine = (
            Booking.objects.filter(Q(requester=request.user) | Q(responsible_officer=request.user) | Q(personnel__officer=request.user))
            .filter(status__in=(Booking.S_BOOKED, Booking.S_CHECKED_OUT, Booking.S_IN_PROGRESS, Booking.S_RETURNED), start_at__lte=now + timedelta(hours=2), start_at__gte=now - timedelta(days=3))
            .filter(flights__isnull=True).select_related("drone", "responsible_officer").prefetch_related("booking_batteries__battery", "personnel__officer")
            .distinct().order_by("-start_at")[:5]
        )
        return Response([{
            "booking": b.id, "booking_code": b.booking_code, "drone": b.drone_id, "drone_code": b.drone.drone_id, "start_at": b.start_at, "end_at": b.end_at,
            "batteries": [bb.battery_id for bb in b.booking_batteries.all()],
            "crew": [{"officer": p.officer_id, "role": p.role} for p in b.personnel.all()],
        } for b in mine])


class DroneIssueViewSet(mixins.ListModelMixin, mixins.RetrieveModelMixin, mixins.CreateModelMixin, viewsets.GenericViewSet):
    serializer_class = DroneIssueSerializer

    def get_queryset(self):
        qs = DroneIssue.objects.select_related("drone", "reported_by", "resolved_by", "flight")
        p = self.request.query_params
        if p.get("drone"):
            qs = qs.filter(drone_id=p["drone"])
        if p.get("status"):
            qs = qs.filter(status__in=p["status"].split(","))
        if p.get("unresolved") == "1":
            qs = qs.filter(status__in=DroneIssue.UNRESOLVED)
        if p.get("severity"):
            qs = qs.filter(severity__in=p["severity"].split(","))
        return qs

    def create(self, request):
        ser = DroneIssueSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        with transaction.atomic():
            issue = _create_issue(ser.validated_data["drone"], ser.validated_data, request.user, request=request)
        return Response(DroneIssueSerializer(issue).data, status=201)

    @action(detail=True, methods=["post"])
    def update_status(self, request, pk=None):
        issue = self.get_object()
        new = request.data.get("status")
        notes = (request.data.get("notes") or "").strip()
        if new not in dict(DroneIssue.STATUS_CHOICES):
            raise ValidationError({"status": ["Choose Open, Under review, Resolved or Closed."]})
        if new in ("resolved", "closed") and not (notes or issue.resolution_notes):
            raise ValidationError({"notes": ["Describe the corrective action / resolution."]})
        if new == "closed" and issue.resolved_by_id == request.user.pk:
            raise PermissionDenied("Closing (verifying) a resolution should be done by a different officer than the one who resolved it.")
        old = issue.status
        with transaction.atomic():
            if notes:
                issue.resolution_notes = (issue.resolution_notes + "\n" if issue.resolution_notes else "") + f"[{timezone.localtime():%d %b %Y %H:%M} {request.user.full_name}] {notes}"
            if new == "resolved":
                issue.resolved_by, issue.resolved_at = request.user, timezone.now()
            if new == "closed":
                issue.verified_by, issue.verified_at = request.user, timezone.now()
                if not issue.resolved_at:
                    issue.resolved_by, issue.resolved_at = request.user, timezone.now()
            issue.status = new
            issue.save()
            audit(request.user, "status_change", "issue", issue.pk, f"{issue.drone.drone_id} issue #{issue.pk}", f"Issue status {old} → {new}",
                  changes={"status": [old, new]}, reason=notes, request=request)
            notify([issue.reported_by], "issue", f"Issue on {issue.drone.drone_id} marked {issue.get_status_display()}", notes[:200],
                   link=f"/assets/drones/{issue.drone_id}", exclude=request.user)
        return Response(DroneIssueSerializer(issue).data)


def _apply_asset_status(request, obj, new_status, reason):
    if not new_status:
        return
    if new_status not in dict(obj.STATUS_CHOICES):
        raise ValidationError({"set_asset_status": [f"Invalid status for {obj}."]})
    old = obj.status
    if old == new_status:
        return
    obj.status = new_status
    if hasattr(obj, "status_reason"):
        obj.status_reason = reason[:255] if new_status != "available" else ""
        obj.status_changed_at = timezone.now()
    obj.save()
    etype = obj.__class__.__name__.lower()
    audit(request.user, "status_change", etype, obj.pk, str(obj), f"Status {old} → {new_status}", changes={"status": [old, new_status]}, reason=reason, request=request)


class InspectionViewSet(mixins.ListModelMixin, mixins.RetrieveModelMixin, mixins.CreateModelMixin, viewsets.GenericViewSet):
    serializer_class = InspectionSerializer

    def get_queryset(self):
        qs = Inspection.objects.select_related("drone", "battery", "charger", "inspected_by")
        p = self.request.query_params
        for k in ("drone", "battery", "charger"):
            if p.get(k):
                qs = qs.filter(**{f"{k}_id": p[k]})
        if p.get("asset_type") in ("drone", "battery", "charger"):
            qs = qs.filter(**{f"{p['asset_type']}__isnull": False})
        if p.get("outcome"):
            qs = qs.filter(outcome=p["outcome"])
        return qs

    def perform_create(self, ser):
        with transaction.atomic():
            new_status = ser.validated_data.pop("set_asset_status", "")
            ins = ser.save(inspected_by=self.request.user, inspected_at=ser.validated_data.get("inspected_at") or timezone.now())
            asset = ins.drone or ins.battery or ins.charger
            if ins.next_inspection_due and hasattr(asset, "next_inspection_due"):
                asset.next_inspection_due = ins.next_inspection_due
                asset.save(update_fields=["next_inspection_due"])
            _apply_asset_status(self.request, asset, new_status, f"Inspection {ins.get_outcome_display()}: {ins.observations[:200]}")
            audit(self.request.user, "inspect", asset.__class__.__name__.lower(), asset.pk, str(asset), f"Inspection – {ins.get_outcome_display()}", request=self.request)


class MaintenanceViewSet(mixins.ListModelMixin, mixins.RetrieveModelMixin, mixins.CreateModelMixin, mixins.UpdateModelMixin, viewsets.GenericViewSet):
    serializer_class = MaintenanceSerializer

    def get_queryset(self):
        qs = MaintenanceRecord.objects.select_related("drone", "battery", "charger", "performed_by")
        p = self.request.query_params
        for k in ("drone", "battery", "charger"):
            if p.get(k):
                qs = qs.filter(**{f"{k}_id": p[k]})
        if p.get("status"):
            qs = qs.filter(status__in=p["status"].split(","))
        return qs

    def perform_create(self, ser):
        with transaction.atomic():
            new_status = ser.validated_data.pop("set_asset_status", "")
            m = ser.save(performed_by=self.request.user)
            asset = m.drone or m.battery or m.charger
            _apply_asset_status(self.request, asset, new_status, f"Maintenance: {m.title}")
            audit(self.request.user, "maintenance", asset.__class__.__name__.lower(), asset.pk, str(asset), f"Maintenance recorded: {m.title} ({m.get_status_display()})", request=self.request)

    def perform_update(self, ser):
        with transaction.atomic():
            new_status = ser.validated_data.pop("set_asset_status", "")
            before = snapshot(ser.instance, ("status", "work_done", "description", "started_at", "completed_at"))
            m = ser.save()
            if m.status == "completed" and not m.completed_at:
                m.completed_at = timezone.now()
                m.save(update_fields=["completed_at"])
            asset = m.drone or m.battery or m.charger
            _apply_asset_status(self.request, asset, new_status, f"Maintenance: {m.title}")
            audit(self.request.user, "update", "maintenance", m.pk, f"{asset} – {m.title}", "Maintenance record updated",
                  changes=diff(before, snapshot(m, ("status", "work_done", "description", "started_at", "completed_at"))), request=self.request)


class ChargingViewSet(mixins.ListModelMixin, mixins.RetrieveModelMixin, viewsets.GenericViewSet):
    serializer_class = ChargingSerializer

    def get_queryset(self):
        qs = ChargingSession.objects.select_related("battery__profile", "operator", "charger")
        p = self.request.query_params
        if p.get("battery"):
            qs = qs.filter(battery_id=p["battery"])
        if p.get("operator"):
            qs = qs.filter(operator_id=p["operator"])
        if p.get("in_progress") == "1":
            qs = qs.filter(end_at__isnull=True)
        if p.get("date_from"):
            qs = qs.filter(start_at__date__gte=p["date_from"])
        if p.get("date_to"):
            qs = qs.filter(start_at__date__lte=p["date_to"])
        return qs

    def create(self, request):
        ser = ChargingInput(data=request.data)
        ser.is_valid(raise_exception=True)
        d = ser.validated_data
        d.pop("change_reason", None)
        with transaction.atomic():
            Battery.objects.select_for_update().get(pk=d["battery"].pk)
            # re-validate overlap under lock
            ChargingInput(data=request.data).is_valid(raise_exception=True)
            c = ChargingSession.objects.create(
                session_code=next_code(ChargingSession, "session_code", "CHG"), operator=request.user,
                duration_minutes=minutes_between(d["start_at"], d["end_at"]) if d.get("end_at") else None, **d,
            )
            if c.end_at is None and c.battery.status == "available":
                _apply_asset_status(request, c.battery, "charging", f"Charging session {c.session_code}")
            audit(request.user, "charge", "battery", c.battery_id, str(c.battery),
                  f"Charging session {c.session_code}" + (f": {c.duration_minutes} min" if c.duration_minutes else " started (in progress)"), request=request)
        return Response(ChargingSerializer(c).data, status=201)

    @action(detail=True, methods=["post"])
    def complete(self, request, pk=None):
        c = self.get_object()
        if c.end_at:
            raise ValidationError({"detail": ["This session is already complete."]})
        data = {k: v for k, v in request.data.items() if k in ("end_at", "final_voltage", "charge_current_a", "charge_voltage_v", "remarks",
                                                              "final_cell_voltages", "temp_after_c", "delivered_mah", "delivered_wh", "observations", "abnormalities")}
        data.setdefault("end_at", timezone.now().isoformat())
        ser = ChargingInput(c, data=data, partial=True)
        ser.is_valid(raise_exception=True)
        with transaction.atomic():
            for k, v in ser.validated_data.items():
                setattr(c, k, v)
            c.duration_minutes = minutes_between(c.start_at, c.end_at)
            c.save()
            if c.battery.status == "charging":
                _apply_asset_status(request, c.battery, "available", f"Charging session {c.session_code} complete")
            audit(request.user, "charge_complete", "battery", c.battery_id, str(c.battery), f"Charging session {c.session_code} completed: {c.duration_minutes} min", request=request)
        return Response(ChargingSerializer(c).data)

    def partial_update(self, request, pk=None):
        c = self.get_object()
        reason = _require_reason(request)
        ser = ChargingInput(c, data=request.data, partial=True)
        ser.is_valid(raise_exception=True)
        tracked = ("battery", "charger", "start_at", "end_at", "initial_voltage", "final_voltage", "charge_current_a", "charge_voltage_v", "remarks",
                   "initial_cell_voltages", "final_cell_voltages", "temp_before_c", "temp_after_c", "delivered_mah", "delivered_wh", "observations", "abnormalities")
        with transaction.atomic():
            before = snapshot(c, tracked)
            for k, v in ser.validated_data.items():
                if k != "change_reason":
                    setattr(c, k, v)
            c.duration_minutes = minutes_between(c.start_at, c.end_at) if c.end_at else None
            c.revision += 1
            c.save()
            audit(request.user, "correct", "charging", c.pk, c.session_code, f"Corrected charging session (revision {c.revision})",
                  changes=diff(before, snapshot(c, tracked)), reason=reason, request=request)
        return Response(ChargingSerializer(c).data)

    @action(detail=False, methods=["get"])
    def prefill(self, request):
        """Everything the quick form needs about a battery so the operator never retypes specs."""
        from apps.assets.logic import battery_last_voltage

        b = Battery.objects.select_related("profile").filter(pk=request.query_params.get("battery")).first()
        if not b:
            raise ValidationError({"battery": ["Select a battery."]})
        p = b.profile
        chargers = Charger.objects.filter(Q(compatible_profiles=p) | Q(compatible_profiles__isnull=True)).exclude(status__in=("retired",)).distinct()
        last_session = b.charging_sessions.select_related("charger").order_by("-start_at").first()
        return Response({
            "battery": {"id": b.id, "battery_id": b.battery_id, "name": b.name, "status": b.status},
            "profile": {"name": p.name, "chemistry": p.chemistry, "cell_configuration": p.cell_configuration, "cells_in_series": p.cells_in_series,
                        "nominal_voltage": p.nominal_voltage, "max_charge_voltage": p.max_charge_voltage, "min_voltage": p.min_voltage,
                        "rated_capacity_mah": p.rated_capacity_mah, "recommended_charge_current_a": p.recommended_charge_current_a,
                        "recommended_charge_voltage": p.recommended_charge_voltage, "charge_temp_min_c": p.charge_temp_min_c, "charge_temp_max_c": p.charge_temp_max_c},
            "last_voltage": battery_last_voltage(b),
            "in_progress": ChargingSerializer(b.charging_sessions.filter(end_at__isnull=True).first()).data if b.charging_sessions.filter(end_at__isnull=True).exists() else None,
            "suggested_charger": last_session.charger_id if last_session and last_session.charger_id else None,
            "chargers": [{"id": c.id, "charger_id": c.charger_id, "name": c.name, "status": c.status} for c in chargers],
        })


class HealthViewSet(mixins.ListModelMixin, mixins.CreateModelMixin, viewsets.GenericViewSet):
    serializer_class = HealthSerializer

    def get_queryset(self):
        qs = BatteryHealthMeasurement.objects.select_related("battery", "measured_by")
        if self.request.query_params.get("battery"):
            qs = qs.filter(battery_id=self.request.query_params["battery"])
        return qs

    def perform_create(self, ser):
        b = ser.validated_data["battery"]
        ref = ser.validated_data.get("reference_capacity_mah") or b.profile.rated_capacity_mah
        measured = ser.validated_data["measured_capacity_mah"]
        if measured > ref * 1.3:
            raise ValidationError({"measured_capacity_mah": [f"Measured capacity {measured} mAh is far above the reference {ref} mAh. Check the value."]})
        with transaction.atomic():
            h = ser.save(measured_by=self.request.user, reference_capacity_mah=ref, soh_percent=soh_from(measured, ref),
                         measured_at=ser.validated_data.get("measured_at") or timezone.now())
            audit(self.request.user, "health_measurement", "battery", b.pk, str(b), f"Measured SOH {h.soh_percent}% ({h.get_method_display()})", request=self.request)


class CycleReadingViewSet(mixins.ListModelMixin, mixins.CreateModelMixin, viewsets.GenericViewSet):
    serializer_class = CycleReadingSerializer

    def get_queryset(self):
        qs = BatteryCycleReading.objects.all()
        if self.request.query_params.get("battery"):
            qs = qs.filter(battery_id=self.request.query_params["battery"])
        return qs

    def perform_create(self, ser):
        with transaction.atomic():
            r = ser.save(recorded_by=self.request.user, recorded_at=ser.validated_data.get("recorded_at") or timezone.now())
            audit(self.request.user, "cycle_reading", "battery", r.battery_id, str(r.battery), f"BMS cycle count {r.cycle_count} ({r.source})", request=self.request)


__all__ = ["charging_flags"]
