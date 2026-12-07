from rest_framework.permissions import BasePermission


class IsActiveOfficer(BasePermission):
    """Every active officer gets the same permissions. There are no roles."""

    message = "Please sign in with your registered mobile number."

    def has_permission(self, request, view):
        u = request.user
        return bool(u and u.is_authenticated and u.is_active)
