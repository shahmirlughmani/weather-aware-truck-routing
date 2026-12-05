/**
 * The forecast time shown on the map: hours after departure, 0-48.
 *
 * It lives outside React state on purpose. While the slider is dragged or the
 * animation plays, the value changes every frame; the map layers subscribe to
 * it directly and redraw without re-rendering the component tree. Components
 * that display the time read it through `useClockHour`.
 */
import { useSyncExternalStore } from 'react'

export const FORECAST_HOURS = 48
const PLAYBACK_HOURS_PER_SECOND = 4

type Listener = () => void

export interface ForecastClock {
  getHour(): number
  setHour(hour: number): void
  isPlaying(): boolean
  play(): void
  pause(): void
  reset(): void
  subscribe(listener: Listener): () => void
}

export function createForecastClock(): ForecastClock {
  let hour = 0
  let playing = false
  let frame = 0
  let lastTick = 0
  const listeners = new Set<Listener>()
  const notify = () => listeners.forEach((listener) => listener())

  const tick = (now: number) => {
    if (!playing) return
    const elapsed = Math.min(0.1, (now - lastTick) / 1000)
    lastTick = now
    hour += elapsed * PLAYBACK_HOURS_PER_SECOND
    if (hour >= FORECAST_HOURS) hour = 0
    notify()
    frame = requestAnimationFrame(tick)
  }

  return {
    getHour: () => hour,
    setHour(next) {
      hour = Math.min(FORECAST_HOURS, Math.max(0, next))
      notify()
    },
    isPlaying: () => playing,
    play() {
      if (playing) return
      playing = true
      lastTick = performance.now()
      frame = requestAnimationFrame(tick)
      notify()
    },
    pause() {
      if (!playing) return
      playing = false
      cancelAnimationFrame(frame)
      notify()
    },
    reset() {
      playing = false
      cancelAnimationFrame(frame)
      hour = 0
      notify()
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}

export function useClockHour(clock: ForecastClock): number {
  return useSyncExternalStore(clock.subscribe, clock.getHour)
}

export function useClockPlaying(clock: ForecastClock): boolean {
  return useSyncExternalStore(clock.subscribe, clock.isPlaying)
}
