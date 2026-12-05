import type { Checkpoint, RiskLevel, RouteOption } from '../api/types'
import { cumulativeMiles, pointAtMile, sliceByMiles, type LngLat } from './geo'
import { decodePolyline } from './polyline'

/** A route with its geometry decoded and measured once, ready for drawing. */
export interface RouteView {
  route: RouteOption
  coords: LngLat[]
  miles: Float64Array
}

export function toRouteView(route: RouteOption): RouteView {
  const coords = decodePolyline(route.geometry)
  return { route, coords, miles: cumulativeMiles(coords) }
}

export interface RiskStretch {
  level: RiskLevel | null
  fromMile: number
  toMile: number
}

/** Consecutive checkpoints at the same risk level, merged into stretches of road. */
export function riskStretches(checkpoints: Checkpoint[]): RiskStretch[] {
  const stretches: RiskStretch[] = []
  for (const checkpoint of checkpoints) {
    const level = checkpoint.risk?.level ?? null
    const last = stretches[stretches.length - 1]
    if (last && last.level === level) {
      last.toMile = checkpoint.span_mi[1]
    } else {
      stretches.push({ level, fromMile: checkpoint.span_mi[0], toMile: checkpoint.span_mi[1] })
    }
  }
  return stretches
}

/** Line geometry for each risk stretch of a route. */
export function riskSegments(view: RouteView): { level: RiskLevel | null; coords: LngLat[] }[] {
  return riskStretches(view.route.checkpoints).map((stretch) => ({
    level: stretch.level,
    coords: sliceByMiles(view.coords, view.miles, stretch.fromMile, stretch.toMile),
  }))
}

/** Mileage reached `elapsedSeconds` after departure, interpolated between checkpoint ETAs. */
export function mileAtElapsed(checkpoints: Checkpoint[], elapsedSeconds: number): number {
  const last = checkpoints[checkpoints.length - 1]
  if (elapsedSeconds <= 0) return 0
  if (elapsedSeconds >= last.elapsed_s) return last.mile
  let i = 0
  while (i < checkpoints.length - 2 && checkpoints[i + 1].elapsed_s <= elapsedSeconds) i++
  const from = checkpoints[i]
  const to = checkpoints[i + 1]
  const span = to.elapsed_s - from.elapsed_s
  return span > 0 ? from.mile + ((to.mile - from.mile) * (elapsedSeconds - from.elapsed_s)) / span : from.mile
}

export interface TruckState {
  position: LngLat
  arrived: boolean
}

/** Where the truck is `elapsedSeconds` after departure. */
export function truckAt(view: RouteView, elapsedSeconds: number): TruckState {
  const mile = mileAtElapsed(view.route.checkpoints, elapsedSeconds)
  return {
    position: pointAtMile(view.coords, view.miles, mile),
    arrived: elapsedSeconds >= view.route.duration_s,
  }
}
