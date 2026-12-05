"""Short human names for route options, e.g. 'via I-80, I-76' or 'Northern route'."""
from __future__ import annotations

import math
from collections import Counter
from collections.abc import Sequence

from .models import RoutePath


def route_labels(paths: Sequence[RoutePath]) -> list[str]:
    """One label per route, unique within the set.

    Uses the two main roads; adds a third to tell apart routes that share
    those; falls back to where the route runs relative to the others when road
    names are missing or still identical.
    """
    labels = [_via(path, 2) for path in paths]
    repeated = _repeated(labels)
    labels = [_via(path, 3) if label in repeated else label for path, label in zip(paths, labels)]

    repeated = _repeated(labels)
    if repeated or not all(labels):
        sides = _sides(paths)
        labels = [
            (f"{label} ({side.lower()})" if label else f"{side} route") if (label in repeated or not label) else label
            for label, side in zip(labels, sides)
        ]
    return labels


def _via(path: RoutePath, count: int) -> str:
    return f"via {', '.join(path.roads[:count])}" if path.roads else ""


def _repeated(labels: Sequence[str]) -> set[str]:
    return {label for label, n in Counter(labels).items() if n > 1 and label}


def _sides(paths: Sequence[RoutePath]) -> list[str]:
    """Name each route by where its midpoint lies relative to the other routes."""
    if len(paths) == 1:
        return ["Direct"]
    start, end = paths[0].coords[0], paths[0].coords[-1]
    east_west_trip = abs(end[1] - start[1]) * math.cos(math.radians(start[0])) >= abs(end[0] - start[0])
    names = ("Northern", "Central", "Southern") if east_west_trip else ("Eastern", "Central", "Western")

    midpoints = [path.locate(path.distance_mi / 2)[0] for path in paths]
    # Sort north->south for an east-west trip, east->west for a north-south one.
    order = sorted(range(len(paths)), key=lambda i: -(midpoints[i][0] if east_west_trip else midpoints[i][1]))
    slots = (names[0], names[2]) if len(paths) == 2 else names
    sides = [""] * len(paths)
    for slot, index in zip(slots, order):
        sides[index] = slot
    return sides
