"""The risk table and load rules from the brief, checked value by value."""
import pytest

from planner.domain import risk
from planner.domain.models import RiskLevel, WeatherSample

LOW, MODERATE, HIGH, SEVERE, NO_TRAVEL = RiskLevel


def sample(wind=0.0, gust=None, rain=0.0, snow=0.0) -> WeatherSample:
    return WeatherSample(wind_mph=wind, gust_mph=wind if gust is None else gust, rain_in_hr=rain, snow_in_hr=snow)


@pytest.mark.parametrize(
    "mph, expected",
    [(0, LOW), (24.9, LOW), (25, MODERATE), (34.9, MODERATE), (35, HIGH), (44.9, HIGH),
     (45, SEVERE), (54.9, SEVERE), (55, NO_TRAVEL), (80, NO_TRAVEL)],
)
def test_wind_thresholds(mph, expected):
    assert risk.WIND.level(mph) is expected


@pytest.mark.parametrize(
    "inches, expected",
    [(0, LOW), (0.09, LOW), (0.10, MODERATE), (0.24, MODERATE), (0.25, HIGH), (0.49, HIGH),
     (0.50, SEVERE), (1.00, SEVERE), (1.01, NO_TRAVEL)],
)
def test_rain_thresholds(inches, expected):
    assert risk.RAIN.level(inches) is expected


@pytest.mark.parametrize(
    "inches, expected",
    [(0, LOW), (0.49, LOW), (0.5, MODERATE), (0.99, MODERATE), (1.0, HIGH), (1.99, HIGH),
     (2.0, SEVERE), (3.0, SEVERE), (3.01, NO_TRAVEL)],
)
def test_snow_thresholds(inches, expected):
    assert risk.SNOW.level(inches) is expected


@pytest.mark.parametrize(
    "wind, load, expected",
    [
        (55, 0, NO_TRAVEL),          # >=55 mph: No Travel for any load
        (50, 30_000, SEVERE),        # 45-54 mph: only loads *over* 30,000 lb are escalated
        (50, 30_001, NO_TRAVEL),
        (45, 45_000, NO_TRAVEL),
        (40, 40_000, HIGH),          # 35-44 mph: only loads *over* 40,000 lb are escalated
        (40, 40_001, SEVERE),
        (44.9, 80_000, SEVERE),
        (34.9, 80_000, MODERATE),    # below 35 mph the load never matters
        (20, 80_000, LOW),
    ],
)
def test_load_rules(wind, load, expected):
    assert risk.assess(sample(wind=wind), load).level is expected


def test_overall_risk_is_the_worst_factor():
    result = risk.assess(sample(wind=10, rain=0.3, snow=2.5), load_lb=10_000)
    assert (result.wind, result.rain, result.snow) == (LOW, HIGH, SEVERE)
    assert result.level is SEVERE
    assert result.reason == "Snow 2.5 in/hr"


def test_reason_names_every_factor_at_the_overall_level():
    result = risk.assess(sample(wind=38, rain=0.3), load_lb=10_000)
    assert result.level is HIGH
    assert result.reason == "Gusts 38 mph + Rain 0.30 in/hr"


def test_reason_mentions_the_load_rule_when_it_raised_the_level():
    result = risk.assess(sample(wind=47), load_lb=42_000)
    assert result.level is NO_TRAVEL
    assert result.load_rule_applied
    assert result.reason == "Gusts 47 mph with a load over 30,000 lb"


def test_load_rule_not_reported_when_it_did_not_change_anything():
    assert not risk.assess(sample(wind=47), load_lb=20_000).load_rule_applied


def test_calm_weather_is_low_with_a_plain_reason():
    result = risk.assess(sample(wind=5), load_lb=45_000)
    assert result.level is LOW
    assert result.reason == risk.LOW_RISK_REASON


def test_gusts_drive_wind_risk_by_default_and_sustained_wind_is_optional():
    gusty = sample(wind=20, gust=47)
    assert risk.assess(gusty, 10_000).level is SEVERE
    assert risk.assess(gusty, 10_000, wind_basis="sustained").level is LOW


@pytest.mark.parametrize("scale", [risk.WIND, risk.RAIN, risk.SNOW])
def test_score_is_continuous_and_agrees_with_the_level(scale):
    top = scale.bounds[-1] * 1.5
    previous = -1.0
    for step in range(301):
        value = top * step / 300
        score = scale.score(value)
        assert int(score) == scale.level(value)
        assert score >= previous
        previous = score


def test_wind_score_follows_the_load_rules():
    assert risk.wind_score(40, 10_000) == pytest.approx(2.5)
    assert risk.wind_score(40, 45_000) == pytest.approx(3.5)
    assert risk.wind_score(50, 45_000) == 4.0


@pytest.mark.parametrize(
    ("value", "decimals", "expected"),
    [(44.4, 0, 44.0), (44.5, 0, 45.0), (45.5, 0, 46.0), (0.094, 2, 0.09), (0.096, 2, 0.10), (0.46, 1, 0.5), (0.0, 1, 0.0)],
)
def test_readings_round_half_up(value, decimals, expected):
    assert risk.round_reading(value, decimals) == pytest.approx(expected)
