import type { RiskKey, RiskLevel, WeatherLayer } from '../api/types'

export interface LevelStyle {
  level: RiskLevel
  key: RiskKey
  label: string
  /** Hex colour used on the map, in charts and in badges. */
  color: string
}

export const LEVELS: readonly LevelStyle[] = [
  { level: 0, key: 'low', label: 'Low', color: '#34d399' },
  { level: 1, key: 'moderate', label: 'Moderate', color: '#fbbf24' },
  { level: 2, key: 'high', label: 'High', color: '#fb923c' },
  { level: 3, key: 'severe', label: 'Severe', color: '#f43f5e' },
  { level: 4, key: 'no_travel', label: 'No Travel', color: '#d946ef' },
]

export const UNKNOWN_COLOR = '#64748b'

export function levelStyle(level: RiskLevel | null | undefined): LevelStyle | null {
  return level == null ? null : LEVELS[level]
}

export function levelColor(level: RiskLevel | null | undefined): string {
  return levelStyle(level)?.color ?? UNKNOWN_COLOR
}

export function levelLabel(level: RiskLevel | null | undefined): string {
  return levelStyle(level)?.label ?? 'No forecast'
}

export interface LayerInfo {
  key: WeatherLayer
  label: string
  /** Where Moderate, High, Severe and No Travel begin, in the layer's own unit. */
  thresholds: [string, string, string, string] | null
  unit: string
}

/** The heatmap layers. All share one 0-4 colour scale; thresholds label it per variable. */
export const WEATHER_LAYERS: readonly LayerInfo[] = [
  { key: 'risk', label: 'Risk', thresholds: null, unit: '' },
  { key: 'wind', label: 'Wind', thresholds: ['25', '35', '45', '55'], unit: 'mph' },
  { key: 'rain', label: 'Rain', thresholds: ['0.10', '0.25', '0.50', '1.00'], unit: 'in/hr' },
  { key: 'snow', label: 'Snow', thresholds: ['0.5', '1.0', '2.0', '3.0'], unit: 'in/hr' },
]
