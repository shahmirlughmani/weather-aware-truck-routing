/** Shapes of the Django API's JSON. Field names mirror the backend. */

/** 0 Low, 1 Moderate, 2 High, 3 Severe, 4 No Travel. */
export type RiskLevel = 0 | 1 | 2 | 3 | 4

export type RiskKey = 'low' | 'moderate' | 'high' | 'severe' | 'no_travel'

export interface Place {
  label: string
  lat: number
  lon: number
  kind?: string
}

export interface WeatherSample {
  wind_mph: number
  gust_mph: number
  rain_in_hr: number
  snow_in_hr: number
  temp_f: number | null
  weather_code: number | null
}

export interface CheckpointRisk {
  level: RiskLevel
  wind: RiskLevel
  rain: RiskLevel
  snow: RiskLevel
  load_rule_applied: boolean
  reason: string
}

export interface Checkpoint {
  index: number
  mile: number
  lat: number
  lon: number
  elapsed_s: number
  eta: string
  /** The stretch of road [from, to] that this checkpoint's reading stands for. */
  span_mi: [number, number]
  /** Null when the ETA falls outside the available forecast. */
  weather: WeatherSample | null
  risk: CheckpointRisk | null
}

export interface RouteSummary {
  miles: Record<RiskKey | 'unknown', number>
  /** Distance-weighted mean risk level, 0-4. */
  average_risk: number
  max_level: RiskLevel | null
}

export interface RouteOption {
  id: string
  label: string
  /** 1 = most preferred. */
  rank: number
  distance_mi: number
  duration_s: number
  arrival: string
  /** Encoded polyline, precision 5. */
  geometry: string
  summary: RouteSummary
  checkpoints: Checkpoint[]
}

export type Advisory = 'clear' | 'caution' | 'severe' | 'no_travel'

export interface Recommendation {
  route_id: string
  ranking: string[]
  advisory: Advisory
  headline: string
  reasons: string[]
}

export interface TripPlan {
  departure: string
  load_weight_lb: number
  sample_interval_mi: number
  routing_provider: string
  wind_basis: 'gust' | 'sustained'
  routes: RouteOption[]
  recommendation: Recommendation
  warnings: string[]
}

export interface TripPlanRequest {
  origin: { lat: number; lon: number }
  destination: { lat: number; lon: number }
  departure: string
  load_weight_lb: number
  sample_interval_mi: number
}

export type WeatherLayer = 'risk' | 'wind' | 'rain' | 'snow'

export interface CorridorWeather {
  grid: { west: number; south: number; east: number; north: number; cols: number; rows: number }
  /** Grid node indices (row * cols + col, row 0 = north) that carry data. */
  nodes: number[]
  start: string
  /** Number of hourly frames, starting at `start` (the top of the departure hour). */
  hours: number
  /** Stored scores are `score * score_scale`, where score runs 0-4. */
  score_scale: number
  /** layer -> hour -> one value per entry of `nodes`. */
  layers: Record<WeatherLayer, number[][]>
}

export interface CorridorWeatherRequest {
  paths: [number, number][][]
  start: string
  load_weight_lb: number
}
