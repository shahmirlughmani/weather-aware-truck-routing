import { useState, type FormEvent } from 'react'
import type { Place, TripPlanRequest } from '../../api/types'
import { localTimeZoneName, toDateTimeLocal } from '../../lib/format'
import { Spinner, SwapIcon } from '../ui'
import { PlaceInput } from './PlaceInput'

export const SAMPLE_INTERVALS = [10, 25, 50] as const
const MAX_LOAD_LB = 150_000
const MAX_DAYS_AHEAD = 10

/** Either side of the 30,000 lb and 40,000 lb lines in the load rules. */
const LOAD_PRESETS = [
  { label: 'Light', value: 20_000 },
  { label: 'Medium', value: 35_000 },
  { label: 'Heavy', value: 45_000 },
]

const place = (label: string, lat: number, lon: number): Place => ({ label, lat, lon })

const EXAMPLES = [
  { name: 'Denver → Chicago', origin: place('Denver, Colorado, USA', 39.7392, -104.9903), destination: place('Chicago, Illinois, USA', 41.8781, -87.6298) },
  { name: 'Cheyenne → Salt Lake City', origin: place('Cheyenne, Wyoming, USA', 41.14, -104.8202), destination: place('Salt Lake City, Utah, USA', 40.7608, -111.891) },
  { name: 'Seattle → Spokane', origin: place('Seattle, Washington, USA', 47.6062, -122.3321), destination: place('Spokane, Washington, USA', 47.6588, -117.426) },
  { name: 'Dallas → Houston', origin: place('Dallas, Texas, USA', 32.7767, -96.797), destination: place('Houston, Texas, USA', 29.7604, -95.3698) },
]

export interface TripDraft {
  origin: Place | null
  destination: Place | null
  /** `datetime-local` value, in the viewer's time zone. */
  departure: string
  loadLb: string
  intervalMi: number
}

export interface SubmittedTrip {
  request: TripPlanRequest
  origin: Place
  destination: Place
}

export function initialDraft(): TripDraft {
  // Default to the next quarter hour so the plan starts from "about now".
  const soon = new Date(Math.ceil((Date.now() + 5 * 60_000) / 900_000) * 900_000)
  return { origin: null, destination: null, departure: toDateTimeLocal(soon), loadLb: '42000', intervalMi: 25 }
}

function validate(draft: TripDraft): string | null {
  if (!draft.origin) return 'Choose an origin from the suggestions.'
  if (!draft.destination) return 'Choose a destination from the suggestions.'
  const departure = new Date(draft.departure)
  if (Number.isNaN(departure.getTime())) return 'Enter a departure date and time.'
  if (departure.getTime() < Date.now() - 60 * 60_000) return 'Departure time is in the past.'
  if (departure.getTime() > Date.now() + MAX_DAYS_AHEAD * 86_400_000) {
    return `Departure must be within ${MAX_DAYS_AHEAD} days: the forecast does not reach further.`
  }
  const load = Number(draft.loadLb)
  if (draft.loadLb.trim() === '' || !Number.isFinite(load) || load < 0) return 'Enter the load weight in pounds.'
  if (load > MAX_LOAD_LB) return `Load weight cannot exceed ${MAX_LOAD_LB.toLocaleString()} lb.`
  return null
}

function toSubmission(draft: TripDraft): SubmittedTrip {
  const origin = draft.origin!
  const destination = draft.destination!
  return {
    origin,
    destination,
    request: {
      origin: { lat: origin.lat, lon: origin.lon },
      destination: { lat: destination.lat, lon: destination.lon },
      departure: new Date(draft.departure).toISOString(),
      load_weight_lb: Number(draft.loadLb),
      sample_interval_mi: draft.intervalMi,
    },
  }
}

interface Props {
  draft: TripDraft
  onDraftChange: (draft: TripDraft) => void
  onSubmit: (trip: SubmittedTrip) => void
  pending: boolean
  /** Error from the last planning attempt, if any. */
  serverError: string | null
}

