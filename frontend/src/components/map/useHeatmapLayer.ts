import type { CanvasSource, Map as MapLibreMap } from 'maplibre-gl'
import { useEffect, useMemo, useRef } from 'react'
import type { CorridorWeather, WeatherLayer } from '../../api/types'
import type { ForecastClock } from '../../lib/forecastClock'
import { HeatField } from '../../lib/heatField'
import { ANCHOR } from './mapSetup'

const SOURCE = 'weather-heat'
const LAYER = 'weather-heat'

/**
 * Shows the corridor forecast as a heatmap that follows the forecast clock.
 *
 * The field is painted on an off-screen canvas which MapLibre uses as a
 * texture. Clock ticks are coalesced into one paint per animation frame, and
 * the texture is re-uploaded only when a new frame has actually been painted.
 */
export function useHeatmapLayer(
  map: MapLibreMap | null,
  corridor: CorridorWeather | undefined,
  departure: string | undefined,
  layer: WeatherLayer,
  visible: boolean,
  clock: ForecastClock,
): void {
  const field = useMemo(() => (corridor ? new HeatField(corridor) : null), [corridor])
  const layerRef = useRef(layer)
  layerRef.current = layer
  // The clock counts hours from departure; forecast frames start at the top of that hour.
  const frameOffset = corridor && departure ? (Date.parse(departure) - Date.parse(corridor.start)) / 3_600_000 : 0
  const repaintRef = useRef<() => void>(() => undefined)

  useEffect(() => {
    if (!map || !field) return
    const canvas = document.createElement('canvas')
    canvas.width = field.width
    canvas.height = field.height
    const context = canvas.getContext('2d')
    if (!context) return

    field.draw(context, layerRef.current, clock.getHour() + frameOffset)
    map.addSource(SOURCE, { type: 'canvas', canvas, coordinates: field.corners, animate: false })
    map.addLayer(
      { id: LAYER, type: 'raster', source: SOURCE, paint: { 'raster-fade-duration': 0, 'raster-resampling': 'linear' } },
      ANCHOR.heat,
    )
    const source = map.getSource(SOURCE) as CanvasSource

    let scheduled = 0
    const paint = () => {
      scheduled = 0
      field.draw(context, layerRef.current, clock.getHour() + frameOffset)
      // play() + pause() makes MapLibre copy the canvas into its texture once.
      source.play()
      source.pause()
      map.triggerRepaint()
    }
    const requestPaint = () => {
      if (!scheduled) scheduled = requestAnimationFrame(paint)
    }
    repaintRef.current = requestPaint
    const unsubscribe = clock.subscribe(requestPaint)

    return () => {
      unsubscribe()
      cancelAnimationFrame(scheduled)
      repaintRef.current = () => undefined
      try {
        if (map.getLayer(LAYER)) {
          map.removeLayer(LAYER)
          map.removeSource(SOURCE)
        }
      } catch {
        // The map itself was already removed (the whole view is unmounting).
      }
    }
  }, [map, field, clock, frameOffset])

  useEffect(() => {
    repaintRef.current()
  }, [layer])

  useEffect(() => {
    if (!map || !field || !map.getLayer(LAYER)) return
    map.setLayoutProperty(LAYER, 'visibility', visible ? 'visible' : 'none')
  }, [map, field, visible])
}
