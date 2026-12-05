import { LEVELS } from '../lib/risk'

const ROWS = [
  { name: 'Wind (mph)', cells: ['< 25', '25–34', '35–44', '45–54', '≥ 55'] },
  { name: 'Rain (in/hr)', cells: ['< 0.10', '0.10–0.25', '0.25–0.50', '0.50–1.00', '> 1.00'] },
  { name: 'Snow (in/hr)', cells: ['< 0.5', '0.5–1.0', '1.0–2.0', '2.0–3.0', '> 3.0'] },
]

/** The rules every checkpoint is scored against, for reference next to the results. */
export function RiskRules({ windBasis }: { windBasis?: 'gust' | 'sustained' }) {
  return (
    <div className="space-y-2 text-xs text-muted">
      <div className="overflow-hidden rounded-lg border border-line">
        <table className="w-full border-collapse text-center">
          <thead>
            <tr>
              <th className="bg-raised px-2 py-1.5 text-left font-medium" />
              {LEVELS.map((level) => (
                <th key={level.key} className="bg-raised px-1 py-1.5 font-semibold" style={{ color: level.color }}>
                  {level.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {ROWS.map((row) => (
              <tr key={row.name} className="border-t border-line">
                <th className="px-2 py-1.5 text-left font-medium whitespace-nowrap text-ink">{row.name}</th>
                {row.cells.map((cell) => (
                  <td key={cell} className="px-1 py-1.5 whitespace-nowrap">
                    {cell}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ul className="space-y-0.5 leading-snug">
        <li>
          <span className="text-ink">Load rules:</span> 45–54 mph with more than 30,000 lb → No Travel; 35–44 mph with
          more than 40,000 lb → Severe.
        </li>
        <li>
          <span className="text-ink">Ranking:</span> fewest Severe miles, then fewest High miles, then lowest average
          risk, then shortest travel time.
        </li>
        {windBasis && (
          <li>
            <span className="text-ink">Wind</span> is scored on forecast {windBasis === 'gust' ? 'gusts' : 'sustained speed'}.
          </li>
        )}
      </ul>
    </div>
  )
}
