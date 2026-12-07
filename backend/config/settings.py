"""Django settings for Drone Fleet Portal.

All deployment-specific values come from environment variables (see ../.env.example).
"""
import os
from pathlib import Path

from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent.parent
PROJECT_DIR = BASE_DIR.parent
load_dotenv(PROJECT_DIR / ".env")


def env(name, default=None):
    return os.environ.get(name, default)


def env_bool(name, default=False):
    v = os.environ.get(name)
    if v is None:
        return default
    return v.strip().lower() in ("1", "true", "yes", "on")


def env_int(name, default):
    try:
        return int(os.environ.get(name, default))
    except (TypeError, ValueError):
        return default


DEBUG = env_bool("DJANGO_DEBUG", False)
SECRET_KEY = env("DJANGO_SECRET_KEY")
if not SECRET_KEY:
    if DEBUG:
        SECRET_KEY = "dev-insecure-key-change-me"
    else:
        raise RuntimeError("DJANGO_SECRET_KEY must be set when DJANGO_DEBUG is false")

ALLOWED_HOSTS = [h.strip() for h in env("DJANGO_ALLOWED_HOSTS", "localhost,127.0.0.1,drone-portal.local").split(",") if h.strip()]
CSRF_TRUSTED_ORIGINS = [o.strip() for o in env("DJANGO_CSRF_TRUSTED_ORIGINS", "").split(",") if o.strip()]
# Render sets this to the service's public hostname (e.g. myapp.onrender.com).
_render_host = env("RENDER_EXTERNAL_HOSTNAME")
if _render_host:
    if _render_host not in ALLOWED_HOSTS:
        ALLOWED_HOSTS.append(_render_host)
    if f"https://{_render_host}" not in CSRF_TRUSTED_ORIGINS:
        CSRF_TRUSTED_ORIGINS.append(f"https://{_render_host}")

INSTALLED_APPS = [
    "django.contrib.contenttypes",
    "django.contrib.auth",
    "django.contrib.sessions",
    "django.contrib.staticfiles",
    "django.contrib.postgres",
    "rest_framework",
    "apps.accounts",
    "apps.core",
    "apps.assets",
    "apps.operations",
    "apps.bookings",
    "apps.reports",
    "apps.ai",
]

MIDDLEWARE = [
    "django.middleware.security.SecurityMiddleware",
    "whitenoise.middleware.WhiteNoiseMiddleware",
    "django.contrib.sessions.middleware.SessionMiddleware",
    "django.middleware.common.CommonMiddleware",
    "django.middleware.csrf.CsrfViewMiddleware",
    "django.contrib.auth.middleware.AuthenticationMiddleware",
    "django.middleware.clickjacking.XFrameOptionsMiddleware",
]

ROOT_URLCONF = "config.urls"
FRONTEND_DIST = Path(env("FRONTEND_DIST", str(PROJECT_DIR / "frontend" / "dist")))

TEMPLATES = [
    {
        "BACKEND": "django.template.backends.django.DjangoTemplates",
        "DIRS": [],
        "APP_DIRS": True,
        "OPTIONS": {"context_processors": ["django.template.context_processors.request"]},
    }
]

WSGI_APPLICATION = "config.wsgi.application"
ASGI_APPLICATION = "config.asgi.application"

DATABASES = {
    "default": {
        "ENGINE": "django.db.backends.postgresql",
        "NAME": env("POSTGRES_DB", "droneportal"),
        "USER": env("POSTGRES_USER", "droneportal"),
        "PASSWORD": env("POSTGRES_PASSWORD", "droneportal"),
        "HOST": env("POSTGRES_HOST", "localhost"),
        "PORT": env("POSTGRES_PORT", "5432"),
        "CONN_MAX_AGE": env_int("POSTGRES_CONN_MAX_AGE", 0),
        "OPTIONS": {"options": "-c timezone=UTC"},
    }
}
# A single DATABASE_URL (as given by Render, Railway, Heroku...) overrides the POSTGRES_* values.
if env("DATABASE_URL"):
    from urllib.parse import parse_qsl, unquote, urlparse

    _db = urlparse(env("DATABASE_URL"))
    DATABASES["default"].update({
        "NAME": unquote(_db.path.lstrip("/")),
        "USER": unquote(_db.username or ""),
        "PASSWORD": unquote(_db.password or ""),
        "HOST": _db.hostname or "",
        "PORT": str(_db.port or 5432),
    })
    DATABASES["default"]["OPTIONS"].update(dict(parse_qsl(_db.query)))  # e.g. sslmode=require

