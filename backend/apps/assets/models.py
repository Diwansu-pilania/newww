"""Fleet assets. Each model holds the *current* recorded state only.

Historical activity (flights, charging, inspections, bookings) lives in apps.operations and
apps.bookings and is never overwritten. Booking availability (booked / in use) is derived from
reservations and is deliberately separate from the recorded operational `status` below.
"""
from django.conf import settings
from django.core.validators import MinValueValidator
from django.db import models
from django.utils import timezone


class DroneCategory(models.Model):
    name = models.CharField(max_length=60, unique=True)
    description = models.CharField(max_length=255, blank=True)
    active = models.BooleanField(default=True)
    sort_order = models.PositiveSmallIntegerField(default=100)

    class Meta:
        ordering = ["sort_order", "name"]

    def __str__(self):
        return self.name


class Drone(models.Model):
    # Recorded operational status. "Booked" and "In use" are derived from bookings.
    STATUS_CHOICES = [
        ("available", "Available"),
        ("under_maintenance", "Under maintenance"),
        ("under_inspection", "Under inspection"),
        ("restricted", "Restricted"),
        ("retired", "Retired"),
    ]
    CONDITION_CHOICES = [
        ("serviceable", "Serviceable"),
        ("serviceable_with_remarks", "Serviceable with remarks"),
        ("unserviceable", "Unserviceable"),
        ("unknown", "Not yet assessed"),
    ]
    BLOCKING_STATUSES = {"under_maintenance", "under_inspection", "restricted", "retired"}

    drone_id = models.CharField("Drone ID", max_length=30, unique=True)
    name = models.CharField(max_length=120)
    category = models.ForeignKey(DroneCategory, on_delete=models.PROTECT, related_name="drones")
    manufacturer = models.CharField(max_length=120, blank=True)
    model = models.CharField(max_length=120, blank=True)
    serial_number = models.CharField(max_length=120, blank=True)
    registration_date = models.DateField(default=timezone.localdate)
    registered_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="+")
    specifications = models.JSONField(default=dict, blank=True)  # {"Max take-off weight": "6.5 kg", ...}
    initial_condition = models.CharField(max_length=30, choices=CONDITION_CHOICES, default="unknown")
    status = models.CharField(max_length=30, choices=STATUS_CHOICES, default="available", db_index=True)
    status_reason = models.CharField(max_length=255, blank=True)
    status_changed_at = models.DateTimeField(default=timezone.now)
    inspection_interval_days = models.PositiveIntegerField(null=True, blank=True)
    next_inspection_due = models.DateField(null=True, blank=True)
    remarks = models.TextField(blank=True)
    compatible_battery_profiles = models.ManyToManyField("BatteryProfile", through="DroneBatteryCompatibility", related_name="compatible_drones", blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["drone_id"]
        constraints = [
            models.UniqueConstraint(fields=["serial_number"], condition=~models.Q(serial_number=""), name="uniq_drone_serial"),
        ]

    def __str__(self):
        return f"{self.drone_id} – {self.name}"


class BatteryProfile(models.Model):
    """Manufacturer specification for a battery type. Values must come from the manufacturer's datasheet."""

    CHEMISTRY_CHOICES = [
        ("LiPo", "Lithium polymer (LiPo)"),
        ("LiHV", "High-voltage LiPo (LiHV)"),
        ("Li-ion", "Lithium-ion"),
        ("LiFePO4", "Lithium iron phosphate"),
        ("Smart", "Smart battery (BMS managed)"),
        ("Other", "Other"),
    ]
    name = models.CharField(max_length=120, unique=True)
    manufacturer = models.CharField(max_length=120)
    model = models.CharField(max_length=120)
    chemistry = models.CharField(max_length=20, choices=CHEMISTRY_CHOICES)
    cell_configuration = models.CharField(max_length=20, help_text="e.g. 6S1P")
    cells_in_series = models.PositiveSmallIntegerField(validators=[MinValueValidator(1)])
    nominal_voltage = models.DecimalField(max_digits=6, decimal_places=2)
    max_charge_voltage = models.DecimalField(max_digits=6, decimal_places=2)
    min_voltage = models.DecimalField(max_digits=6, decimal_places=2, null=True, blank=True)
    rated_capacity_mah = models.PositiveIntegerField(validators=[MinValueValidator(1)])
    recommended_charge_current_a = models.DecimalField(max_digits=6, decimal_places=2, null=True, blank=True)
    recommended_charge_voltage = models.DecimalField(max_digits=6, decimal_places=2, null=True, blank=True)
    charge_temp_min_c = models.DecimalField(max_digits=5, decimal_places=1, null=True, blank=True)
    charge_temp_max_c = models.DecimalField(max_digits=5, decimal_places=1, null=True, blank=True)
    discharge_temp_min_c = models.DecimalField(max_digits=5, decimal_places=1, null=True, blank=True)
    discharge_temp_max_c = models.DecimalField(max_digits=5, decimal_places=1, null=True, blank=True)
    rated_cycle_life = models.PositiveIntegerField(null=True, blank=True, help_text="Manufacturer rated cycle life reference")
    rated_cycle_life_condition = models.CharField(max_length=200, blank=True, help_text="e.g. to 80% capacity at 1C")
    datasheet_reference = models.CharField(max_length=255, blank=True)
    notes = models.TextField(blank=True)
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="+")
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["name"]

    def __str__(self):
        return self.name


