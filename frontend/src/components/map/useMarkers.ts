import { Marker, type Map as MapLibreMap } from 'maplibre-gl'
import { useEffect, useRef } from 'react'
import type { ForecastClock } from '../../lib/forecastClock'
import { formatDuration } from '../../lib/format'
import { pointAtMile } from '../../lib/geo'
import { truckAt, type RouteView } from '../../lib/route'

/**
 * MapLibre positions a marker by writing `transform` on its root element, so
 * the root stays unstyled and all visuals live on an inner node.
 */
function markerNodes(className: string, html = ''): { root: HTMLDivElement; node: HTMLDivElement } {
  const root = document.createElement('div')
  const node = document.createElement('div')
  node.className = className
  node.innerHTML = html
  root.appendChild(node)
  return { root, node }
}

const PIN_ICON =
  '<svg viewBox="0 0 24 30" width="24" height="30" aria-hidden="true"><path d="M12 28.5S21.5 18.4 21.5 11a9.5 9.5 0 1 0-19 0c0 7.4 9.5 17.5 9.5 17.5Z" fill="#0a0e14" stroke="#e8eef5" stroke-width="2.5"/><circle cx="12" cy="11" r="3.2" fill="#e8eef5"/></svg>'

const TRUCK_ICON =
  '<svg viewBox="0 0 24 24" width="13" height="13" fill="currentColor" aria-hidden="true"><path d="M2 6.5A1.5 1.5 0 0 1 3.5 5h9A1.5 1.5 0 0 1 14 6.5V8h3.4a1.5 1.5 0 0 1 1.2.6l2.1 2.8c.2.26.3.57.3.9v3.2a1.5 1.5 0 0 1-1.5 1.5h-.56a2.75 2.75 0 0 1-5.38 0h-3.12a2.75 2.75 0 0 1-5.38 0H3.5A1.5 1.5 0 0 1 2 15.5v-9Zm12 3.5v3h5v-.33L17.15 10H14Z"/></svg>'

/** Where along each route its label sits, so labels of overlapping routes do not stack. */
const LABEL_POSITION = [0.38, 0.5, 0.62]

interface RouteNodes {
  labelRoot: HTMLElement
  label: HTMLElement
  truckRoot: HTMLElement
  truck: HTMLElement
}

/**
 * DOM markers: trip endpoints, a label per route, and a truck per route that
 * moves with the forecast clock to show where the truck would be at that time.
 */
export function useMarkers(
  map: MapLibreMap | null,
  views: RouteView[],
  selectedId: string | null,
  recommendedId: string | null,
  clock: ForecastClock,
  onSelect: (routeId: string) => void,
): void {
  const onSelectRef = useRef(onSelect)
  onSelectRef.current = onSelect
  const routeNodes = useRef(new Map<string, RouteNodes>())

  useEffect(() => {
    if (!map || views.length === 0) return
    const markers: Marker[] = []
    const nodes = routeNodes.current

    const line = views[0].coords
    markers.push(new Marker({ element: markerNodes('endpoint-origin').root }).setLngLat(line[0]).addTo(map))
    markers.push(
      new Marker({ element: markerNodes('endpoint-destination', PIN_ICON).root, anchor: 'bottom' })
        .setLngLat(line[line.length - 1])
        .addTo(map),
    )

    const trucks = views.map((view, i) => {
      const { route } = view
      const star = route.id === recommendedId ? '<span class="route-label-star" title="Recommended">★</span>' : ''
      const label = markerNodes(
        'route-label',
        `<span class="route-label-id">${route.id}</span><span>${formatDuration(route.duration_s)}</span>${star}`,
      )
      label.node.addEventListener('click', () => onSelectRef.current(route.id))
      const labelAt = pointAtMile(view.coords, view.miles, route.distance_mi * (LABEL_POSITION[i] ?? 0.5))
      markers.push(new Marker({ element: label.root }).setLngLat(labelAt).addTo(map))

      const truck = markerNodes('truck', `${TRUCK_ICON}<span>${route.id}</span>`)
      const marker = new Marker({ element: truck.root }).setLngLat(view.coords[0]).addTo(map)
      markers.push(marker)

      nodes.set(route.id, { labelRoot: label.root, label: label.node, truckRoot: truck.root, truck: truck.node })
      return { view, marker, node: truck.node }
    })

    const moveTrucks = () => {
      const elapsed = clock.getHour() * 3600
      for (const { view, marker, node } of trucks) {
        const state = truckAt(view, elapsed)
        marker.setLngLat(state.position)
        // At departure every truck sits on the origin marker; after arrival, on the destination.
        node.dataset.hidden = String(elapsed <= 0 || state.arrived)
      }
    }
    moveTrucks()
    const unsubscribe = clock.subscribe(moveTrucks)

    return () => {
      unsubscribe()
      markers.forEach((marker) => marker.remove())
      nodes.clear()
    }
  }, [map, views, recommendedId, clock])

  useEffect(() => {
    routeNodes.current.forEach(({ labelRoot, label, truckRoot, truck }, routeId) => {
      const selected = routeId === selectedId
      label.dataset.selected = truck.dataset.selected = String(selected)
      labelRoot.style.zIndex = selected ? '2' : '1'
      truckRoot.style.zIndex = selected ? '4' : '3'
    })
  }, [selectedId, views, map])
}
