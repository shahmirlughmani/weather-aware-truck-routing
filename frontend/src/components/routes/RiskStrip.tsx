import type { RouteOption } from '../../api/types'
import { useClockHour, type ForecastClock } from '../../lib/forecastClock'
import { formatMiles } from '../../lib/format'
import { levelColor, levelLabel } from '../../lib/risk'
import { mileAtElapsed, riskStretches } from '../../lib/route'

/**
 * The route laid out left (origin) to right (destination), coloured by the
 * risk at each stretch, so you can see *where* along the trip the weather is.
 */
export function RiskStrip({ route, clock }: { route: RouteOption; clock?: ForecastClock }) {
  const stretches = riskStretches(route.checkpoints)
  return (
    <div className="relative">
      <div className="flex h-2 overflow-hidden rounded-full bg-line" role="img" aria-label="Risk along the route, origin to destination">
        {stretches.map((stretch) => (
          <span
            key={stretch.fromMile}
            title={`${levelLabel(stretch.level)}: mile ${Math.round(stretch.fromMile)}–${Math.round(stretch.toMile)} (${formatMiles(stretch.toMile - stretch.fromMile)})`}
            style={{ flexGrow: stretch.toMile - stretch.fromMile, backgroundColor: levelColor(stretch.level) }}
          />
        ))}
      </div>
      {clock && <TruckCursor route={route} clock={clock} />}
    </div>
  )
}

/** Marks how far along the route the truck is at the forecast clock's time. */
function TruckCursor({ route, clock }: { route: RouteOption; clock: ForecastClock }) {
  const elapsed = useClockHour(clock) * 3600
  if (elapsed <= 0 || elapsed >= route.duration_s) return null

  const mile = mileAtElapsed(route.checkpoints, elapsed)

  return (
    <span
      className="pointer-events-none absolute -top-1 h-4 w-1 -translate-x-1/2 rounded-full bg-ink shadow-[0_0_0_2px_var(--color-panel)]"
      style={{ left: `${(mile / route.distance_mi) * 100}%` }}
    />
  )
}
