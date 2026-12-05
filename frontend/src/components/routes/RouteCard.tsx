import type { RouteOption } from '../../api/types'
import type { ForecastClock } from '../../lib/forecastClock'
import { formatDayTime, formatDuration, formatMiles } from '../../lib/format'
import { LEVELS } from '../../lib/risk'
import { RiskBadge, StarIcon } from '../ui'
import { RiskStrip } from './RiskStrip'

interface Props {
  route: RouteOption
  selected: boolean
  recommended: boolean
  onSelect: () => void
  clock: ForecastClock
}

/** One route option: time and distance, then its weather exposure in miles. */
export function RouteCard({ route, selected, recommended, onSelect, clock }: Props) {
  const { summary } = route
  // Low miles are implied by the rest; list only the levels that need attention.
  const exposure = LEVELS.filter((level) => level.level > 0 && summary.miles[level.key] > 0)

  return (
    <button
      type="button"
      onClick={onSelect}
      aria-pressed={selected}
      className={`block w-full rounded-xl border p-3 text-left transition-colors ${
        selected ? 'border-ink/70 bg-raised' : 'border-line bg-panel hover:border-faint hover:bg-raised/60'
      }`}
    >
      <div className="flex items-start gap-3">
        <span
          className={`grid h-8 w-8 shrink-0 place-items-center rounded-full text-sm font-bold ${
            selected ? 'bg-ink text-canvas' : 'bg-line text-ink'
          }`}
        >
          {route.id}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="truncate font-semibold">{route.label}</span>
            {recommended && (
              <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-accent/15 px-2 py-0.5 text-[11px] font-semibold text-accent">
                <StarIcon width={11} height={11} /> Recommended
              </span>
            )}
            <span className="ml-auto shrink-0">
              <RiskBadge level={summary.max_level} compact />
            </span>
          </div>
          <div className="mt-0.5 text-sm whitespace-nowrap text-muted">
            <span className="font-semibold text-ink">{formatDuration(route.duration_s)}</span>
            <span className="mx-1.5 text-faint">·</span>
            {formatMiles(route.distance_mi)}
            <span className="mx-1.5 text-faint">·</span>
            arrives {formatDayTime(route.arrival)}
          </div>
        </div>
      </div>

      <div className="mt-3">
        <RiskStrip route={route} clock={clock} />
      </div>

      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
        {exposure.length === 0 ? (
          <span>Low risk for the whole route</span>
        ) : (
          exposure.map((level) => (
            <span key={level.key} className="inline-flex items-center gap-1.5">
              <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: level.color }} />
              {level.label} <span className="font-semibold text-ink">{formatMiles(summary.miles[level.key])}</span>
            </span>
          ))
        )}
        {summary.miles.unknown > 0 && <span>No forecast {formatMiles(summary.miles.unknown)}</span>}
        <span className="ml-auto" title="Distance-weighted average risk: 0 = Low, 4 = No Travel">
          Avg risk <span className="font-semibold text-ink">{summary.average_risk.toFixed(2)}</span>
        </span>
      </div>
    </button>
  )
}