class DroneBatteryCompatibility(models.Model):
    drone = models.ForeignKey(Drone, on_delete=models.CASCADE)
    battery_profile = models.ForeignKey(BatteryProfile, on_delete=models.CASCADE)
    batteries_per_flight = models.PositiveSmallIntegerField(default=1)

    class Meta:
        unique_together = [("drone", "battery_profile")]


class Battery(models.Model):
    STATUS_CHOICES = [
        ("available", "Available"),
        ("charging", "Charging"),
        ("under_inspection", "Under inspection"),
        ("restricted", "Restricted"),
        ("retired", "Retired"),
    ]
    BLOCKING_STATUSES = {"under_inspection", "restricted", "retired"}

    battery_id = models.CharField("Battery ID", max_length=30, unique=True)
    name = models.CharField(max_length=120, blank=True)
    profile = models.ForeignKey(BatteryProfile, on_delete=models.PROTECT, related_name="batteries")
    serial_number = models.CharField(max_length=120, blank=True)
    acquisition_date = models.DateField(null=True, blank=True)
    registration_date = models.DateField(default=timezone.localdate)
    registered_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="+")
    initial_condition = models.CharField(max_length=30, choices=Drone.CONDITION_CHOICES, default="unknown")
    status = models.CharField(max_length=30, choices=STATUS_CHOICES, default="available", db_index=True)
    status_reason = models.CharField(max_length=255, blank=True)
    status_changed_at = models.DateTimeField(default=timezone.now)
    custodian = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="battery_custody")
    next_inspection_due = models.DateField(null=True, blank=True)
    remarks = models.TextField(blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["battery_id"]
        constraints = [
            models.UniqueConstraint(fields=["serial_number"], condition=~models.Q(serial_number=""), name="uniq_battery_serial"),
        ]

    def __str__(self):
        return self.battery_id + (f" – {self.name}" if self.name else "")


class Charger(models.Model):
    STATUS_CHOICES = [("available", "Available"), ("under_maintenance", "Under maintenance"), ("restricted", "Restricted"), ("retired", "Retired")]
    charger_id = models.CharField("Charger ID", max_length=30, unique=True)
    name = models.CharField(max_length=120, blank=True)
    manufacturer = models.CharField(max_length=120, blank=True)
    model = models.CharField(max_length=120, blank=True)
    serial_number = models.CharField(max_length=120, blank=True)
    specifications = models.JSONField(default=dict, blank=True)
    compatible_profiles = models.ManyToManyField(BatteryProfile, related_name="chargers", blank=True)
    status = models.CharField(max_length=30, choices=STATUS_CHOICES, default="available", db_index=True)
    remarks = models.TextField(blank=True)
    registered_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="+")
    registration_date = models.DateField(default=timezone.localdate)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["charger_id"]

    def __str__(self):
        return self.charger_id
