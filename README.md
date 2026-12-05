# Weather-Aware Truck Routing

A React + Django app that helps a truck driver pick the safest route for a trip. It finds three route options, checks the forecast at every checkpoint **for the moment the truck will be there**, scores the weather against the load, and recommends a route.

**Live demo:** https://weather-aware-truck-routing-roan.vercel.app

![Three route options from Denver to Chicago, scored against a wind storm](docs/screenshot.jpg)

*Denver → Chicago with a 45,000 lb load, departing into a Plains wind storm. Every route crosses No-Travel wind for that load, so the app says not to travel as planned and names the least exposed route.*

## What it does

| Brief | Where it is in the app |
| --- | --- |
| Origin, destination, departure time, load weight | Trip form with place search, load presets and one-click example trips |
| 3 route options from a routing API | Valhalla truck routing, topped up with via-point detours when the engine offers fewer than three |
| Weather every 10 / 25 / 50 miles at the truck's ETA | Checkpoint interval selector; each checkpoint uses the forecast hour the truck arrives in |
| Risk from the wind / rain / snow table and the load rules | Checkpoint table and map popups show the reading, the level and the rule that set it |
| Recommend a route balancing risk and travel time | Recommendation banner with the deciding reason for each rejected route |
| Routes, checkpoints, risk levels, ETAs and summaries on a map | Risk-coloured route lines, checkpoint dots, ETA labels, route cards with a mile-by-mile risk strip |
| Weather heatmap along the corridor with a 0–48 h slider | Animated heatmap (overall risk, wind, rain or snow) with play/pause; truck markers move with the slider |

## Run it locally

Requirements: Python 3.12+ and Node 20+. No API keys, accounts or database are needed.

```bash
# 1. API (http://127.0.0.1:8000)
cd backend
python -m venv .venv
.venv/Scripts/activate            # macOS/Linux: source .venv/bin/activate
pip install -r requirements-dev.txt
python manage.py runserver

# 2. Web app (http://localhost:5173), in a second terminal
cd frontend
npm install
npm run dev
```

The Vite dev server proxies `/api` to the Django server, so the browser talks to one origin.

### Tests

```bash
cd backend && python -m pytest      # 131 tests: rules, sampling, ranking, providers, API
cd frontend && npm test             # 32 tests: geometry, route stretches, heatmap field, forecast clock
cd frontend && npm run build        # type-check and production build
```

The backend tests never touch the network: routing, weather and geocoding are faked at the provider boundary.

## How a trip is planned

```
origin, destination, departure, load
        │
        ▼
1. Route options      Valhalla (truck profile, load + tractor/trailer weight)
        │             → alternates → detours via offset points until there are three
        ▼
2. Checkpoints        origin, every 10/25/50 mi, destination
        │             ETA at each from the routing engine's own segment times
        ▼
3. Forecast at ETA    Open-Meteo hourly forecast, all checkpoints in a few batched calls
        │
        ▼
4. Risk               wind / rain / snow bands, then the load rules → worst of the three
        │
        ▼
5. Summary            each checkpoint stands for the stretch of road nearest to it,
        │             so risk is measured in miles
        ▼
6. Recommendation     No-Travel miles → Severe miles → High miles → average risk → time
```

The heatmap is a second, independent request (`POST /api/weather/corridor/`), so the routes appear without waiting for it.

## Rules and the decisions behind them

The brief leaves some details open. These are the choices made, each in one place in the code and covered by tests.

**Risk bands** (`backend/planner/domain/risk.py`)

| | Low | Moderate | High | Severe | No Travel |
| --- | --- | --- | --- | --- | --- |
| Wind (mph) | < 25 | 25–34 | 35–44 | 45–54 | ≥ 55 |
| Rain (in/hr) | < 0.10 | 0.10–0.25 | 0.25–0.50 | 0.50–1.00 | > 1.00 |
| Snow (in/hr) | < 0.5 | 0.5–1.0 | 1.0–2.0 | 2.0–3.0 | > 3.0 |

