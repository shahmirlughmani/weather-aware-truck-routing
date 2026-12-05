import pytest

from planner.domain.labels import route_labels
from planner.providers.routing import NoRouteFound, RouteTooLong, RoutingUnavailable, normalize_road_name
from planner.services import route_options
from planner.services.route_options import find_route_options

from .factories import FakeRouting, straight_path

ORIGIN = (40.0, -100.0)
DESTINATION = (40.0, -98.0)


def test_three_native_alternates_need_no_detours():
    native = [straight_path(100, mph=50), straight_path(100, mph=45, lat_offset=0.5), straight_path(100, mph=40, lat_offset=-0.5)]
    engine = FakeRouting(native)

    options = find_route_options(ORIGIN, DESTINATION, providers=[engine])

    assert len(options) == 3
    assert engine.via_requests == []


def test_options_are_ordered_fastest_first():
    native = [straight_path(100, mph=40), straight_path(100, mph=60, lat_offset=0.5), straight_path(100, mph=50, lat_offset=-0.5)]

    options = find_route_options(ORIGIN, DESTINATION, providers=[FakeRouting(native)])

    assert [round(option.duration_s / 3600, 1) for option in options] == sorted(
        round(path.duration_s / 3600, 1) for path in native
    )


def test_a_single_native_route_is_topped_up_with_detours_on_both_sides():
    north = straight_path(100, mph=45, lat_offset=0.5)
    south = straight_path(100, mph=45, lat_offset=-0.5)
    engine = FakeRouting([straight_path(100, mph=50)], detours=[north, south])

    options = find_route_options(ORIGIN, DESTINATION, providers=[engine])

    assert len(options) == 3
    left, right = engine.via_requests
    assert left[0] > 40.0 > right[0]  # one waypoint north of the direct route, one south


def test_a_detour_that_mostly_retraces_an_existing_option_is_rejected():
    base = straight_path(100, mph=50)
    near_copy = straight_path(100, mph=45, lat_offset=0.01)

    assert not route_options.is_distinct_alternative(near_copy, [base])


def test_a_detour_that_is_far_slower_is_rejected():
    base = straight_path(100, mph=50)
    crawl = straight_path(100, mph=20, lat_offset=0.5)

    assert not route_options.is_distinct_alternative(crawl, [base])


def test_an_out_and_back_spur_is_rejected():
    base = straight_path(100, mph=50)
    spur_coords = base.coords[:50] + [(40.0 + 0.02 * i, base.coords[50][1]) for i in range(1, 30)]
    spur_coords += spur_coords[-2:49:-1] + base.coords[50:]
    cells = route_options.cell_sequence(type(base)(coords=spur_coords, miles=[], seconds=[], roads=(), provider="fake"))

    assert route_options.backtrack_fraction(cells) > route_options.MAX_BACKTRACK_FRACTION
    assert route_options.backtrack_fraction(route_options.cell_sequence(base)) == 0


def test_fewer_than_three_options_are_returned_when_no_detour_qualifies():
    engine = FakeRouting([straight_path(100, mph=50)], detours=[])

    assert len(find_route_options(ORIGIN, DESTINATION, providers=[engine])) == 1


def test_the_next_engine_takes_over_when_the_first_cannot_route_the_trip():
    too_long = FakeRouting([], error=RouteTooLong("over the limit"))
    backup = FakeRouting([straight_path(100, provider="backup")])

    options = find_route_options(ORIGIN, DESTINATION, providers=[too_long, backup])

    assert options[0].provider == "backup"


def test_no_route_is_reported_in_preference_to_a_later_outage():
    providers = [FakeRouting([], error=NoRouteFound("island")), FakeRouting([], error=RoutingUnavailable("down"))]

    with pytest.raises(NoRouteFound):
        find_route_options(ORIGIN, DESTINATION, providers=providers)


@pytest.mark.parametrize(
    "raw, expected",
    [("I 80 East", "I-80"), ("US 36", "US-36"), ("I 80 Expr", "I-80"), ("K-383", "K-383"), ("Main Street", "Main Street")],
)
def test_road_names_are_normalized(raw, expected):
    assert normalize_road_name(raw) == expected


def test_labels_use_main_roads_and_add_a_third_only_to_tell_routes_apart():
    paths = [
        straight_path(roads=("I-80", "I-76", "I-88")),
        straight_path(roads=("US-36", "I-55", "I-70")),
        straight_path(roads=("I-80", "I-76", "IA-92")),
    ]

    assert route_labels(paths) == ["via I-80, I-76, I-88", "via US-36, I-55", "via I-80, I-76, IA-92"]


def test_labels_fall_back_to_relative_position_without_road_names():
    paths = [straight_path(), straight_path(lat_offset=0.5), straight_path(lat_offset=-0.5)]

    assert route_labels(paths) == ["Central route", "Northern route", "Southern route"]
