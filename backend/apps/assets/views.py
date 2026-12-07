from datetime import timedelta

from django.db import transaction
from django.db.models import Avg, Count, Q, Sum
from django.utils import timezone
from rest_framework import mixins, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import ValidationError
from rest_framework.response import Response

from apps.accounts.views import officer_brief
from apps.core.services import audit, diff, snapshot

from . import logic
from .models import Battery, BatteryProfile, Charger, Drone, DroneCategory
from .serializers import BatteryProfileSerializer, BatterySerializer, ChargerSerializer, DroneCategorySerializer, DroneSerializer


class AuditedModelViewSet(mixins.CreateModelMixin, mixins.RetrieveModelMixin, mixins.UpdateModelMixin, mixins.ListModelMixin, viewsets.GenericViewSet):
    """No destroy: assets are retired, never deleted, so their history stays intact."""

    entity_type = ""
    audit_fields = ()
    creator_field = None
    pagination_class = None

    def label(self, obj):
        return str(obj)

    def perform_create(self, serializer):
        with transaction.atomic():
            kwargs = {self.creator_field: self.request.user} if self.creator_field else {}
            obj = serializer.save(**kwargs)
            audit(self.request.user, "create", self.entity_type, obj.pk, self.label(obj), f"Registered {self.entity_type.replace('_', ' ')} {self.label(obj)}", request=self.request)

    def perform_update(self, serializer):
        with transaction.atomic():
            before = snapshot(serializer.instance, self.audit_fields)
            obj = serializer.save()
            changes = diff(before, snapshot(obj, self.audit_fields))
            if changes:
                audit(self.request.user, "update", self.entity_type, obj.pk, self.label(obj), "Updated details", changes=changes, reason=self.request.data.get("change_reason", ""), request=self.request)


class DroneCategoryViewSet(AuditedModelViewSet):
    serializer_class = DroneCategorySerializer
    entity_type = "drone_category"
    audit_fields = ("name", "description", "active", "sort_order")

    def get_queryset(self):
        qs = DroneCategory.objects.annotate(drone_count=Count("drones", filter=~Q(drones__status="retired")))
        if self.request.query_params.get("active") == "1":
            qs = qs.filter(active=True)
        return qs


def _status_change(request, obj, entity_type, choices):
    new = request.data.get("status")
    reason = (request.data.get("reason") or "").strip()
    if new not in dict(choices):
        raise ValidationError({"status": [f"Choose one of: {', '.join(dict(choices).values())}."]})
    if not reason:
        raise ValidationError({"reason": ["Give a short reason for the status change."]})
    old = obj.status
    obj.status = new
    obj.status_reason = reason if new != "available" else ""
    if hasattr(obj, "status_changed_at"):
        obj.status_changed_at = timezone.now()
    obj.save()
    audit(request.user, "status_change", entity_type, obj.pk, str(obj), f"Status {old} → {new}", changes={"status": [old, new]}, reason=reason, request=request)


