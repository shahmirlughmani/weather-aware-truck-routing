import { Map as MapLibreMap, setWorkerUrl } from 'maplibre-gl'
// MapLibre 6 loads its worker from a separate file; hand it the bundled URL.
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url'

setWorkerUrl(workerUrl)

/** OpenFreeMap: free vector tiles, no key. Any MapLibre style URL works here. */
export const MAP_STYLE_URL: string = import.meta.env.VITE_MAP_STYLE_URL ?? 'https://tiles.openfreemap.org/styles/dark'

/** Continental US, shown before a trip is planned. */
export const INITIAL_VIEW = { center: [-98.5, 39.5] as [number, number], zoom: 3.4 }

/** Room left around a fitted trip for the forecast bar and map controls. */
export const FIT_PADDING = { top: 72, bottom: 190, left: 56, right: 56 }

export const SURFACE_COLOR = '#0a0e14'
export const INK_COLOR = '#e8eef5'
export const LABEL_FONT = ['Noto Sans Regular']

/**
 * Empty layers that mark where the app's own layers go in the basemap stack:
 * the heatmap under road and place labels, routes under place labels, points
 * on top. Each feature layer is inserted just below its anchor.
 */
export const ANCHOR = { heat: 'anchor-heat', routes: 'anchor-routes', points: 'anchor-points' } as const

export function addLayerAnchors(map: MapLibreMap): void {
  const layers = map.getStyle().layers
  const firstLabel = (sourceLayers: string[]) =>
    layers.find((layer) => layer.type === 'symbol' && sourceLayers.includes((layer as { 'source-layer'?: string })['source-layer'] ?? ''))?.id

  const blank = (id: string) => ({ id, type: 'background' as const, paint: { 'background-opacity': 0 } })
  map.addLayer(blank(ANCHOR.heat), firstLabel(['transportation_name', 'place']))
  map.addLayer(blank(ANCHOR.routes), firstLabel(['place']))
  map.addLayer(blank(ANCHOR.points))
}

/**
 * The stock dark basemap is close to black on black. These overrides give it
 * the app's palette: navy water, readable labels, visible state lines and
 * highways, while staying quiet enough for the heatmap and routes on top.
 * Each rule is [layer id pattern, paint property, value].
 */
type PaintProperty = Parameters<MapLibreMap['setPaintProperty']>[1]

const BASEMAP_PALETTE: [RegExp, PaintProperty, string][] = [
  [/^background$/, 'background-color', '#0e141c'],
  [/^water$/, 'fill-color', '#0a1c2e'],
  [/^waterway$/, 'line-color', '#0a1c2e'],
  [/^landcover_wood$|^landuse_park$/, 'fill-color', '#0f1a1c'],
  [/^landuse_residential$/, 'fill-color', '#111923'],
  [/^highway_minor$/, 'line-color', '#1b2533'],
  [/^highway_major_inner$/, 'line-color', '#243041'],
  [/^highway_motorway_inner$/, 'line-color', '#2f3e54'],
  [/^highway_(major|motorway)_casing$/, 'line-color', '#0b1017'],
  [/^boundary_state$/, 'line-color', '#34445c'],
  [/^boundary_country/, 'line-color', '#52678a'],
  [/^water_name$/, 'text-color', '#3f5f85'],
  [/^highway_name/, 'text-color', '#74859c'],
  [/^place_(other|suburb|village)$/, 'text-color', '#7f90a8'],
  [/^place_(town|city|city_large)$/, 'text-color', '#b4c2d4'],
  [/^place_state$/, 'text-color', '#5d6f88'],
  [/^place_country/, 'text-color', '#8496b0'],
  [/^(water_name|highway_name|place_)/, 'text-halo-color', SURFACE_COLOR],
]

export function applyBasemapPalette(map: MapLibreMap): void {
  for (const layer of map.getStyle().layers) {
    for (const [pattern, property, value] of BASEMAP_PALETTE) {
      if (pattern.test(layer.id)) map.setPaintProperty(layer.id, property, value)
    }
  }
}
