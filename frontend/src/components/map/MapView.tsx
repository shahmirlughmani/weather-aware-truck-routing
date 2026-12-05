import { useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import type { CorridorWeather, WeatherLayer } from '../../api/types'
import type { ForecastClock } from '../../lib/forecastClock'
import type { RouteView } from '../../lib/route'
import { CheckpointCard } from './CheckpointCard'
import { useCheckpointLayers, type CheckpointRef } from './useCheckpointLayers'
import { useHeatmapLayer } from './useHeatmapLayer'
import { useMap } from './useMap'
import { useMarkers } from './useMarkers'
import { useRouteLayers } from './useRouteLayers'

interface Props {
  views: RouteView[]
  selectedId: string | null
  recommendedId: string | null
  focused: CheckpointRef | null
  onSelectRoute: (routeId: string) => void
  onFocusCheckpoint: (checkpoint: CheckpointRef) => void
  corridor: CorridorWeather | undefined
  /** Departure time (ISO): hour 0 of the forecast clock. */
  departure: string | undefined
  weatherLayer: WeatherLayer
  heatmapVisible: boolean
  clock: ForecastClock
  windBasis: 'gust' | 'sustained'
}

/** The map. Each concern (routes, checkpoints, heatmap, markers) is its own hook. */
export function MapView({
  views,
  selectedId,
  recommendedId,
  focused,
  onSelectRoute,
  onFocusCheckpoint,
  corridor,
  departure,
  weatherLayer,
  heatmapVisible,
  clock,
  windBasis,
}: Props) {
  const container = useRef<HTMLDivElement>(null)
  const map = useMap(container)

  useHeatmapLayer(map, corridor, departure, weatherLayer, heatmapVisible, clock)
  useRouteLayers(map, views, selectedId, onSelectRoute)
  const { popupNode, shown } = useCheckpointLayers(map, views, selectedId, focused, onFocusCheckpoint)
  useMarkers(map, views, selectedId, recommendedId, clock, onSelectRoute)

  // Bring a checkpoint chosen in the side panel into view.
  useEffect(() => {
    if (!map || !focused) return
    const checkpoint = views.find((view) => view.route.id === focused.routeId)?.route.checkpoints[focused.index]
    if (checkpoint && !map.getBounds().contains([checkpoint.lon, checkpoint.lat])) {
      map.easeTo({ center: [checkpoint.lon, checkpoint.lat], duration: 600 })
    }
  }, [map, views, focused])

  const shownCheckpoint = shown && views.find((view) => view.route.id === shown.routeId)?.route.checkpoints[shown.index]

  return (
    <>
      {/* Sized with h-full, not inset-0: MapLibre's stylesheet sets `position: relative` on its container. */}
      <div ref={container} className="h-full w-full" aria-label="Map of route options" role="application" />
      {shown &&
        shownCheckpoint &&
        createPortal(<CheckpointCard routeId={shown.routeId} checkpoint={shownCheckpoint} windBasis={windBasis} />, popupNode)}
    </>
  )
}
