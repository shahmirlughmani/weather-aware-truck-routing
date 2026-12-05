"""Route preference: Severe miles, then High miles, then average risk, then time."""
from planner.domain.models import RiskLevel
from planner.domain.recommendation import rank, recommend

from .factories import route_option

LOW, MODERATE, HIGH, SEVERE, NO_TRAVEL = RiskLevel


def test_fewest_severe_miles_wins_even_if_slower():
    fast_but_severe = route_option("A", [(LOW, 80), (SEVERE, 20)], hours=5)
    slow_but_safer = route_option("B", [(LOW, 70), (HIGH, 40)], hours=7)

    result = recommend([fast_but_severe, slow_but_safer])

    assert result.route_id == "B"
    assert "fewest Severe miles" in result.headline
    assert "Route A has 20 mi of Severe conditions vs 0 mi here." in result.reasons
    assert any("2 h longer than the fastest option (Route A)" in reason for reason in result.reasons)


def test_high_miles_break_a_tie_on_severe_miles():
    a = route_option("A", [(LOW, 60), (HIGH, 30), (SEVERE, 10)], hours=5)
    b = route_option("B", [(LOW, 80), (HIGH, 10), (SEVERE, 10)], hours=6)

    result = recommend([a, b])

    assert result.route_id == "B"
    assert "fewest High-risk miles" in result.headline


def test_average_risk_breaks_a_tie_on_severe_and_high_miles():
    mostly_moderate = route_option("A", [(MODERATE, 90), (LOW, 10)], hours=5)
    mostly_low = route_option("B", [(MODERATE, 10), (LOW, 90)], hours=6)

    result = recommend([mostly_moderate, mostly_low])

    assert result.route_id == "B"
    assert "lowest average weather risk" in result.headline


def test_fastest_route_wins_when_risk_is_equivalent():
    a = route_option("A", [(LOW, 100)], hours=6)
    b = route_option("B", [(LOW, 110)], hours=5)
    c = route_option("C", [(LOW, 120)], hours=7)

    result = recommend([a, b, c])

    assert result.route_id == "B"
    assert result.ranking == ["B", "A", "C"]
    assert result.advisory == "clear"
    assert "weather risk is equivalent on all routes" in result.headline


def test_a_negligible_risk_difference_does_not_outweigh_hours_of_driving():
    # B's average risk is 0.02 lower: inside the tolerance, so time decides.
    faster = route_option("A", [(LOW, 98), (MODERATE, 2)], hours=5)
    marginally_calmer = route_option("B", [(LOW, 100)], hours=8)

    assert recommend([faster, marginally_calmer]).route_id == "A"


def test_no_travel_miles_outrank_severe_miles():
    impassable = route_option("A", [(LOW, 90), (NO_TRAVEL, 10)], hours=5)
    severe = route_option("B", [(LOW, 50), (SEVERE, 50)], hours=6)

    result = recommend([impassable, severe])

    assert result.route_id == "B"
    assert result.advisory == "severe"
    assert "fewest No-Travel miles" in result.headline


def test_advises_against_travel_when_every_route_is_impassable():
    a = route_option("A", [(LOW, 70), (NO_TRAVEL, 30)], hours=5)
    b = route_option("B", [(LOW, 90), (NO_TRAVEL, 10)], hours=6)

    result = recommend([a, b])

    assert result.route_id == "B"
    assert result.advisory == "no_travel"
    assert result.headline.startswith("Do not travel as planned")


def test_advisory_reflects_the_recommended_routes_worst_stretch():
    assert recommend([route_option("A", [(LOW, 90), (HIGH, 10)], hours=5)]).advisory == "caution"
    assert recommend([route_option("A", [(MODERATE, 100)], hours=5)]).advisory == "clear"


def test_ranking_orders_every_route_by_the_same_rules():
    worst = route_option("A", [(SEVERE, 100)], hours=4)
    middle = route_option("B", [(HIGH, 100)], hours=4)
    best = route_option("C", [(LOW, 100)], hours=9)

    assert [route.id for route in rank([worst, middle, best])] == ["C", "B", "A"]


def test_single_route_is_recommended_as_the_only_option():
    result = recommend([route_option("A", [(LOW, 100)], hours=5)])

    assert result.route_id == "A"
    assert result.reasons == []
    assert "only route" in result.headline


def test_a_gap_of_seconds_is_not_reported_as_zero_minutes():
    a = route_option("A", [(LOW, 100)], hours=5)
    b = route_option("B", [(LOW, 100)], hours=5 + 20 / 3600)

    result = recommend([a, b])

    assert result.route_id == "A"
    assert "Route B carries equivalent risk but takes under a minute longer." in result.reasons