# Rate-limit counters must be shared across worker processes, so use the database.
CACHES = {
    "default": {
        "BACKEND": "django.core.cache.backends.db.DatabaseCache",
        "LOCATION": "app_cache",
    }
}

AUTH_USER_MODEL = "accounts.Officer"
AUTHENTICATION_BACKENDS = ["django.contrib.auth.backends.ModelBackend"]
AUTH_PASSWORD_VALIDATORS = []  # Passwords are not used: login is mobile + OTP only.

LANGUAGE_CODE = "en-in"
TIME_ZONE = env("APP_TIMEZONE", "Asia/Kolkata")
USE_I18N = False
USE_TZ = True

STATIC_URL = "/static/"
STATIC_ROOT = BASE_DIR / "staticfiles"
STATICFILES_DIRS = [p for p in [FRONTEND_DIST] if p.exists()]
WHITENOISE_ROOT = FRONTEND_DIST if FRONTEND_DIST.exists() else None
WHITENOISE_INDEX_FILE = False

# Uploaded files are stored outside any public web root and only served through
# an authenticated view (apps.core.views.attachment_download).
PROTECTED_MEDIA_ROOT = Path(env("PROTECTED_MEDIA_ROOT", str(PROJECT_DIR / "data" / "uploads")))
UPLOAD_MAX_BYTES = env_int("UPLOAD_MAX_BYTES", 15 * 1024 * 1024)
UPLOAD_ALLOWED_EXTENSIONS = {".pdf", ".png", ".jpg", ".jpeg", ".webp", ".txt", ".csv", ".xlsx", ".docx", ".log", ".bin", ".json"}
DATA_UPLOAD_MAX_MEMORY_SIZE = UPLOAD_MAX_BYTES + 1024 * 1024

DEFAULT_AUTO_FIELD = "django.db.models.BigAutoField"

# ---- Sessions & cookies ----
SESSION_ENGINE = "django.contrib.sessions.backends.db"
SESSION_COOKIE_AGE = env_int("SESSION_HOURS", 12) * 3600
SESSION_EXPIRE_AT_BROWSER_CLOSE = False
SESSION_SAVE_EVERY_REQUEST = True  # sliding expiry
SESSION_COOKIE_HTTPONLY = True
SESSION_COOKIE_SAMESITE = "Lax"
CSRF_COOKIE_SAMESITE = "Lax"
CSRF_COOKIE_HTTPONLY = False  # the SPA reads it to send X-CSRFToken
SECURE_HTTPS = env_bool("SECURE_HTTPS", False)
SESSION_COOKIE_SECURE = SECURE_HTTPS
CSRF_COOKIE_SECURE = SECURE_HTTPS
if SECURE_HTTPS:
    SECURE_PROXY_SSL_HEADER = ("HTTP_X_FORWARDED_PROTO", "https")
    SECURE_HSTS_SECONDS = 31536000
SECURE_CONTENT_TYPE_NOSNIFF = True
X_FRAME_OPTIONS = "DENY"
SECURE_REFERRER_POLICY = "same-origin"