class DroneViewSet(AuditedModelViewSet):
    serializer_class = DroneSerializer
    entity_type = "drone"
    creator_field = "registered_by"
    audit_fields = ("drone_id", "name", "category", "manufacturer", "model", "serial_number", "specifications", "remarks", "next_inspection_due", "inspection_interval_days")

    def get_queryset(self):
        qs = Drone.objects.select_related("category", "registered_by").prefetch_related("compatible_battery_profiles")
        p = self.request.query_params
        if p.get("q"):
            q = p["q"].strip()
            qs = qs.filter(Q(drone_id__icontains=q) | Q(name__icontains=q) | Q(model__icontains=q) | Q(manufacturer__icontains=q) | Q(serial_number__icontains=q))
        if p.get("category"):
            qs = qs.filter(category_id=p["category"])
        if p.get("status"):
            qs = qs.filter(status__in=p["status"].split(","))
        if p.get("include_retired") != "1" and not p.get("status"):
            qs = qs.exclude(status="retired")
        return qs

    def list(self, request, *args, **kwargs):
        from apps.operations.models import DroneIssue

        drones = list(self.get_queryset())
        data = DroneSerializer(drones, many=True).data
        state_filter = request.query_params.get("state")
        out = []
        for d, row in zip(drones, data):
            row["live"] = logic.drone_live_state(d)
            row["open_issues"] = d.issues.filter(status__in=DroneIssue.UNRESOLVED).count()
            row["flight_count"] = d.flights.count()
            row["blockers"] = logic.drone_booking_blockers(d)
            if state_filter and row["live"]["state"] not in state_filter.split(","):
                continue
            out.append(row)
        return Response(out)

    def retrieve(self, request, *args, **kwargs):
        d = self.get_object()
        row = DroneSerializer(d).data
        row["live"] = logic.drone_live_state(d)
        row["blockers"] = logic.drone_booking_blockers(d)
        return Response(row)

    @action(detail=True, methods=["post"])
    def status(self, request, pk=None):
        d = self.get_object()
        _status_change(request, d, "drone", Drone.STATUS_CHOICES)
        return self.retrieve(request)

    @action(detail=True, methods=["get"])
    def profile(self, request, pk=None):
        from apps.bookings.models import Booking
        from apps.operations.models import FlightBattery

        d = self.get_object()
        now = timezone.now()
        flights = d.flights.select_related("reported_by").prefetch_related("crew__officer", "batteries__battery")
        agg = flights.aggregate(n=Count("id"), mins=Sum("duration_minutes"), avg=Avg("duration_minutes"))
        usage = {"total_flights": agg["n"], "total_hours": round((agg["mins"] or 0) / 60, 2), "average_minutes": round(agg["avg"], 1) if agg["avg"] else None}
        for days in (7, 30, 90):
            a = flights.filter(start_at__gte=now - timedelta(days=days)).aggregate(n=Count("id"), m=Sum("duration_minutes"))
            usage[f"last_{days}d"] = {"flights": a["n"], "hours": round((a["m"] or 0) / 60, 2)}

        used_batteries = (
            FlightBattery.objects.filter(flight__drone=d).values("battery_id", "battery__battery_id", "battery__name")
            .annotate(times=Count("id")).order_by("-times")
        )
        upcoming = Booking.objects.filter(drone=d, end_at__gte=now).exclude(status__in=Booking.CLOSED).select_related("requester", "responsible_officer").order_by("start_at")[:20]

        timeline = []
        for f in flights.order_by("-start_at")[:100]:
            timeline.append({
                "type": "flight", "at": f.start_at, "id": f.id, "code": f.flight_code,
                "title": f"Flight {f.flight_code} · {f.duration_minutes} min",
                "detail": f.remarks, "outcome": f.outcome,
                "crew": [{"name": c.officer.full_name, "role": c.get_role_display()} for c in f.crew.all()],
                "batteries": [b.battery.battery_id for b in f.batteries.all()],
                "by": f.reported_by.full_name,
            })
        for i in d.issues.select_related("reported_by").all()[:100]:
            timeline.append({"type": "issue", "at": i.observed_at, "id": i.id, "title": f"Issue ({i.get_severity_display()}) – {i.get_status_display()}",
                             "detail": i.description, "action": i.immediate_action, "resolution": i.resolution_notes, "by": i.reported_by.full_name})
        for ins in d.inspections.select_related("inspected_by").all()[:100]:
            timeline.append({"type": "inspection", "at": ins.inspected_at, "id": ins.id, "title": f"Inspection – {ins.get_outcome_display()}",
                             "detail": ins.observations, "action": ins.corrective_action, "by": ins.inspected_by.full_name})
        for m in d.maintenance.select_related("performed_by").all()[:100]:
            timeline.append({"type": "maintenance", "at": m.completed_at or m.started_at or m.created_at, "id": m.id,
                             "title": f"Maintenance – {m.title} ({m.get_status_display()})", "detail": m.work_done or m.description, "by": m.performed_by.full_name})
        timeline.sort(key=lambda e: e["at"], reverse=True)

        base = DroneSerializer(d).data
        base["category_name"] = d.category.name
        return Response({
            "drone": base,
            "live": logic.drone_live_state(d),
            "blockers": logic.drone_booking_blockers(d),
            "usage": usage,
            "condition": logic.drone_condition_summary(d),
            "compatible_profiles": [{"id": p.id, "name": p.name, "batteries": [b.battery_id for b in p.batteries.exclude(status="retired")]} for p in d.compatible_battery_profiles.all()],
            "batteries_used": [{"id": b["battery_id"], "battery_id": b["battery__battery_id"], "name": b["battery__name"], "flights": b["times"]} for b in used_batteries],
            "upcoming_bookings": [{"id": b.id, "booking_code": b.booking_code, "start_at": b.start_at, "end_at": b.end_at, "status": b.status,
                                   "status_label": b.get_status_display(), "requester": b.requester.full_name, "responsible": b.responsible_officer.full_name} for b in upcoming],
            "timeline": timeline,
        })


class BatteryProfileViewSet(AuditedModelViewSet):
    serializer_class = BatteryProfileSerializer
    entity_type = "battery_profile"
    creator_field = "created_by"
    audit_fields = ("name", "manufacturer", "model", "chemistry", "cell_configuration", "cells_in_series", "nominal_voltage", "max_charge_voltage",
                    "min_voltage", "rated_capacity_mah", "recommended_charge_current_a", "recommended_charge_voltage", "rated_cycle_life", "notes")

    def get_queryset(self):
        return BatteryProfile.objects.select_related("created_by").all()


