"""End-to-end through the HTTP layer, with the third-party services faked."""
from datetime import timedelta
from unittest.mock import patch

import pytest
from django.utils import timezone
from rest_framework.test import APIClient

from planner.domain import polyline
from planner.providers import geocoding
from planner.providers.routing import NoRouteFound
from planner.providers.weather import WeatherUnavailable

from .factories import FakeRouting, FakeWeather, hourly_forecast, straight_path

PLAN_URL = "/api/trips/plan/"
CORRIDOR_URL = "/api/weather/corridor/"


@pytest.fixture
def client():
    return APIClient()


@pytest.fixture
def three_routes():
    """A direct route plus one bowing north and one bowing south, 100 miles each."""
    return [
        straight_path(100, mph=50, roads=("I-80",)),
        straight_path(100, mph=45, lat_offset=0.6, roads=("US-30",)),
        straight_path(100, mph=40, lat_offset=-0.6, roads=("US-34",)),
    ]


def plan_body(**overrides) -> dict:
    body = {
        "origin": {"lat": 40.0, "lon": -100.0},
        "destination": {"lat": 40.0, "lon": -98.11},
        "departure": (timezone.now() + timedelta(hours=1)).isoformat(),
        "load_weight_lb": 42_000,
        "sample_interval_mi": 25,
    }
    body.update(overrides)
    return body


def fake_services(routes, weather=None, routing_error=None):
    """Patches the routing engines and the forecast provider used by the views."""
    routing = FakeRouting(routes, error=routing_error)
    weather = weather or FakeWeather()
    return (
        patch("planner.services.route_options.default_providers", return_value=[routing]),
        patch("planner.services.trip_planner.OpenMeteoProvider", return_value=weather),
        patch("planner.services.corridor.OpenMeteoProvider", return_value=weather),
    )


def post_plan(client, routes, weather=None, routing_error=None, **body_overrides):
    routing_patch, weather_patch, _ = fake_services(routes, weather, routing_error)
    with routing_patch, weather_patch:
        return client.post(PLAN_URL, plan_body(**body_overrides), format="json")


def test_plan_returns_three_routes_with_checkpoints_risk_and_a_recommendation(client, three_routes):
    response = post_plan(client, three_routes)

    assert response.status_code == 200
    data = response.json()
    assert [route["id"] for route in data["routes"]] == ["A", "B", "C"]
    assert [route["label"] for route in data["routes"]] == ["via I-80", "via US-30", "via US-34"]
    assert data["sample_interval_mi"] == 25

    route = data["routes"][0]
    assert route["distance_mi"] == pytest.approx(100, abs=0.5)
    assert route["duration_s"] == pytest.approx(2 * 3600, rel=0.01)
    assert len(polyline.decode(route["geometry"])) == len(three_routes[0].coords)
    assert [round(c["mile"]) for c in route["checkpoints"]] == [0, 25, 50, 75, 100]

    checkpoint = route["checkpoints"][2]
    assert checkpoint["weather"] == {
        "wind_mph": 5.0, "gust_mph": 8.0, "rain_in_hr": 0.0, "snow_in_hr": 0.0, "temp_f": 40, "weather_code": 1,
    }
    assert checkpoint["risk"]["level"] == 0
    assert checkpoint["eta"] > data["departure"]
    assert route["summary"]["miles"]["low"] == pytest.approx(route["distance_mi"], abs=0.2)

    # Calm everywhere: the fastest route is recommended.
    assert data["recommendation"]["route_id"] == "A"
    assert data["recommendation"]["ranking"] == ["A", "B", "C"]
    assert data["recommendation"]["advisory"] == "clear"
    assert data["warnings"] == []


def test_recommendation_avoids_a_storm_on_the_fastest_route(client, three_routes):
    # 60 mph gusts over the direct route's latitude band; the bowed routes escape most of it.
    def forecast_for(lat, lon, start):
        return hourly_forecast(start=start, gust_mph=[60.0 if abs(lat - 40.0) < 0.2 else 8.0] * 72)

    data = post_plan(client, three_routes, FakeWeather(forecast_for)).json()

    by_id = {route["id"]: route for route in data["routes"]}
    assert by_id["A"]["summary"]["miles"]["no_travel"] == pytest.approx(by_id["A"]["distance_mi"], abs=0.2)
    assert by_id["A"]["summary"]["max_level"] == 4
    assert data["recommendation"]["route_id"] == "B"
    assert data["recommendation"]["ranking"][-1] == "A"
    assert by_id["A"]["checkpoints"][2]["risk"]["reason"] == "Gusts 60 mph"


def test_weather_is_sampled_at_each_checkpoints_eta(client, three_routes):
    # Severe snow arrives everywhere two hours after the forecast window opens.
    def forecast_for(lat, lon, start):
        return hourly_forecast(start=start, snow_in=[0.0, 0.0] + [2.5] * 70)

    data = post_plan(client, three_routes[:1], FakeWeather(forecast_for)).json()

    levels = [c["risk"]["level"] for c in data["routes"][0]["checkpoints"]]
    # Departing ~1 h into the window at 50 mph: only the later checkpoints meet the snow.
    assert levels[0] == 0
    assert levels[-1] == 3
    assert levels == sorted(levels)


