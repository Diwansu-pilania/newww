"""Historical operational records. These are never silently deleted; corrections are logged
in AuditLog with before/after values and a mandatory reason."""
from decimal import Decimal

from django.conf import settings
from django.core.validators import MaxValueValidator, MinValueValidator
from django.db import models
from django.db.models import Q

from apps.assets.models import Battery, Charger, Drone

OFFICER = settings.AUTH_USER_MODEL
PCT = [MinValueValidator(Decimal("0")), MaxValueValidator(Decimal("100"))]


class Flight(models.Model):
    OUTCOME_CHOICES = [("normal", "Normal"), ("issue", "Issue reported")]
    VERIFICATION_CHOICES = [("submitted", "Awaiting verification"), ("verified", "Verified")]

    flight_code = models.CharField(max_length=30, unique=True)
    drone = models.ForeignKey(Drone, on_delete=models.PROTECT, related_name="flights")
    booking = models.ForeignKey("bookings.Booking", null=True, blank=True, on_delete=models.SET_NULL, related_name="flights")
    flight_date = models.DateField(db_index=True)
    start_at = models.DateTimeField()
    end_at = models.DateTimeField()
    duration_minutes = models.PositiveIntegerField()
    outcome = models.CharField(max_length=10, choices=OUTCOME_CHOICES, default="normal")
    remarks = models.TextField(blank=True)
    # Additional details (all optional)
    location = models.CharField(max_length=200, blank=True)
    flight_plan_ref = models.CharField(max_length=120, blank=True)
    equipment_observations = models.TextField(blank=True)
    temperature_c = models.DecimalField(max_digits=5, decimal_places=1, null=True, blank=True)
    detailed_observations = models.TextField(blank=True)
    lessons_learned = models.TextField(blank=True)
    # Accountability
    reported_by = models.ForeignKey(OFFICER, on_delete=models.PROTECT, related_name="flights_reported")
    submitted_at = models.DateTimeField(auto_now_add=True)
    verification_status = models.CharField(max_length=12, choices=VERIFICATION_CHOICES, default="submitted", db_index=True)
    verified_by = models.ForeignKey(OFFICER, null=True, blank=True, on_delete=models.PROTECT, related_name="+")
    verified_at = models.DateTimeField(null=True, blank=True)
    revision = models.PositiveIntegerField(default=1)

    class Meta:
        ordering = ["-start_at"]
        indexes = [models.Index(fields=["drone", "-start_at"])]
        constraints = [models.CheckConstraint(condition=Q(end_at__gt=models.F("start_at")), name="flight_end_after_start")]


class FlightCrew(models.Model):
    ROLE_CHOICES = [
        ("responsible", "Responsible officer"),
        ("pilot", "Pilot / operator"),
        ("additional_operator", "Additional operator"),
        ("observer", "Observer"),
        ("technical_support", "Technical support"),
    ]
    flight = models.ForeignKey(Flight, on_delete=models.CASCADE, related_name="crew")
    officer = models.ForeignKey(OFFICER, on_delete=models.PROTECT, related_name="flight_roles")
    role = models.CharField(max_length=30, choices=ROLE_CHOICES)

    class Meta:
        unique_together = [("flight", "officer")]
        constraints = [models.UniqueConstraint(fields=["flight"], condition=Q(role="responsible"), name="one_responsible_per_flight")]


class FlightBattery(models.Model):
    flight = models.ForeignKey(Flight, on_delete=models.CASCADE, related_name="batteries")
    battery = models.ForeignKey(Battery, on_delete=models.PROTECT, related_name="flight_usages")
    sequence = models.PositiveSmallIntegerField(default=1)
    initial_voltage = models.DecimalField(max_digits=6, decimal_places=2, null=True, blank=True)
    final_voltage = models.DecimalField(max_digits=6, decimal_places=2, null=True, blank=True)
    initial_soc = models.DecimalField(max_digits=5, decimal_places=1, null=True, blank=True, validators=PCT)
    final_soc = models.DecimalField(max_digits=5, decimal_places=1, null=True, blank=True, validators=PCT)
    consumed_mah = models.PositiveIntegerField(null=True, blank=True, help_text="Measured discharge (BMS / logger), if available")
    temperature_after_c = models.DecimalField(max_digits=5, decimal_places=1, null=True, blank=True)
    remarks = models.CharField(max_length=500, blank=True)

    class Meta:
        unique_together = [("flight", "battery")]
        ordering = ["sequence", "id"]


