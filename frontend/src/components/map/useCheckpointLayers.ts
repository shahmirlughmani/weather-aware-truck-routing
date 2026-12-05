import type { FeatureCollection } from 'geojson'
import { Popup, type GeoJSONSource, type Map as MapLibreMap, type MapLayerMouseEvent } from 'maplibre-gl'
import { useEffect, useMemo, useRef, useState } from 'react'
import { formatTime } from '../../lib/format'
import { levelColor } from '../../lib/risk'
import type { RouteView } from '../../lib/route'
import { ANCHOR, INK_COLOR, LABEL_FONT, SURFACE_COLOR } from './mapSetup'

const POINTS = 'checkpoints'
const FOCUS = 'checkpoint-focus'
const SELECTED_LAYER = 'checkpoints-selected'
const OTHER_LAYER = 'checkpoints-other'
const ETA_LAYER = 'checkpoints-eta'
const FOCUS_LAYER = 'checkpoint-focus-ring'

export const CHECKPOINT_LAYERS = [SELECTED_LAYER, OTHER_LAYER]

export interface CheckpointRef {
  routeId: string
  index: number
}

function pointFeatures(views: RouteView[]): FeatureCollection {
  return {
    type: 'FeatureCollection',
    features: views.flatMap((view) =>
      view.route.checkpoints.map((checkpoint) => ({
        type: 'Feature' as const,
        properties: {
          routeId: view.route.id,
          index: checkpoint.index,
          color: levelColor(checkpoint.risk?.level),
          eta: formatTime(checkpoint.eta),
        },
        geometry: { type: 'Point' as const, coordinates: [checkpoint.lon, checkpoint.lat] },
      })),
    ),
  }
}

/**
 * Checkpoints of every route as risk-coloured dots, with ETA labels on the
 * selected route. Hovering one opens a popup; clicking makes it the focused
 * checkpoint. Returns the DOM node of the popup (to portal a card into) and
 * the checkpoint it currently describes.
 */
export function useCheckpointLayers(
  map: MapLibreMap | null,
  views: RouteView[],
  selectedId: string | null,
  focused: CheckpointRef | null,
  onFocus: (checkpoint: CheckpointRef) => void,
): { popupNode: HTMLDivElement; shown: CheckpointRef | null } {
  const [hovered, setHovered] = useState<CheckpointRef | null>(null)
  const popupNode = useMemo(() => document.createElement('div'), [])
  const popupRef = useRef<Popup | null>(null)
  const onFocusRef = useRef(onFocus)
  onFocusRef.current = onFocus

  useEffect(() => {
    if (!map) return
    if (!map.getSource(POINTS)) {
      const empty: FeatureCollection = { type: 'FeatureCollection', features: [] }
      map.addSource(POINTS, { type: 'geojson', data: empty })
      map.addSource(FOCUS, { type: 'geojson', data: empty })
      map.addLayer(
        {
          id: OTHER_LAYER,
          type: 'circle',
          source: POINTS,
          paint: {
            'circle-radius': ['interpolate', ['linear'], ['zoom'], 4, 2.2, 9, 4.5],
            'circle-color': ['get', 'color'],
            'circle-opacity': 0.75,
            'circle-stroke-color': SURFACE_COLOR,
            'circle-stroke-width': 1,
          },
        },
        ANCHOR.points,
      )
      map.addLayer(
        {
          id: SELECTED_LAYER,
          type: 'circle',
          source: POINTS,
          paint: {
            'circle-radius': ['interpolate', ['linear'], ['zoom'], 4, 4, 9, 7],
            'circle-color': ['get', 'color'],
            'circle-stroke-color': SURFACE_COLOR,
            'circle-stroke-width': 1.75,
          },
        },
        ANCHOR.points,
      )
      map.addLayer(
        {
          id: FOCUS_LAYER,
          type: 'circle',
          source: FOCUS,
          paint: { 'circle-radius': 12, 'circle-color': 'rgba(255,255,255,0.12)', 'circle-stroke-color': INK_COLOR, 'circle-stroke-width': 2 },
        },
        ANCHOR.points,
      )
      map.addLayer(
        {
          id: ETA_LAYER,
          type: 'symbol',
          source: POINTS,
          layout: {
            'text-field': ['get', 'eta'],
            'text-font': LABEL_FONT,
            'text-size': 11,
            'text-offset': [0, 1],
            'text-anchor': 'top',
            'text-padding': 6,
          },
          paint: { 'text-color': INK_COLOR, 'text-halo-color': SURFACE_COLOR, 'text-halo-width': 1.6 },
        },
        ANCHOR.points,
      )
    }

    popupRef.current = new Popup({ closeButton: false, closeOnClick: false, offset: 14, maxWidth: '280px', className: 'checkpoint-popup' })
      .setDOMContent(popupNode)

    const refOf = (event: MapLayerMouseEvent): CheckpointRef | null => {
      const properties = event.features?.[0]?.properties
      return properties ? { routeId: properties.routeId, index: properties.index } : null
    }
    const onMove = (event: MapLayerMouseEvent) => {
      map.getCanvas().style.cursor = 'pointer'
      const next = refOf(event)
      setHovered((current) => (current && next && current.routeId === next.routeId && current.index === next.index ? current : next))
    }
    const onLeave = () => {
      map.getCanvas().style.cursor = ''
      setHovered(null)
    }
    const onClick = (event: MapLayerMouseEvent) => {
      const target = refOf(event)
      if (target) onFocusRef.current(target)
    }
    for (const layer of CHECKPOINT_LAYERS) {
      map.on('mousemove', layer, onMove)
      map.on('mouseleave', layer, onLeave)
      map.on('click', layer, onClick)
    }
    return () => {
      for (const layer of CHECKPOINT_LAYERS) {
        map.off('mousemove', layer, onMove)
        map.off('mouseleave', layer, onLeave)
        map.off('click', layer, onClick)
      }
      popupRef.current?.remove()
      popupRef.current = null
    }
  }, [map, popupNode])

  useEffect(() => {
    if (!map) return
    ;(map.getSource(POINTS) as GeoJSONSource).setData(pointFeatures(views))
    setHovered(null)
  }, [map, views])

  useEffect(() => {
    if (!map) return
    const id = selectedId ?? ''
    map.setFilter(SELECTED_LAYER, ['==', ['get', 'routeId'], id])
    map.setFilter(ETA_LAYER, ['==', ['get', 'routeId'], id])
    map.setFilter(OTHER_LAYER, ['!=', ['get', 'routeId'], id])
  }, [map, selectedId])

  // The popup follows the hovered checkpoint, falling back to the focused one.
  const shown = hovered ?? focused
  const shownCheckpoint = shown
    ? views.find((view) => view.route.id === shown.routeId)?.route.checkpoints[shown.index]
    : undefined
  const lng = shownCheckpoint?.lon
  const lat = shownCheckpoint?.lat

  useEffect(() => {
    const popup = popupRef.current
    if (!map || !popup) return
    const focusSource = map.getSource(FOCUS) as GeoJSONSource
    if (lng === undefined || lat === undefined) {
      popup.remove()
      focusSource.setData({ type: 'FeatureCollection', features: [] })
      return
    }
    popup.setLngLat([lng, lat]).addTo(map)
    focusSource.setData({ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [lng, lat] } })
  }, [map, lng, lat])

  return { popupNode, shown: shownCheckpoint ? shown : null }
}
