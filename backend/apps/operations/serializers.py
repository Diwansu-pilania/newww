from datetime import timedelta
from decimal import Decimal

from django.utils import timezone
from rest_framework import serializers

from apps.accounts.models import Officer
from apps.accounts.views import officer_brief
from apps.assets.models import Battery, Charger, Drone

from .models import (
    BatteryCycleReading, BatteryHealthMeasurement, ChargingSession, DroneIssue, Flight, FlightBattery, FlightCrew,
    Inspection, MaintenanceRecord,
)

MAX_FUTURE = timedelta(minutes=10)


def minutes_between(a, b):
    return int(round((b - a).total_seconds() / 60))


def _voltage_ok(v, profile, label):
    if v is None:
        return
    upper = Decimal(profile.max_charge_voltage) * Decimal("1.15")
    if v <= 0 or v > upper:
        raise serializers.ValidationError(f"{label} of {v} V is outside the plausible range for a {profile.cell_configuration} {profile.chemistry} pack (0 – {upper:.1f} V). Check the reading.")


# ------------------------------------------------------------------ flights
class CrewInput(serializers.Serializer):
    officer = serializers.PrimaryKeyRelatedField(queryset=Officer.objects.all())
    role = serializers.ChoiceField(choices=FlightCrew.ROLE_CHOICES)


class FlightBatteryInput(serializers.Serializer):
    battery = serializers.PrimaryKeyRelatedField(queryset=Battery.objects.select_related("profile"))
    initial_voltage = serializers.DecimalField(max_digits=6, decimal_places=2, required=False, allow_null=True)
    final_voltage = serializers.DecimalField(max_digits=6, decimal_places=2, required=False, allow_null=True)
    initial_soc = serializers.DecimalField(max_digits=5, decimal_places=1, required=False, allow_null=True, min_value=0, max_value=100)
    final_soc = serializers.DecimalField(max_digits=5, decimal_places=1, required=False, allow_null=True, min_value=0, max_value=100)
    consumed_mah = serializers.IntegerField(required=False, allow_null=True, min_value=0)
    temperature_after_c = serializers.DecimalField(max_digits=5, decimal_places=1, required=False, allow_null=True)
    remarks = serializers.CharField(required=False, allow_blank=True, max_length=500)

    def validate(self, a):
        p = a["battery"].profile
        _voltage_ok(a.get("initial_voltage"), p, f"{a['battery'].battery_id} initial voltage")
        _voltage_ok(a.get("final_voltage"), p, f"{a['battery'].battery_id} final voltage")
        return a


class IssueInput(serializers.Serializer):
    description = serializers.CharField(max_length=4000)
    category = serializers.CharField(required=False, allow_blank=True, max_length=60)
    severity = serializers.ChoiceField(choices=DroneIssue.SEVERITY_CHOICES, default="medium")
    grounding = serializers.BooleanField(default=False)
    observed_at = serializers.DateTimeField(required=False)
    immediate_action = serializers.CharField(required=False, allow_blank=True)
    follow_up = serializers.CharField(required=False, allow_blank=True)
    status = serializers.ChoiceField(choices=DroneIssue.STATUS_CHOICES, default="open")