class DroneIssue(models.Model):
    SEVERITY_CHOICES = [("low", "Low"), ("medium", "Medium"), ("high", "High"), ("critical", "Critical")]
    STATUS_CHOICES = [("open", "Open"), ("under_review", "Under review"), ("resolved", "Resolved"), ("closed", "Closed / verified")]
    UNRESOLVED = ("open", "under_review")

    drone = models.ForeignKey(Drone, on_delete=models.PROTECT, related_name="issues")
    flight = models.ForeignKey(Flight, null=True, blank=True, on_delete=models.PROTECT, related_name="issues")
    description = models.TextField()
    category = models.CharField(max_length=60, blank=True)
    severity = models.CharField(max_length=10, choices=SEVERITY_CHOICES, default="medium")
    grounding = models.BooleanField(default=False, help_text="Drone must not be booked until resolved")
    observed_at = models.DateTimeField()
    reported_by = models.ForeignKey(OFFICER, on_delete=models.PROTECT, related_name="+")
    reported_at = models.DateTimeField(auto_now_add=True)
    immediate_action = models.TextField(blank=True)
    follow_up = models.TextField(blank=True)
    status = models.CharField(max_length=15, choices=STATUS_CHOICES, default="open", db_index=True)
    resolution_notes = models.TextField(blank=True)
    resolved_by = models.ForeignKey(OFFICER, null=True, blank=True, on_delete=models.PROTECT, related_name="+")
    resolved_at = models.DateTimeField(null=True, blank=True)
    verified_by = models.ForeignKey(OFFICER, null=True, blank=True, on_delete=models.PROTECT, related_name="+")
    verified_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ["-observed_at"]
        indexes = [models.Index(fields=["drone", "status"])]


class Inspection(models.Model):
    """Inspection of exactly one asset (drone, battery or charger)."""

    OUTCOME_CHOICES = [("pass", "Pass"), ("pass_with_remarks", "Pass with remarks"), ("fail", "Fail")]
    CONDITION_CHOICES = Drone.CONDITION_CHOICES
    STATUS_CHOICES = [("open", "Follow-up open"), ("closed", "Closed")]

    drone = models.ForeignKey(Drone, null=True, blank=True, on_delete=models.PROTECT, related_name="inspections")
    battery = models.ForeignKey(Battery, null=True, blank=True, on_delete=models.PROTECT, related_name="inspections")
    charger = models.ForeignKey(Charger, null=True, blank=True, on_delete=models.PROTECT, related_name="inspections")
    inspected_by = models.ForeignKey(OFFICER, on_delete=models.PROTECT, related_name="+")
    inspected_at = models.DateTimeField(db_index=True)
    observations = models.TextField()
    outcome = models.CharField(max_length=20, choices=OUTCOME_CHOICES)
    condition = models.CharField(max_length=30, choices=CONDITION_CHOICES)
    measured_voltage = models.DecimalField(max_digits=6, decimal_places=2, null=True, blank=True)
    cell_voltages = models.JSONField(default=list, blank=True)
    temperature_c = models.DecimalField(max_digits=5, decimal_places=1, null=True, blank=True)
    swelling_observed = models.BooleanField(null=True, blank=True)
    corrective_action = models.TextField(blank=True)
    follow_up = models.TextField(blank=True)
    next_inspection_due = models.DateField(null=True, blank=True)
    status = models.CharField(max_length=10, choices=STATUS_CHOICES, default="closed")
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-inspected_at"]
        constraints = [
            models.CheckConstraint(
                condition=(Q(drone__isnull=False, battery__isnull=True, charger__isnull=True)
                           | Q(drone__isnull=True, battery__isnull=False, charger__isnull=True)
                           | Q(drone__isnull=True, battery__isnull=True, charger__isnull=False)),
                name="inspection_exactly_one_asset",
            )
        ]


class MaintenanceRecord(models.Model):
    STATUS_CHOICES = [("scheduled", "Scheduled"), ("in_progress", "In progress"), ("completed", "Completed")]
    drone = models.ForeignKey(Drone, null=True, blank=True, on_delete=models.PROTECT, related_name="maintenance")
    battery = models.ForeignKey(Battery, null=True, blank=True, on_delete=models.PROTECT, related_name="maintenance")
    charger = models.ForeignKey(Charger, null=True, blank=True, on_delete=models.PROTECT, related_name="maintenance")
    title = models.CharField(max_length=200)
    description = models.TextField(blank=True)
    work_done = models.TextField(blank=True)
    status = models.CharField(max_length=15, choices=STATUS_CHOICES, default="scheduled")
    scheduled_for = models.DateField(null=True, blank=True)
    started_at = models.DateTimeField(null=True, blank=True)
    completed_at = models.DateTimeField(null=True, blank=True)
    performed_by = models.ForeignKey(OFFICER, on_delete=models.PROTECT, related_name="+")
    related_issue = models.ForeignKey(DroneIssue, null=True, blank=True, on_delete=models.SET_NULL, related_name="maintenance")
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created_at"]
        constraints = [
            models.CheckConstraint(
                condition=(Q(drone__isnull=False, battery__isnull=True, charger__isnull=True)
                           | Q(drone__isnull=True, battery__isnull=False, charger__isnull=True)
                           | Q(drone__isnull=True, battery__isnull=True, charger__isnull=False)),
                name="maintenance_exactly_one_asset",
            )
        ]


