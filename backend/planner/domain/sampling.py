"""Placing weather checkpoints along a route and totalling the risk they report."""
from __future__ import annotations

from datetime import datetime, timedelta

from .models import AssessedCheckpoint, Checkpoint, RiskLevel, RoutePath, RouteSummary

# A regular checkpoint this close to the destination (as a share of the
# interval) is dropped in favour of the destination itself.
_MERGE_WITH_DESTINATION = 0.2


def checkpoint_miles(distance_mi: float, interval_mi: float) -> list[float]:
    """Mileages to sample: the origin, every `interval_mi`, and the destination."""
    if interval_mi <= 0:
        raise ValueError("interval_mi must be positive")
    marks = [0.0]
    mile = interval_mi
    while mile < distance_mi - interval_mi * _MERGE_WITH_DESTINATION:
        marks.append(mile)
        mile += interval_mi
    if distance_mi > 0:
        marks.append(distance_mi)
    return marks


def checkpoint_count(distance_mi: float, interval_mi: float) -> int:
    return len(checkpoint_miles(distance_mi, interval_mi))


def sample_checkpoints(path: RoutePath, interval_mi: float, departure: datetime) -> list[Checkpoint]:
    """Checkpoints along `path`, each stamped with the truck's ETA at that point.

    Every checkpoint also owns the stretch of road closest to it (halfway to
    its neighbours), so the spans tile the route exactly and risk can be
    reported in miles.
    """
    marks = checkpoint_miles(path.distance_mi, interval_mi)
    boundaries = [0.0, *((a + b) / 2 for a, b in zip(marks, marks[1:])), path.distance_mi]
    checkpoints = []
    for index, mile in enumerate(marks):
        position, elapsed_s = path.locate(mile)
        checkpoints.append(
            Checkpoint(
                index=index,
                mile=mile,
                position=position,
                elapsed_s=elapsed_s,
                eta=departure + timedelta(seconds=elapsed_s),
                span=(boundaries[index], boundaries[index + 1]),
            )
        )
    return checkpoints


def summarize(checkpoints: list[AssessedCheckpoint]) -> RouteSummary:
    """Miles at each risk level and the distance-weighted average level (0 = Low, 4 = No Travel)."""
    miles_by_level = {level: 0.0 for level in RiskLevel}
    unknown_miles = 0.0
    weighted = 0.0
    max_level: RiskLevel | None = None
    for item in checkpoints:
        miles = item.checkpoint.span_miles
        if item.risk is None:
            unknown_miles += miles
            continue
        level = item.risk.level
        miles_by_level[level] += miles
        weighted += miles * level
        max_level = level if max_level is None else max(max_level, level)
    assessed_miles = sum(miles_by_level.values())
    return RouteSummary(
        miles_by_level=miles_by_level,
        unknown_miles=unknown_miles,
        average_risk=weighted / assessed_miles if assessed_miles else 0.0,
        max_level=max_level,
    )