def test_sample_interval_changes_checkpoint_spacing(client, three_routes):
    data = post_plan(client, three_routes, sample_interval_mi=10).json()

    assert data["sample_interval_mi"] == 10
    assert len(data["routes"][0]["checkpoints"]) == 11


def test_fewer_than_three_routes_is_reported_as_a_warning(client, three_routes):
    data = post_plan(client, three_routes[:1]).json()

    assert len(data["routes"]) == 1
    assert "Only 1 distinct route" in data["warnings"][0]


def test_a_fallback_to_general_routing_is_reported_as_a_warning(client):
    car_routes = [straight_path(100, lat_offset=offset, provider="osrm") for offset in (0.0, 0.6, -0.6)]

    data = post_plan(client, car_routes).json()

    assert data["routing_provider"] == "osrm"
    assert len(data["warnings"]) == 1
    assert "general driving profile" in data["warnings"][0]


@pytest.mark.parametrize(
    "overrides, field",
    [
        ({"departure": "2001-01-01T00:00:00Z"}, "departure"),
        ({"departure": (timezone.now() + timedelta(days=40)).isoformat()}, "departure"),
        ({"load_weight_lb": -5}, "load_weight_lb"),
        ({"sample_interval_mi": 15}, "sample_interval_mi"),
        ({"origin": {"lat": 140.0, "lon": -100.0}}, "origin"),
        ({"destination": {"lat": 40.0, "lon": -100.0}}, "non_field_errors"),
    ],
)
def test_invalid_requests_are_rejected_with_the_offending_field(client, three_routes, overrides, field):
    response = post_plan(client, three_routes, **overrides)

    assert response.status_code == 400
    body = response.json()
    assert body["code"] == "invalid_request"
    assert field in body["fields"]
    assert body["detail"]


def test_no_route_is_a_422_with_a_readable_message(client):
    response = post_plan(client, [], routing_error=NoRouteFound("no path"))

    assert response.status_code == 422
    assert response.json()["code"] == "no_route"


def test_weather_outage_is_a_502(client, three_routes):
    class Down:
        def forecasts(self, *args):
            raise WeatherUnavailable("down")

    response = post_plan(client, three_routes, Down())

    assert response.status_code == 502
    assert response.json()["code"] == "weather_unavailable"


def test_corridor_weather_returns_hourly_score_grids(client, three_routes):
    body = {
        "paths": [[list(point) for point in path.coords[::25]] for path in three_routes],
        "start": (timezone.now() + timedelta(hours=1)).isoformat(),
        "load_weight_lb": 42_000,
    }
    _, _, weather_patch = fake_services(three_routes)
    with weather_patch:
        response = client.post(CORRIDOR_URL, body, format="json")

    assert response.status_code == 200
    data = response.json()
    assert data["hours"] == 50
    assert data["score_scale"] == 25
    assert data["grid"]["cols"] * data["grid"]["rows"] >= len(data["nodes"]) > 0
    assert len(data["layers"]["risk"]) == 50
    assert len(data["layers"]["risk"][0]) == len(data["nodes"])
    assert data["start"].endswith(":00:00Z")


def test_corridor_weather_rejects_malformed_paths(client):
    body = {"paths": [[[40.0, -100.0]]], "start": timezone.now().isoformat(), "load_weight_lb": 0}

    response = client.post(CORRIDOR_URL, body, format="json")

    assert response.status_code == 400
    assert "paths" in response.json()["fields"]


def test_place_search_returns_labelled_coordinates(client):
    photon_reply = {
        "features": [
            {
                "geometry": {"coordinates": [-104.8202, 41.14]},
                "properties": {"name": "Cheyenne", "state": "Wyoming", "countrycode": "US", "type": "city"},
            },
            {
                "geometry": {"coordinates": [-104.99, 39.74]},
                "properties": {"name": "Union Station", "housenumber": "1701", "street": "Wynkoop Street",
                               "city": "Denver", "state": "Colorado", "countrycode": "US", "type": "house"},
            },
        ]
    }
    with patch.object(geocoding, "request_json", return_value=(200, photon_reply)) as request:
        response = client.get("/api/places/", {"q": "chey"})
        client.get("/api/places/", {"q": "chey"})

    assert response.status_code == 200
    assert response.json()["results"] == [
        {"label": "Cheyenne, Wyoming, USA", "lat": 41.14, "lon": -104.8202, "kind": "city"},
        {"label": "Union Station, 1701 Wynkoop Street, Denver, Colorado, USA", "lat": 39.74, "lon": -104.99, "kind": "house"},
    ]
    assert request.call_count == 1  # the repeat search was served from cache


def test_place_search_needs_at_least_two_characters(client):
    assert client.get("/api/places/", {"q": "a"}).status_code == 400


def test_health(client):
    assert client.get("/api/health/").json() == {"status": "ok"}
