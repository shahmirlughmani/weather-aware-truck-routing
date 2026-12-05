"""Weather field along the trip corridor, feeding the map's forecast heatmap.

The corridor is covered by a regular grid; only nodes near a route are
fetched. Each node gets an hourly series of 0-4 risk scores (overall, wind,
rain, snow) for the 48 hours after departure, which the client interpolates
in space and time.
"""
from __future__ import annotations

import math
from collections.abc import Iterator, Sequence
from dataclasses import dataclass
from datetime import datetime, timedelta

from django.conf import settings

from ..domain import risk
from ..domain.geo import MILES_PER_DEGREE_LAT, LatLon
from ..providers.weather import OpenMeteoProvider, floor_hour

HEATMAP_HOURS = 48
# Frames start at the top of the departure hour, so covering departure + 48 h
# for a 14:40 departure needs hours 0..49.
FRAME_COUNT = HEATMAP_HOURS + 2
MAX_NODES = 150  # one forecast lookup each
MIN_SPACING_DEG = 0.2  # ~14 mi; forecast models hold little detail below this
MIN_BUFFER_MI = 25.0  # how far to each side of a route the corridor reaches
SPACING_GROWTH = 1.15
SCORE_SCALE = 25  # scores 0-4 travel as integers 0-100
LAYERS = ("risk", "wind", "rain", "snow")


@dataclass(frozen=True)
class CorridorGrid:
    """Regular lat/lon grid. Node index = row * cols + col, with row 0 on the northern edge."""

    west: float
    south: float
    east: float
    north: float
    cols: int
    rows: int
    nodes: list[int]  # the nodes that lie inside the corridor

    def position(self, node: int) -> LatLon:
        row, col = divmod(node, self.cols)
        lat = self.north - row * (self.north - self.south) / (self.rows - 1)
        lon = self.west + col * (self.east - self.west) / (self.cols - 1)
        return (lat, lon)


@dataclass(frozen=True)
class CorridorForecast:
    grid: CorridorGrid
    start: datetime
    hours: int
    layers: dict[str, list[list[int]]]  # layer -> hour -> score per grid.nodes entry


def corridor_forecast(
    paths: Sequence[Sequence[LatLon]],
    start: datetime,
    load_lb: float,
    weather: OpenMeteoProvider | None = None,
) -> CorridorForecast:
    weather = weather or OpenMeteoProvider()
    wind_basis = settings.WIND_RISK_BASIS
    start = floor_hour(start)
    grid = build_grid(paths)
    positions = [grid.position(node) for node in grid.nodes]
    forecasts = weather.forecasts(positions, start, start + timedelta(hours=FRAME_COUNT - 1))

    layers: dict[str, list[list[int]]] = {name: [] for name in LAYERS}
    for hour in range(FRAME_COUNT):
        moment = start + timedelta(hours=hour)
        frame: dict[str, list[int]] = {name: [] for name in LAYERS}
        for forecast in forecasts:
            sample = forecast.at(moment) if forecast else None
            if sample is None:
                scores = dict.fromkeys(LAYERS, 0.0)
            else:
                scores = {
                    "wind": risk.wind_score(risk.rule_wind_mph(sample, wind_basis), load_lb),
                    "rain": risk.RAIN.score(sample.rain_in_hr),
                    "snow": risk.SNOW.score(sample.snow_in_hr),
                }
                scores["risk"] = max(scores.values())
            for name in LAYERS:
                frame[name].append(round(scores[name] * SCORE_SCALE))
        for name in LAYERS:
            layers[name].append(frame[name])
    return CorridorForecast(grid=grid, start=start, hours=FRAME_COUNT, layers=layers)


def build_grid(paths: Sequence[Sequence[LatLon]], max_nodes: int = MAX_NODES) -> CorridorGrid:
    """The finest grid over the routes that needs at most `max_nodes` lookups."""
    spacing = MIN_SPACING_DEG
    while True:
        grid = _grid_at_spacing(paths, spacing)
        if len(grid.nodes) <= max_nodes:
            return grid
        spacing *= SPACING_GROWTH


def _grid_at_spacing(paths: Sequence[Sequence[LatLon]], spacing_deg: float) -> CorridorGrid:
    points = [point for path in paths for point in path]
    lats = [lat for lat, _ in points]
    lons = [lon for _, lon in points]
    # Longitude degrees shrink with latitude; scaling keeps cells roughly square on the ground.
    lon_scale = max(0.2, math.cos(math.radians((min(lats) + max(lats)) / 2)))

    spacing_mi = spacing_deg * MILES_PER_DEGREE_LAT
    buffer_mi = max(MIN_BUFFER_MI, 1.25 * spacing_mi)
    d_lat = spacing_deg
    d_lon = spacing_deg / lon_scale
    pad_lat = buffer_mi / MILES_PER_DEGREE_LAT
    pad_lon = pad_lat / lon_scale

    north = max(lats) + pad_lat
    west = min(lons) - pad_lon
    rows = max(2, math.ceil((north - (min(lats) - pad_lat)) / d_lat) + 1)
    cols = max(2, math.ceil((max(lons) + pad_lon - west) / d_lon) + 1)

    reach = math.ceil(buffer_mi / spacing_mi)
    nodes: set[int] = set()
    for path in paths:
        for lat, lon in _densify(path, spacing_deg / 2, lon_scale):
            row_f = (north - lat) / d_lat
            col_f = (lon - west) / d_lon
            for row in range(max(0, round(row_f) - reach), min(rows - 1, round(row_f) + reach) + 1):
                for col in range(max(0, round(col_f) - reach), min(cols - 1, round(col_f) + reach) + 1):
                    # One grid step is `spacing_mi` on the ground in both directions.
                    if math.hypot(row - row_f, col - col_f) * spacing_mi <= buffer_mi:
                        nodes.add(row * cols + col)

    return CorridorGrid(
        west=west,
        south=north - (rows - 1) * d_lat,
        east=west + (cols - 1) * d_lon,
        north=north,
        cols=cols,
        rows=rows,
        nodes=sorted(nodes),
    )


def _densify(path: Sequence[LatLon], step_deg: float, lon_scale: float) -> Iterator[LatLon]:
    """Points along `path` no more than `step_deg` apart (paths arrive sparse)."""
    if not path:
        return
    yield path[0]
    for (lat1, lon1), (lat2, lon2) in zip(path, path[1:]):
        pieces = max(1, math.ceil(max(abs(lat2 - lat1), abs(lon2 - lon1) * lon_scale) / step_deg))
        for i in range(1, pieces + 1):
            t = i / pieces
            yield (lat1 + (lat2 - lat1) * t, lon1 + (lon2 - lon1) * t)
