from __future__ import annotations

from rest_framework.response import Response
from rest_framework.views import APIView

from ..providers.geocoding import PhotonGeocoder
from ..services.corridor import corridor_forecast
from ..services.trip_planner import TripRequest, plan_trip
from . import presenters
from .serializers import CorridorWeatherRequestSerializer, PlaceSearchSerializer, TripPlanRequestSerializer


class HealthView(APIView):
    throttle_classes: list = []

    def get(self, request):
        return Response({"status": "ok"})


class PlaceSearchView(APIView):
    """GET /api/places/?q=denver -> matching places for the origin/destination boxes."""

    def get(self, request):
        serializer = PlaceSearchSerializer(data=request.query_params)
        serializer.is_valid(raise_exception=True)
        places = PhotonGeocoder().search(serializer.validated_data["q"])
        return Response({"results": [presenters.present_place(place) for place in places]})


class TripPlanView(APIView):
    """POST /api/trips/plan/ -> three route options with checkpoint weather, risk and a recommendation."""

    def post(self, request):
        serializer = TripPlanRequestSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data
        plan = plan_trip(
            TripRequest(
                origin=data["origin"],
                destination=data["destination"],
                departure=data["departure"],
                load_lb=data["load_weight_lb"],
                interval_mi=data["sample_interval_mi"],
            )
        )
        return Response(presenters.present_plan(plan))


class CorridorWeatherView(APIView):
    """POST /api/weather/corridor/ -> hourly risk-score grids for the 48 h heatmap."""

    def post(self, request):
        serializer = CorridorWeatherRequestSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data
        forecast = corridor_forecast(data["paths"], data["start"], data["load_weight_lb"])
        return Response(presenters.present_corridor(forecast))
