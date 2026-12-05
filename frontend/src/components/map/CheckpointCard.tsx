import type { Checkpoint, RiskLevel } from '../../api/types'
import { formatDayTime, formatDuration, formatNumber } from '../../lib/format'
import { RiskBadge, RiskDot } from '../ui'

interface Props {
  routeId: string
  checkpoint: Checkpoint
  windBasis: 'gust' | 'sustained'
}

/** The popup shown for a checkpoint on the map: when the truck gets there and what it meets. */
export function CheckpointCard({ routeId, checkpoint, windBasis }: Props) {
  const { weather, risk } = checkpoint
  return (
    <div className="w-[248px] p-3 text-[13px]">
      <div className="flex items-start justify-between gap-2">
        <div>
          <div className="text-[11px] font-semibold tracking-wider text-muted uppercase">
            Route {routeId} · Mile {formatNumber(checkpoint.mile)}
          </div>
          <div className="mt-0.5 text-[15px] font-semibold">ETA {formatDayTime(checkpoint.eta)}</div>
          <div className="text-xs text-muted">{formatDuration(checkpoint.elapsed_s)} after departure</div>
        </div>
        <RiskBadge level={risk?.level} compact />
      </div>

      {weather && risk ? (
        <>
          <dl className="mt-2.5 grid grid-cols-[auto_1fr_auto] items-center gap-x-2 gap-y-1 border-t border-line pt-2.5">
            <Row
              level={risk.wind}
              label={windBasis === 'gust' ? 'Wind gusts' : 'Wind'}
              value={`${formatNumber(windBasis === 'gust' ? weather.gust_mph : weather.wind_mph)} mph`}
              note={windBasis === 'gust' ? `${formatNumber(weather.wind_mph)} mph sustained` : `gusts ${formatNumber(weather.gust_mph)} mph`}
            />
            <Row level={risk.rain} label="Rain" value={`${weather.rain_in_hr.toFixed(2)} in/hr`} />
            <Row level={risk.snow} label="Snow" value={`${weather.snow_in_hr.toFixed(1)} in/hr`} />
          </dl>
          <p className="mt-2 text-xs leading-snug text-muted">
            {risk.reason}
            {weather.temp_f != null && <span className="text-faint"> · {weather.temp_f}°F</span>}
          </p>
        </>
      ) : (
        <p className="mt-2.5 border-t border-line pt-2.5 text-xs text-muted">
          No forecast is available for this time yet, so this stretch is not scored.
        </p>
      )}
    </div>
  )
}

function Row({ level, label, value, note }: { level: RiskLevel; label: string; value: string; note?: string }) {
  return (
    <>
      <RiskDot level={level} />
      <dt className="text-muted">
        {label}
        {note && <span className="block text-[11px] leading-tight text-faint">{note}</span>}
      </dt>
      <dd className="text-right font-semibold">{value}</dd>
    </>
  )
}