class BatteryViewSet(AuditedModelViewSet):
    serializer_class = BatterySerializer
    entity_type = "battery"
    creator_field = "registered_by"
    audit_fields = ("battery_id", "name", "profile", "serial_number", "acquisition_date", "custodian", "remarks", "next_inspection_due")

    def get_queryset(self):
        qs = Battery.objects.select_related("profile", "registered_by", "custodian").prefetch_related("profile__compatible_drones")
        p = self.request.query_params
        if p.get("q"):
            q = p["q"].strip()
            qs = qs.filter(Q(battery_id__icontains=q) | Q(name__icontains=q) | Q(serial_number__icontains=q) | Q(profile__name__icontains=q))
        if p.get("profile"):
            qs = qs.filter(profile_id=p["profile"])
        if p.get("status"):
            qs = qs.filter(status__in=p["status"].split(","))
        if p.get("compatible_with"):
            qs = qs.filter(profile__compatible_drones__id=p["compatible_with"])
        if p.get("include_retired") != "1" and not p.get("status"):
            qs = qs.exclude(status="retired")
        return qs

    def list(self, request, *args, **kwargs):
        batteries = list(self.get_queryset())
        data = BatterySerializer(batteries, many=True).data
        state_filter = request.query_params.get("state")
        lite = request.query_params.get("lite") == "1"
        out = []
        for b, row in zip(batteries, data):
            row["live"] = logic.battery_live_state(b)
            if not lite:
                row["metrics"] = logic.battery_metrics(b)
            row["blockers"] = logic.battery_booking_blockers(b)
            if state_filter and row["live"]["state"] not in state_filter.split(","):
                continue
            out.append(row)
        return Response(out)

    def retrieve(self, request, *args, **kwargs):
        b = self.get_object()
        row = BatterySerializer(b).data
        row["live"] = logic.battery_live_state(b)
        row["metrics"] = logic.battery_metrics(b)
        row["profile_detail"] = BatteryProfileSerializer(b.profile).data
        return Response(row)

    @action(detail=True, methods=["post"])
    def status(self, request, pk=None):
        b = self.get_object()
        _status_change(request, b, "battery", Battery.STATUS_CHOICES)
        return self.retrieve(request)

    @action(detail=True, methods=["get"])
    def profile(self, request, pk=None):
        from apps.bookings.models import Booking

        b = self.get_object()
        now = timezone.now()
        charging = b.charging_sessions.select_related("operator", "charger").order_by("-start_at")
        flights = b.flight_usages.select_related("flight", "flight__drone").order_by("-flight__start_at")
        inspections = b.inspections.select_related("inspected_by").order_by("-inspected_at")
        health = b.health_measurements.select_related("measured_by").order_by("-measured_at")
        upcoming = Booking.objects.filter(booking_batteries__battery=b, end_at__gte=now).exclude(status__in=Booking.CLOSED).select_related("drone", "requester").order_by("start_at")
        temps = []
        for c in charging:
            if c.temp_before_c is not None:
                temps.append({"at": c.start_at, "temp_c": float(c.temp_before_c), "context": "Before charging"})
            if c.temp_after_c is not None and c.end_at:
                temps.append({"at": c.end_at, "temp_c": float(c.temp_after_c), "context": "After charging"})
        for f in flights:
            if f.temperature_after_c is not None:
                temps.append({"at": f.flight.end_at, "temp_c": float(f.temperature_after_c), "context": "After flight"})
        for i in inspections:
            if i.temperature_c is not None:
                temps.append({"at": i.inspected_at, "temp_c": float(i.temperature_c), "context": "Inspection"})
        temps.sort(key=lambda t: t["at"])

        row = BatterySerializer(b).data
        return Response({
            "battery": row,
            "profile": BatteryProfileSerializer(b.profile).data,
            "live": logic.battery_live_state(b),
            "blockers": logic.battery_booking_blockers(b),
            "metrics": logic.battery_metrics(b),
            "charging_history": [{
                "id": c.id, "session_code": c.session_code, "start_at": c.start_at, "end_at": c.end_at, "duration_minutes": c.duration_minutes,
                "operator": c.operator.full_name, "charger": c.charger.charger_id if c.charger else None,
                "initial_voltage": logic._d(c.initial_voltage), "final_voltage": logic._d(c.final_voltage),
                "charge_current_a": logic._d(c.charge_current_a), "charge_voltage_v": logic._d(c.charge_voltage_v),
                "delivered_mah": c.delivered_mah, "remarks": c.remarks, "abnormalities": c.abnormalities, "revision": c.revision,
            } for c in charging],
            "flight_history": [{
                "flight_id": f.flight_id, "flight_code": f.flight.flight_code, "drone": f.flight.drone.drone_id, "start_at": f.flight.start_at,
                "duration_minutes": f.flight.duration_minutes, "initial_voltage": logic._d(f.initial_voltage), "final_voltage": logic._d(f.final_voltage),
                "initial_soc": logic._d(f.initial_soc), "final_soc": logic._d(f.final_soc), "consumed_mah": f.consumed_mah, "remarks": f.remarks,
            } for f in flights],
            "inspections": [{
                "id": i.id, "inspected_at": i.inspected_at, "inspected_by": i.inspected_by.full_name, "outcome": i.get_outcome_display(),
                "condition": i.get_condition_display(), "observations": i.observations, "corrective_action": i.corrective_action,
                "measured_voltage": logic._d(i.measured_voltage), "next_inspection_due": i.next_inspection_due, "status": i.status,
                "swelling_observed": i.swelling_observed,
            } for i in inspections],
            "health_measurements": [{
                "id": h.id, "measured_at": h.measured_at, "method": h.get_method_display(), "measured_capacity_mah": h.measured_capacity_mah,
                "reference_capacity_mah": h.reference_capacity_mah, "soh_percent": float(h.soh_percent), "measured_by": h.measured_by.full_name,
                "internal_resistance_mohm": logic._d(h.internal_resistance_mohm), "remarks": h.remarks,
            } for h in health],
            "cycle_readings": [{"cycle_count": r.cycle_count, "source": r.source, "recorded_at": r.recorded_at} for r in b.cycle_readings.all()],
            "maintenance": [{"id": m.id, "title": m.title, "status": m.get_status_display(), "created_at": m.created_at, "work_done": m.work_done} for m in b.maintenance.all()],
            "handovers": [{"at": h.at, "from": officer_brief(h.from_officer), "to": officer_brief(h.to_officer), "remarks": h.remarks} for h in b.handovers.select_related("from_officer", "to_officer")[:50]],
            "temperature_history": temps,
            "upcoming_reservations": [{"id": k.id, "booking_code": k.booking_code, "start_at": k.start_at, "end_at": k.end_at, "status": k.status,
                                       "status_label": k.get_status_display(), "drone": k.drone.drone_id, "requester": k.requester.full_name} for k in upcoming],
        })

    @action(detail=True, methods=["post"])
    def custodian(self, request, pk=None):
        from apps.accounts.models import Officer
        from apps.operations.models import BatteryHandover

        b = self.get_object()
        to_id = request.data.get("officer")
        to = Officer.objects.filter(pk=to_id).first() if to_id else None
        if to_id and not to:
            raise ValidationError({"officer": ["Select a registered officer."]})
        with transaction.atomic():
            BatteryHandover.objects.create(battery=b, from_officer=b.custodian, to_officer=to, at=timezone.now(), recorded_by=request.user,
                                           remarks=(request.data.get("remarks") or "")[:300])
            old = b.custodian
            b.custodian = to
            b.save(update_fields=["custodian", "updated_at"])
            audit(request.user, "handover", "battery", b.pk, str(b), f"Custodian {old.full_name if old else 'none'} → {to.full_name if to else 'store'}", request=request)
        return self.retrieve(request)


