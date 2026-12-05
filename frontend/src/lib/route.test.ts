import { describe, expect, it } from 'vitest'
import type { Checkpoint, RiskLevel, RouteOption } from '../api/types'
import { cumulativeMiles, type LngLat } from './geo'
import { mileAtElapsed, riskSegments, riskStretches, truckAt, type RouteView } from './route'

/** A 100-mile route at 50 mph with a checkpoint every 25 miles. */
function checkpoints(levels: (RiskLevel | null)[]): Checkpoint[] {
  const last = levels.length - 1
  return levels.map((level, index) => {
    const mile = index * 25
    return {
      index,
      mile,
      lat: 40,
      lon: -100 + index * 0.5,
      elapsed_s: mile * 72,
      eta: '2030-01-15T12:00:00Z',
      span_mi: [index === 0 ? 0 : mile - 12.5, index === last ? mile : mile + 12.5],
      weather: null,
      risk:
        level === null
          ? null
          : { level, wind: level, rain: 0, snow: 0, load_rule_applied: false, reason: '' },
    }
  })
}

function view(levels: (RiskLevel | null)[]): RouteView {
  const points = checkpoints(levels)
  const coords = points.map((point): LngLat => [point.lon, point.lat])
  const miles = cumulativeMiles(coords)
  // Give the fixture the mileage of its own geometry, so slices line up exactly.
  const total = miles[miles.length - 1]
  const scaled = points.map((point) => ({
    ...point,
    mile: (point.mile / 100) * total,
    span_mi: [(point.span_mi[0] / 100) * total, (point.span_mi[1] / 100) * total] as [number, number],
  }))
  const route = { id: 'A', duration_s: 7200, checkpoints: scaled } as RouteOption
  return { route, coords, miles }
}

describe('riskStretches', () => {
  it('merges neighbouring checkpoints at the same level', () => {
    expect(riskStretches(checkpoints([0, 0, 2, 2, 0]))).toEqual([
      { level: 0, fromMile: 0, toMile: 37.5 },
      { level: 2, fromMile: 37.5, toMile: 87.5 },
      { level: 0, fromMile: 87.5, toMile: 100 },
    ])
  })

  it('keeps stretches without a forecast separate', () => {
    const stretches = riskStretches(checkpoints([0, null, null, 0, 0]))
    expect(stretches.map((stretch) => stretch.level)).toEqual([0, null, 0])
  })

  it('covers the whole route with no gaps', () => {
    const stretches = riskStretches(checkpoints([0, 1, 2, 3, 4]))
    expect(stretches[0].fromMile).toBe(0)
    expect(stretches[stretches.length - 1].toMile).toBe(100)
    stretches.slice(1).forEach((stretch, i) => expect(stretch.fromMile).toBe(stretches[i].toMile))
  })
})

describe('riskSegments', () => {
  it('cuts the route line where the risk level changes', () => {
    const segments = riskSegments(view([0, 0, 3, 0, 0]))
    expect(segments.map((segment) => segment.level)).toEqual([0, 3, 0])
    // The Severe stretch runs from mile 37.5 to 62.5: a quarter of the line, centred.
    const severe = segments[1].coords
    expect(severe[0][0]).toBeCloseTo(-99.25, 3)
    expect(severe[severe.length - 1][0]).toBeCloseTo(-98.75, 3)
    // Neighbouring segments share their end point, so the line has no breaks.
    expect(segments[0].coords.at(-1)).toEqual(severe[0])
  })
})

describe('mileAtElapsed', () => {
  const points = checkpoints([0, 0, 0, 0, 0])

  it('interpolates between checkpoint ETAs', () => {
    expect(mileAtElapsed(points, 2700)).toBeCloseTo(37.5, 6)
  })

  it('stays at the origin before departure and at the destination after arrival', () => {
    expect(mileAtElapsed(points, -60)).toBe(0)
    expect(mileAtElapsed(points, 99_999)).toBe(100)
  })
})

describe('truckAt', () => {
  it('places the truck along the line and reports arrival', () => {
    const route = view([0, 0, 0, 0, 0])
    const halfway = truckAt(route, 3600)
    expect(halfway.position[0]).toBeCloseTo(-99, 3)
    expect(halfway.arrived).toBe(false)
    expect(truckAt(route, 7200)).toEqual({ position: [-98, 40], arrived: true })
  })
})
