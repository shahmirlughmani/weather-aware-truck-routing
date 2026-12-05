/** Geometry helpers. Positions are GeoJSON-style `[lng, lat]` pairs. */

export type LngLat = [number, number]

const EARTH_RADIUS_MI = 3958.7613
const RAD = Math.PI / 180

export function haversineMiles(a: LngLat, b: LngLat): number {
  const dLat = (b[1] - a[1]) * RAD
  const dLng = (b[0] - a[0]) * RAD
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[1] * RAD) * Math.cos(b[1] * RAD) * Math.sin(dLng / 2) ** 2
  return 2 * EARTH_RADIUS_MI * Math.asin(Math.min(1, Math.sqrt(h)))
}

/** Running distance along a line: `result[i]` is the mileage at vertex i. */
export function cumulativeMiles(coords: LngLat[]): Float64Array {
  const out = new Float64Array(coords.length)
  for (let i = 1; i < coords.length; i++) {
    out[i] = out[i - 1] + haversineMiles(coords[i - 1], coords[i])
  }
  return out
}

/** Index of the last vertex at or before `mile` (binary search). */
function vertexBefore(miles: Float64Array, mile: number): number {
  let low = 0
  let high = miles.length - 1
  while (low < high) {
    const mid = (low + high + 1) >> 1
    if (miles[mid] <= mile) low = mid
    else high = mid - 1
  }
  return Math.min(low, miles.length - 2)
}

export function pointAtMile(coords: LngLat[], miles: Float64Array, mile: number): LngLat {
  if (coords.length < 2) return coords[0]
  const clamped = Math.min(Math.max(mile, 0), miles[miles.length - 1])
  const i = vertexBefore(miles, clamped)
  const span = miles[i + 1] - miles[i]
  const t = span > 0 ? (clamped - miles[i]) / span : 0
  return [coords[i][0] + (coords[i + 1][0] - coords[i][0]) * t, coords[i][1] + (coords[i + 1][1] - coords[i][1]) * t]
}

/** The part of a line between two mileages, with exact interpolated end points. */
export function sliceByMiles(coords: LngLat[], miles: Float64Array, from: number, to: number): LngLat[] {
  const start = vertexBefore(miles, from)
  const end = vertexBefore(miles, to)
  const out: LngLat[] = [pointAtMile(coords, miles, from)]
  for (let i = start + 1; i <= end; i++) out.push(coords[i])
  out.push(pointAtMile(coords, miles, to))
  return out
}

/** Web-Mercator Y for a latitude, in the unit where one full turn of longitude is 2π. */
export function mercatorY(lat: number): number {
  return Math.log(Math.tan(Math.PI / 4 + (lat * RAD) / 2))
}

export function latFromMercatorY(y: number): number {
  return (2 * Math.atan(Math.exp(y)) - Math.PI / 2) / RAD
}

export function boundsOf(lines: LngLat[][]): [LngLat, LngLat] {
  let west = Infinity
  let south = Infinity
  let east = -Infinity
  let north = -Infinity
  for (const line of lines) {
    for (const [lng, lat] of line) {
      if (lng < west) west = lng
      if (lng > east) east = lng
      if (lat < south) south = lat
      if (lat > north) north = lat
    }
  }
  return [
    [west, south],
    [east, north],
  ]
}
