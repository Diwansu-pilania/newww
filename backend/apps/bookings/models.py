"""Booking requests, reviewer assignment, approvals and reservations.

Reservations are the authoritative allocation of a drone/battery to a time window. PostgreSQL
EXCLUDE constraints (GiST on int8range(resource) && tstzrange(period)) guarantee that two active
reservations for the same resource can never overlap, even under concurrent approvals.
"""
from django.conf import settings
from django.contrib.postgres.constraints import ExclusionConstraint
from django.contrib.postgres.fields import DateTimeRangeField, RangeOperators
from django.db import models
from django.db.models import F, Func, Q, Value

from apps.assets.models import Battery, Drone

OFFICER = settings.AUTH_USER_MODEL


class Booking(models.Model):
    S_REQUESTED = "requested"
    S_AWAITING_ASSIGNMENT = "awaiting_assignment"
    S_AWAITING_APPROVAL = "awaiting_approval"
    S_BOOKED = "booked"
    S_REJECTED = "rejected"
    S_CANCELLED = "cancelled"
    S_CHECKED_OUT = "checked_out"
    S_IN_PROGRESS = "in_progress"
    S_RETURNED = "returned"
    S_COMPLETED = "completed"
    STATUS_CHOICES = [
        (S_REQUESTED, "Requested"),
        (S_AWAITING_ASSIGNMENT, "Awaiting reviewer assignment"),
        (S_AWAITING_APPROVAL, "Awaiting approval"),
        (S_BOOKED, "Approved / Booked"),
        (S_REJECTED, "Rejected"),
        (S_CANCELLED, "Cancelled"),
        (S_CHECKED_OUT, "Checked out"),
        (S_IN_PROGRESS, "In progress"),
        (S_RETURNED, "Returned"),
        (S_COMPLETED, "Completed"),
    ]
    PENDING = (S_REQUESTED, S_AWAITING_ASSIGNMENT, S_AWAITING_APPROVAL)
    RESERVED = (S_BOOKED, S_CHECKED_OUT, S_IN_PROGRESS)
    CLOSED = (S_REJECTED, S_CANCELLED, S_RETURNED, S_COMPLETED)

    booking_code = models.CharField(max_length=30, unique=True)
    requester = models.ForeignKey(OFFICER, on_delete=models.PROTECT, related_name="bookings_requested")
    responsible_officer = models.ForeignKey(OFFICER, on_delete=models.PROTECT, related_name="bookings_responsible")
    drone = models.ForeignKey(Drone, on_delete=models.PROTECT, related_name="bookings")
    start_at = models.DateTimeField(db_index=True)
    end_at = models.DateTimeField(db_index=True)
    purpose_category = models.CharField(max_length=60)
    purpose_remarks = models.TextField(blank=True)
    location = models.CharField(max_length=200, blank=True)
    flight_plan_ref = models.CharField(max_length=120, blank=True)
    status = models.CharField(max_length=25, choices=STATUS_CHOICES, default=S_AWAITING_ASSIGNMENT, db_index=True)
    # Snapshot of condition shown to the requester at submission (for traceability).
    condition_snapshot = models.JSONField(default=dict, blank=True)

    reviewer = models.ForeignKey(OFFICER, null=True, blank=True, on_delete=models.PROTECT, related_name="bookings_to_review")
    decided_by = models.ForeignKey(OFFICER, null=True, blank=True, on_delete=models.PROTECT, related_name="+")
    decided_at = models.DateTimeField(null=True, blank=True)
    decision_reason = models.TextField(blank=True)

    checked_out_at = models.DateTimeField(null=True, blank=True)
    checked_out_by = models.ForeignKey(OFFICER, null=True, blank=True, on_delete=models.PROTECT, related_name="+")
    returned_at = models.DateTimeField(null=True, blank=True)
    returned_by = models.ForeignKey(OFFICER, null=True, blank=True, on_delete=models.PROTECT, related_name="+")
    return_condition = models.CharField(max_length=30, blank=True, choices=Drone.CONDITION_CHOICES)
    return_observations = models.TextField(blank=True)
    cancelled_by = models.ForeignKey(OFFICER, null=True, blank=True, on_delete=models.PROTECT, related_name="+")
    cancelled_at = models.DateTimeField(null=True, blank=True)
    cancel_reason = models.TextField(blank=True)

    created_at = models.DateTimeField(auto_now_add=True, db_index=True)
    updated_at = models.DateTimeField(auto_now=True)
    overdue_notified = models.BooleanField(default=False)

    class Meta:
        ordering = ["-start_at"]
        indexes = [models.Index(fields=["status", "start_at"]), models.Index(fields=["drone", "start_at"])]
        constraints = [models.CheckConstraint(condition=Q(end_at__gt=F("start_at")), name="booking_end_after_start")]