class ChargingSession(models.Model):
    session_code = models.CharField(max_length=30, unique=True)
    battery = models.ForeignKey(Battery, on_delete=models.PROTECT, related_name="charging_sessions")
    operator = models.ForeignKey(OFFICER, on_delete=models.PROTECT, related_name="charging_sessions")
    charger = models.ForeignKey(Charger, null=True, blank=True, on_delete=models.PROTECT, related_name="charging_sessions")
    start_at = models.DateTimeField(db_index=True)
    end_at = models.DateTimeField(null=True, blank=True)  # null while charging is in progress
    duration_minutes = models.PositiveIntegerField(null=True, blank=True)
    initial_voltage = models.DecimalField(max_digits=6, decimal_places=2, null=True, blank=True)
    final_voltage = models.DecimalField(max_digits=6, decimal_places=2, null=True, blank=True)
    charge_current_a = models.DecimalField(max_digits=6, decimal_places=2, null=True, blank=True)
    charge_voltage_v = models.DecimalField(max_digits=6, decimal_places=2, null=True, blank=True)
    remarks = models.CharField(max_length=500, blank=True)
    # Advanced technical data (optional)
    initial_cell_voltages = models.JSONField(default=list, blank=True)
    final_cell_voltages = models.JSONField(default=list, blank=True)
    temp_before_c = models.DecimalField(max_digits=5, decimal_places=1, null=True, blank=True)
    temp_after_c = models.DecimalField(max_digits=5, decimal_places=1, null=True, blank=True)
    delivered_mah = models.PositiveIntegerField(null=True, blank=True, help_text="Measured by charger")
    delivered_wh = models.DecimalField(max_digits=8, decimal_places=2, null=True, blank=True)
    observations = models.TextField(blank=True)
    abnormalities = models.TextField(blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    revision = models.PositiveIntegerField(default=1)

    class Meta:
        ordering = ["-start_at"]
        indexes = [models.Index(fields=["battery", "-start_at"])]
        constraints = [models.CheckConstraint(condition=Q(end_at__isnull=True) | Q(end_at__gt=models.F("start_at")), name="charge_end_after_start")]


class BatteryHealthMeasurement(models.Model):
    """Measured capacity test. SOH = measured / reference × 100. Never derived from cycle counts."""

    METHOD_CHOICES = [
        ("full_discharge_test", "Controlled full discharge test"),
        ("charger_capacity_test", "Charger capacity test (charge/discharge)"),
        ("bms_reported", "BMS reported full-charge capacity"),
        ("other", "Other documented method"),
    ]
    battery = models.ForeignKey(Battery, on_delete=models.PROTECT, related_name="health_measurements")
    measured_at = models.DateTimeField()
    method = models.CharField(max_length=30, choices=METHOD_CHOICES)
    measured_capacity_mah = models.PositiveIntegerField(validators=[MinValueValidator(1)])
    reference_capacity_mah = models.PositiveIntegerField(validators=[MinValueValidator(1)])
    soh_percent = models.DecimalField(max_digits=5, decimal_places=1)
    internal_resistance_mohm = models.DecimalField(max_digits=7, decimal_places=2, null=True, blank=True)
    measured_by = models.ForeignKey(OFFICER, on_delete=models.PROTECT, related_name="+")
    remarks = models.TextField(blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-measured_at"]


class BatteryCycleReading(models.Model):
    """Cycle count as reported by an external source (e.g. smart-battery BMS)."""

    battery = models.ForeignKey(Battery, on_delete=models.PROTECT, related_name="cycle_readings")
    cycle_count = models.PositiveIntegerField()
    source = models.CharField(max_length=120, help_text="e.g. DJI Assistant BMS readout")
    recorded_at = models.DateTimeField()
    recorded_by = models.ForeignKey(OFFICER, on_delete=models.PROTECT, related_name="+")
    remarks = models.CharField(max_length=300, blank=True)

    class Meta:
        ordering = ["-recorded_at"]


class BatteryHandover(models.Model):
    battery = models.ForeignKey(Battery, on_delete=models.PROTECT, related_name="handovers")
    from_officer = models.ForeignKey(OFFICER, null=True, blank=True, on_delete=models.PROTECT, related_name="+")
    to_officer = models.ForeignKey(OFFICER, null=True, blank=True, on_delete=models.PROTECT, related_name="+")
    at = models.DateTimeField()
    booking = models.ForeignKey("bookings.Booking", null=True, blank=True, on_delete=models.SET_NULL, related_name="battery_handovers")
    recorded_by = models.ForeignKey(OFFICER, on_delete=models.PROTECT, related_name="+")
    remarks = models.CharField(max_length=300, blank=True)

    class Meta:
        ordering = ["-at"]
