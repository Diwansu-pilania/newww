import uuid
from pathlib import Path

from django.conf import settings
from django.core.files.storage import FileSystemStorage
from django.db import models


def protected_storage():
    return FileSystemStorage(location=settings.PROTECTED_MEDIA_ROOT, base_url=None)


class AuditLog(models.Model):
    """Append-only record of every important action. Never updated or deleted by the app."""

    at = models.DateTimeField(auto_now_add=True, db_index=True)
    actor = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.PROTECT, related_name="+")
    action = models.CharField(max_length=60, db_index=True)
    entity_type = models.CharField(max_length=60, db_index=True)
    entity_id = models.CharField(max_length=60, db_index=True)
    entity_label = models.CharField(max_length=200, blank=True)
    summary = models.TextField(blank=True)
    changes = models.JSONField(default=dict, blank=True)  # {"field": [before, after]}
    reason = models.TextField(blank=True)
    ip = models.GenericIPAddressField(null=True, blank=True)

    class Meta:
        ordering = ["-at", "-id"]
        indexes = [models.Index(fields=["entity_type", "entity_id", "-at"])]


class Notification(models.Model):
    CATEGORY_CHOICES = [
        ("booking", "Booking"),
        ("review", "Review assignment"),
        ("crew", "Crew assignment"),
        ("handover", "Handover"),
        ("overdue", "Overdue return"),
        ("verification", "Report verification"),
        ("issue", "Equipment issue"),
        ("system", "System"),
    ]
    recipient = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="notifications")
    category = models.CharField(max_length=20, choices=CATEGORY_CHOICES, db_index=True)
    title = models.CharField(max_length=200)
    body = models.TextField(blank=True)
    link = models.CharField(max_length=300, blank=True)
    dedupe_key = models.CharField(max_length=120, blank=True, db_index=True)
    created_at = models.DateTimeField(auto_now_add=True, db_index=True)
    read_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ["-created_at", "-id"]
        indexes = [models.Index(fields=["recipient", "read_at"])]


class PushSubscription(models.Model):
    officer = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="push_subscriptions")
    endpoint = models.TextField(unique=True)
    p256dh = models.CharField(max_length=255)
    auth = models.CharField(max_length=255)
    user_agent = models.CharField(max_length=300, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    last_success_at = models.DateTimeField(null=True, blank=True)
    failure_count = models.PositiveIntegerField(default=0)


def attachment_path(instance, filename):
    ext = Path(filename).suffix.lower()
    return f"{instance.entity_type}/{uuid.uuid4().hex}{ext}"


class Attachment(models.Model):
    ENTITY_TYPES = [
        ("drone", "Drone"),
        ("battery", "Battery"),
        ("battery_profile", "Battery profile"),
        ("charger", "Charger"),
        ("flight", "Flight"),
        ("issue", "Issue"),
        ("inspection", "Inspection"),
        ("maintenance", "Maintenance"),
        ("charging", "Charging session"),
        ("booking", "Booking"),
    ]
    entity_type = models.CharField(max_length=30, choices=ENTITY_TYPES, db_index=True)
    entity_id = models.BigIntegerField(db_index=True)
    file = models.FileField(upload_to=attachment_path, storage=protected_storage, max_length=300)
    original_name = models.CharField(max_length=255)
    content_type = models.CharField(max_length=120, blank=True)
    size = models.PositiveBigIntegerField()
    sha256 = models.CharField(max_length=64)
    description = models.CharField(max_length=255, blank=True)
    uploaded_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="+")
    uploaded_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-uploaded_at"]


class SystemSetting(models.Model):
    key = models.CharField(max_length=80, primary_key=True)
    value = models.JSONField()
    description = models.CharField(max_length=255, blank=True)
    updated_at = models.DateTimeField(auto_now=True)
    updated_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