REST_FRAMEWORK = {
    "DEFAULT_AUTHENTICATION_CLASSES": ["rest_framework.authentication.SessionAuthentication"],
    "DEFAULT_PERMISSION_CLASSES": ["apps.accounts.permissions.IsActiveOfficer"],
    "DEFAULT_RENDERER_CLASSES": ["rest_framework.renderers.JSONRenderer"],
    "DEFAULT_PARSER_CLASSES": [
        "rest_framework.parsers.JSONParser",
        "rest_framework.parsers.MultiPartParser",
        "rest_framework.parsers.FormParser",
    ],
    "DEFAULT_PAGINATION_CLASS": "apps.core.pagination.StandardPagination",
    "PAGE_SIZE": 50,
    "DEFAULT_THROTTLE_RATES": {
        "otp_request": env("RATE_OTP_REQUEST", "5/min"),
        "otp_verify": env("RATE_OTP_VERIFY", "20/min"),
        "user": env("RATE_USER", "600/min"),
    },
    "DEFAULT_THROTTLE_CLASSES": ["rest_framework.throttling.UserRateThrottle"],
    "EXCEPTION_HANDLER": "apps.core.exceptions.api_exception_handler",
    "DATETIME_FORMAT": "iso-8601",
    "URL_FORMAT_OVERRIDE": None,
}

# ---- OTP ----
OTP_TTL_SECONDS = env_int("OTP_TTL_SECONDS", 300)
OTP_RESEND_COOLDOWN_SECONDS = env_int("OTP_RESEND_COOLDOWN_SECONDS", 45)
OTP_MAX_ATTEMPTS = env_int("OTP_MAX_ATTEMPTS", 5)
OTP_MAX_PER_HOUR = env_int("OTP_MAX_PER_HOUR", 6)
# "console" (development only), "http" (generic HTTP SMS gateway) or "disabled"
SMS_BACKEND = env("SMS_BACKEND", "console")
# DEMO_MODE=true: for a hosted demo/test deployment with no SMS gateway. Login codes are shown
# on screen, so ANYONE can sign in as any registered officer. Never enable it with real data.
DEMO_MODE = env_bool("DEMO_MODE", False)
# Only effective when DJANGO_DEBUG=true AND SMS_BACKEND=console (or DEMO_MODE). Never in production.
OTP_DEV_MODE = SMS_BACKEND == "console" and ((env_bool("OTP_DEV_MODE", False) and DEBUG) or DEMO_MODE)
SMS_HTTP_URL = env("SMS_HTTP_URL", "")
SMS_HTTP_METHOD = env("SMS_HTTP_METHOD", "POST")
SMS_HTTP_AUTH_HEADER = env("SMS_HTTP_AUTH_HEADER", "")
SMS_HTTP_BODY_TEMPLATE = env("SMS_HTTP_BODY_TEMPLATE", '{"to": "{mobile}", "message": "{message}", "sender": "{sender}"}')
SMS_SENDER_ID = env("SMS_SENDER_ID", "DRNFLT")
SMS_MESSAGE_TEMPLATE = env("SMS_MESSAGE_TEMPLATE", "{otp} is your Drone Fleet Portal login code. Valid for 5 minutes. Do not share it.")
DEFAULT_COUNTRY_CODE = env("DEFAULT_COUNTRY_CODE", "+91")

# ---- Booking ----
BOOKING_HANDOVER_BUFFER_MIN = env_int("BOOKING_HANDOVER_BUFFER_MIN", 15)
BOOKING_RETURN_BUFFER_MIN = env_int("BOOKING_RETURN_BUFFER_MIN", 15)
BOOKING_ALLOW_SELF_APPROVAL = env_bool("BOOKING_ALLOW_SELF_APPROVAL", False)

# ---- Web Push ----
VAPID_PUBLIC_KEY = env("VAPID_PUBLIC_KEY", "")
VAPID_PRIVATE_KEY = env("VAPID_PRIVATE_KEY", "")
VAPID_SUBJECT = env("VAPID_SUBJECT", "mailto:fleet-admin@drone-portal.local")

# ---- Local AI (Ollama) ----
AI_ENABLED = env_bool("AI_ENABLED", False)
OLLAMA_URL = env("OLLAMA_URL", "http://localhost:11434")
OLLAMA_MODEL = env("OLLAMA_MODEL", "granite3.3:2b")
OLLAMA_TIMEOUT = env_int("OLLAMA_TIMEOUT", 120)

LOGGING = {
    "version": 1,
    "disable_existing_loggers": False,
    "handlers": {"console": {"class": "logging.StreamHandler"}},
    "root": {"handlers": ["console"], "level": env("LOG_LEVEL", "INFO")},
    "loggers": {"django.db.backends": {"level": "WARNING"}},
}
