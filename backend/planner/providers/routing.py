"""Routing engines.

Two public, key-less engines sit behind one interface:

* Valhalla with its truck profile is preferred: truck speeds, truck
  restrictions and the vehicle weight all shape the route and its ETAs.
* OSRM is the fallback. It has no truck profile, but it has no distance cap
  (the public Valhalla server stops at 1,500 km) and keeps the app usable if
  Valhalla is down.

Both return `RoutePath` objects with cumulative distance and driving time per
vertex, which is what lets the planner compute an ETA at any mileage.
"""
from __future__ import annotations

import re
from collections import Counter
from typing import Protocol

from django.conf import settings

from ..domain import polyline
from ..domain.geo import LatLon, cumulative_miles
from ..domain.models import RoutePath
from .http import UpstreamError, request_json

# Shapes are kept at 5 decimals (~1 m), the precision they are sent to the client in.
COORD_DECIMALS = 5


class RoutingError(Exception):
    """Base class for routing failures."""


class NoRouteFound(RoutingError):
    """The engine understood the request but there is no drivable route."""


class RouteTooLong(RoutingError):
    """The trip exceeds what this engine accepts."""


class RoutingUnavailable(RoutingError):
    """The engine could not be reached or failed."""


class RoutingProvider(Protocol):
    name: str

    def routes(
        self,
        origin: LatLon,
        destination: LatLon,
        *,
        via: LatLon | None = None,
        alternates: int = 0,
        gross_weight_tons: float | None = None,
    ) -> list[RoutePath]:
        """Routes from origin to destination, optionally forced through `via`."""
        ...


def build_path(coords: list[LatLon], seconds: list[float], roads: list[str], provider: str) -> RoutePath:
    rounded = [(round(lat, COORD_DECIMALS), round(lon, COORD_DECIMALS)) for lat, lon in coords]
    return RoutePath(
        coords=rounded,
        miles=cumulative_miles(rounded),
        seconds=seconds,
        roads=tuple(roads),
        provider=provider,
    )


_DIRECTION_SUFFIX = re.compile(r"\s+(North|South|East|West|Expr|Express|Local)$", re.IGNORECASE)
_NUMBERED_ROAD = re.compile(r"^([A-Z]{1,3})[ -]?(\d+[A-Z]?)$")


def normalize_road_name(name: str) -> str:
    """'I 80 East' -> 'I-80', 'US 36' -> 'US-36'; other names pass through."""
    name = _DIRECTION_SUFFIX.sub("", name.strip())
    match = _NUMBERED_ROAD.match(name)
    return f"{match.group(1)}-{match.group(2)}" if match else name


# A road must carry at least this share of the trip to be named in its label.
MIN_ROAD_SHARE = 0.08


def major_roads(miles_by_name: Counter, limit: int = 3) -> list[str]:
    """The roads that carry a meaningful share of the trip, longest first, numbered highways preferred."""
    ranked = [name for name, _ in miles_by_name.most_common()]
    highways = [name for name in ranked if _NUMBERED_ROAD.match(name)] or ranked
    total = sum(miles_by_name.values())
    significant = [name for name in highways if miles_by_name[name] >= total * MIN_ROAD_SHARE]
    return (significant or highways[:1])[:limit]


