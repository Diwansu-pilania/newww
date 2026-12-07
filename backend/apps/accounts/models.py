from django.contrib.auth.base_user import AbstractBaseUser, BaseUserManager
from django.db import models
from django.utils import timezone


class OfficerManager(BaseUserManager):
    def create_officer(self, mobile, full_name, **extra):
        officer = self.model(mobile=mobile, full_name=full_name, **extra)
        officer.set_unusable_password()
        officer.save()
        return officer

    # Django's createsuperuser is intentionally unsupported: there is no elevated account type.
    def create_superuser(self, *args, **kwargs):  # pragma: no cover
        raise NotImplementedError("Drone Fleet Portal has a single Officer account type. Use the initial setup flow.")


class Officer(AbstractBaseUser):
    """The only account type. Every officer has identical application permissions."""

    STATUS_PENDING = "pending"
    STATUS_ACTIVE = "active"
    STATUS_INACTIVE = "inactive"
    STATUS_CHOICES = [(STATUS_PENDING, "Pending mobile verification"), (STATUS_ACTIVE, "Active"), (STATUS_INACTIVE, "Deactivated")]

    officer_id = models.CharField("Officer ID", max_length=30, unique=True)
    full_name = models.CharField(max_length=150)
    designation = models.CharField(max_length=120, blank=True)
    mobile = models.CharField(max_length=20, unique=True)
    department = models.CharField(max_length=150, blank=True)
    status = models.CharField(max_length=12, choices=STATUS_CHOICES, default=STATUS_PENDING, db_index=True)
    mobile_verified_at = models.DateTimeField(null=True, blank=True)
    date_registered = models.DateTimeField(default=timezone.now)
    registered_by = models.ForeignKey("self", null=True, blank=True, on_delete=models.PROTECT, related_name="+")
    notification_prefs = models.JSONField(default=dict, blank=True)

    objects = OfficerManager()

    USERNAME_FIELD = "mobile"
    REQUIRED_FIELDS = ["full_name"]

    class Meta:
        ordering = ["full_name"]

    def __str__(self):
        return f"{self.full_name} ({self.officer_id})"

    @property
    def is_active(self):
        return self.status == self.STATUS_ACTIVE

    # Required by some Django internals; no officer is staff/superuser.
    is_staff = False
    is_superuser = False

    def has_perm(self, perm, obj=None):
        return False

    def has_module_perms(self, app_label):
        return False


class OTPRecord(models.Model):
    PURPOSE_LOGIN = "login"
    officer = models.ForeignKey(Officer, on_delete=models.CASCADE, related_name="otps")
    mobile = models.CharField(max_length=20, db_index=True)
    purpose = models.CharField(max_length=20, default=PURPOSE_LOGIN)
    code_hash = models.CharField(max_length=128)
    created_at = models.DateTimeField(auto_now_add=True, db_index=True)
    expires_at = models.DateTimeField()
    used_at = models.DateTimeField(null=True, blank=True)
    attempts = models.PositiveSmallIntegerField(default=0)
    invalidated = models.BooleanField(default=False)
    ip = models.GenericIPAddressField(null=True, blank=True)
    delivery_backend = models.CharField(max_length=20, blank=True)

    class Meta:
        ordering = ["-created_at"]


class LoginSession(models.Model):
    """Accountability record of officer sign-ins (the session itself lives in django_session)."""

    officer = models.ForeignKey(Officer, on_delete=models.CASCADE, related_name="login_sessions")
    session_key_hash = models.CharField(max_length=64, db_index=True)
    created_at = models.DateTimeField(auto_now_add=True)
    ended_at = models.DateTimeField(null=True, blank=True)
    ip = models.GenericIPAddressField(null=True, blank=True)
    user_agent = models.CharField(max_length=300, blank=True)

    class Meta:
        ordering = ["-created_at"]
