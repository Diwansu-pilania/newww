from django.conf import settings
from django.http import FileResponse, HttpResponse, JsonResponse
from django.urls import include, path, re_path
from django.views.decorators.csrf import ensure_csrf_cookie
from rest_framework.routers import DefaultRouter

from apps.accounts import views as acc
from apps.ai import views as ai
from apps.assets import views as assets
from apps.bookings import views as bk
from apps.core import views as core
from apps.operations import views as ops
from apps.reports import views as rep

router = DefaultRouter(trailing_slash=False)
router.register("drone-categories", assets.DroneCategoryViewSet, basename="drone-category")
router.register("drones", assets.DroneViewSet, basename="drone")
router.register("battery-profiles", assets.BatteryProfileViewSet, basename="battery-profile")
router.register("batteries", assets.BatteryViewSet, basename="battery")
router.register("chargers", assets.ChargerViewSet, basename="charger")
router.register("flights", ops.FlightViewSet, basename="flight")
router.register("issues", ops.DroneIssueViewSet, basename="issue")
router.register("inspections", ops.InspectionViewSet, basename="inspection")
router.register("maintenance", ops.MaintenanceViewSet, basename="maintenance")
router.register("charging", ops.ChargingViewSet, basename="charging")
router.register("health-measurements", ops.HealthViewSet, basename="health")
router.register("cycle-readings", ops.CycleReadingViewSet, basename="cycle-reading")

api = [
    path("health", core.health),
    path("auth/state", acc.auth_state),
    path("auth/setup", acc.initial_setup),
    path("auth/otp/request", acc.otp_request),
    path("auth/otp/verify", acc.otp_verify),
    path("auth/logout", acc.logout_view),
    path("me", acc.me),
    path("officers", acc.officers),
    path("officers/<int:pk>", acc.officer_detail),
    path("officers/<int:pk>/status", acc.officer_set_status),
    path("dashboard", core.dashboard),
    path("notifications", core.notifications),
    path("notifications/mark-read", core.notifications_mark),
    path("events/stream", core.event_stream),
    path("push/key", core.push_key),
    path("push/subscribe", core.push_subscribe),
    path("push/unsubscribe", core.push_unsubscribe),
    path("push/test", core.push_test),
    path("attachments", core.attachments),
    path("attachments/<int:pk>/download", core.attachment_download),
    path("audit", core.audit_log),
    path("settings", core.system_settings),
    path("search", core.search),
    path("bookings", bk.bookings),
    path("bookings/meta", bk.booking_meta),
    path("bookings/calendar", bk.calendar),
    path("bookings/available-drones", bk.available_drones),
    path("bookings/available-batteries", bk.available_batteries),
    path("bookings/<int:pk>", bk.booking_detail),
    path("bookings/<int:pk>/<str:action>", bk.booking_action),
    path("reports/overview", rep.overview),
    path("reports/fleet", rep.fleet),
    path("reports/table/<str:name>", rep.report_table),
    path("reports/export/<str:name>", rep.export),
    path("reports/drones/<int:pk>", rep.drone_analytics),
    path("reports/batteries/<int:pk>", rep.battery_analytics),
    path("ai/status", ai.status),
    path("ai/ask", ai.ask),
    path("", include(router.urls)),
]


@ensure_csrf_cookie
def spa(request, *args, **kwargs):
    """Serve the built React app for any non-API path (client-side routing)."""
    index = settings.FRONTEND_DIST / "index.html"
    if not index.exists():
        return HttpResponse("Frontend not built. Run `npm run build` in frontend/ (or use the Vite dev server on :5173).", status=503, content_type="text/plain")
    resp = FileResponse(open(index, "rb"), content_type="text/html")
    resp["Cache-Control"] = "no-cache"
    return resp


def api_404(request, *args, **kwargs):
    return JsonResponse({"detail": "Not found."}, status=404)


urlpatterns = [
    path("api/", include(api)),
    re_path(r"^api/.*$", api_404),
    re_path(r"^(?!static/).*$", spa),
]