class FlightInput(serializers.Serializer):
    drone = serializers.PrimaryKeyRelatedField(queryset=Drone.objects.all())
    booking = serializers.IntegerField(required=False, allow_null=True)
    start_at = serializers.DateTimeField()
    end_at = serializers.DateTimeField()
    crew = CrewInput(many=True)
    batteries = FlightBatteryInput(many=True, required=False)
    outcome = serializers.ChoiceField(choices=Flight.OUTCOME_CHOICES, default="normal")
    remarks = serializers.CharField(required=False, allow_blank=True, max_length=2000)
    location = serializers.CharField(required=False, allow_blank=True, max_length=200)
    flight_plan_ref = serializers.CharField(required=False, allow_blank=True, max_length=120)
    equipment_observations = serializers.CharField(required=False, allow_blank=True)
    temperature_c = serializers.DecimalField(max_digits=5, decimal_places=1, required=False, allow_null=True)
    detailed_observations = serializers.CharField(required=False, allow_blank=True)
    lessons_learned = serializers.CharField(required=False, allow_blank=True)
    issue = IssueInput(required=False, allow_null=True)
    change_reason = serializers.CharField(required=False, allow_blank=True)

    def validate(self, a):
        s, e = a["start_at"], a["end_at"]
        if e <= s:
            raise serializers.ValidationError({"end_at": "End time must be after the start time."})
        if e - s > timedelta(hours=24):
            raise serializers.ValidationError({"end_at": "A single flight cannot be longer than 24 hours. Check the dates."})
        if e > timezone.now() + MAX_FUTURE:
            raise serializers.ValidationError({"end_at": "A flight report cannot end in the future."})
        crew = a["crew"]
        ids = [c["officer"].pk for c in crew]
        if len(ids) != len(set(ids)):
            raise serializers.ValidationError({"crew": "Each officer can appear only once in the crew."})
        responsible = [c for c in crew if c["role"] == "responsible"]
        if len(responsible) != 1:
            raise serializers.ValidationError({"crew": "Select exactly one responsible officer."})
        bats = a.get("batteries") or []
        bids = [b["battery"].pk for b in bats]
        if len(bids) != len(set(bids)):
            raise serializers.ValidationError({"batteries": "Each battery can be listed only once."})
        drone = a["drone"]
        compatible = set(drone.compatible_battery_profiles.values_list("id", flat=True))
        bad = [b["battery"].battery_id for b in bats if b["battery"].profile_id not in compatible]
        if bad:
            raise serializers.ValidationError({"batteries": f"Not compatible with {drone.drone_id}: {', '.join(bad)}. Update compatibility in Assets if this is wrong."})
        if a.get("outcome") == "issue" and not a.get("issue"):
            raise serializers.ValidationError({"issue": "Describe the issue that was observed."})
        return a


class FlightSerializer(serializers.ModelSerializer):
    drone_code = serializers.CharField(source="drone.drone_id", read_only=True)
    drone_name = serializers.CharField(source="drone.name", read_only=True)
    reported_by = serializers.SerializerMethodField()
    verified_by = serializers.SerializerMethodField()
    crew = serializers.SerializerMethodField()
    batteries = serializers.SerializerMethodField()
    issues = serializers.SerializerMethodField()
    booking_code = serializers.CharField(source="booking.booking_code", read_only=True, default=None)

    class Meta:
        model = Flight
        fields = "__all__"

    def get_reported_by(self, o):
        return officer_brief(o.reported_by)

    def get_verified_by(self, o):
        return officer_brief(o.verified_by)

    def get_crew(self, o):
        return [{"officer": officer_brief(c.officer), "role": c.role, "role_label": c.get_role_display()} for c in o.crew.all()]

    def get_batteries(self, o):
        return [{
            "battery": b.battery_id, "battery_code": b.battery.battery_id, "initial_voltage": b.initial_voltage, "final_voltage": b.final_voltage,
            "initial_soc": b.initial_soc, "final_soc": b.final_soc, "consumed_mah": b.consumed_mah, "temperature_after_c": b.temperature_after_c, "remarks": b.remarks,
        } for b in o.batteries.all()]

    def get_issues(self, o):
        return [{"id": i.id, "description": i.description, "severity": i.severity, "status": i.status} for i in o.issues.all()]


# ------------------------------------------------------------------ issues / inspections / maintenance
class DroneIssueSerializer(serializers.ModelSerializer):
    drone_code = serializers.CharField(source="drone.drone_id", read_only=True)
    reported_by_detail = serializers.SerializerMethodField()
    resolved_by_detail = serializers.SerializerMethodField()
    flight_code = serializers.CharField(source="flight.flight_code", read_only=True, default=None)

    class Meta:
        model = DroneIssue
        fields = "__all__"
        read_only_fields = ["reported_by", "reported_at", "resolved_by", "resolved_at", "verified_by", "verified_at", "flight"]
        extra_kwargs = {"observed_at": {"required": False}}

    def get_reported_by_detail(self, o):
        return officer_brief(o.reported_by)

    def get_resolved_by_detail(self, o):
        return officer_brief(o.resolved_by)


