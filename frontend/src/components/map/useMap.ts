import { AttributionControl, Map as MapLibreMap, NavigationControl } from 'maplibre-gl'
import { useEffect, useState, type RefObject } from 'react'
import { addLayerAnchors, applyBasemapPalette, INITIAL_VIEW, MAP_STYLE_URL } from './mapSetup'

/** Creates the map once and returns it when its style has loaded. */
export function useMap(container: RefObject<HTMLDivElement | null>): MapLibreMap | null {
  const [map, setMap] = useState<MapLibreMap | null>(null)

  useEffect(() => {
    if (!container.current) return
    const instance = new MapLibreMap({
      container: container.current,
      style: MAP_STYLE_URL,
      ...INITIAL_VIEW,
      // Added below, top-left: the forecast bar occupies the bottom of the map.
      attributionControl: false,
      dragRotate: false,
      pitchWithRotate: false,
      maxPitch: 0,
    })
    instance.touchZoomRotate.disableRotation()
    instance.addControl(new NavigationControl({ showCompass: false }), 'top-right')
    instance.addControl(new AttributionControl({ compact: true }), 'top-left')
    // The basemap style references a few icons its sprite does not ship; give
    // them a transparent stand-in instead of a console warning per icon.
    instance.setMissingStyleImageResolver((id) => {
      if (!instance.hasImage(id)) instance.addImage(id, { width: 1, height: 1, data: new Uint8Array(4) })
    })
    instance.once('load', () => {
      applyBasemapPalette(instance)
      addLayerAnchors(instance)
      setMap(instance)
    })
    return () => {
      setMap(null)
      instance.remove()
    }
  }, [container])

  return map
}
