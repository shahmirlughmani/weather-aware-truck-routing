/**
 * Renders the corridor weather grid to a small canvas that MapLibre stretches
 * over the map.
 *
 * The server sends a coarse grid of 0-4 risk scores per forecast hour. To turn
 * that into a smooth, animatable heatmap the field is:
 *   - interpolated in time between the two surrounding hourly frames,
 *   - resampled in space with a separable Catmull-Rom (bicubic) filter, and
 *   - faded out where the grid has no data (outside the trip corridor).
 *
 * Everything that depends only on geometry (filter taps, the corridor mask) is
 * precomputed, so drawing a frame is a few hundred thousand multiply-adds:
 * cheap enough to run on every slider tick.
 */
import type { CorridorWeather, WeatherLayer } from '../api/types'
import { latFromMercatorY, mercatorY } from './geo'

const PIXELS_PER_CELL = 18
const MAX_CANVAS_SIDE = 480
const MIN_CANVAS_SIDE = 96
/** How many rings of empty grid nodes borrow the value of their nearest data node. */
const DILATION_RINGS = 3
/** The heatmap is opaque within this many grid cells of a data node and gone by the second figure. */
const FADE_START_CELLS = 0.6
const FADE_END_CELLS = 1.7
/** Cells of empty canvas around the grid, so the fade has room and never meets the canvas edge. */
const MARGIN_CELLS = 2
const LUT_SIZE = 256
const MAX_SCORE = 4

/** Score -> colour. Hues match the risk levels at the middle of each band. */
const COLOR_STOPS: [score: number, r: number, g: number, b: number, alpha: number][] = [
  [0.0, 52, 211, 153, 0.0],
  [0.6, 52, 211, 153, 0.14],
  [1.0, 150, 201, 94, 0.3],
  [1.5, 251, 191, 36, 0.46],
  [2.5, 251, 146, 60, 0.56],
  [3.5, 244, 63, 94, 0.64],
  [4.0, 217, 70, 239, 0.74],
]

function buildLut(): Uint8ClampedArray {
  const lut = new Uint8ClampedArray(LUT_SIZE * 4)
  for (let i = 0; i < LUT_SIZE; i++) {
    const score = (i / (LUT_SIZE - 1)) * MAX_SCORE
    let k = 0
    while (k < COLOR_STOPS.length - 2 && COLOR_STOPS[k + 1][0] <= score) k++
    const a = COLOR_STOPS[k]
    const b = COLOR_STOPS[k + 1]
    const t = Math.min(1, Math.max(0, (score - a[0]) / (b[0] - a[0])))
    lut[i * 4] = a[1] + (b[1] - a[1]) * t
    lut[i * 4 + 1] = a[2] + (b[2] - a[2]) * t
    lut[i * 4 + 2] = a[3] + (b[3] - a[3]) * t
    lut[i * 4 + 3] = (a[4] + (b[4] - a[4]) * t) * 255
  }
  return lut
}

const LUT = buildLut()

/** CSS gradient of the colour scale, for the legend. */
export function heatGradientCss(): string {
  const stops = COLOR_STOPS.map(([score, r, g, b, alpha]) => {
    // The legend sits on a solid panel, so lift the alpha to keep it readable.
    const shown = Math.min(1, alpha * 1.25 + 0.08)
    return `rgba(${r}, ${g}, ${b}, ${shown.toFixed(2)}) ${((score / MAX_SCORE) * 100).toFixed(1)}%`
  })
  return `linear-gradient(to right, ${stops.join(', ')})`
}

function catmullRom(t: number): [number, number, number, number] {
  const t2 = t * t
  const t3 = t2 * t
  return [-0.5 * t3 + t2 - 0.5 * t, 1.5 * t3 - 2.5 * t2 + 1, -1.5 * t3 + 2 * t2 + 0.5 * t, 0.5 * t3 - 0.5 * t2]
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)))
  return t * t * (3 - 2 * t)
}

/** Filter taps along one axis: for each output pixel, 4 source indices and weights. */
interface AxisTaps {
  index: Int32Array
  weight: Float32Array
  /** Position of each pixel in grid units; outside 0..gridSize-1 in the canvas margin. */
  position: Float32Array
}

