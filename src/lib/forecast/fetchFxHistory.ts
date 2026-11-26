import type { SeriesPoint } from './models'

export interface FxSeriesOptions {
  base: string
  quote: string
  start: string
  end: string
}

interface FrankfurterResponse {
  rates: Record<string, Record<string, number>>
}

/**
 * Fetches daily reference exchange rates from Frankfurter
 * (https://frankfurter.dev), a free, no-key, CORS-enabled API that
 * republishes the European Central Bank's daily reference rates. Used as a
 * real, independently verifiable data source to backtest forecast models
 * against actual observed values.
 */
export async function fetchDailyFxSeries({ base, quote, start, end }: FxSeriesOptions): Promise<SeriesPoint[]> {
  const url = `https://api.frankfurter.dev/v1/${start}..${end}?base=${base}&symbols=${quote}`
  const response = await fetch(url)
  if (!response.ok) {
    throw new Error(`Échec de récupération des taux de change (HTTP ${response.status}).`)
  }
  const payload = (await response.json()) as FrankfurterResponse
  return Object.entries(payload.rates ?? {})
    .map(([date, values]) => ({ date, value: values[quote] }))
    .filter((point): point is SeriesPoint => typeof point.value === 'number')
    .sort((a, b) => a.date.localeCompare(b.date))
}

function toIsoDate(date: Date): string {
  return date.toISOString().slice(0, 10)
}

/**
 * Reduces a daily series to one point per Monday. The ECB doesn't publish
 * rates on bank holidays, so when a Monday itself is missing this looks up
 * to 3 days ahead for the nearest published rate and labels it with the
 * Monday's date (the value it represents for forecasting purposes).
 */
export function extractMondaySeries(points: SeriesPoint[]): SeriesPoint[] {
  if (points.length === 0) return []
  const byDate = new Map(points.map((p) => [p.date, p.value]))
  const sorted = [...points].sort((a, b) => a.date.localeCompare(b.date))

  const first = new Date(`${sorted[0].date}T00:00:00Z`)
  const last = new Date(`${sorted[sorted.length - 1].date}T00:00:00Z`)

  const cursor = new Date(first)
  const offsetToMonday = (8 - cursor.getUTCDay()) % 7
  cursor.setUTCDate(cursor.getUTCDate() + offsetToMonday)

  const mondays: SeriesPoint[] = []
  while (cursor <= last) {
    for (let lookahead = 0; lookahead <= 3; lookahead++) {
      const probe = new Date(cursor)
      probe.setUTCDate(probe.getUTCDate() + lookahead)
      const key = toIsoDate(probe)
      const value = byDate.get(key)
      if (value !== undefined) {
        mondays.push({ date: toIsoDate(cursor), value })
        break
      }
    }
    cursor.setUTCDate(cursor.getUTCDate() + 7)
  }

  return mondays
}