class ValhallaProvider:
    name = "valhalla"

    # https://valhalla.github.io/valhalla/api/turn-by-turn/api-reference/#http-status-codes-and-error-messages
    _TOO_LONG_CODES = {154}
    _NO_ROUTE_CODES = {170, 171, 441, 442, 443, 444}

    def __init__(self, base_url: str | None = None):
        self.base_url = (base_url or settings.VALHALLA_URL).rstrip("/")

    def routes(self, origin, destination, *, via=None, alternates=0, gross_weight_tons=None):
        locations = [{"lat": origin[0], "lon": origin[1]}]
        if via is not None:
            # "through" forbids a U-turn at the waypoint, and snapping it to a
            # main road keeps the detour on roads a truck would actually use.
            locations.append(
                {"lat": via[0], "lon": via[1], "type": "through", "search_filter": {"min_road_class": "primary"}}
            )
        locations.append({"lat": destination[0], "lon": destination[1]})

        body: dict = {
            "locations": locations,
            "costing": "truck",
            "units": "miles",
            "directions_type": "maneuvers",
        }
        if gross_weight_tons:
            body["costing_options"] = {"truck": {"weight": round(gross_weight_tons, 2)}}
        if alternates and via is None:
            body["alternates"] = alternates

        try:
            status, data = request_json("Valhalla", "POST", f"{self.base_url}/route", json=body, ok_statuses=(200, 400))
        except UpstreamError as exc:
            raise RoutingUnavailable(str(exc)) from exc
        if status == 400:
            code = data.get("error_code")
            message = data.get("error", "request rejected")
            if code in self._TOO_LONG_CODES:
                raise RouteTooLong(message)
            if code in self._NO_ROUTE_CODES:
                raise NoRouteFound(message)
            raise RoutingUnavailable(f"Valhalla: {message}")

        trips = [data["trip"], *(alt["trip"] for alt in data.get("alternates") or [])]
        return [self._to_path(trip) for trip in trips]

    def _to_path(self, trip: dict) -> RoutePath:
        coords: list[LatLon] = []
        seconds: list[float] = []
        road_miles: Counter = Counter()
        elapsed = 0.0
        for leg in trip["legs"]:
            shape = polyline.decode(leg["shape"], precision=6)
            leg_miles = cumulative_miles(shape)
            leg_seconds = [elapsed] * len(shape)
            for maneuver in leg["maneuvers"]:
                begin, end = maneuver["begin_shape_index"], maneuver["end_shape_index"]
                duration = maneuver["time"]
                span = leg_miles[end] - leg_miles[begin]
                # Valhalla times a maneuver as a whole; spread it over the
                # maneuver's vertices in proportion to distance.
                for i in range(begin, end + 1):
                    share = (leg_miles[i] - leg_miles[begin]) / span if span > 0 else 1.0
                    leg_seconds[i] = elapsed + duration * share
                elapsed += duration
                if maneuver.get("street_names"):
                    road_miles[normalize_road_name(maneuver["street_names"][0])] += maneuver["length"]
            # Consecutive legs share their joining vertex.
            skip = 1 if coords else 0
            coords.extend(shape[skip:])
            seconds.extend(leg_seconds[skip:])
        return build_path(coords, seconds, major_roads(road_miles), self.name)


class OsrmProvider:
    name = "osrm"

    def __init__(self, base_url: str | None = None):
        self.base_url = (base_url or settings.OSRM_URL).rstrip("/")

    def routes(self, origin, destination, *, via=None, alternates=0, gross_weight_tons=None):
        points = [origin, *([via] if via is not None else []), destination]
        path = ";".join(f"{lon:.5f},{lat:.5f}" for lat, lon in points)
        params = {
            "overview": "full",
            "geometries": "polyline6",
            "annotations": "duration",
            "steps": "false",
            "continue_straight": "true",
            "alternatives": str(alternates) if alternates and via is None else "false",
        }
        try:
            status, data = request_json(
                "OSRM", "GET", f"{self.base_url}/route/v1/driving/{path}", params=params, ok_statuses=(200, 400)
            )
        except UpstreamError as exc:
            raise RoutingUnavailable(str(exc)) from exc
        if data.get("code") in {"NoRoute", "NoSegment"}:
            raise NoRouteFound(data.get("message", "no route"))
        if status != 200 or data.get("code") != "Ok":
            raise RoutingUnavailable(f"OSRM: {data.get('message') or data.get('code')}")
        return [self._to_path(route) for route in data["routes"]]

    def _to_path(self, route: dict) -> RoutePath:
        coords = polyline.decode(route["geometry"], precision=6)
        segment_seconds = [s for leg in route["legs"] for s in leg["annotation"]["duration"]]
        if len(segment_seconds) == len(coords) - 1:
            seconds = [0.0]
            for value in segment_seconds:
                seconds.append(seconds[-1] + value)
        else:
            # Annotations did not line up with the shape: assume constant speed.
            miles = cumulative_miles(coords)
            total = miles[-1] or 1.0
            seconds = [route["duration"] * mile / total for mile in miles]
        return build_path(coords, seconds, [], self.name)


def default_providers() -> list[RoutingProvider]:
    return [ValhallaProvider(), OsrmProvider()]
