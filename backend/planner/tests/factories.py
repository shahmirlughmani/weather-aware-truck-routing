"""Builders for test data. No network, no randomness."""
from __future__ import annotations

import math
from datetime import UTC, datetime, timedelta

from planner.domain import sampling
from planner.domain.geo import LatLon, cumulative_miles
from planner.domain.models import (
    AssessedCheckpoint,
    Checkpoint,
    RiskAssessment,
    RiskLevel,
    RouteOption,
    RoutePath,
    WeatherSample,
)
from planner.providers.weather import HourlyForecast, floor_hour

DEPARTURE = datetime(2030, 1, 15, 12, 0, tzinfo=UTC)
CALM = WeatherSample(wind_mph=5, gust_mph=8, rain_in_hr=0, snow_in_hr=0, temp_f=40, weather_code=1)


def straight_path(
    miles: float = 100.0,
    mph: float = 50.0,
    start: LatLon = (40.0, -100.0),
    lat_offset: float = 0.0,
    roads: tuple[str, ...] = (),
    provider: str = "fake",
) -> RoutePath:
    """A route due east from `start`, with a vertex about every mile.

    `lat_offset` bows the middle of the route north (+) or south (-) so two
    paths between the same endpoints can run through different country.
    """
    miles_per_degree_lon = 69.0 * math.cos(math.radians(start[0]))
    steps = max(2, round(miles))
    coords = []
    for i in range(steps + 1):
        t = i / steps
        bow = lat_offset * math.sin(math.pi * t)
        coords.append((round(start[0] + bow, 5), round(start[1] + t * miles / miles_per_degree_lon, 5)))
    cumulative = cumulative_miles(coords)
    return RoutePath(
        coords=coords,
        miles=cumulative,
        seconds=[m / mph * 3600 for m in cumulative],
        roads=roads,
        provider=provider,
    )


def assessment(level: RiskLevel) -> RiskAssessment:
    return RiskAssessment(level=level, wind=level, rain=RiskLevel.LOW, snow=RiskLevel.LOW, load_rule_applied=False, reason="")


def route_option(route_id: str, levels_by_miles: list[tuple[RiskLevel | None, float]], hours: float) -> RouteOption:
    """A route whose risk profile is given directly as (level, miles) stretches."""
    checkpoints = []
    mile = 0.0
    for index, (level, miles) in enumerate(levels_by_miles):
        checkpoint = Checkpoint(
            index=index,
            mile=mile + miles / 2,
            position=(40.0, -100.0),
            elapsed_s=0.0,
            eta=DEPARTURE,
            span=(mile, mile + miles),
        )
        checkpoints.append(
            AssessedCheckpoint(
                checkpoint=checkpoint,
                weather=CALM if level is not None else None,
                risk=assessment(level) if level is not None else None,
            )
        )
        mile += miles
    path = RoutePath(
        coords=[(40.0, -100.0), (40.0, -99.0)],
        miles=[0.0, mile],
        seconds=[0.0, hours * 3600],
        roads=(),
        provider="fake",
    )
    return RouteOption(id=route_id, label=f"Route {route_id}", path=path, checkpoints=checkpoints, summary=sampling.summarize(checkpoints))


def hourly_forecast(hours: int = 72, start: datetime = DEPARTURE, **overrides) -> HourlyForecast:
    """A flat calm forecast; pass e.g. `gust_mph=[...]` to shape one variable."""
    series = {
        "wind_mph": [5.0] * hours,
        "gust_mph": [8.0] * hours,
        "rain_in": [0.0] * hours,
        "snow_in": [0.0] * hours,
        "temp_f": [40.0] * hours,
        "weather_code": [1] * hours,
    }
    series.update(overrides)
    return HourlyForecast(start=start, **series)


class FakeWeather:
    """Stands in for OpenMeteoProvider. `forecast_for(lat, lon, start)` decides each location's weather."""

    def __init__(self, forecast_for=None):
        self.forecast_for = forecast_for or (lambda lat, lon, start: hourly_forecast(start=start))
        self.calls: list[tuple[list[LatLon], datetime, datetime]] = []

    def forecasts(self, points, start, end):
        self.calls.append((list(points), start, end))
        start = floor_hour(start)
        return [self.forecast_for(lat, lon, start) for lat, lon in points]


class FakeRouting:
    """Stands in for a routing engine: fixed native routes, scripted detours."""

    name = "fake"

    def __init__(self, native, detours=None, error=None):
        self.native = native
        self.detours = list(detours or [])
        self.error = error
        self.via_requests: list[LatLon] = []

    def routes(self, origin, destination, *, via=None, alternates=0, gross_weight_tons=None):
        if self.error:
            raise self.error
        if via is None:
            return list(self.native)
        self.via_requests.append(via)
        return [self.detours.pop(0)] if self.detours else []


def hours_after_departure(hours: float) -> datetime:
    return DEPARTURE + timedelta(hours=hours)
