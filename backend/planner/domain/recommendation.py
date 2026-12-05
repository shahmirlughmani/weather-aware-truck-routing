"""Choosing the route to recommend.

The brief ranks routes by, in order: fewest Severe miles, fewest High miles,
lowest average risk, shortest travel time. Two details make that robust:

* No-Travel miles are compared first. No Travel is worse than Severe, so a
  route must not win on "Severe miles" by being impassable instead.
* Each criterion has a tolerance. A later criterion only gets a say among the
  routes that are effectively tied on the earlier ones, and "effectively"
  matters: without it a route with a 0.01 lower average risk would beat one
  that is three hours faster. This is what balances risk against time.
"""
from __future__ import annotations

from collections.abc import Callable, Sequence
from dataclasses import dataclass

from .models import RouteOption


@dataclass(frozen=True)
class Criterion:
    key: str
    tolerance: float
    value: Callable[[RouteOption], float]


NO_TRAVEL_MILES = Criterion("no_travel_miles", 0.5, lambda r: r.summary.no_travel_miles)
SEVERE_MILES = Criterion("severe_miles", 0.5, lambda r: r.summary.severe_miles)
HIGH_MILES = Criterion("high_miles", 0.5, lambda r: r.summary.high_miles)
# Risk is averaged on a 0-4 scale; 0.05 is about 1% of the route sitting one level higher.
AVERAGE_RISK = Criterion("average_risk", 0.05, lambda r: r.summary.average_risk)
TRAVEL_TIME = Criterion("travel_time", 0.0, lambda r: r.duration_s)

CRITERIA = (NO_TRAVEL_MILES, SEVERE_MILES, HIGH_MILES, AVERAGE_RISK, TRAVEL_TIME)

_MILES_LABEL = {
    NO_TRAVEL_MILES.key: "No-Travel",
    SEVERE_MILES.key: "Severe",
    HIGH_MILES.key: "High-risk",
}


@dataclass(frozen=True)
class Recommendation:
    route_id: str
    ranking: list[str]
    advisory: str  # "clear" | "caution" | "severe" | "no_travel"
    headline: str
    reasons: list[str]


def select_best(routes: Sequence[RouteOption]) -> tuple[RouteOption, dict[str, Criterion]]:
    """The preferred route, plus the criterion on which each other route was ruled out.

    Routes that stay tied with the winner on every criterion are absent from
    the mapping; the winner is then simply the first of them.
    """
    candidates = list(routes)
    ruled_out: dict[str, Criterion] = {}
    for criterion in CRITERIA:
        best = min(criterion.value(route) for route in candidates)
        kept = []
        for route in candidates:
            if criterion.value(route) - best <= criterion.tolerance:
                kept.append(route)
            else:
                ruled_out[route.id] = criterion
        candidates = kept
    return candidates[0], ruled_out


def rank(routes: Sequence[RouteOption]) -> list[RouteOption]:
    """All routes from most to least preferred."""
    remaining = list(routes)
    ordered = []
    while remaining:
        best, _ = select_best(remaining)
        ordered.append(best)
        remaining.remove(best)
    return ordered


def recommend(routes: Sequence[RouteOption]) -> Recommendation:
    if not routes:
        raise ValueError("at least one route is required")
    winner, ruled_out = select_best(routes)
    others = [route for route in routes if route.id != winner.id]

    reasons = [_reason(winner, other, ruled_out.get(other.id)) for other in others]
    fastest = min(routes, key=lambda r: r.duration_s)
    if fastest.id != winner.id:
        extra = winner.duration_s - fastest.duration_s
        reasons.append(f"Trade-off: {_duration(extra)} longer than the fastest option (Route {fastest.id}).")

    advisory = _advisory(winner)
    return Recommendation(
        route_id=winner.id,
        ranking=[route.id for route in rank(routes)],
        advisory=advisory,
        headline=_headline(winner, others, ruled_out, advisory),
        reasons=reasons,
    )


def _advisory(winner: RouteOption) -> str:
    summary = winner.summary
    if summary.no_travel_miles > 0:
        return "no_travel"
    if summary.severe_miles > 0:
        return "severe"
    if summary.high_miles > 0:
        return "caution"
    return "clear"


def _headline(winner: RouteOption, others: list[RouteOption], ruled_out: dict[str, Criterion], advisory: str) -> str:
    name = f"Route {winner.id}"
    if advisory == "no_travel":
        if not others:
            return f"Do not travel as planned: {name} crosses No-Travel conditions. Delay departure."
        return f"Do not travel as planned: every route crosses No-Travel conditions. {name} is the least exposed."
    if not others:
        return f"{name} is the only route found for this trip."
    deciding = {criterion.key for criterion in ruled_out.values()}
    if not deciding:
        return f"{name} is recommended: all routes are equivalent on risk and time."
    if deciding == {TRAVEL_TIME.key}:
        return f"{name} is recommended: weather risk is equivalent on all routes, and it is the fastest."
    for criterion in (NO_TRAVEL_MILES, SEVERE_MILES, HIGH_MILES):
        if criterion.key in deciding:
            return f"{name} is recommended: it has the fewest {_MILES_LABEL[criterion.key]} miles."
    if TRAVEL_TIME.key in deciding:
        return f"{name} is recommended: lowest average risk, and the fastest of the routes that match it."
    return f"{name} is recommended: it has the lowest average weather risk."


def _reason(winner: RouteOption, other: RouteOption, criterion: Criterion | None) -> str:
    if criterion is None:
        return f"Route {other.id} is equivalent on risk and travel time."
    mine, theirs = criterion.value(winner), criterion.value(other)
    if criterion.key in _MILES_LABEL:
        label = _MILES_LABEL[criterion.key]
        return f"Route {other.id} has {theirs:.0f} mi of {label} conditions vs {mine:.0f} mi here."
    if criterion is AVERAGE_RISK:
        return f"Route {other.id} has a higher average risk ({theirs:.2f} vs {mine:.2f} on a 0-4 scale)."
    return f"Route {other.id} carries equivalent risk but takes {_duration(theirs - mine)} longer."


def _duration(seconds: float) -> str:
    minutes = round(seconds / 60)
    if minutes < 1:
        return "under a minute"
    hours, minutes = divmod(minutes, 60)
    if hours and minutes:
        return f"{hours} h {minutes} min"
    return f"{hours} h" if hours else f"{minutes} min"
