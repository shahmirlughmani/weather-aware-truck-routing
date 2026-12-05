from datetime import UTC, datetime, timedelta
from unittest.mock import patch

import pytest

from planner.domain import risk
from planner.domain.models import RiskLevel
from planner.providers import weather
from planner.providers.weather import OpenMeteoProvider, WeatherUnavailable

from .factories import DEPARTURE, hourly_forecast


def test_hourly_totals_come_from_the_hour_containing_the_eta():
    # Open-Meteo stamps each hour's rain/snow/peak gust at the END of that hour.
    forecast = hourly_forecast(hours=4, rain_in=[0.0, 0.0, 0.6, 0.0], gust_mph=[10.0, 10.0, 48.0, 10.0])

    during = forecast.at(DEPARTURE + timedelta(hours=1, minutes=20))  # inside the 13:00-14:00 hour
    assert during.rain_in_hr == 0.6
    assert during.gust_mph == 48.0

    just_before = forecast.at(DEPARTURE + timedelta(minutes=50))
    assert just_before.rain_in_hr == 0.0


def test_readings_are_rounded_to_the_precision_of_the_risk_table():
    forecast = hourly_forecast(
        hours=2, wind_mph=[24.5, 24.5], gust_mph=[44.6, 44.6], rain_in=[0.096, 0.096], snow_in=[0.46, 0.46]
    )

    sample = forecast.at(DEPARTURE)

    assert (sample.wind_mph, sample.gust_mph) == (25.0, 45.0)
    assert sample.rain_in_hr == 0.10
    assert sample.snow_in_hr == 0.5


def test_the_reading_shown_is_the_reading_that_is_judged():
    # 44.6 mph is reported as 45 mph, which is in the 45-54 band: with more
    # than 30,000 lb on board that is No Travel, not the 35-44 band's Severe.
    forecast = hourly_forecast(hours=2, gust_mph=[44.6, 44.6])

    assessment = risk.assess(forecast.at(DEPARTURE), load_lb=42_000)

    assert assessment.level is RiskLevel.NO_TRAVEL
    assert assessment.reason == "Gusts 45 mph with a load over 30,000 lb"


def test_instantaneous_values_are_interpolated_between_hours():
    forecast = hourly_forecast(hours=3, wind_mph=[10.0, 30.0, 30.0], temp_f=[20.0, 40.0, 40.0])

    sample = forecast.at(DEPARTURE + timedelta(minutes=30))

    assert sample.wind_mph == pytest.approx(20.0)
    assert sample.temp_f == pytest.approx(30.0)


def test_times_outside_the_series_have_no_forecast():
    forecast = hourly_forecast(hours=3)

    assert forecast.at(DEPARTURE - timedelta(minutes=1)) is None
    assert forecast.at(DEPARTURE + timedelta(hours=2)) is not None
    assert forecast.at(DEPARTURE + timedelta(hours=2, minutes=1)) is None


def test_missing_values_mean_no_forecast_rather_than_calm_weather():
    forecast = hourly_forecast(hours=3, rain_in=[0.0, None, None])

    assert forecast.at(DEPARTURE + timedelta(hours=1)) is None


def _open_meteo_location(hours: int, start: datetime, gust: float = 12.0) -> dict:
    first = int(start.timestamp())
    return {
        "hourly": {
            "time": [first + 3600 * i for i in range(hours)],
            "wind_speed_10m": [6.0] * hours,
            "wind_gusts_10m": [gust] * hours,
            "rain": [0.02] * hours,
            "showers": [0.03] * hours,
            "snowfall": [0.0] * hours,
            "temperature_2m": [35.0] * hours,
            "weather_code": [61] * hours,
        }
    }


def _soon() -> datetime:
    return weather.floor_hour(datetime.now(UTC)) + timedelta(hours=2)


def test_provider_requests_rule_units_and_combines_rain_with_showers():
    start = _soon()
    points = [(40.0, -100.0), (41.0, -101.0)]
    reply = [_open_meteo_location(4, start), _open_meteo_location(4, start, gust=50.0)]

    with patch.object(weather, "request_json", return_value=(200, reply)) as request:
        forecasts = OpenMeteoProvider().forecasts(points, start, start + timedelta(hours=3))

    params = request.call_args.kwargs["params"]
    assert params["wind_speed_unit"] == "mph"
    assert params["precipitation_unit"] == "inch"
    assert params["start_hour"] == f"{start:%Y-%m-%dT%H:%M}"
    assert forecasts[0].start == start
    assert forecasts[0].rain_in[0] == pytest.approx(0.05)
    assert forecasts[1].at(start).gust_mph == 50.0


def test_nearby_points_share_one_lookup_and_results_are_cached():
    start = _soon()
    # The first two points round to the same 0.01-degree location.
    points = [(40.001, -100.001), (40.002, -100.002), (41.0, -101.0)]

    def reply(service, method, url, **kwargs):
        count = len(kwargs["params"]["latitude"].split(","))
        return 200, [_open_meteo_location(4, start) for _ in range(count)]

    with patch.object(weather, "request_json", side_effect=reply) as request:
        provider = OpenMeteoProvider()
        first = provider.forecasts(points, start, start + timedelta(hours=3))
        second = provider.forecasts(points, start, start + timedelta(hours=3))

    assert request.call_count == 1
    assert len(request.call_args.kwargs["params"]["latitude"].split(",")) == 2
    assert len(first) == len(second) == 3
    assert first[0] is first[1]


def test_large_requests_are_split_into_batches():
    start = _soon()
    points = [(30.0 + i * 0.1, -100.0) for i in range(weather.BATCH_SIZE + 20)]

    def reply(service, method, url, **kwargs):
        count = len(kwargs["params"]["latitude"].split(","))
        return 200, [_open_meteo_location(2, start) for _ in range(count)]

    with patch.object(weather, "request_json", side_effect=reply) as request:
        forecasts = OpenMeteoProvider().forecasts(points, start, start + timedelta(hours=1))

    assert request.call_count == 2
    assert all(forecast is not None for forecast in forecasts)


def test_rate_limiting_is_reported_as_weather_unavailable():
    start = _soon()
    with patch.object(weather, "request_json", return_value=(429, {"error": True})):
        with pytest.raises(WeatherUnavailable, match="rate limit"):
            OpenMeteoProvider().forecasts([(40.0, -100.0)], start, start + timedelta(hours=1))


def test_window_beyond_the_forecast_horizon_returns_no_forecasts_without_calling_out():
    far = datetime.now(UTC) + timedelta(days=30)
    with patch.object(weather, "request_json") as request:
        forecasts = OpenMeteoProvider().forecasts([(40.0, -100.0)], far, far + timedelta(hours=5))

    assert forecasts == [None]
    request.assert_not_called()
