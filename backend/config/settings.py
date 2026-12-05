"""Django settings for the weather-aware truck routing API.

The service is stateless: it has no database and keeps only a short-lived
in-process cache of upstream responses. Everything environment-specific is
read from environment variables so the same code runs locally and on a host.
"""
import os
import secrets
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent


def _env_list(name: str, default: str = "") -> list[str]:
    return [item.strip() for item in os.environ.get(name, default).split(",") if item.strip()]


def _env_float(name: str, default: float) -> float:
    return float(os.environ.get(name, default))


# Nothing is signed or stored (no sessions, no auth, no database), so a random
# per-process key is a safe default and the repo ships no key at all.
SECRET_KEY = os.environ.get("DJANGO_SECRET_KEY") or secrets.token_urlsafe(50)
DEBUG = os.environ.get("DJANGO_DEBUG", "false").lower() == "true"
ALLOWED_HOSTS = _env_list("DJANGO_ALLOWED_HOSTS", "localhost,127.0.0.1,.vercel.app")

INSTALLED_APPS = [
    "corsheaders",
    "rest_framework",
    "planner",
]

MIDDLEWARE = [
    "django.middleware.security.SecurityMiddleware",
    "corsheaders.middleware.CorsMiddleware",
    "django.middleware.gzip.GZipMiddleware",
    "django.middleware.common.CommonMiddleware",
]

ROOT_URLCONF = "config.urls"
WSGI_APPLICATION = "config.wsgi.application"

# No persistence: every answer is derived from live routing and forecast data.
DATABASES: dict = {}

CACHES = {
    "default": {
        "BACKEND": "django.core.cache.backends.locmem.LocMemCache",
        "OPTIONS": {"MAX_ENTRIES": 20_000},
    }
}

LANGUAGE_CODE = "en-us"
TIME_ZONE = "UTC"
USE_I18N = False
USE_TZ = True

CORS_ALLOWED_ORIGINS = _env_list("CORS_ALLOWED_ORIGINS", "http://localhost:5173,http://127.0.0.1:5173")
CORS_ALLOWED_ORIGIN_REGEXES = _env_list("CORS_ALLOWED_ORIGIN_REGEXES")

REST_FRAMEWORK = {
    "DEFAULT_AUTHENTICATION_CLASSES": [],
    "DEFAULT_PERMISSION_CLASSES": [],
    "UNAUTHENTICATED_USER": None,
    "DEFAULT_RENDERER_CLASSES": ["rest_framework.renderers.JSONRenderer"],
    "DEFAULT_PARSER_CLASSES": ["rest_framework.parsers.JSONParser"],
    "EXCEPTION_HANDLER": "planner.api.errors.exception_handler",
    # Every plan fans out to free public APIs; keep one client from draining their quotas.
    "DEFAULT_THROTTLE_CLASSES": ["rest_framework.throttling.AnonRateThrottle"],
    "DEFAULT_THROTTLE_RATES": {"anon": os.environ.get("API_THROTTLE_RATE", "120/min")},
}

# --- Upstream services -------------------------------------------------------
# All three are free and key-less, so the project runs with no setup. Each is
# wrapped behind a small provider class, so swapping one is a local change.
VALHALLA_URL = os.environ.get("VALHALLA_URL", "https://valhalla1.openstreetmap.de")
OSRM_URL = os.environ.get("OSRM_URL", "https://router.project-osrm.org")
OPEN_METEO_URL = os.environ.get("OPEN_METEO_URL", "https://api.open-meteo.com/v1/forecast")
PHOTON_URL = os.environ.get("PHOTON_URL", "https://photon.komoot.io/api/")
UPSTREAM_USER_AGENT = os.environ.get("UPSTREAM_USER_AGENT", "weather-aware-truck-routing/1.0")
UPSTREAM_TIMEOUT_S = _env_float("UPSTREAM_TIMEOUT_S", 25.0)

# --- Planner behaviour -------------------------------------------------------
# "gust" classifies wind on forecast gusts, "sustained" on the 10 m mean wind.
WIND_RISK_BASIS = os.environ.get("WIND_RISK_BASIS", "gust")
WEATHER_CACHE_TTL_S = int(os.environ.get("WEATHER_CACHE_TTL_S", 600))
GEOCODE_CACHE_TTL_S = int(os.environ.get("GEOCODE_CACHE_TTL_S", 86_400))

LOGGING = {
    "version": 1,
    "disable_existing_loggers": False,
    "handlers": {"console": {"class": "logging.StreamHandler"}},
    "root": {"handlers": ["console"], "level": os.environ.get("LOG_LEVEL", "INFO")},
    # httpx logs every request URL at INFO; forecast URLs carry hundreds of coordinates.
    "loggers": {"httpx": {"level": "WARNING"}},
}