Load rules: 45–54 mph with more than 30,000 lb → No Travel; 35–44 mph with more than 40,000 lb → Severe; ≥ 55 mph → No Travel for any load. A checkpoint's risk is the worst of its wind, rain and snow levels.

- **The reading shown is the reading judged.** Forecast values are rounded to the table's precision (whole mph, 0.01 in of rain, 0.1 in of snow) before they are classified. A gust displayed as 45 mph is never quietly treated as 44.6.
- **Shared boundaries go to the higher band.** Rain of exactly 0.25 in/hr is High. The No Travel column is taken literally: wind is "≥ 55", rain and snow are "> 1.00" and "> 3.0".
- **Wind means gusts by default.** Gusts are what tip a high-sided trailer, and 55 mph matches gust-based high-wind warnings. Set `WIND_RISK_BASIS=sustained` to use sustained wind instead. The UI labels which one is in use.
- **Load weight is cargo weight**, compared directly with the 30,000 / 40,000 lb rules. For the routing engine it is converted to gross weight by adding 35,000 lb for the tractor and empty trailer.

**Weather at the truck's ETA** (`backend/planner/providers/weather.py`)

- Rain, snow and peak gust are hourly totals, so they come from the forecast hour that contains the ETA. Sustained wind and temperature are instantaneous and are interpolated between the two surrounding hours.
- Rain is Open-Meteo's `rain + showers` (convective rain is still rain on the windshield).
- ETAs assume continuous driving at the routing engine's truck speeds. Rest stops and hours-of-service breaks are not modelled.

**Checkpoints and miles** (`backend/planner/domain/sampling.py`)

- Checkpoints sit at the origin, at every interval, and at the destination. A regular checkpoint that would land within 20% of an interval of the destination is dropped in favour of the destination.
- Each checkpoint's reading covers the road from halfway to the previous checkpoint to halfway to the next. These spans tile the route exactly, which is what makes "fewest Severe miles" a measurable quantity.
- Very long trips are capped at 400 checkpoints per plan: the interval widens to the next option and the response says so.

**Recommendation** (`backend/planner/domain/recommendation.py`)

The brief's order is fewest Severe miles, fewest High miles, lowest average risk, shortest travel time. Two additions make that order behave:

- **No-Travel miles are compared first.** Otherwise a route could "win" on Severe miles by being impassable instead.
- **Each step has a tolerance** (0.5 mi for the mile counts, 0.05 for average risk on its 0–4 scale). A later criterion only decides among routes that are effectively tied on the earlier ones. Without this, a route with 0.01 lower average risk would beat one that is three hours faster. This is how risk is balanced against travel time.

If even the best route crosses No-Travel conditions, the app says so plainly ("Do not travel as planned") rather than presenting it as a normal recommendation.

**Three route options** (`backend/planner/services/route_options.py`)

Routing engines often return only one or two alternates for a long trip. Missing options are built by routing through a point offset to either side of the fastest route (15%, then 30% of the trip length). A detour is kept only if it is at most 1.6× the fastest time, shares at most 80% of its road with an existing option, and does not double back on itself. If no three distinct routes exist, the app shows fewer and says why.

## Architecture

```
backend/
  config/                Django project: settings (all from environment), urls, wsgi
  planner/
    domain/              Pure Python, no I/O: risk rules, sampling, recommendation, geometry
    providers/           Third-party services behind small interfaces: routing, weather, geocoding
    services/            Use cases: route options, trip planning, corridor heatmap
    api/                 DRF views, request validation, JSON presenters, error mapping
    tests/
frontend/
  src/
    api/                 Typed client for the Django API
    lib/                 Pure logic: geometry, risk stretches, heatmap field, forecast clock
    components/
      trip/              Trip form and place search
      routes/            Recommendation, route cards, risk strip, checkpoint table
      map/               MapLibre map: one hook per layer group
      forecast/          Slider, playback, layer picker, legend
api/index.py             Vercel entry point for the Django API
```

The backend is stateless: no database, only a short in-process cache of forecast and geocoding responses. Everything that could differ per environment is an environment variable with a working default (`backend/.env.example`).

