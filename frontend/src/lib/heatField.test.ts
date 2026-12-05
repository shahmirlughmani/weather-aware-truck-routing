import { describe, expect, it } from 'vitest'
import type { CorridorWeather, WeatherLayer } from '../api/types'
import { heatGradientCss, HeatField } from './heatField'

const COLS = 8
const ROWS = 5
const SCORE_SCALE = 25
const ALL_NODES = Array.from({ length: COLS * ROWS }, (_, node) => node)

/** A corridor whose every node holds the same 0-4 score in each hourly frame. */
function corridor(scoreByHour: number[], nodes: number[] = ALL_NODES): CorridorWeather {
  const frames = scoreByHour.map((score) => nodes.map(() => score * SCORE_SCALE))
  const layers = { risk: frames, wind: frames, rain: frames, snow: frames } satisfies Record<WeatherLayer, number[][]>
  return {
    grid: { west: -104, south: 39, east: -97, north: 43, cols: COLS, rows: ROWS },
    nodes,
    start: '2030-01-15T12:00:00Z',
    hours: scoreByHour.length,
    score_scale: SCORE_SCALE,
    layers,
  }
}

type Rgba = [number, number, number, number]

/** Draws one frame into a stand-in 2D context and returns a pixel reader. */
function render(field: HeatField, hour: number, layer: WeatherLayer = 'risk') {
  let drawn: Uint8ClampedArray = new Uint8ClampedArray(0)
  const context = {
    createImageData: (width: number, height: number) => ({ data: new Uint8ClampedArray(width * height * 4), width, height }),
    putImageData: (image: { data: Uint8ClampedArray }) => {
      drawn = image.data
    },
  } as unknown as CanvasRenderingContext2D
  field.draw(context, layer, hour)
  return (x: number, y: number): Rgba => {
    const offset = (y * field.width + x) * 4
    return [drawn[offset], drawn[offset + 1], drawn[offset + 2], drawn[offset + 3]]
  }
}

/** Canvas column that shows a given longitude. */
function xOf(field: HeatField, lng: number): number {
  const west = field.corners[0][0]
  const east = field.corners[1][0]
  return Math.round(((lng - west) / (east - west)) * field.width - 0.5)
}

describe('HeatField geometry', () => {
  it('covers the grid plus a two-cell margin, corners clockwise from the north-west', () => {
    // Cells are 1° by 1° here, so the margin is 2° on every side.
    expect(new HeatField(corridor([0])).corners).toEqual([
      [-106, 45],
      [-95, 45],
      [-95, 37],
      [-106, 37],
    ])
  })

  it('sizes the canvas to the Web-Mercator shape of that box, within the size cap', () => {
    const field = new HeatField(corridor([0]))
    expect(field.width).toBeLessThanOrEqual(480)
    expect(field.height).toBeLessThanOrEqual(480)
    // 11° of longitude by 8° of latitude around 41°N: Mercator stretches the latitudes by about 1.33.
    expect(field.width / field.height).toBeCloseTo(11 / (8 * 1.33), 1)
  })
})

describe('HeatField drawing', () => {
  it('leaves calm weather transparent and colours bad weather', () => {
    const calm = new HeatField(corridor([0]))
    const severe = new HeatField(corridor([3.5]))
    const x = calm.width >> 1
    const y = calm.height >> 1
    expect(render(calm, 0)(x, y)[3]).toBe(0)
    const [red, green, , alpha] = render(severe, 0)(x, y)
    expect(alpha).toBeGreaterThan(120)
    expect(red).toBeGreaterThan(green * 2)
  })

  it('blends between the two surrounding hourly frames', () => {
    const changing = new HeatField(corridor([0, 4]))
    const steady = new HeatField(corridor([2]))
    const x = changing.width >> 1
    const y = changing.height >> 1
    expect(render(changing, 0.5)(x, y)).toEqual(render(steady, 0)(x, y))
  })

  it('holds the last frame beyond the end of the forecast', () => {
    const field = new HeatField(corridor([1, 3]))
    const x = field.width >> 1
    const y = field.height >> 1
    expect(render(field, 99)(x, y)).toEqual(render(field, 1)(x, y))
  })

  it('fades out away from the nodes that carry data', () => {
    // Data only in the westernmost column: the corridor hugs the left edge.
    const westColumn = ALL_NODES.filter((node) => node % COLS === 0)
    const field = new HeatField(corridor([3], westColumn))
    const pixel = render(field, 0)
    const y = field.height >> 1
    const dataColumn = xOf(field, -104)
    expect(pixel(dataColumn, y)[3]).toBeGreaterThan(100)
    expect(pixel(xOf(field, -101), y)[3]).toBe(0)
    // Opacity never increases while moving away from the data, in either direction.
    const alphas = Array.from({ length: field.width }, (_, x) => pixel(x, y)[3])
    for (let x = dataColumn + 1; x < field.width; x++) expect(alphas[x]).toBeLessThanOrEqual(alphas[x - 1])
    for (let x = dataColumn - 1; x >= 0; x--) expect(alphas[x]).toBeLessThanOrEqual(alphas[x + 1])
  })

  it('is fully transparent at every edge of the canvas', () => {
    const field = new HeatField(corridor([4]))
    const pixel = render(field, 0)
    for (let x = 0; x < field.width; x++) {
      expect(pixel(x, 0)[3]).toBe(0)
      expect(pixel(x, field.height - 1)[3]).toBe(0)
    }
    for (let y = 0; y < field.height; y++) {
      expect(pixel(0, y)[3]).toBe(0)
      expect(pixel(field.width - 1, y)[3]).toBe(0)
    }
  })
})

describe('heatGradientCss', () => {
  it('runs from the Low colour at 0% to the No Travel colour at 100%', () => {
    const gradient = heatGradientCss()
    expect(gradient.startsWith('linear-gradient(to right, rgba(52, 211, 153')).toBe(true)
    expect(gradient).toMatch(/rgba\(217, 70, 239, [\d.]+\) 100\.0%\)$/)
  })
})
