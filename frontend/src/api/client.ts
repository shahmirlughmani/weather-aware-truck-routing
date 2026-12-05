import type { CorridorWeather, CorridorWeatherRequest, Place, TripPlan, TripPlanRequest } from './types'

const BASE_URL = (import.meta.env.VITE_API_BASE_URL ?? '').replace(/\/$/, '')

/** An error the API explained (`detail`), or a network failure. */
export class ApiError extends Error {
  readonly status: number | null
  readonly code: string

  constructor(message: string, status: number | null, code: string) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response
  try {
    response = await fetch(`${BASE_URL}${path}`, {
      ...init,
      headers: { Accept: 'application/json', ...(init?.body ? { 'Content-Type': 'application/json' } : {}) },
    })
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error
    throw new ApiError('Could not reach the server. Check your connection and try again.', null, 'network')
  }

  const body = await response.json().catch(() => null)
  if (!response.ok) {
    const detail = typeof body?.detail === 'string' ? body.detail : `Request failed (${response.status}).`
    throw new ApiError(detail, response.status, body?.code ?? 'error')
  }
  return body as T
}

export function searchPlaces(query: string, signal?: AbortSignal): Promise<Place[]> {
  return request<{ results: Place[] }>(`/api/places/?q=${encodeURIComponent(query)}`, { signal }).then(
    (data) => data.results,
  )
}

export function planTrip(body: TripPlanRequest): Promise<TripPlan> {
  return request<TripPlan>('/api/trips/plan/', { method: 'POST', body: JSON.stringify(body) })
}

export function fetchCorridorWeather(body: CorridorWeatherRequest, signal?: AbortSignal): Promise<CorridorWeather> {
  return request<CorridorWeather>('/api/weather/corridor/', { method: 'POST', body: JSON.stringify(body), signal })
}

/** Fire-and-forget: wakes a cold serverless backend while the user fills in the form. */
export function warmUp(): void {
  void fetch(`${BASE_URL}/api/health/`).catch(() => undefined)
}
