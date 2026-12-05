import type { FeatureCollection } from 'geojson'
import { LngLatBounds, type GeoJSONSource, type Map as MapLibreMap, type MapLayerMouseEvent } from 'maplibre-gl'
import { useEffect, useRef } from 'react'
import { boundsOf } from '../../lib/geo'
import { levelColor } from '../../lib/risk'
import { riskSegments, type RouteView } from '../../lib/route'
import { ANCHOR, FIT_PADDING, INK_COLOR, SURFACE_COLOR } from './mapSetup'
import { CHECKPOINT_LAYERS } from './useCheckpointLayers'

const LINES = 'route-lines'
const SEGMENTS = 'route-risk-segments'
const HIT_LAYER = 'route-hit'
/** Layers that show either the selected route or the others, switched by filter. */
const SELECTED_LAYERS = ['route-selected-casing', 'route-selected-risk']
const OTHER_LAYERS = ['route-other-casing', 'route-other-risk']

function emptyCollection(): FeatureCollection {
  return { type: 'FeatureCollection', features: [] }
}

function lineFeatures(views: RouteView[]): FeatureCollection {
  return {
    type: 'FeatureCollection',
    features: views.map((view) => ({
      type: 'Feature',
      properties: { routeId: view.route.id },
      geometry: { type: 'LineString', coordinates: view.coords },
    })),
  }
}

function segmentFeatures(views: RouteView[]): FeatureCollection {
  return {
    type: 'FeatureCollection',
    features: views.flatMap((view) =>
      riskSegments(view).map((segment) => ({
        type: 'Feature' as const,
        properties: { routeId: view.route.id, color: levelColor(segment.level) },
        geometry: { type: 'LineString' as const, coordinates: segment.coords },
      })),
    ),
  }
}

/**
 * Draws every route coloured by risk. The selected route is drawn bold with a
 * light casing; the others stay visible but recede. Clicking a route selects it.
 */
export function useRouteLayers(
  map: MapLibreMap | null,
  views: RouteView[],
  selectedId: string | null,
  onSelect: (routeId: string) => void,
): void {
  const selectedRef = useRef(selectedId)
  selectedRef.current = selectedId
  const onSelectRef = useRef(onSelect)
  onSelectRef.current = onSelect

  // Sources, layers and interaction: set up once per map.
  useEffect(() => {
    if (!map) return
    if (!map.getSource(LINES)) {
      map.addSource(LINES, { type: 'geojson', data: emptyCollection() })
      map.addSource(SEGMENTS, { type: 'geojson', data: emptyCollection() })

      const round = { 'line-cap': 'round' as const, 'line-join': 'round' as const }
      const width = (base: number) => ['interpolate', ['linear'], ['zoom'], 4, base, 10, base * 1.6] as never
      map.addLayer(
        { id: 'route-other-casing', type: 'line', source: LINES, layout: round, paint: { 'line-color': SURFACE_COLOR, 'line-width': width(5), 'line-opacity': 0.85 } },
        ANCHOR.routes,
      )
      map.addLayer(
        { id: 'route-other-risk', type: 'line', source: SEGMENTS, layout: round, paint: { 'line-color': ['get', 'color'], 'line-width': width(2.5), 'line-opacity': 0.6 } },
        ANCHOR.routes,
      )
      map.addLayer(
        { id: 'route-selected-casing', type: 'line', source: LINES, layout: round, paint: { 'line-color': INK_COLOR, 'line-width': width(8.5) } },
        ANCHOR.routes,
      )
      map.addLayer(
        { id: 'route-selected-risk', type: 'line', source: SEGMENTS, layout: round, paint: { 'line-color': ['get', 'color'], 'line-width': width(5.5) } },
        ANCHOR.routes,
      )
      // Invisible and wide: an easy target for hover and click.
      map.addLayer(
        { id: HIT_LAYER, type: 'line', source: LINES, layout: round, paint: { 'line-color': '#000', 'line-opacity': 0, 'line-width': 22 } },
        ANCHOR.routes,
      )
    }

    const onClick = (event: MapLayerMouseEvent) => {
      // A click on a checkpoint belongs to the checkpoint layer.
      if (map.queryRenderedFeatures(event.point, { layers: CHECKPOINT_LAYERS.filter((id) => map.getLayer(id)) }).length) return
      const ids = (event.features ?? []).map((feature) => feature.properties.routeId as string)
      const next = ids.find((id) => id !== selectedRef.current)
      if (next) onSelectRef.current(next)
    }
    const onEnter = () => (map.getCanvas().style.cursor = 'pointer')
    const onLeave = () => (map.getCanvas().style.cursor = '')
    map.on('click', HIT_LAYER, onClick)
    map.on('mouseenter', HIT_LAYER, onEnter)
    map.on('mouseleave', HIT_LAYER, onLeave)

    return () => {
      map.off('click', HIT_LAYER, onClick)
      map.off('mouseenter', HIT_LAYER, onEnter)
      map.off('mouseleave', HIT_LAYER, onLeave)
    }
  }, [map])

  // New plan: replace the geometry and frame the whole trip.
  useEffect(() => {
    if (!map) return
    ;(map.getSource(LINES) as GeoJSONSource).setData(lineFeatures(views))
    ;(map.getSource(SEGMENTS) as GeoJSONSource).setData(segmentFeatures(views))
    if (views.length) {
      const [southWest, northEast] = boundsOf(views.map((view) => view.coords))
      map.fitBounds(new LngLatBounds(southWest, northEast), { padding: FIT_PADDING, duration: 900, maxZoom: 11 })
    }
  }, [map, views])

  // Selection only swaps filters; no geometry is re-sent.
  useEffect(() => {
    if (!map) return
    const id = selectedId ?? ''
    SELECTED_LAYERS.forEach((layer) => map.setFilter(layer, ['==', ['get', 'routeId'], id]))
    OTHER_LAYERS.forEach((layer) => map.setFilter(layer, ['!=', ['get', 'routeId'], id]))
  }, [map, selectedId])
}