class ChargerViewSet(AuditedModelViewSet):
    serializer_class = ChargerSerializer
    entity_type = "charger"
    creator_field = "registered_by"
    audit_fields = ("charger_id", "name", "manufacturer", "model", "serial_number", "specifications", "status", "remarks")

    def get_queryset(self):
        qs = Charger.objects.select_related("registered_by").prefetch_related("compatible_profiles")
        p = self.request.query_params
        if p.get("q"):
            q = p["q"]
            qs = qs.filter(Q(charger_id__icontains=q) | Q(name__icontains=q) | Q(model__icontains=q))
        if p.get("profile"):
            qs = qs.filter(compatible_profiles__id=p["profile"])
        return qs

    @action(detail=True, methods=["get"])
    def history(self, request, pk=None):
        c = self.get_object()
        return Response({
            "charger": ChargerSerializer(c).data,
            "maintenance": [{"id": m.id, "title": m.title, "status": m.get_status_display(), "created_at": m.created_at, "completed_at": m.completed_at,
                             "work_done": m.work_done, "by": m.performed_by.full_name} for m in c.maintenance.select_related("performed_by")],
            "recent_sessions": [{"session_code": s.session_code, "battery": s.battery.battery_id, "start_at": s.start_at, "duration_minutes": s.duration_minutes,
                                 "operator": s.operator.full_name} for s in c.charging_sessions.select_related("battery", "operator")[:30]],
        })