class InspectionSerializer(serializers.ModelSerializer):
    inspected_by_detail = serializers.SerializerMethodField()
    asset_label = serializers.SerializerMethodField()
    set_asset_status = serializers.CharField(write_only=True, required=False, allow_blank=True)

    class Meta:
        model = Inspection
        fields = "__all__"
        read_only_fields = ["inspected_by", "created_at"]
        extra_kwargs = {"inspected_at": {"required": False}}

    def get_inspected_by_detail(self, o):
        return officer_brief(o.inspected_by)

    def get_asset_label(self, o):
        if o.drone_id:
            return {"type": "drone", "id": o.drone_id, "code": o.drone.drone_id}
        if o.battery_id:
            return {"type": "battery", "id": o.battery_id, "code": o.battery.battery_id}
        return {"type": "charger", "id": o.charger_id, "code": o.charger.charger_id}

    def validate(self, a):
        assets = [k for k in ("drone", "battery", "charger") if a.get(k)]
        if len(assets) != 1:
            raise serializers.ValidationError("Select exactly one asset (drone, battery or charger) to inspect.")
        if a.get("inspected_at") and a["inspected_at"] > timezone.now() + MAX_FUTURE:
            raise serializers.ValidationError({"inspected_at": "Inspection time cannot be in the future."})
        if a.get("battery") and a.get("measured_voltage") is not None:
            _voltage_ok(a["measured_voltage"], a["battery"].profile, "Measured voltage")
        return a


class MaintenanceSerializer(serializers.ModelSerializer):
    performed_by_detail = serializers.SerializerMethodField()
    asset_code = serializers.SerializerMethodField()
    set_asset_status = serializers.CharField(write_only=True, required=False, allow_blank=True)

    class Meta:
        model = MaintenanceRecord
        fields = "__all__"
        read_only_fields = ["performed_by", "created_at"]

    def get_performed_by_detail(self, o):
        return officer_brief(o.performed_by)

    def get_asset_code(self, o):
        return o.drone.drone_id if o.drone_id else (o.battery.battery_id if o.battery_id else o.charger.charger_id)

    def validate(self, a):
        if not self.instance:
            assets = [k for k in ("drone", "battery", "charger") if a.get(k)]
            if len(assets) != 1:
                raise serializers.ValidationError("Select exactly one asset for this maintenance record.")
        return a


# ------------------------------------------------------------------ charging & health
class ChargingInput(serializers.ModelSerializer):
    change_reason = serializers.CharField(write_only=True, required=False, allow_blank=True)

    class Meta:
        model = ChargingSession
        exclude = ["session_code", "operator", "duration_minutes", "created_at", "revision"]

    def validate_initial_cell_voltages(self, v):
        return self._cells(v)

    def validate_final_cell_voltages(self, v):
        return self._cells(v)

    def _cells(self, v):
        if v in (None, ""):
            return []
        if not isinstance(v, list):
            raise serializers.ValidationError("Enter cell voltages as a list of numbers.")
        try:
            out = [round(float(x), 3) for x in v if str(x).strip() != ""]
        except (TypeError, ValueError):
            raise serializers.ValidationError("Cell voltages must be numbers, e.g. 4.18.")
        if any(x <= 0 or x > 5 for x in out):
            raise serializers.ValidationError("Each cell voltage should be between 0 and 5 V.")
        return out

    def validate(self, a):
        inst = self.instance
        g = lambda k: a[k] if k in a else (getattr(inst, k) if inst else None)  # noqa: E731
        battery, s, e, charger = g("battery"), g("start_at"), g("end_at"), g("charger")
        if s and s > timezone.now() + MAX_FUTURE:
            raise serializers.ValidationError({"start_at": "Start time cannot be in the future."})
        if e is not None:
            if e <= s:
                raise serializers.ValidationError({"end_at": "End time must be after the start time."})
            if e > timezone.now() + MAX_FUTURE:
                raise serializers.ValidationError({"end_at": "End time cannot be in the future. Leave it empty while charging is in progress."})
            if e - s > timedelta(hours=48):
                raise serializers.ValidationError({"end_at": "Charging session longer than 48 hours. Check the dates."})
        p = battery.profile
        for k, label in (("initial_voltage", "Initial voltage"), ("final_voltage", "Final voltage"), ("charge_voltage_v", "Charging voltage")):
            v = g(k)
            if v is not None:
                try:
                    _voltage_ok(v, p, label)
                except serializers.ValidationError as exc:
                    raise serializers.ValidationError({k: exc.detail})
        if charger and charger.compatible_profiles.exists() and not charger.compatible_profiles.filter(pk=p.pk).exists():
            raise serializers.ValidationError({"charger": f"Charger {charger.charger_id} is not registered as compatible with {p.name} batteries."})
        if charger and charger.status in ("under_maintenance", "retired", "restricted"):
            raise serializers.ValidationError({"charger": f"Charger {charger.charger_id} is {charger.get_status_display().lower()}."})
        if battery.status == "retired":
            raise serializers.ValidationError({"battery": "This battery is retired."})
        # One battery cannot be on two overlapping charging sessions.
        qs = ChargingSession.objects.filter(battery=battery)
        if inst:
            qs = qs.exclude(pk=inst.pk)
        far = timezone.now() + timedelta(days=3650)
        overlapping = [c for c in qs.filter(start_at__lt=e or far) if (c.end_at or far) > s]
        if overlapping:
            raise serializers.ValidationError({"start_at": f"Overlaps charging session {overlapping[0].session_code} for this battery."})
        return a