class BookingBattery(models.Model):
    booking = models.ForeignKey(Booking, on_delete=models.CASCADE, related_name="booking_batteries")
    battery = models.ForeignKey(Battery, on_delete=models.PROTECT, related_name="booking_links")

    class Meta:
        unique_together = [("booking", "battery")]


class BookingPersonnel(models.Model):
    ROLE_CHOICES = [
        ("responsible", "Responsible officer"),
        ("pilot", "Pilot / operator"),
        ("additional_operator", "Additional operator"),
        ("observer", "Observer"),
        ("technical_support", "Technical support"),
    ]
    booking = models.ForeignKey(Booking, on_delete=models.CASCADE, related_name="personnel")
    officer = models.ForeignKey(OFFICER, on_delete=models.PROTECT, related_name="booking_roles")
    role = models.CharField(max_length=30, choices=ROLE_CHOICES)

    class Meta:
        unique_together = [("booking", "officer")]


class ReviewerAssignment(models.Model):
    """Full history of who assigned which reviewer, including reassignments."""

    booking = models.ForeignKey(Booking, on_delete=models.CASCADE, related_name="assignments")
    reviewer = models.ForeignKey(OFFICER, on_delete=models.PROTECT, related_name="+")
    assigned_by = models.ForeignKey(OFFICER, on_delete=models.PROTECT, related_name="+")
    assigned_at = models.DateTimeField(auto_now_add=True)
    note = models.CharField(max_length=300, blank=True)
    active = models.BooleanField(default=True)

    class Meta:
        ordering = ["-assigned_at"]


class BookingEvent(models.Model):
    """Approval / rejection / status history. Append-only."""

    booking = models.ForeignKey(Booking, on_delete=models.CASCADE, related_name="events")
    actor = models.ForeignKey(OFFICER, on_delete=models.PROTECT, related_name="+")
    action = models.CharField(max_length=40)
    from_status = models.CharField(max_length=25, blank=True)
    to_status = models.CharField(max_length=25, blank=True)
    note = models.TextField(blank=True)
    at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["at", "id"]


def _resource_range(field):
    return Func(F(field), F(field), Value("[]"), function="int8range")


class DroneReservation(models.Model):
    booking = models.ForeignKey(Booking, on_delete=models.CASCADE, related_name="drone_reservations")
    drone = models.ForeignKey(Drone, on_delete=models.PROTECT, related_name="reservations")
    period = DateTimeRangeField()  # booking window widened by handover/return buffers, [start, end)
    created_at = models.DateTimeField(auto_now_add=True)
    released_at = models.DateTimeField(null=True, blank=True)
    release_reason = models.CharField(max_length=40, blank=True)

    class Meta:
        constraints = [
            ExclusionConstraint(
                name="no_overlapping_drone_reservations",
                expressions=[(_resource_range("drone_id"), RangeOperators.OVERLAPS), ("period", RangeOperators.OVERLAPS)],
                condition=Q(released_at__isnull=True),
            )
        ]


class BatteryReservation(models.Model):
    booking = models.ForeignKey(Booking, on_delete=models.CASCADE, related_name="battery_reservations")
    battery = models.ForeignKey(Battery, on_delete=models.PROTECT, related_name="reservations")
    period = DateTimeRangeField()
    created_at = models.DateTimeField(auto_now_add=True)
    released_at = models.DateTimeField(null=True, blank=True)
    release_reason = models.CharField(max_length=40, blank=True)

    class Meta:
        constraints = [
            ExclusionConstraint(
                name="no_overlapping_battery_reservations",
                expressions=[(_resource_range("battery_id"), RangeOperators.OVERLAPS), ("period", RangeOperators.OVERLAPS)],
                condition=Q(released_at__isnull=True),
            )
        ]
