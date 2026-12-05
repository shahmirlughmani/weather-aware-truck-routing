const dayTime = new Intl.DateTimeFormat(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' })
const timeOnly = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' })
const dayOnly = new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric' })
const wholeNumber = new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 })

/** "Sat 6:10 PM" in the viewer's time zone. */
export function formatDayTime(value: string | Date): string {
  return dayTime.format(typeof value === 'string' ? new Date(value) : value)
}

export function formatTime(value: string | Date): string {
  return timeOnly.format(typeof value === 'string' ? new Date(value) : value)
}

export function formatDay(value: string | Date): string {
  return dayOnly.format(typeof value === 'string' ? new Date(value) : value)
}

/** 56700 -> "15h 45m". */
export function formatDuration(seconds: number): string {
  const minutes = Math.round(seconds / 60)
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  if (hours === 0) return `${rest}m`
  return `${hours}h ${String(rest).padStart(2, '0')}m`
}

export function formatMiles(miles: number): string {
  return `${wholeNumber.format(miles)} mi`
}

export function formatNumber(value: number): string {
  return wholeNumber.format(value)
}

/** Value for an `<input type="datetime-local">`, in local time. */
export function toDateTimeLocal(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}

/** Short name of the viewer's time zone, e.g. "PKT" or "GMT+5". */
export function localTimeZoneName(): string {
  const part = new Intl.DateTimeFormat(undefined, { timeZoneName: 'short' })
    .formatToParts(new Date())
    .find((p) => p.type === 'timeZoneName')
  return part?.value ?? 'local time'
}