def charging_flags(c):
    """Automatic comparison with the battery profile. Flags, not judgements."""
    p = c.battery.profile
    flags = []
    if c.final_voltage is not None and c.final_voltage > p.max_charge_voltage:
        flags.append(f"Final voltage {c.final_voltage} V exceeds profile maximum {p.max_charge_voltage} V")
    if c.charge_voltage_v is not None and c.charge_voltage_v > p.max_charge_voltage:
        flags.append(f"Charging voltage {c.charge_voltage_v} V exceeds profile maximum {p.max_charge_voltage} V")
    if c.charge_current_a is not None and p.recommended_charge_current_a and c.charge_current_a > p.recommended_charge_current_a * Decimal("1.1"):
        flags.append(f"Charging current {c.charge_current_a} A is above the recommended {p.recommended_charge_current_a} A")
    for t, label in ((c.temp_before_c, "before"), (c.temp_after_c, "after")):
        if t is not None and p.charge_temp_max_c is not None and t > p.charge_temp_max_c:
            flags.append(f"Temperature {label} charging {t} °C above limit {p.charge_temp_max_c} °C")
        if t is not None and p.charge_temp_min_c is not None and t < p.charge_temp_min_c:
            flags.append(f"Temperature {label} charging {t} °C below limit {p.charge_temp_min_c} °C")
    cells = c.final_cell_voltages or []
    if len(cells) >= 2 and max(cells) - min(cells) > 0.05:
        flags.append(f"Final cell imbalance {max(cells) - min(cells):.3f} V")
    if cells and p.cells_in_series and len(cells) != p.cells_in_series:
        flags.append(f"{len(cells)} cell readings recorded but profile has {p.cells_in_series} cells in series")
    return flags


class ChargingSerializer(serializers.ModelSerializer):
    battery_code = serializers.CharField(source="battery.battery_id", read_only=True)
    charger_code = serializers.CharField(source="charger.charger_id", read_only=True, default=None)
    operator = serializers.SerializerMethodField()
    flags = serializers.SerializerMethodField()
    profile = serializers.SerializerMethodField()

    class Meta:
        model = ChargingSession
        fields = "__all__"

    def get_operator(self, o):
        return officer_brief(o.operator)

    def get_flags(self, o):
        return charging_flags(o)

    def get_profile(self, o):
        p = o.battery.profile
        return {"name": p.name, "max_charge_voltage": p.max_charge_voltage, "recommended_charge_current_a": p.recommended_charge_current_a,
                "recommended_charge_voltage": p.recommended_charge_voltage, "rated_capacity_mah": p.rated_capacity_mah}


class HealthSerializer(serializers.ModelSerializer):
    measured_by_detail = serializers.SerializerMethodField()
    battery_code = serializers.CharField(source="battery.battery_id", read_only=True)

    class Meta:
        model = BatteryHealthMeasurement
        fields = "__all__"
        read_only_fields = ["measured_by", "soh_percent", "created_at"]
        extra_kwargs = {"reference_capacity_mah": {"required": False}, "measured_at": {"required": False}}

    def get_measured_by_detail(self, o):
        return officer_brief(o.measured_by)


class CycleReadingSerializer(serializers.ModelSerializer):
    class Meta:
        model = BatteryCycleReading
        fields = "__all__"
        read_only_fields = ["recorded_by"]
        extra_kwargs = {"recorded_at": {"required": False}}
