/**
 * Real-calendar-day column helpers, shared by any view that needs to walk
 * actual dates one by one (as opposed to getWeekColumns' Monday-Sunday week
 * grid) — e.g. a forecast horizon that must cover every real day of a year,
 * not a fixed 30/360-style convention.
 */
import type { DayColumn } from '../components/treasury/types'

const WEEKDAY_NAMES_BY_GETDAY = ['Dimanche', 'Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi']

export function isoToLocalDate(iso: string): Date {
  const [y, m, d] = iso.split('-').map(Number)
  return new Date(y, m - 1, d)
}

/**
 * Normalizes a possibly full ISO datetime ("2026-08-20T00:00:00Z" — how a
 * SharePoint column declared as a real date-time type round-trips, unlike
 * the plain-text field_N columns most of this app's lists use) down to just
 * its date part ("2026-08-20"). Every date util here (isoToLocalDate,
 * addDaysIso, plain string comparisons like `a < b`) assumes that exact
 * YYYY-MM-DD shape and silently breaks — NaN durations, wrong sort order —
 * on anything longer, so this must run at the read boundary of any list
 * whose date columns are typed date-time (see each recordToXxx mapper).
 */
export function toDateOnlyIso(value: string | undefined | null): string {
  if (!value) return ''
  return value.slice(0, 10)
}

export function addDaysIso(iso: string, days: number): string {
  const d = isoToLocalDate(iso)
  d.setDate(d.getDate() + days)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** Fixed start date for the treasury projection horizon. */
export const PROJECTION_START_DATE = '2026-02-23'

/** Today's date, ISO — the natural starting point for unrelated live defaults. */
export function todayIso(): string {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** One column per real calendar day from `startIso` to `endIso` (inclusive) — never skips or collapses a day. */
export function buildDayRangeColumns(startIso: string, endIso: string): DayColumn[] {
  const columns: DayColumn[] = []
  let cursor = startIso
  while (cursor <= endIso) {
    const d = isoToLocalDate(cursor)
    columns.push({
      key: cursor,
      weekday: WEEKDAY_NAMES_BY_GETDAY[d.getDay()],
      date: d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' }),
    })
    cursor = addDaysIso(cursor, 1)
  }
  return columns
}

/** Re-indexes a values array computed against `fullColumns` down to just `targetColumns` (by matching ISO date keys). */
export function sliceForColumns<T>(fullColumns: DayColumn[], fullValues: T[], targetColumns: DayColumn[], fallback: T): T[] {
  const indexByKey = new Map(fullColumns.map((c, i) => [c.key, i]))
  return targetColumns.map((c) => {
    const idx = indexByKey.get(c.key)
    return idx !== undefined ? (fullValues[idx] ?? fallback) : fallback
  })
}
