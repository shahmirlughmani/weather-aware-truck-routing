"""Hourly forecasts from Open-Meteo (free, key-less, global, units selectable).

One request can carry many locations, so a whole route's checkpoints are
fetched in a handful of calls. Results are cached briefly per location.
"""
from __future__ import annotations

import math
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta

from django.conf import settings
from django.core.cache import cache

from ..domain.geo import LatLon, lerp
from ..domain.models import WeatherSample
from ..domain.risk import RAIN_DECIMALS, SNOW_DECIMALS, WIND_DECIMALS, round_reading
from .http import UpstreamError, request_json

HOURLY_VARIABLES = (
    "wind_speed_10m",
    "wind_gusts_10m",
    "rain",
    "showers",
    "snowfall",
    "temperature_2m",
    "weather_code",
)
# Open-Meteo publishes 16 forecast days; the last hour served is day 15, 23:00 UTC.
FORECAST_DAYS = 16
BATCH_SIZE = 100
MAX_PARALLEL_REQUESTS = 4
# Forecast models are far coarser than ~1 km, so nearby points share a lookup.
LOCATION_DECIMALS = 2


class WeatherUnavailable(Exception):
    """The forecast service failed or refused the request."""


@dataclass(frozen=True)
class HourlyForecast:
    """Hourly series for one location. Index 0 is `start` (UTC, top of the hour).

    Open-Meteo stamps an hour's precipitation and peak gust at the *end* of
    that hour, while wind speed and temperature are instantaneous.
    """

    start: datetime
    wind_mph: list[float | None]
    gust_mph: list[float | None]
    rain_in: list[float | None]
    snow_in: list[float | None]
    temp_f: list[float | None]
    weather_code: list[int | None]

    def __len__(self) -> int:
        return len(self.wind_mph)

    def at(self, when: datetime) -> WeatherSample | None:
        """Conditions the truck meets at `when`; None outside the forecast.

        Hourly totals (rain, snow, gusts) come from the hour containing
        `when`; instantaneous values are interpolated between the two
        surrounding hours. Wind, rain and snow are rounded to the precision
        of the risk table, so the rules judge the figures that are displayed.
        """
        hours = (when - self.start).total_seconds() / 3600
        if hours < 0 or hours > len(self) - 1:
            return None
        before = math.floor(hours)
        after = math.ceil(hours)
        t = hours - before
        wind = _interpolate(self.wind_mph[before], self.wind_mph[after], t)
        rain, snow = self.rain_in[after], self.snow_in[after]
        if wind is None or rain is None or snow is None:
            return None
        gust = self.gust_mph[after]
        return WeatherSample(
            wind_mph=round_reading(wind, WIND_DECIMALS),
            gust_mph=round_reading(gust if gust is not None else wind, WIND_DECIMALS),
            rain_in_hr=round_reading(rain, RAIN_DECIMALS),
            snow_in_hr=round_reading(snow, SNOW_DECIMALS),
            temp_f=_interpolate(self.temp_f[before], self.temp_f[after], t),
            weather_code=self.weather_code[after],
        )


def _interpolate(a: float | None, b: float | None, t: float) -> float | None:
    if a is None or b is None:
        return a if b is None else b
    return lerp(a, b, t)


def floor_hour(moment: datetime) -> datetime:
    return moment.astimezone(UTC).replace(minute=0, second=0, microsecond=0)


def ceil_hour(moment: datetime) -> datetime:
    floored = floor_hour(moment)
    return floored if floored == moment else floored + timedelta(hours=1)


def forecast_horizon(now: datetime | None = None) -> datetime:
    """The last hour Open-Meteo can currently serve."""
    today = (now or datetime.now(UTC)).astimezone(UTC).replace(hour=0, minute=0, second=0, microsecond=0)
    return today + timedelta(days=FORECAST_DAYS) - timedelta(hours=1)


class OpenMeteoProvider:
    def __init__(self, base_url: str | None = None):
        self.base_url = base_url or settings.OPEN_METEO_URL

    def forecasts(self, points: list[LatLon], start: datetime, end: datetime) -> list[HourlyForecast | None]:
        """Hourly forecasts covering `start`..`end` for each point, in order.

        An entry is None when the service has no data for that location.
        """
        start = floor_hour(start)
        end = min(ceil_hour(end), forecast_horizon())
        if end < start:
            return [None] * len(points)

        keys = [(round(lat, LOCATION_DECIMALS), round(lon, LOCATION_DECIMALS)) for lat, lon in points]
        window = f"{start:%Y%m%d%H}-{end:%Y%m%d%H}"
        cache_keys = {key: f"wx:{key[0]}:{key[1]}:{window}" for key in set(keys)}
        cached = cache.get_many(cache_keys.values())
        found = {key: cached[name] for key, name in cache_keys.items() if name in cached}

        missing = [key for key in cache_keys if key not in found]
        if missing:
            batches = [missing[i : i + BATCH_SIZE] for i in range(0, len(missing), BATCH_SIZE)]
            with ThreadPoolExecutor(max_workers=MAX_PARALLEL_REQUESTS) as pool:
                results = list(pool.map(lambda batch: self._fetch(batch, start, end), batches))
            fresh = {key: forecast for batch, result in zip(batches, results) for key, forecast in zip(batch, result)}
            cache.set_many(
                {cache_keys[key]: forecast for key, forecast in fresh.items() if forecast is not None},
                timeout=settings.WEATHER_CACHE_TTL_S,
            )
            found.update(fresh)
        return [found.get(key) for key in keys]

    def _fetch(self, points: list[LatLon], start: datetime, end: datetime) -> list[HourlyForecast | None]:
        params = {
            "latitude": ",".join(str(lat) for lat, _ in points),
            "longitude": ",".join(str(lon) for _, lon in points),
            "hourly": ",".join(HOURLY_VARIABLES),
            "wind_speed_unit": "mph",
            "precipitation_unit": "inch",
            "temperature_unit": "fahrenheit",
            "timeformat": "unixtime",
            "timezone": "GMT",
            "start_hour": f"{start:%Y-%m-%dT%H:%M}",
            "end_hour": f"{end:%Y-%m-%dT%H:%M}",
        }
        try:
            status, data = request_json("Open-Meteo", "GET", self.base_url, params=params, ok_statuses=(200, 400, 429))
        except UpstreamError as exc:
            raise WeatherUnavailable(str(exc)) from exc
        if status == 429:
            raise WeatherUnavailable("Open-Meteo rate limit reached; try again in a minute")
        if status == 400:
            raise WeatherUnavailable(f"Open-Meteo rejected the request: {data.get('reason', 'unknown reason')}")

        locations = data if isinstance(data, list) else [data]
        if len(locations) != len(points):
            raise WeatherUnavailable("Open-Meteo returned an unexpected number of locations")
        return [self._parse(location) for location in locations]

    @staticmethod
    def _parse(location: dict) -> HourlyForecast | None:
        hourly = location.get("hourly") or {}
        times = hourly.get("time") or []
        if not times:
            return None
        rain, showers = hourly["rain"], hourly["showers"]
        return HourlyForecast(
            start=datetime.fromtimestamp(times[0], UTC),
            wind_mph=hourly["wind_speed_10m"],
            gust_mph=hourly["wind_gusts_10m"],
            # Liquid precipitation = stratiform rain + convective showers.
            rain_in=[None if r is None or s is None else r + s for r, s in zip(rain, showers)],
            snow_in=hourly["snowfall"],
            temp_f=hourly["temperature_2m"],
            weather_code=hourly["weather_code"],
        )
