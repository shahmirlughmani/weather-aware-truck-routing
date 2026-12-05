import { useEffect, useRef } from 'react'
import type { RouteOption } from '../../api/types'
import { formatDayTime, formatNumber } from '../../lib/format'
import { levelColor } from '../../lib/risk'
import { RiskBadge } from '../ui'

interface Props {
  route: RouteOption
  windBasis: 'gust' | 'sustained'
  focusedIndex: number | null
  onFocus: (index: number) => void
}

/** Every weather checkpoint of the selected route: when the truck arrives and what it meets. */
export function CheckpointTable({ route, windBasis, focusedIndex, onFocus }: Props) {
  const focusedRow = useRef<HTMLTableRowElement>(null)

  // Keep the row in view when a checkpoint is picked on the map.
  useEffect(() => {
    focusedRow.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
  }, [focusedIndex, route.id])

  return (
    <div className="@container overflow-x-auto rounded-xl border border-line">
      {/* Cell padding tightens when the panel is phone-width, so all six columns still fit. */}
      <table className="w-full border-collapse text-xs @[360px]:text-[13px]">
        <thead>
          <tr className="bg-raised text-left text-[11px] tracking-wider text-muted uppercase">
            <th className="py-2 pr-1 pl-3 font-semibold @[360px]:pr-2">Mile</th>
            <th className="px-1 py-2 font-semibold @[360px]:px-2">ETA</th>
            <th className="px-1 py-2 text-right font-semibold @[360px]:px-2" title={windBasis === 'gust' ? 'Forecast gust speed' : 'Sustained wind'}>
              {windBasis === 'gust' ? 'Gust' : 'Wind'}
            </th>
            <th className="px-1 py-2 text-right font-semibold @[360px]:px-2">Rain</th>
            <th className="px-1 py-2 text-right font-semibold @[360px]:px-2">Snow</th>
            <th className="py-2 pr-2 pl-1 text-right font-semibold @[360px]:pr-3 @[360px]:pl-2">Risk</th>
          </tr>
        </thead>
        <tbody>
          {route.checkpoints.map((checkpoint) => {
            const { weather, risk } = checkpoint
            const focused = checkpoint.index === focusedIndex
            return (
              <tr
                key={checkpoint.index}
                ref={focused ? focusedRow : undefined}
                onClick={() => onFocus(checkpoint.index)}
                title={risk?.reason}
                className={`cursor-pointer border-t border-line transition-colors ${focused ? 'bg-hover' : 'hover:bg-raised'}`}
                style={{ boxShadow: `inset 3px 0 0 ${levelColor(risk?.level)}` }}
              >
                <td className="py-1.5 pr-1 pl-3 font-semibold @[360px]:pr-2">{formatNumber(checkpoint.mile)}</td>
                <td className="px-1 py-1.5 whitespace-nowrap text-muted @[360px]:px-2">{formatDayTime(checkpoint.eta)}</td>
                <td className="px-1 py-1.5 text-right @[360px]:px-2">
                  {weather ? formatNumber(windBasis === 'gust' ? weather.gust_mph : weather.wind_mph) : '–'}
                </td>
                <td className="px-1 py-1.5 text-right @[360px]:px-2">{weather ? weather.rain_in_hr.toFixed(2) : '–'}</td>
                <td className="px-1 py-1.5 text-right @[360px]:px-2">{weather ? weather.snow_in_hr.toFixed(1) : '–'}</td>
                <td className="py-1.5 pr-2 pl-1 text-right @[360px]:pr-3 @[360px]:pl-2">
                  <RiskBadge level={risk?.level} compact />
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
      <p className="border-t border-line bg-raised px-3 py-1.5 text-[11px] text-faint">
        Wind in mph, rain and snow in inches per hour, at the truck&rsquo;s ETA.
      </p>
    </div>
  )
}
