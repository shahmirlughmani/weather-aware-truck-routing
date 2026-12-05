"""Small great-circle helpers. Points are `(lat, lon)` tuples in degrees."""
from __future__ import annotations

import math

LatLon = tuple[float, float]

EARTH_RADIUS_MI = 3958.7613
MILES_PER_DEGREE_LAT = 69.0


def haversine_miles(a: LatLon, b: LatLon) -> float:
    lat1, lon1, lat2, lon2 = map(math.radians, (a[0], a[1], b[0], b[1]))
    h = math.sin((lat2 - lat1) / 2) ** 2 + math.cos(lat1) * math.cos(lat2) * math.sin((lon2 - lon1) / 2) ** 2
    return 2 * EARTH_RADIUS_MI * math.asin(min(1.0, math.sqrt(h)))


def cumulative_miles(coords: list[LatLon]) -> list[float]:
    """Running distance along a polyline; `result[i]` is the mileage at vertex i."""
    total = 0.0
    out = [0.0]
    for prev, cur in zip(coords, coords[1:]):
        total += haversine_miles(prev, cur)
        out.append(total)
    return out


def lerp(a: float, b: float, t: float) -> float:
    return a + (b - a) * t


def lerp_point(a: LatLon, b: LatLon, t: float) -> LatLon:
    return (lerp(a[0], b[0], t), lerp(a[1], b[1], t))


def offset_perpendicular(anchor: LatLon, start: LatLon, end: LatLon, fraction: float) -> LatLon:
    """Move `anchor` sideways from the start->end line by `fraction` of its length.

    Positive fractions go to the left of the direction of travel. Uses a local
    flat-earth approximation, which is plenty for choosing a detour waypoint.
    """
    k = math.cos(math.radians(anchor[0])) or 1e-6
    dx = (end[1] - start[1]) * k
    dy = end[0] - start[0]
    return (anchor[0] + dx * fraction, anchor[1] - dy * fraction / k)
