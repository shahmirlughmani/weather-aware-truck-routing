"""Place search for the origin/destination boxes, backed by Photon (OpenStreetMap)."""
from __future__ import annotations

from dataclasses import dataclass

from django.conf import settings
from django.core.cache import cache

from .http import UpstreamError, request_json

# Search results lean towards the continental US, where the app's units apply.
_BIAS = {"lat": 39.5, "lon": -98.35, "zoom": 3, "location_bias_scale": 0.4}
_LAYERS = ("house", "street", "locality", "district", "city")


class GeocodingUnavailable(Exception):
    """The place search service failed."""


@dataclass(frozen=True)
class Place:
    label: str
    lat: float
    lon: float
    kind: str


class PhotonGeocoder:
    def __init__(self, base_url: str | None = None):
        self.base_url = base_url or settings.PHOTON_URL

    def search(self, query: str, limit: int = 6) -> list[Place]:
        query = " ".join(query.split())
        cache_key = f"geo:{limit}:{query.lower()}"
        places = cache.get(cache_key)
        if places is None:
            places = self._search(query, limit)
            cache.set(cache_key, places, timeout=settings.GEOCODE_CACHE_TTL_S)
        return places

    def _search(self, query: str, limit: int) -> list[Place]:
        params = {"q": query, "limit": limit + 2, "lang": "en", "layer": list(_LAYERS), **_BIAS}
        try:
            _, data = request_json("Photon", "GET", self.base_url, params=params)
        except UpstreamError as exc:
            raise GeocodingUnavailable(str(exc)) from exc

        places: list[Place] = []
        seen: set[str] = set()
        for feature in data.get("features", []):
            properties = feature.get("properties", {})
            label = _label(properties)
            if not label or label in seen:
                continue
            seen.add(label)
            lon, lat = feature["geometry"]["coordinates"][:2]
            places.append(Place(label=label, lat=lat, lon=lon, kind=properties.get("type", "place")))
        return places[:limit]


def _label(properties: dict) -> str:
    """'1600 Blake St, Denver, Colorado, USA' style label from Photon's address parts."""
    name = properties.get("name")
    street = properties.get("street")
    if properties.get("housenumber") and street:
        street = f"{properties['housenumber']} {street}"
    country = "USA" if properties.get("countrycode") == "US" else properties.get("country")
    parts = [name, street, properties.get("city"), properties.get("state"), country]
    unique: list[str] = []
    for part in parts:
        if part and part not in unique:
            unique.append(part)
    return ", ".join(unique)
