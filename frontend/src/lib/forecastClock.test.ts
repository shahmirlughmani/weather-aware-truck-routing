import { afterEach, describe, expect, it, vi } from 'vitest'
import { createForecastClock, FORECAST_HOURS } from './forecastClock'

/** Replaces the browser's frame scheduler with one the test steps by hand. */
function manualFrames() {
  let pending: ((now: number) => void) | null = null
  let now = 0
  vi.stubGlobal('requestAnimationFrame', (callback: (now: number) => void) => {
    pending = callback
    return 1
  })
  vi.stubGlobal('cancelAnimationFrame', () => {
    pending = null
  })
  vi.spyOn(performance, 'now').mockImplementation(() => now)
  return {
    advance(milliseconds: number) {
      now += milliseconds
      const callback = pending
      pending = null
      callback?.(now)
    },
  }
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('forecast clock', () => {
  it('clamps the hour to the 0-48 h window and tells subscribers', () => {
    const clock = createForecastClock()
    const listener = vi.fn()
    clock.subscribe(listener)

    clock.setHour(12.5)
    expect(clock.getHour()).toBe(12.5)
    clock.setHour(-3)
    expect(clock.getHour()).toBe(0)
    clock.setHour(500)
    expect(clock.getHour()).toBe(FORECAST_HOURS)
    expect(listener).toHaveBeenCalledTimes(3)
  })

  it('stops notifying after unsubscribe', () => {
    const clock = createForecastClock()
    const listener = vi.fn()
    const unsubscribe = clock.subscribe(listener)
    unsubscribe()
    clock.setHour(5)
    expect(listener).not.toHaveBeenCalled()
  })

  it('advances with wall-clock time while playing and holds when paused', () => {
    const frames = manualFrames()
    const clock = createForecastClock()

    clock.play()
    expect(clock.isPlaying()).toBe(true)
    frames.advance(50)
    frames.advance(50)
    // 0.1 s at 4 forecast hours per second.
    expect(clock.getHour()).toBeCloseTo(0.4, 6)

    clock.pause()
    frames.advance(50)
    expect(clock.isPlaying()).toBe(false)
    expect(clock.getHour()).toBeCloseTo(0.4, 6)
  })

  it('does not jump ahead after a long stall', () => {
    const frames = manualFrames()
    const clock = createForecastClock()
    clock.play()
    frames.advance(5000)
    expect(clock.getHour()).toBeCloseTo(0.4, 6)
  })

  it('wraps back to departure at the end of the window', () => {
    const frames = manualFrames()
    const clock = createForecastClock()
    clock.setHour(FORECAST_HOURS - 0.1)
    clock.play()
    frames.advance(50)
    expect(clock.getHour()).toBe(0)
    expect(clock.isPlaying()).toBe(true)
  })

  it('returns to departure and stops on reset', () => {
    const frames = manualFrames()
    const clock = createForecastClock()
    clock.setHour(20)
    clock.play()
    clock.reset()
    frames.advance(50)
    expect(clock.getHour()).toBe(0)
    expect(clock.isPlaying()).toBe(false)
  })
})
