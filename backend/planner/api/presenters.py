"""Turns planner results into the JSON the client consumes."""
from __future__ import annotations

from datetime import datetime, timedelta

from ..domain import polyline
from ..domain.models import AssessedCheckpoint, RiskLevel, RouteOption
from ..providers.geocoding import Place
from ..providers.routing import COORD_DECIMALS
from ..services.corridor import SCORE_SCALE, CorridorForecast
from ..services.trip_planner import TripPlan


def _iso(moment: datetime) -> str:
    return moment.isoformat().replace("+00:00", "Z")


def present_plan(plan: TripPlan) -> dict:
    ranks = {route_id: position for position, route_id in enumerate(plan.recommendation.ranking, start=1)}
    return {
        "departure": _iso(plan.request.departure),
        "load_weight_lb": plan.request.load_lb,
        "sample_interval_mi": plan.interval_mi,
        "routing_provider": plan.routing_provider,
        "wind_basis": plan.wind_basis,
        "routes": [_present_route(route, ranks[route.id], plan.request.departure) for route in plan.routes],
        "recommendation": {
            "route_id": plan.recommendation.route_id,
            "ranking": plan.recommendation.ranking,
            "advisory": plan.recommendation.advisory,
            "headline": plan.recommendation.headline,
            "reasons": plan.recommendation.reasons,
        },
        "warnings": plan.warnings,
    }


def _present_route(route: RouteOption, rank: int, departure: datetime) -> dict:
    summary = route.summary
    miles = {level.key: round(summary.miles_by_level[level], 1) for level in RiskLevel}
    miles["unknown"] = round(summary.unknown_miles, 1)
    return {
        "id": route.id,
        "label": route.label,
        "rank": rank,
        "distance_mi": round(route.path.distance_mi, 1),
        "duration_s": round(route.path.duration_s),
        "arrival": _iso(departure + timedelta(seconds=route.path.duration_s)),
        "geometry": polyline.encode(route.path.coords, COORD_DECIMALS),
        "summary": {
            "miles": miles,
            "average_risk": round(summary.average_risk, 2),
            "max_level": summary.max_level,
        },
        "checkpoints": [_present_checkpoint(item) for item in route.checkpoints],
    }


def _present_checkpoint(item: AssessedCheckpoint) -> dict:
    checkpoint, weather, risk = item.checkpoint, item.weather, item.risk
    return {
        "index": checkpoint.index,
        "mile": round(checkpoint.mile, 1),
        "lat": round(checkpoint.position[0], 5),
        "lon": round(checkpoint.position[1], 5),
        "elapsed_s": round(checkpoint.elapsed_s),
        "eta": _iso(checkpoint.eta),
        "span_mi": [round(checkpoint.span[0], 2), round(checkpoint.span[1], 2)],
        "weather": weather
        and {
            "wind_mph": round(weather.wind_mph, 1),
            "gust_mph": round(weather.gust_mph, 1),
            "rain_in_hr": round(weather.rain_in_hr, 3),
            "snow_in_hr": round(weather.snow_in_hr, 2),
            "temp_f": None if weather.temp_f is None else round(weather.temp_f),
            "weather_code": weather.weather_code,
        },
        "risk": risk
        and {
            "level": risk.level,
            "wind": risk.wind,
            "rain": risk.rain,
            "snow": risk.snow,
            "load_rule_applied": risk.load_rule_applied,
            "reason": risk.reason,
        },
    }


def present_corridor(forecast: CorridorForecast) -> dict:
    grid = forecast.grid
    return {
        "grid": {
            "west": round(grid.west, 5),
            "south": round(grid.south, 5),
            "east": round(grid.east, 5),
            "north": round(grid.north, 5),
            "cols": grid.cols,
            "rows": grid.rows,
        },
        "nodes": grid.nodes,
        "start": _iso(forecast.start),
        "hours": forecast.hours,
        "score_scale": SCORE_SCALE,
        "layers": forecast.layers,
    }


def present_place(place: Place) -> dict:
    return {"label": place.label, "lat": place.lat, "lon": place.lon, "kind": place.kind}