function axisTaps(pixels: number, gridSize: number, gridPosition: (pixel: number) => number): AxisTaps {
  const index = new Int32Array(pixels * 4)
  const weight = new Float32Array(pixels * 4)
  const position = new Float32Array(pixels)
  for (let p = 0; p < pixels; p++) {
    const raw = gridPosition(p)
    // In the margin the filter samples the nearest edge of the grid.
    const g = Math.min(gridSize - 1, Math.max(0, raw))
    const cell = Math.min(gridSize - 2, Math.floor(g))
    const weights = catmullRom(g - cell)
    position[p] = raw
    for (let k = 0; k < 4; k++) {
      index[p * 4 + k] = Math.min(gridSize - 1, Math.max(0, cell - 1 + k))
      weight[p * 4 + k] = weights[k]
    }
  }
  return { index, weight, position }
}

export type CanvasCorners = [[number, number], [number, number], [number, number], [number, number]]

export class HeatField {
  readonly width: number
  readonly height: number
  /** Canvas corners as [lng, lat]: top-left, top-right, bottom-right, bottom-left. */
  readonly corners: CanvasCorners
  readonly hours: number

  private readonly cols: number
  private readonly rows: number
  /** For every grid node: which entry of a frame supplies its value (-1 = none). */
  private readonly source: Int32Array
  private readonly frames: Record<WeatherLayer, Float32Array[]>
  private readonly xTaps: AxisTaps
  private readonly yTaps: AxisTaps
  /** Per pixel opacity: 1 inside the corridor, fading to 0 beyond it. */
  private readonly mask: Float32Array
  private readonly scoreToLut: number

  private readonly dense: Float32Array
  private readonly rowPass: Float32Array
  private image: ImageData | null = null

  constructor(data: CorridorWeather) {
    const { west, south, east, north, cols, rows } = data.grid
    this.cols = cols
    this.rows = rows
    this.hours = data.hours
    // The canvas covers the grid plus a margin on every side.
    const marginLng = ((east - west) / Math.max(1, cols - 1)) * MARGIN_CELLS
    const marginLat = ((north - south) / Math.max(1, rows - 1)) * MARGIN_CELLS
    const top = north + marginLat
    const bottom = south - marginLat
    this.corners = [
      [west - marginLng, top],
      [east + marginLng, top],
      [east + marginLng, bottom],
      [west - marginLng, bottom],
    ]
    this.scoreToLut = (LUT_SIZE - 1) / (MAX_SCORE * data.score_scale)

    this.frames = {} as Record<WeatherLayer, Float32Array[]>
    for (const layer of Object.keys(data.layers) as WeatherLayer[]) {
      this.frames[layer] = data.layers[layer].map((frame) => Float32Array.from(frame))
    }

    // Canvas size: enough pixels per grid cell for a smooth result, with the
    // aspect ratio of the box in Web-Mercator so it maps onto the map squarely.
    const mercTop = mercatorY(top)
    const mercBottom = mercatorY(bottom)
    const aspect = (mercTop - mercBottom) / (((east - west + 2 * marginLng) * Math.PI) / 180)
    const cellsAcross = cols - 1 + 2 * MARGIN_CELLS
    let width = Math.max(MIN_CANVAS_SIDE, cellsAcross * PIXELS_PER_CELL)
    let height = width * aspect
    const scale = Math.min(1, MAX_CANVAS_SIDE / Math.max(width, height))
    width = Math.max(2, Math.round(width * scale))
    height = Math.max(2, Math.round(height * scale))
    this.width = width
    this.height = height

    this.xTaps = axisTaps(width, cols, (px) => ((px + 0.5) / width) * cellsAcross - MARGIN_CELLS)
    // Canvas rows are evenly spaced in Mercator, the grid in latitude.
    this.yTaps = axisTaps(height, rows, (py) => {
      const lat = latFromMercatorY(mercTop - ((py + 0.5) / height) * (mercTop - mercBottom))
      return ((north - lat) / (north - south)) * (rows - 1)
    })

    const hasData = new Uint8Array(cols * rows)
    this.source = new Int32Array(cols * rows).fill(-1)
    data.nodes.forEach((node, entry) => {
      hasData[node] = 1
      this.source[node] = entry
    })
    this.dilate()
    this.mask = this.buildMask(hasData)

    this.dense = new Float32Array(cols * rows)
    this.rowPass = new Float32Array(rows * width)
  }

  /** Lets empty nodes next to the corridor borrow a neighbour's value, so the filter never reads a hole. */
  private dilate(): void {
    const { cols, rows, source } = this
    for (let ring = 0; ring < DILATION_RINGS; ring++) {
      const previous = source.slice()
      for (let row = 0; row < rows; row++) {
        for (let col = 0; col < cols; col++) {
          if (previous[row * cols + col] >= 0) continue
          search: for (let dr = -1; dr <= 1; dr++) {
            for (let dc = -1; dc <= 1; dc++) {
              const r = row + dr
              const c = col + dc
              if (r < 0 || r >= rows || c < 0 || c >= cols) continue
              if (previous[r * cols + c] >= 0) {
                source[row * cols + col] = previous[r * cols + c]
                break search
              }
            }
          }
        }
      }
    }
  }

