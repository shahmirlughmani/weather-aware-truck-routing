"""Request validation. Responses are built in `presenters.py`."""
from __future__ import annotations

from datetime import timedelta

from django.utils import timezone
from rest_framework import serializers

from ..domain.geo import haversine_miles
from ..services.trip_planner import SAMPLE_INTERVALS_MI

MAX_LOAD_LB = 150_000
# The forecast runs 16 days; 10 leaves room for a multi-day drive plus the 48 h heatmap.
MAX_DEPARTURE_DAYS_AHEAD = 10
DEPARTURE_GRACE = timedelta(hours=1)
MIN_TRIP_MILES = 1.0
MAX_PATH_POINTS = 600
MAX_PATHS = 3


class PlaceSerializer(serializers.Serializer):
    lat = serializers.FloatField(min_value=-90, max_value=90)
    lon = serializers.FloatField(min_value=-180, max_value=180)

    def to_internal_value(self, data):
        value = super().to_internal_value(data)
        return (value["lat"], value["lon"])


def _validate_departure(value):
    now = timezone.now()
    if value < now - DEPARTURE_GRACE:
        raise serializers.ValidationError("Departure time is in the past.")
    if value > now + timedelta(days=MAX_DEPARTURE_DAYS_AHEAD):
        raise serializers.ValidationError(
            f"Departure must be within the next {MAX_DEPARTURE_DAYS_AHEAD} days (the forecast does not reach further)."
        )
    return value


class TripPlanRequestSerializer(serializers.Serializer):
    origin = PlaceSerializer()
    destination = PlaceSerializer()
    departure = serializers.DateTimeField(validators=[_validate_departure])
    load_weight_lb = serializers.FloatField(min_value=0, max_value=MAX_LOAD_LB)
    sample_interval_mi = serializers.ChoiceField(choices=SAMPLE_INTERVALS_MI, default=25)

    def validate(self, attrs):
        if haversine_miles(attrs["origin"], attrs["destination"]) < MIN_TRIP_MILES:
            raise serializers.ValidationError("Origin and destination are the same place.")
        return attrs


class CorridorWeatherRequestSerializer(serializers.Serializer):
    """`paths` are the routes as sparse [lat, lon] lists; checkpoint positions are enough."""

    paths = serializers.ListField(
        child=serializers.ListField(
            child=serializers.ListField(child=serializers.FloatField(), min_length=2, max_length=2),
            min_length=2,
            max_length=MAX_PATH_POINTS,
        ),
        min_length=1,
        max_length=MAX_PATHS,
    )
    start = serializers.DateTimeField(validators=[_validate_departure])
    load_weight_lb = serializers.FloatField(min_value=0, max_value=MAX_LOAD_LB)

    def validate_paths(self, paths):
        for path in paths:
            for lat, lon in path:
                if not (-90 <= lat <= 90 and -180 <= lon <= 180):
                    raise serializers.ValidationError("Coordinates must be [lat, lon] in degrees.")
        return [[(lat, lon) for lat, lon in path] for path in paths]


class PlaceSearchSerializer(serializers.Serializer):
    q = serializers.CharField(min_length=2, max_length=120, trim_whitespace=True)
