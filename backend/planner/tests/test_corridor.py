import math

import pytest

from planner.domain.geo import haversine_miles
from planner.services import corridor
from planner.services.corridor import build_grid, corridor_forecast

from .factories import DEPARTURE, FakeWeather, hourly_forecast, straight_path


def _sparse(path, every=25):
    return path.coords[::every] + [path.coords[-1]]


def test_grid_stays_within_the_lookup_budget_whatever_the_trip_length():
    for miles in (40, 300, 1500):
        paths = [_sparse(straight_path(miles)), _sparse(straight_path(miles, lat_offset=1.0))]
        grid = build_grid(paths)
        assert 0 < len(grid.nodes) <= corridor.MAX_NODES


def test_grid_nodes_hug_the_routes_and_leave_the_rest_of_the_box_empty():
    path = straight_path(600, lat_offset=2.0)
    grid = build_grid([_sparse(path)])
    spacing_mi = (grid.north - grid.south) / (grid.rows - 1) * 69.0
    reach_mi = max(corridor.MIN_BUFFER_MI, 1.25 * spacing_mi)

    for node in grid.nodes:
        position = grid.position(node)
        nearest = min(haversine_miles(position, point) for point in path.coords)
        assert nearest <= reach_mi * 1.2
    assert len(grid.nodes) < grid.cols * grid.rows


def test_every_part_of_a_route_has_grid_data_nearby():
    path = straight_path(600, lat_offset=2.0)
    grid = build_grid([_sparse(path)])
    positions = [grid.position(node) for node in grid.nodes]
    spacing_mi = (grid.north - grid.south) / (grid.rows - 1) * 69.0

    for point in path.coords[::10]:
        assert min(haversine_miles(point, position) for position in positions) <= spacing_mi


def test_grid_box_contains_the_routes():
    path = straight_path(300, lat_offset=-1.0)
    grid = build_grid([_sparse(path)])

    assert grid.south < min(lat for lat, _ in path.coords) and grid.north > max(lat for lat, _ in path.coords)
    assert grid.west < min(lon for _, lon in path.coords) and grid.east > max(lon for _, lon in path.coords)
    assert grid.cols >= 2 and grid.rows >= 2


def test_forecast_has_one_score_per_node_for_every_hourly_frame():
    weather = FakeWeather()
    result = corridor_forecast([_sparse(straight_path(200))], DEPARTURE, load_lb=20_000, weather=weather)

    assert result.hours == corridor.FRAME_COUNT == 50
    assert set(result.layers) == {"risk", "wind", "rain", "snow"}
    for frames in result.layers.values():
        assert len(frames) == 50
        assert all(len(frame) == len(result.grid.nodes) for frame in frames)
    # One batched lookup from the top of the departure hour to 49 h later.
    (points, start, end), = weather.calls
    assert len(points) == len(result.grid.nodes)
    assert (end - start).total_seconds() == 49 * 3600


def test_scores_follow_the_storm_in_time_and_take_the_worst_factor():
    def forecast_for(lat, lon, start):
        gusts = [10.0] * 72
        snow = [0.0] * 72
        gusts[6] = 40.0   # High wind six hours in
        snow[6] = 2.5     # ...with Severe snow
        return hourly_forecast(start=start, gust_mph=gusts, snow_in=snow)

    result = corridor_forecast([_sparse(straight_path(100))], DEPARTURE, load_lb=20_000, weather=FakeWeather(forecast_for))
    scale = corridor.SCORE_SCALE

    assert result.layers["wind"][6][0] == round(2.5 * scale)
    assert result.layers["snow"][6][0] == round(3.5 * scale)
    assert result.layers["risk"][6][0] == round(3.5 * scale)
    assert result.layers["risk"][5][0] == result.layers["wind"][5][0] == round(10 / 25 * scale)
    assert result.layers["rain"][6][0] == 0


def test_wind_layer_applies_the_load_rules():
    def forecast_for(lat, lon, start):
        return hourly_forecast(start=start, gust_mph=[50.0] * 72)

    paths = [_sparse(straight_path(100))]
    light = corridor_forecast(paths, DEPARTURE, load_lb=10_000, weather=FakeWeather(forecast_for))
    heavy = corridor_forecast(paths, DEPARTURE, load_lb=45_000, weather=FakeWeather(forecast_for))

    assert light.layers["wind"][0][0] == pytest.approx(3.5 * corridor.SCORE_SCALE, abs=1)
    assert heavy.layers["wind"][0][0] == 4 * corridor.SCORE_SCALE


def test_nodes_without_a_forecast_score_zero():
    result = corridor_forecast(
        [_sparse(straight_path(100))], DEPARTURE, load_lb=0, weather=FakeWeather(lambda lat, lon, start: None)
    )

    assert all(score == 0 for frame in result.layers["risk"] for score in frame)


def test_grid_cells_are_roughly_square_on_the_ground():
    grid = build_grid([_sparse(straight_path(400, start=(47.0, -120.0)))])
    d_lat = (grid.north - grid.south) / (grid.rows - 1)
    d_lon = (grid.east - grid.west) / (grid.cols - 1)

    assert d_lon * math.cos(math.radians(47.0)) == pytest.approx(d_lat, rel=0.02)