  /**
   * Opacity from the distance to the nearest data node, so the heatmap ends in
   * a soft, rounded edge instead of following the grid's stair-steps.
   */
  private buildMask(hasData: Uint8Array): Float32Array {
    const { width, height, cols, rows } = this
    const mask = new Float32Array(width * height)
    const reach = Math.ceil(FADE_END_CELLS)
    for (let py = 0; py < height; py++) {
      const gy = this.yTaps.position[py]
      const firstRow = Math.max(0, Math.round(gy) - reach)
      const lastRow = Math.min(rows - 1, Math.round(gy) + reach)
      for (let px = 0; px < width; px++) {
        const gx = this.xTaps.position[px]
        const firstCol = Math.max(0, Math.round(gx) - reach)
        const lastCol = Math.min(cols - 1, Math.round(gx) + reach)
        let nearestSquared = Infinity
        for (let row = firstRow; row <= lastRow; row++) {
          const dy = row - gy
          for (let col = firstCol; col <= lastCol; col++) {
            if (!hasData[row * cols + col]) continue
            const dx = col - gx
            const squared = dx * dx + dy * dy
            if (squared < nearestSquared) nearestSquared = squared
          }
        }
        mask[py * width + px] = 1 - smoothstep(FADE_START_CELLS, FADE_END_CELLS, Math.sqrt(nearestSquared))
      }
    }
    return mask
  }

  /** Paints the field for `layer` at a fractional `hour` after the forecast start. */
  draw(context: CanvasRenderingContext2D, layer: WeatherLayer, hour: number): void {
    const { width, height, cols, rows, dense, rowPass, mask, source } = this
    const frames = this.frames[layer]
    const clamped = Math.min(this.hours - 1, Math.max(0, hour))
    const first = Math.floor(clamped)
    const before = frames[first]
    const after = frames[Math.min(this.hours - 1, first + 1)]
    const t = clamped - first

    // 1. Blend the two hourly frames onto the full grid.
    for (let node = 0; node < dense.length; node++) {
      const entry = source[node]
      dense[node] = entry < 0 ? 0 : before[entry] + (after[entry] - before[entry]) * t
    }

    // 2. Resample horizontally: grid rows -> canvas-width rows.
    const { index: xIndex, weight: xWeight } = this.xTaps
    for (let row = 0; row < rows; row++) {
      const gridOffset = row * cols
      const outOffset = row * width
      for (let px = 0; px < width; px++) {
        const k = px * 4
        rowPass[outOffset + px] =
          dense[gridOffset + xIndex[k]] * xWeight[k] +
          dense[gridOffset + xIndex[k + 1]] * xWeight[k + 1] +
          dense[gridOffset + xIndex[k + 2]] * xWeight[k + 2] +
          dense[gridOffset + xIndex[k + 3]] * xWeight[k + 3]
      }
    }

    // 3. Resample vertically and colour.
    if (!this.image) this.image = context.createImageData(width, height)
    const pixels = this.image.data
    const { index: yIndex, weight: yWeight } = this.yTaps
    const lutMax = LUT_SIZE - 1
    for (let py = 0; py < height; py++) {
      const k = py * 4
      const r0 = yIndex[k] * width
      const r1 = yIndex[k + 1] * width
      const r2 = yIndex[k + 2] * width
      const r3 = yIndex[k + 3] * width
      const w0 = yWeight[k]
      const w1 = yWeight[k + 1]
      const w2 = yWeight[k + 2]
      const w3 = yWeight[k + 3]
      for (let px = 0; px < width; px++) {
        const p = py * width + px
        const out = p * 4
        const opacity = mask[p]
        if (opacity === 0) {
          pixels[out + 3] = 0
          continue
        }
        const value = rowPass[r0 + px] * w0 + rowPass[r1 + px] * w1 + rowPass[r2 + px] * w2 + rowPass[r3 + px] * w3
        // Bicubic filtering can overshoot slightly; clamp into the scale.
        const lut = Math.min(lutMax, Math.max(0, Math.round(value * this.scoreToLut))) * 4
        pixels[out] = LUT[lut]
        pixels[out + 1] = LUT[lut + 1]
        pixels[out + 2] = LUT[lut + 2]
        pixels[out + 3] = LUT[lut + 3] * opacity
      }
    }
    context.putImageData(this.image, 0, 0)
  }
}
