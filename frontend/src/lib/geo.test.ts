import { describe, expect, it } from 'vitest'
import {
  boundsOf,
  cumulativeMiles,
  haversineMiles,
  latFromMercatorY,
  mercatorY,
  pointAtMile,
  sliceByMiles,
  type LngLat,
} from './geo'
import { decodePolyline } from './polyline'

/** Three vertices due north along one meridian: about 69.1 miles per degree. */
const LINE: LngLat[] = [
  [-100, 40],
  [-100, 41],
  [-100, 42],
]
const MILES = cumulativeMiles(LINE)
const DEGREE = MILES[1]

describe('distance', () => {
  it('measures one degree of latitude as about 69 miles', () => {
    expect(haversineMiles([-100, 40], [-100, 41])).toBeCloseTo(69.09, 1)
  })

  it('accumulates mileage vertex by vertex', () => {
    expect(MILES[0]).toBe(0)
    expect(MILES[2]).toBeCloseTo(2 * DEGREE, 6)
  })
})

describe('pointAtMile', () => {
  it('interpolates inside a segment', () => {
    const [lng, lat] = pointAtMile(LINE, MILES, DEGREE * 1.5)
    expect(lng).toBe(-100)
    expect(lat).toBeCloseTo(41.5, 6)
  })

  it('clamps to the ends of the line', () => {
    expect(pointAtMile(LINE, MILES, -5)).toEqual([-100, 40])
    expect(pointAtMile(LINE, MILES, 1e6)).toEqual([-100, 42])
  })
})

describe('sliceByMiles', () => {
  it('keeps the vertices in between and interpolates both ends', () => {
    const slice = sliceByMiles(LINE, MILES, DEGREE * 0.5, DEGREE * 1.5)
    expect(slice).toHaveLength(3)
    expect(slice[0][1]).toBeCloseTo(40.5, 6)
    expect(slice[1]).toEqual([-100, 41])
    expect(slice[2][1]).toBeCloseTo(41.5, 6)
  })

  it('returns a two-point line for a stretch inside one segment', () => {
    const slice = sliceByMiles(LINE, MILES, DEGREE * 0.2, DEGREE * 0.4)
    expect(slice).toHaveLength(2)
    expect(slice[0][1]).toBeCloseTo(40.2, 6)
    expect(slice[1][1]).toBeCloseTo(40.4, 6)
  })
})

describe('mercator', () => {
  it('round-trips a latitude', () => {
    expect(latFromMercatorY(mercatorY(41.88))).toBeCloseTo(41.88, 9)
  })

  it('stretches high latitudes more than low ones', () => {
    expect(mercatorY(61) - mercatorY(60)).toBeGreaterThan(mercatorY(1) - mercatorY(0))
  })
})

describe('boundsOf', () => {
  it('covers every line', () => {
    expect(
      boundsOf([
        LINE,
        [
          [-104, 39],
          [-87, 41.5],
        ],
      ]),
    ).toEqual([
      [-104, 39],
      [-87, 42],
    ])
  })
})

describe('decodePolyline', () => {
  it('decodes the reference polyline into [lng, lat] pairs', () => {
    expect(decodePolyline('_p~iF~ps|U_ulLnnqC_mqNvxq`@')).toEqual([
      [-120.2, 38.5],
      [-120.95, 40.7],
      [-126.453, 43.252],
    ])
  })

  it('returns no points for an empty string', () => {
    expect(decodePolyline('')).toEqual([])
  })
})
