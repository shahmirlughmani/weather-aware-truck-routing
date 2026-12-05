import type { Advisory, Recommendation } from '../../api/types'
import { AlertIcon, CheckIcon } from '../ui'

const TONE: Record<Advisory, { border: string; icon: string; note: string | null }> = {
  clear: { border: 'border-risk-low/40 bg-risk-low/10', icon: 'text-risk-low', note: null },
  caution: {
    border: 'border-risk-high/40 bg-risk-high/10',
    icon: 'text-risk-high',
    note: 'The recommended route still crosses High-risk weather.',
  },
  severe: {
    border: 'border-risk-severe/40 bg-risk-severe/10',
    icon: 'text-risk-severe',
    note: 'The recommended route still crosses Severe weather. Consider a different departure time.',
  },
  no_travel: { border: 'border-risk-no-travel/50 bg-risk-no-travel/10', icon: 'text-risk-no-travel', note: null },
}

/** Which route to take and, in plain words, why it beat the others. */
export function RecommendationBanner({ recommendation }: { recommendation: Recommendation }) {
  const tone = TONE[recommendation.advisory]
  return (
    <section aria-label="Recommendation" className={`rounded-xl border p-3 ${tone.border}`}>
      <div className="flex gap-2.5">
        <span className={`mt-0.5 shrink-0 ${tone.icon}`}>
          {recommendation.advisory === 'clear' ? <CheckIcon width={18} height={18} /> : <AlertIcon width={18} height={18} />}
        </span>
        <div className="min-w-0">
          <p className="text-sm leading-snug font-semibold">{recommendation.headline}</p>
          {tone.note && <p className="mt-1 text-xs text-muted">{tone.note}</p>}
          {recommendation.reasons.length > 0 && (
            <ul className="mt-1.5 space-y-0.5 text-xs text-muted">
              {recommendation.reasons.map((reason) => (
                <li key={reason}>{reason}</li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </section>
  )
}
