import { useMemo, useState } from 'react'

/**
 * Excel-style per-column filtering for a plain array of rows: each column is
 * reduced to a string value via `accessors`, and a column with no values
 * selected means "no filter on that column" (matches everything) — the same
 * convention Excel's own column filter uses. `filteredRows` is the AND of
 * every active column filter.
 */
export function useColumnFilters<T>(rows: T[], accessors: Record<string, (row: T) => string>) {
  const [filters, setFilters] = useState<Record<string, Set<string>>>({})

  const distinctValues = useMemo(() => {
    const out: Record<string, string[]> = {}
    for (const key of Object.keys(accessors)) {
      const values = new Set<string>()
      for (const row of rows) values.add(accessors[key](row))
      out[key] = Array.from(values).sort((a, b) => a.localeCompare(b, 'fr'))
    }
    return out
  }, [rows, accessors])

  const filteredRows = useMemo(() => {
    const activeColumns = Object.entries(filters).filter(([, selected]) => selected.size > 0)
    if (activeColumns.length === 0) return rows
    return rows.filter((row) => activeColumns.every(([key, selected]) => selected.has(accessors[key](row))))
  }, [rows, filters, accessors])

  const toggleValue = (column: string, value: string) => {
    setFilters((current) => {
      const next = new Set(current[column] ?? [])
      if (next.has(value)) next.delete(value)
      else next.add(value)
      return { ...current, [column]: next }
    })
  }

  const clearColumn = (column: string) => {
    setFilters((current) => {
      const next = { ...current }
      delete next[column]
      return next
    })
  }

  const resetAll = () => setFilters({})

  const hasActiveFilters = Object.values(filters).some((selected) => selected.size > 0)

  return { filteredRows, distinctValues, filters, toggleValue, clearColumn, resetAll, hasActiveFilters }
}
