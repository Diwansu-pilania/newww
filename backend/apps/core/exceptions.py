"""Consistent, human-readable API errors: {"detail": "...", "errors": {field: [msg]}}."""
from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import IntegrityError
from rest_framework import status
from rest_framework.exceptions import ValidationError
from rest_framework.response import Response
from rest_framework.views import exception_handler


class Conflict(Exception):
    def __init__(self, detail, conflicts=None):
        super().__init__(detail)
        self.detail = detail
        self.conflicts = conflicts or []


def _first_message(data):
    if isinstance(data, list) and data:
        return _first_message(data[0])
    if isinstance(data, dict) and data:
        k, v = next(iter(data.items()))
        msg = _first_message(v)
        return msg if k in ("non_field_errors", "detail") else f"{k.replace('_', ' ').capitalize()}: {msg}"
    return str(data)


def api_exception_handler(exc, context):
    if isinstance(exc, Conflict):
        return Response({"detail": exc.detail, "conflicts": exc.conflicts}, status=status.HTTP_409_CONFLICT)
    if isinstance(exc, DjangoValidationError):
        exc = ValidationError(exc.message_dict if hasattr(exc, "message_dict") else exc.messages)
    if isinstance(exc, IntegrityError):
        return Response({"detail": "This change conflicts with an existing record (duplicate ID or overlapping reservation)."}, status=409)
    response = exception_handler(exc, context)
    if response is not None and response.status_code == 404:
        response.data = {"detail": "This record does not exist or the link is incorrect."}
    if response is not None and isinstance(exc, ValidationError):
        data = response.data
        response.data = {"detail": _first_message(data), "errors": data}
    return response
