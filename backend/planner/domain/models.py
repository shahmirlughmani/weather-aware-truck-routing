"""Value objects shared across the planner."""
from __future__ import annotations

from bisect import bisect_right
from dataclasses import dataclass
from datetime import datetime
from enum import IntEnum

from .geo import LatLon, lerp, lerp_point


class RiskLevel(IntEnum):
    """Ordered so that `max()` picks the worst condition."""

    LOW = 0
    MODERATE = 1
    HIGH = 2
    SEVERE = 3
    NO_TRAVEL = 4

    @property
    def key(self) -> str:
        return self.name.lower()

    @property
    def label(self) -> str:
        return self.name.replace("_", " ").title()


@dataclass(frozen=True)
class WeatherSample:
    """Forecast conditions at one place and time, in the units the risk rules use."""

    wind_mph: float
    gust_mph: float
    rain_in_hr: float
    snow_in_hr: float
    temp_f: float | None = None
    weather_code: int | None = None


@dataclass(frozen=True)
class RoutePath:
    """One drivable route. `miles` and `seconds` are cumulative per vertex of `coords`."""

    coords: list[LatLon]
    miles: list[float]
    seconds: list[float]
    roads: tuple[str, ...]  # main roads used, most miles first (may be empty)
    provider: str

    @property
    def distance_mi(self) -> float:
        return self.miles[-1]

    @property
    def duration_s(self) -> float:
        return self.seconds[-1]

    def locate(self, mile: float) -> tuple[LatLon, float]:
        """Position and elapsed driving time at a mileage along the route."""
        mile = min(max(mile, 0.0), self.distance_mi)
        i = min(bisect_right(self.miles, mile), len(self.miles) - 1)
        start, end = self.miles[i - 1], self.miles[i]
        t = 0.0 if end <= start else (mile - start) / (end - start)
        return lerp_point(self.coords[i - 1], self.coords[i], t), lerp(self.seconds[i - 1], self.seconds[i], t)


@dataclass(frozen=True)
class Checkpoint:
    """A weather sampling point. `span` is the stretch of road its reading stands for."""

    index: int
    mile: float
    position: LatLon
    elapsed_s: float
    eta: datetime
    span: tuple[float, float]

    @property
    def span_miles(self) -> float:
        return self.span[1] - self.span[0]


@dataclass(frozen=True)
class RiskAssessment:
    level: RiskLevel
    wind: RiskLevel
    rain: RiskLevel
    snow: RiskLevel
    load_rule_applied: bool
    reason: str


@dataclass(frozen=True)
class AssessedCheckpoint:
    checkpoint: Checkpoint
    weather: WeatherSample | None
    risk: RiskAssessment | None


@dataclass(frozen=True)
class RouteSummary:
    """Risk exposure of a route, measured in miles."""

    miles_by_level: dict[RiskLevel, float]
    unknown_miles: float
    average_risk: float
    max_level: RiskLevel | None

    @property
    def no_travel_miles(self) -> float:
        return self.miles_by_level[RiskLevel.NO_TRAVEL]

    @property
    def severe_miles(self) -> float:
        return self.miles_by_level[RiskLevel.SEVERE]

    @property
    def high_miles(self) -> float:
        return self.miles_by_level[RiskLevel.HIGH]


@dataclass(frozen=True)
class RouteOption:
    id: str
    label: str
    path: RoutePath
    checkpoints: list[AssessedCheckpoint]
    summary: RouteSummary

    @property
    def duration_s(self) -> float:
        return self.path.duration_s
