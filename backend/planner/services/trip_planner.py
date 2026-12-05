"""Plans a trip: route options -> checkpoints -> weather at ETA -> risk -> recommendation."""
from __future__ import annotations

import logging
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import datetime, timedelta

from django.conf import settings

from ..domain import recommendation, risk, sampling
from ..domain.labels import route_labels
from ..domain.geo import LatLon
from ..domain.models import AssessedCheckpoint, RouteOption, RoutePath
from ..domain.recommendation import Recommendation
from ..providers.routing import OsrmProvider, RoutingProvider
from ..providers.weather import OpenMeteoProvider
from .route_options import find_route_options

logger = logging.getLogger(__name__)

SAMPLE_INTERVALS_MI = (10, 25, 50)
# Each checkpoint is one forecast lookup. Beyond this many per plan the
# sampling interval is widened so a very long trip stays quick and stays
# inside the free forecast API's rate limit.
MAX_CHECKPOINTS = 400
# The load weight is cargo; the routing engine wants the weight on the road.
TRACTOR_TRAILER_TARE_LB = 35_000
LB_PER_METRIC_TON = 2204.62


@dataclass(frozen=True)
class TripRequest:
    origin: LatLon
    destination: LatLon
    departure: datetime
    load_lb: float
    interval_mi: int


@dataclass(frozen=True)
class TripPlan:
    request: TripRequest
    interval_mi: int
    routes: list[RouteOption]
    recommendation: Recommendation
    routing_provider: str
    wind_basis: str
    warnings: list[str]


def plan_trip(
    request: TripRequest,
    *,
    routing: Sequence[RoutingProvider] | None = None,
    weather: OpenMeteoProvider | None = None,
) -> TripPlan:
    weather = weather or OpenMeteoProvider()
    wind_basis = settings.WIND_RISK_BASIS
    warnings: list[str] = []

    gross_tons = (request.load_lb + TRACTOR_TRAILER_TARE_LB) / LB_PER_METRIC_TON
    paths = find_route_options(request.origin, request.destination, gross_tons, routing)
    if len(paths) < 3:
        warnings.append(f"Only {len(paths)} distinct route{'s' if len(paths) > 1 else ''} could be found for this trip.")
    if paths[0].provider == OsrmProvider.name:
        warnings.append(
            "Truck routing was not available for this trip (it is limited to about 930 miles), so the routes "
            "and travel times come from a general driving profile and ignore truck restrictions."
        )

    interval = _effective_interval(paths, request.interval_mi)
    if interval != request.interval_mi:
        warnings.append(
            f"Weather is sampled every {interval} mi instead of {request.interval_mi} mi "
            "to keep a trip of this length responsive."
        )

    checkpoints = [sampling.sample_checkpoints(path, interval, request.departure) for path in paths]
    last_eta = max(route[-1].eta for route in checkpoints)
    positions = [checkpoint.position for route in checkpoints for checkpoint in route]
    forecasts = iter(weather.forecasts(positions, request.departure, last_eta + timedelta(hours=1)))

    routes: list[RouteOption] = []
    for letter, label, path, route_checkpoints in zip("ABC", route_labels(paths), paths, checkpoints):
        assessed = []
        for checkpoint in route_checkpoints:
            forecast = next(forecasts)
            sample = forecast.at(checkpoint.eta) if forecast else None
            assessed.append(
                AssessedCheckpoint(
                    checkpoint=checkpoint,
                    weather=sample,
                    risk=risk.assess(sample, request.load_lb, wind_basis) if sample else None,
                )
            )
        routes.append(
            RouteOption(id=letter, label=label, path=path, checkpoints=assessed, summary=sampling.summarize(assessed))
        )

    unknown = sum(1 for route in routes for item in route.checkpoints if item.risk is None)
    if unknown:
        warnings.append(
            f"No forecast is available yet for {unknown} checkpoint{'s' if unknown > 1 else ''} "
            "(beyond the forecast horizon); they are left out of the risk totals."
        )

    return TripPlan(
        request=request,
        interval_mi=interval,
        routes=routes,
        recommendation=recommendation.recommend(routes),
        routing_provider=paths[0].provider,
        wind_basis=wind_basis,
        warnings=warnings,
    )


def _effective_interval(paths: Sequence[RoutePath], requested: int) -> int:
    """The requested interval, or the next wider one that fits the checkpoint budget."""
    for interval in SAMPLE_INTERVALS_MI:
        if interval < requested:
            continue
        total = sum(sampling.checkpoint_count(path.distance_mi, interval) for path in paths)
        if total <= MAX_CHECKPOINTS:
            return interval
    return SAMPLE_INTERVALS_MI[-1]
