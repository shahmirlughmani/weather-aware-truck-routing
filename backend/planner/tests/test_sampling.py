from dataclasses import replace
from datetime import timedelta

import pytest

from planner.domain import polyline, sampling
from planner.domain.geo import haversine_miles
from planner.domain.models import RiskLevel

from .factories import DEPARTURE, route_option, straight_path

LOW, MODERATE, HIGH, SEVERE, NO_TRAVEL = RiskLevel


@pytest.mark.parametrize(
    "distance, interval, expected",
    [
        (100, 25, [0, 25, 50, 75, 100]),
        (110, 25, [0, 25, 50, 75, 100, 110]),
        (102, 25, [0, 25, 50, 75, 102]),   # 100 is within 20% of an interval of the end: use the end
        (8, 10, [0, 8]),
        (120, 50, [0, 50, 100, 120]),
    ],
)
def test_checkpoint_miles(distance, interval, expected):
    assert sampling.checkpoint_miles(distance, interval) == expected


def test_checkpoints_carry_position_and_eta_from_the_route():
    path = straight_path(miles=100, mph=50)
    checkpoints = sampling.sample_checkpoints(path, 25, DEPARTURE)

    assert [round(c.mile) for c in checkpoints] == [0, 25, 50, 75, 100]
    assert checkpoints[0].position == path.coords[0]
    assert checkpoints[-1].position == path.coords[-1]
    assert checkpoints[0].eta == DEPARTURE
    # 50 miles at 50 mph is one hour into the trip.
    assert abs(checkpoints[2].eta - (DEPARTURE + timedelta(hours=1))) < timedelta(seconds=5)
    assert haversine_miles(path.coords[0], checkpoints[2].position) == pytest.approx(50, abs=0.2)


def test_eta_follows_speed_changes_along_the_route():
    path = straight_path(miles=100, mph=50)
    # Second half of the route at half speed.
    halfway = path.seconds[len(path.seconds) // 2]
    slow = [s if s <= halfway else halfway + (s - halfway) * 2 for s in path.seconds]
    path = replace(path, seconds=slow)

    checkpoints = sampling.sample_checkpoints(path, 25, DEPARTURE)
    hours = [c.elapsed_s / 3600 for c in checkpoints]
    assert hours == pytest.approx([0, 0.5, 1.0, 2.0, 3.0], abs=0.02)


def test_spans_tile_the_whole_route():
    path = straight_path(miles=137)
    checkpoints = sampling.sample_checkpoints(path, 25, DEPARTURE)

    assert checkpoints[0].span[0] == 0
    assert checkpoints[-1].span[1] == pytest.approx(path.distance_mi)
    for before, after in zip(checkpoints, checkpoints[1:]):
        assert before.span[1] == after.span[0]
        assert before.span[1] == pytest.approx((before.mile + after.mile) / 2)
    assert sum(c.span_miles for c in checkpoints) == pytest.approx(path.distance_mi)


def test_summary_counts_miles_per_level_and_weights_the_average():
    route = route_option("A", [(LOW, 60), (HIGH, 30), (SEVERE, 10)], hours=2)
    summary = route.summary

    assert summary.miles_by_level[LOW] == 60
    assert summary.high_miles == 30
    assert summary.severe_miles == 10
    assert summary.no_travel_miles == 0
    assert summary.max_level is SEVERE
    assert summary.average_risk == pytest.approx((60 * 0 + 30 * 2 + 10 * 3) / 100)


def test_checkpoints_without_a_forecast_stay_out_of_the_risk_totals():
    summary = route_option("A", [(MODERATE, 50), (None, 50)], hours=2).summary

    assert summary.unknown_miles == 50
    assert summary.average_risk == pytest.approx(1.0)
    assert summary.max_level is MODERATE


def test_polyline_round_trip():
    coords = [(38.5, -120.2), (40.7, -120.95), (43.252, -126.453)]
    assert polyline.encode(coords) == "_p~iF~ps|U_ulLnnqC_mqNvxq`@"
    assert polyline.decode("_p~iF~ps|U_ulLnnqC_mqNvxq`@") == coords
    assert polyline.decode(polyline.encode(coords, 6), 6) == coords
