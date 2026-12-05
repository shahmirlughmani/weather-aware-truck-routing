"""Maps failures to one JSON error shape: `{"code": ..., "detail": ...}`."""
from __future__ import annotations

import logging

from rest_framework import status
from rest_framework.exceptions import ValidationError
from rest_framework.response import Response
from rest_framework.views import exception_handler as drf_exception_handler

from ..providers.geocoding import GeocodingUnavailable
from ..providers.routing import NoRouteFound, RouteTooLong, RoutingUnavailable
from ..providers.weather import WeatherUnavailable

logger = logging.getLogger(__name__)

_DOMAIN_ERRORS = {
    NoRouteFound: (
        status.HTTP_422_UNPROCESSABLE_ENTITY,
        "no_route",
        "No drivable route was found between these places.",
    ),
    RouteTooLong: (
        status.HTTP_422_UNPROCESSABLE_ENTITY,
        "route_too_long",
        "This trip is too long for the routing service.",
    ),
    RoutingUnavailable: (
        status.HTTP_502_BAD_GATEWAY,
        "routing_unavailable",
        "The routing service is not responding. Please try again.",
    ),
    WeatherUnavailable: (
        status.HTTP_502_BAD_GATEWAY,
        "weather_unavailable",
        "The weather service is not responding. Please try again.",
    ),
    GeocodingUnavailable: (
        status.HTTP_502_BAD_GATEWAY,
        "geocoding_unavailable",
        "Place search is not responding. Please try again.",
    ),
}


def exception_handler(exc, context):
    for error_type, (http_status, code, detail) in _DOMAIN_ERRORS.items():
        if isinstance(exc, error_type):
            logger.warning("%s: %s", code, exc)
            return Response({"code": code, "detail": detail}, status=http_status)

    response = drf_exception_handler(exc, context)
    if response is None:
        return None
    if isinstance(exc, ValidationError):
        response.data = {"code": "invalid_request", "detail": _first_message(response.data), "fields": response.data}
    else:
        response.data = {"code": getattr(exc, "default_code", "error"), "detail": str(getattr(exc, "detail", exc))}
    return response


def _first_message(errors) -> str:
    """The first human-readable message in DRF's nested error structure."""
    if isinstance(errors, dict):
        for field, value in errors.items():
            message = _first_message(value)
            if message:
                return message if field == "non_field_errors" else f"{field}: {message}"
        return ""
    if isinstance(errors, (list, tuple)):
        return next((m for m in map(_first_message, errors) if m), "")
    return str(errors)