### API

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/places/?q=denver` | Place search for the origin and destination fields |
| `POST` | `/api/trips/plan/` | Routes, checkpoints with weather and risk, summaries, recommendation |
| `POST` | `/api/weather/corridor/` | Hourly risk grid along the corridor for the heatmap |
| `GET` | `/api/health/` | Liveness check |

```jsonc
// POST /api/trips/plan/
{
  "origin": { "lat": 39.7392, "lon": -104.9903 },
  "destination": { "lat": 41.8781, "lon": -87.6298 },
  "departure": "2026-12-06T11:00:00Z",   // up to 10 days ahead
  "load_weight_lb": 45000,
  "sample_interval_mi": 25               // 10, 25 or 50
}
```

Errors come back as `{ "code": "...", "detail": "..." }` with `422` for a trip that cannot be routed, `502` when an upstream service fails and `400` with per-field messages for invalid input.

### Map and heatmap performance

- **The slider does not re-render React.** The forecast time lives in a small external store (`lib/forecastClock.ts`). The map layers subscribe to it directly; only the time label and the truck cursors read it through `useSyncExternalStore`.
- **The heatmap is one small texture.** The server sends a coarse grid of risk scores per hour (about 150 points × 50 hours × 4 layers, 70–95 KB). The client interpolates between hours, resamples with a bicubic filter onto a canvas of at most 480 px, and hands that canvas to MapLibre as an image source. Drawing a frame takes about 2 ms, so dragging and playback stay smooth.
- **Soft corridor edges.** Opacity falls off with distance from the nearest forecast point, so the heatmap follows the trip corridor without showing the grid.
- **Route geometry is sent once** as an encoded polyline; risk-coloured segments are cut from it in the browser.

## Third-party services

All are free and need no key, so the project runs as cloned.

| Need | Service | Notes |
| --- | --- | --- |
| Truck routing | [Valhalla](https://github.com/valhalla/valhalla) public server (FOSSGIS) | Truck costing with gross weight. Limited to about 930 miles per route |
| Routing fallback | [OSRM](https://project-osrm.org/) demo server | Used when Valhalla is unavailable or the trip is too long. General driving profile; the app shows a warning |
| Forecast | [Open-Meteo](https://open-meteo.com/) | Hourly, many locations per request, imperial units |
| Place search | [Photon](https://photon.komoot.io/) | OpenStreetMap geocoder |
| Basemap | [OpenFreeMap](https://openfreemap.org/) | Vector tiles for MapLibre GL |

These are shared community servers with fair-use limits. For production each provider sits behind an interface in `backend/planner/providers/` and can be swapped by URL (`VALHALLA_URL`, `OSRM_URL`, `OPEN_METEO_URL`, `PHOTON_URL`) for a self-hosted or paid instance.

## Deployment

The repository deploys to Vercel as one project: the React build is served as static files and `api/index.py` runs the Django API as a serverless function, so the app and its API share an origin and need no CORS setup.

```bash
vercel deploy --prod
```

No environment variables are required. Optional ones: `DJANGO_SECRET_KEY`, `DJANGO_ALLOWED_HOSTS` (defaults include `.vercel.app`), `WIND_RISK_BASIS`. To host the API elsewhere, serve `config.wsgi` with any WSGI server and build the frontend with `VITE_API_BASE_URL` pointing at it (then also set `CORS_ALLOWED_ORIGINS`).

## Limits, and what I would do next

- **Forecast horizon.** Departures are accepted up to 10 days ahead. A checkpoint whose ETA falls beyond the available forecast is reported as "no forecast" and left out of the totals rather than guessed.
- **Time zones.** Times are shown in the viewer's time zone. Showing each checkpoint in its local time would be the next refinement.
- **Driver hours.** Adding hours-of-service breaks would shift ETAs, and therefore the weather, on long trips.
- **Departure advice.** When every route is No Travel, the same forecast data could suggest the nearest departure window that is clear.
- **Shared servers.** The public routing and forecast servers are rate limited. A production deployment should use its own instances and a shared cache such as Redis in place of the in-process one.
