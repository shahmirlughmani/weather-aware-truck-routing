import { useMutation, useQuery } from '@tanstack/react-query'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { fetchCorridorWeather, planTrip, warmUp } from './api/client'
import type { Place, TripPlan, WeatherLayer } from './api/types'
import { ForecastBar } from './components/forecast/ForecastBar'
import { MapView } from './components/map/MapView'
import type { CheckpointRef } from './components/map/useCheckpointLayers'
import { RiskRules } from './components/RiskRules'
import { CheckpointTable } from './components/routes/CheckpointTable'
import { RecommendationBanner } from './components/routes/RecommendationBanner'
import { RouteCard } from './components/routes/RouteCard'
import { initialDraft, TripForm, type SubmittedTrip } from './components/trip/TripForm'
import { AlertIcon, SectionTitle } from './components/ui'
import { createForecastClock } from './lib/forecastClock'
import { formatDayTime, formatNumber } from './lib/format'
import { toRouteView } from './lib/route'

interface PlannedTrip {
  /** Changes with every successful plan; keys the heatmap request. */
  id: number
  plan: TripPlan
  origin: Place
  destination: Place
}

export default function App() {
  const clock = useMemo(createForecastClock, [])
  const [draft, setDraft] = useState(initialDraft)
  const [trip, setTrip] = useState<PlannedTrip | null>(null)
  const [editing, setEditing] = useState(true)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [focused, setFocused] = useState<CheckpointRef | null>(null)
  const [weatherLayer, setWeatherLayer] = useState<WeatherLayer>('risk')
  const [heatmapVisible, setHeatmapVisible] = useState(true)

  useEffect(warmUp, [])

  const planning = useMutation({
    mutationFn: (submitted: SubmittedTrip) => planTrip(submitted.request),
    onSuccess: (plan, submitted) => {
      clock.reset()
      setTrip({ id: Date.now(), plan, origin: submitted.origin, destination: submitted.destination })
      setSelectedId(plan.recommendation.route_id)
      setFocused(null)
      setEditing(false)
    },
  })

  const plan = trip?.plan
  const corridor = useQuery({
    queryKey: ['corridor-weather', trip?.id],
    queryFn: ({ signal }) =>
      fetchCorridorWeather(
        {
          // Checkpoint positions trace each route closely enough to define the corridor.
          paths: plan!.routes.map((route) => route.checkpoints.map((c): [number, number] => [c.lat, c.lon])),
          start: plan!.departure,
          load_weight_lb: plan!.load_weight_lb,
        },
        signal,
      ),
    enabled: Boolean(plan),
    staleTime: Infinity,
    retry: 1,
  })

  const views = useMemo(() => plan?.routes.map(toRouteView) ?? [], [plan])
  const selectedRoute = plan?.routes.find((route) => route.id === selectedId) ?? null

  const selectRoute = useCallback((routeId: string) => {
    setSelectedId(routeId)
    setFocused((current) => (current?.routeId === routeId ? current : null))
  }, [])

  const focusCheckpoint = useCallback((checkpoint: CheckpointRef) => {
    setSelectedId(checkpoint.routeId)
    setFocused(checkpoint)
  }, [])

  return (
    <div className="flex h-dvh flex-col-reverse lg:flex-row">
      <aside className="flex h-[48dvh] w-full shrink-0 flex-col border-t border-line bg-panel lg:h-full lg:w-[430px] lg:border-t-0 lg:border-r">
        <header className="flex items-center gap-3 border-b border-line px-4 py-3">
          <img src="/favicon.svg" alt="" className="h-8 w-8" />
          <div>
            <h1 className="text-base leading-tight font-semibold">Weather-Aware Truck Routing</h1>
            <p className="text-xs text-muted">Three routes, scored against the forecast at the truck&rsquo;s ETA</p>
          </div>
        </header>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
          {trip && !editing ? (
            <TripSummary trip={trip} onEdit={() => setEditing(true)} />
          ) : (
            <TripForm
              draft={draft}
              onDraftChange={setDraft}
              onSubmit={planning.mutate}
              pending={planning.isPending}
              serverError={planning.error?.message ?? null}
            />
          )}

          {plan && selectedRoute ? (
            <>
              <RecommendationBanner recommendation={plan.recommendation} />

              {plan.warnings.map((warning) => (
                <p key={warning} className="flex gap-2 rounded-lg border border-line bg-raised px-3 py-2 text-xs text-muted">
                  <AlertIcon width={14} height={14} className="mt-0.5 shrink-0 text-risk-moderate" />
                  {warning}
                </p>
              ))}

              <section className="space-y-2">
                <SectionTitle aside="coloured origin → destination">Route options</SectionTitle>
                {plan.routes.map((route) => (
                  <RouteCard
                    key={route.id}
                    route={route}
                    selected={route.id === selectedId}
                    recommended={route.id === plan.recommendation.route_id}
                    onSelect={() => selectRoute(route.id)}
                    clock={clock}
                  />
                ))}
              </section>

              <section className="space-y-2">
                <SectionTitle aside={`every ${plan.sample_interval_mi} mi · ${selectedRoute.checkpoints.length} points`}>
                  Checkpoints · Route {selectedRoute.id}
                </SectionTitle>
                <CheckpointTable
                  route={selectedRoute}
                  windBasis={plan.wind_basis}
                  focusedIndex={focused?.routeId === selectedRoute.id ? focused.index : null}
                  onFocus={(index) => focusCheckpoint({ routeId: selectedRoute.id, index })}
                />
              </section>

              <details className="group rounded-xl border border-line px-3 py-2">
                <summary className="cursor-pointer text-xs font-semibold tracking-wider text-muted uppercase select-none">
                  Risk rules used
                </summary>
                <div className="pt-2.5">
                  <RiskRules windBasis={plan.wind_basis} />
                </div>
              </details>
            </>
          ) : (
            !planning.isPending && (
              <section className="space-y-2.5">
                <SectionTitle>How routes are scored</SectionTitle>
                <p className="text-sm text-muted">
                  Each route is sampled every 10, 25 or 50 miles. At every checkpoint the forecast for the moment the
                  truck arrives is classified with the rules below, and the routes are ranked by how many miles they
                  spend in bad weather.
                </p>
                <RiskRules />
              </section>
            )
          )}
        </div>
      </aside>

      <main className="relative min-h-0 flex-1">
        <MapView
          views={views}
          selectedId={selectedId}
          recommendedId={plan?.recommendation.route_id ?? null}
          focused={focused}
          onSelectRoute={selectRoute}
          onFocusCheckpoint={focusCheckpoint}
          corridor={corridor.data}
          departure={plan?.departure}
          weatherLayer={weatherLayer}
          heatmapVisible={heatmapVisible}
          clock={clock}
          windBasis={plan?.wind_basis ?? 'gust'}
        />
        {plan && (
          <div className="pointer-events-none absolute inset-x-0 bottom-0 flex justify-center p-3">
            <ForecastBar
              clock={clock}
              departure={plan.departure}
              layer={weatherLayer}
              onLayerChange={setWeatherLayer}
              visible={heatmapVisible}
              onVisibleChange={setHeatmapVisible}
              status={corridor.isSuccess ? 'ready' : corridor.isError ? 'error' : 'loading'}
              onRetry={() => void corridor.refetch()}
            />
          </div>
        )}
      </main>
    </div>
  )
}

function TripSummary({ trip, onEdit }: { trip: PlannedTrip; onEdit: () => void }) {
  const { plan, origin, destination } = trip
  const short = (place: Place) => place.label.split(',').slice(0, 2).join(',')
  return (
    <section aria-label="Trip" className="flex items-start gap-3 rounded-xl border border-line bg-raised p-3">
      <div className="min-w-0 flex-1">
        <p className="truncate font-semibold" title={`${origin.label} → ${destination.label}`}>
          {short(origin)} <span className="text-faint">→</span> {short(destination)}
        </p>
        <p className="mt-0.5 text-xs text-muted">
          Departs {formatDayTime(plan.departure)} · {formatNumber(plan.load_weight_lb)} lb load
        </p>
      </div>
      <button
        type="button"
        onClick={onEdit}
        className="shrink-0 rounded-lg border border-line px-3 py-1.5 text-sm font-medium text-muted transition-colors hover:border-faint hover:text-ink"
      >
        Edit trip
      </button>
    </section>
  )
}
