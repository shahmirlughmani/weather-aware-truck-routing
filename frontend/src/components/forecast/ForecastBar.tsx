import type { CSSProperties } from 'react'
import type { WeatherLayer } from '../../api/types'
import { FORECAST_HOURS, useClockHour, useClockPlaying, type ForecastClock } from '../../lib/forecastClock'
import { formatDayTime } from '../../lib/format'
import { heatGradientCss } from '../../lib/heatField'
import { LEVELS, WEATHER_LAYERS } from '../../lib/risk'
import { LayersIcon, PauseIcon, PlayIcon, Spinner } from '../ui'

const SLIDER_STEP_HOURS = 0.25
const TICK_HOURS = [0, 12, 24, 36, 48]
const GRADIENT = heatGradientCss()

type HeatmapStatus = 'loading' | 'ready' | 'error'

interface Props {
  clock: ForecastClock
  /** Departure time (ISO): hour 0 of the slider. */
  departure: string
  layer: WeatherLayer
  onLayerChange: (layer: WeatherLayer) => void
  visible: boolean
  onVisibleChange: (visible: boolean) => void
  status: HeatmapStatus
  onRetry: () => void
}

/**
 * Forecast controls over the map: a 0-48 h slider (with playback) that drives
 * the heatmap and the truck positions, the layer picker, and the colour legend.
 */
export function ForecastBar({ clock, departure, layer, onLayerChange, visible, onVisibleChange, status, onRetry }: Props) {
  return (
    <section
      aria-label="Forecast timeline"
      className="pointer-events-auto @container w-full max-w-3xl rounded-2xl border border-line bg-panel/95 p-3 shadow-2xl shadow-black/50 backdrop-blur"
    >
      <Timeline clock={clock} departure={departure} />

      <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-line pt-2.5">
        <div className="flex items-center gap-2">
          <button
            type="button"
            aria-pressed={visible}
            title={visible ? 'Hide the weather heatmap' : 'Show the weather heatmap'}
            onClick={() => onVisibleChange(!visible)}
            className={`grid h-8 w-8 place-items-center rounded-lg border transition-colors ${
              visible ? 'border-accent/60 bg-accent/15 text-accent' : 'border-line text-muted hover:text-ink'
            }`}
          >
            <LayersIcon />
          </button>
          <div role="group" aria-label="Heatmap layer" className="flex rounded-lg border border-line bg-canvas p-0.5">
            {WEATHER_LAYERS.map((option) => (
              <button
                key={option.key}
                type="button"
                aria-pressed={layer === option.key}
                onClick={() => {
                  onLayerChange(option.key)
                  onVisibleChange(true)
                }}
                className={`h-7 rounded-md px-3 text-sm font-medium transition-colors ${
                  layer === option.key ? 'bg-hover text-ink' : 'text-muted hover:text-ink'
                }`}
              >
                {option.label}
              </button>
            ))}
          </div>
        </div>

        <div className="min-w-[240px] flex-1">
          {status === 'ready' && <Legend layer={layer} />}
          {status === 'loading' && (
            <p className="flex items-center gap-2 text-sm text-muted">
              <Spinner /> Loading the 48-hour forecast for the corridor…
            </p>
          )}
          {status === 'error' && (
            <p className="text-sm text-muted">
              The heatmap could not be loaded.{' '}
              <button type="button" onClick={onRetry} className="font-semibold text-accent hover:underline">
                Retry
              </button>
            </p>
          )}
        </div>
      </div>
    </section>
  )
}

/** Isolated so that only this part re-renders while the clock runs. */
function Timeline({ clock, departure }: { clock: ForecastClock; departure: string }) {
  const hour = useClockHour(clock)
  const playing = useClockPlaying(clock)
  const moment = new Date(Date.parse(departure) + hour * 3_600_000)
  const wholeHours = Math.floor(hour)
  const minutes = Math.round((hour - wholeHours) * 60)

  return (
    <div className="flex items-center gap-3">
      <button
        type="button"
        onClick={() => (playing ? clock.pause() : clock.play())}
        aria-label={playing ? 'Pause forecast animation' : 'Play forecast animation'}
        className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-ink text-canvas transition-transform hover:scale-105"
      >
        {playing ? <PauseIcon width={18} height={18} /> : <PlayIcon width={18} height={18} />}
      </button>

      <div className="min-w-0 flex-1">
        <input
          type="range"
          className="forecast-slider"
          min={0}
          max={FORECAST_HOURS}
          step={SLIDER_STEP_HOURS}
          value={hour}
          aria-label="Hours after departure"
          aria-valuetext={`${wholeHours} hours ${minutes} minutes after departure, ${formatDayTime(moment)}`}
          onChange={(event) => {
            clock.pause()
            clock.setHour(Number(event.target.value))
          }}
          style={{ '--progress': `${(hour / FORECAST_HOURS) * 100}%` } as CSSProperties}
        />
        <div className="relative mx-[9px] h-4 text-[11px] text-faint">
          {TICK_HOURS.map((tick) => (
            <span
              key={tick}
              // A phone-width bar only has room for the two end labels.
              className="absolute hidden -translate-x-1/2 whitespace-nowrap first:inline first:translate-x-0 last:inline last:-translate-x-full @md:inline"
              style={{ left: `${(tick / FORECAST_HOURS) * 100}%` }}
            >
              {tick === 0 ? 'Departure' : `+${tick} h`}
            </span>
          ))}
        </div>
      </div>

      <div className="w-[118px] shrink-0 text-right leading-tight">
        <div className="text-lg font-semibold">
          +{wholeHours}
          <span className="text-sm font-medium text-muted"> h </span>
          {String(minutes).padStart(2, '0')}
          <span className="text-sm font-medium text-muted"> m</span>
        </div>
        <div className="text-xs text-muted">{formatDayTime(moment)}</div>
      </div>
    </div>
  )
}

/** One colour scale for every layer; the numbers under it are that layer's rule thresholds. */
function Legend({ layer }: { layer: WeatherLayer }) {
  const info = WEATHER_LAYERS.find((option) => option.key === layer)!
  const noTravel = LEVELS[4]
  return (
    <div className="flex gap-2 text-[11px] leading-4">
      {/* The gradient spans Low to Severe; No Travel is the cap at its end. */}
      <div className="min-w-0 flex-1">
        <div className="grid grid-cols-4 font-medium text-muted">
          {LEVELS.slice(0, 4).map((level) => (
            <span key={level.key} className="text-center">
              {level.label}
            </span>
          ))}
        </div>
        <div className="h-2 rounded-full bg-canvas" style={{ backgroundImage: GRADIENT }} />
        <div className="relative mt-0.5 h-4 text-faint">
          {info.thresholds ? (
            info.thresholds.map((threshold, index) => (
              <span
                key={threshold}
                className="absolute -translate-x-1/2 whitespace-nowrap last:-translate-x-full"
                style={{ left: `${(index + 1) * 25}%` }}
              >
                {threshold}
                {index === 3 && ` ${info.unit}`}
              </span>
            ))
          ) : (
            <span className="block truncate" title="The worst of wind, rain and snow at each point, with the load rules applied">
              Worst of the wind, rain and snow levels
            </span>
          )}
        </div>
      </div>
      <div className="shrink-0 font-medium" style={{ color: noTravel.color }}>
        <div>{noTravel.label}</div>
        <div className="h-2 rounded-full" style={{ backgroundColor: noTravel.color }} />
      </div>
    </div>
  )
}
