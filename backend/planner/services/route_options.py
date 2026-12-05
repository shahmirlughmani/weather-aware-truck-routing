"""Finding three genuinely different routes for a trip.

Routing engines return alternates only when they consider them worthwhile, so
a trip often comes back with one or two routes. When that happens the planner
asks for detours through waypoints set to either side of the fastest route and
keeps those that are real alternatives: not much slower, not mostly the same
road, and not an out-and-back spur.
"""
from __future__ import annotations

import logging
from collections.abc import Sequence
from concurrent.futures import ThreadPoolExecutor

from ..domain.geo import LatLon, offset_perpendicular
from ..domain.models import RoutePath
from ..providers.routing import NoRouteFound, RoutingError, RoutingProvider, default_providers

logger = logging.getLogger(__name__)

TARGET_OPTIONS = 3
# Detour waypoints sit this far to each side of the fastest route's midpoint,
# as a share of the straight-line trip length. Tried one pair at a time.
VIA_OFFSET_WAVES = ((0.15, -0.15), (0.30, -0.30))
MAX_DETOUR_RATIO = 1.6  # a detour may take at most 60% longer than the fastest route
MAX_SHARED_FRACTION = 0.8  # two options may share at most 80% of their corridor
MAX_BACKTRACK_FRACTION = 0.12  # share of a route spent re-covering its own ground
CELL_DEGREES = 0.03  # ~2 mi cells used to compare where routes run


def find_route_options(
    origin: LatLon,
    destination: LatLon,
    gross_weight_tons: float | None = None,
    providers: Sequence[RoutingProvider] | None = None,
) -> list[RoutePath]:
    """Up to three distinct routes, fastest first, all from the same engine.

    Engines are tried in order; the first that can route the trip supplies
    every option so that travel times are comparable across them.
    """
    last_error: RoutingError | None = None
    for provider in providers if providers is not None else default_providers():
        try:
            native = provider.routes(origin, destination, alternates=TARGET_OPTIONS - 1, gross_weight_tons=gross_weight_tons)
        except RoutingError as exc:
            logger.warning("%s could not route the trip: %s", provider.name, exc)
            # A "no route" answer is more informative than a later outage.
            if not isinstance(last_error, NoRouteFound):
                last_error = exc
            continue
        if native:
            options = sorted(native, key=lambda path: path.duration_s)[:TARGET_OPTIONS]
            return _add_detours(provider, origin, destination, gross_weight_tons, options)
    raise last_error or NoRouteFound("no routing engine returned a route")


def _add_detours(
    provider: RoutingProvider,
    origin: LatLon,
    destination: LatLon,
    gross_weight_tons: float | None,
    options: list[RoutePath],
) -> list[RoutePath]:
    fastest = options[0]
    midpoint, _ = fastest.locate(fastest.distance_mi / 2)

    def detour(offset: float) -> RoutePath | None:
        via = offset_perpendicular(midpoint, origin, destination, offset)
        try:
            return provider.routes(origin, destination, via=via, gross_weight_tons=gross_weight_tons)[0]
        except (RoutingError, IndexError) as exc:
            logger.info("detour at offset %+.2f failed: %s", offset, exc)
            return None

    for wave in VIA_OFFSET_WAVES:
        if len(options) >= TARGET_OPTIONS:
            break
        with ThreadPoolExecutor(max_workers=len(wave)) as pool:
            candidates = [path for path in pool.map(detour, wave) if path is not None]
        for candidate in sorted(candidates, key=lambda path: path.duration_s):
            if len(options) < TARGET_OPTIONS and is_distinct_alternative(candidate, options):
                options.append(candidate)
    return sorted(options, key=lambda path: path.duration_s)


def is_distinct_alternative(candidate: RoutePath, accepted: Sequence[RoutePath]) -> bool:
    fastest = min(path.duration_s for path in accepted)
    if candidate.duration_s > fastest * MAX_DETOUR_RATIO:
        return False
    cells = cell_sequence(candidate)
    if backtrack_fraction(cells) > MAX_BACKTRACK_FRACTION:
        return False
    return all(shared_fraction(cells, cell_sequence(other)) <= MAX_SHARED_FRACTION for other in accepted)


def cell_sequence(path: RoutePath) -> list[tuple[int, int]]:
    """The grid cells a route passes through, in order, without immediate repeats."""
    cells: list[tuple[int, int]] = []
    for lat, lon in path.coords:
        cell = (int(lat // CELL_DEGREES), int(lon // CELL_DEGREES))
        if not cells or cells[-1] != cell:
            cells.append(cell)
    return cells


def shared_fraction(a: Sequence[tuple[int, int]], b: Sequence[tuple[int, int]]) -> float:
    """How much of either route runs alongside the other (the larger of the two shares).

    Taking the larger share means "A plus a side trip" still counts as A. Cells
    next to each other count as shared, so two routes on the same road never
    look different just because they sit on opposite sides of a cell edge.
    """
    set_a, set_b = set(a), set(b)
    if not set_a or not set_b:
        return 0.0
    share_a = len(set_a & _with_neighbours(set_b)) / len(set_a)
    share_b = len(set_b & _with_neighbours(set_a)) / len(set_b)
    return max(share_a, share_b)


def _with_neighbours(cells: set[tuple[int, int]]) -> set[tuple[int, int]]:
    return {(row + d_row, col + d_col) for row, col in cells for d_row in (-1, 0, 1) for d_col in (-1, 0, 1)}


def backtrack_fraction(cells: Sequence[tuple[int, int]]) -> float:
    """Share of a route's cells that it had already visited earlier."""
    seen: set[tuple[int, int]] = set()
    repeats = 0
    for cell in cells:
        if cell in seen:
            repeats += 1
        seen.add(cell)
    return repeats / max(1, len(cells))