export function TripForm({ draft, onDraftChange, onSubmit, pending, serverError }: Props) {
  const [problem, setProblem] = useState<string | null>(null)
  const update = (patch: Partial<TripDraft>) => {
    setProblem(null)
    onDraftChange({ ...draft, ...patch })
  }

  const submit = (next: TripDraft) => {
    const issue = validate(next)
    setProblem(issue)
    if (!issue) onSubmit(toSubmission(next))
  }

  const onFormSubmit = (event: FormEvent) => {
    event.preventDefault()
    submit(draft)
  }

  const error = problem ?? serverError
  const fieldClass =
    'h-10 w-full rounded-lg border border-line bg-canvas px-3 text-sm text-ink focus:border-accent focus:outline-none'

  return (
    <form onSubmit={onFormSubmit} noValidate className="space-y-3.5">
      <div className="flex items-center gap-2">
        <div className="min-w-0 flex-1 space-y-2">
          <PlaceInput
            label="Origin"
            placeholder="Origin city or address"
            value={draft.origin}
            onChange={(origin) => update({ origin })}
            marker={<span className="block h-2.5 w-2.5 rounded-full border-2 border-ink" />}
          />
          <PlaceInput
            label="Destination"
            placeholder="Destination city or address"
            value={draft.destination}
            onChange={(destination) => update({ destination })}
            marker={<span className="block h-2.5 w-2.5 rounded-sm bg-ink" />}
          />
        </div>
        <button
          type="button"
          title="Swap origin and destination"
          aria-label="Swap origin and destination"
          onClick={() => update({ origin: draft.destination, destination: draft.origin })}
          className="grid h-8 w-8 shrink-0 place-items-center rounded-full border border-line bg-raised text-muted transition-colors hover:text-ink"
        >
          <SwapIcon width={14} height={14} />
        </button>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <label className="block">
          <span className="mb-1 block text-xs text-muted">Departure ({localTimeZoneName()})</span>
          <input
            type="datetime-local"
            value={draft.departure}
            min={toDateTimeLocal(new Date())}
            onChange={(event) => update({ departure: event.target.value })}
            className={fieldClass}
          />
        </label>
        <label className="block">
          <span className="mb-1 block text-xs text-muted">Load weight</span>
          <span className="relative block">
            <input
              type="number"
              inputMode="numeric"
              min={0}
              max={MAX_LOAD_LB}
              step={500}
              value={draft.loadLb}
              onChange={(event) => update({ loadLb: event.target.value })}
              className={`${fieldClass} pr-9`}
            />
            <span className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-xs text-faint">lb</span>
          </span>
        </label>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <fieldset>
          <legend className="mb-1 text-xs text-muted">Weather checkpoint every</legend>
          <div className="grid grid-cols-3 rounded-lg border border-line bg-canvas p-0.5">
            {SAMPLE_INTERVALS.map((interval) => (
              <button
                key={interval}
                type="button"
                aria-pressed={draft.intervalMi === interval}
                onClick={() => update({ intervalMi: interval })}
                className={`h-8 rounded-md text-sm font-medium transition-colors ${
                  draft.intervalMi === interval ? 'bg-hover text-ink' : 'text-muted hover:text-ink'
                }`}
              >
                {interval} mi
              </button>
            ))}
          </div>
        </fieldset>
        <fieldset>
          <legend className="mb-1 text-xs text-muted">Typical loads</legend>
          <div className="grid grid-cols-3 gap-1">
            {LOAD_PRESETS.map((preset) => (
              <button
                key={preset.label}
                type="button"
                title={`${preset.value.toLocaleString()} lb`}
                onClick={() => update({ loadLb: String(preset.value) })}
                className={`h-9 rounded-lg border text-xs font-medium transition-colors ${
                  Number(draft.loadLb) === preset.value
                    ? 'border-faint bg-hover text-ink'
                    : 'border-line text-muted hover:text-ink'
                }`}
              >
                {preset.label}
              </button>
            ))}
          </div>
        </fieldset>
      </div>

      {error && (
        <p role="alert" className="rounded-lg border border-risk-severe/40 bg-risk-severe/10 px-3 py-2 text-sm text-ink">
          {error}
        </p>
      )}

      <button
        type="submit"
        disabled={pending}
        className="flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-accent font-semibold text-canvas transition-colors hover:bg-accent-strong disabled:opacity-70"
      >
        {pending ? (
          <>
            <Spinner /> Finding routes and checking the forecast…
          </>
        ) : (
          'Plan routes'
        )}
      </button>

      <div className="flex flex-wrap items-center gap-1.5 text-xs">
        <span className="text-faint">Try</span>
        {EXAMPLES.map((example) => (
          <button
            key={example.name}
            type="button"
            disabled={pending}
            onClick={() => {
              const next = { ...draft, origin: example.origin, destination: example.destination }
              onDraftChange(next)
              submit(next)
            }}
            className="rounded-full border border-line px-2.5 py-1 text-muted transition-colors hover:border-faint hover:text-ink"
          >
            {example.name}
          </button>
        ))}
      </div>
    </form>
  )
}
