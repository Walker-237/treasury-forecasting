import { useState } from 'react'

export interface UseRowSelectionResult {
  selectedIds: Set<string>
  isSelected: (id: string) => boolean
  toggle: (id: string) => void
  /** Selects every id in `ids` if any is currently unselected, otherwise deselects all of them — the usual "header checkbox" tri-state behavior. */
  toggleAll: (ids: readonly string[]) => void
  clear: () => void
  selectedCount: number
  isAllSelected: (ids: readonly string[]) => boolean
}

/**
 * Tracks a set of selected row ids for bulk actions (e.g. "delete selected").
 * Selection is by id, not by page position or array index, so it survives
 * pagination/filtering/sorting untouched — a row selected on page 1 stays
 * selected if the user filters it onto a different page and back.
 */
export function useRowSelection(): UseRowSelectionResult {
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())

  const toggle = (id: string) => {
    setSelectedIds((current) => {
      const next = new Set(current)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const toggleAll = (ids: readonly string[]) => {
    setSelectedIds((current) => {
      const allSelected = ids.length > 0 && ids.every((id) => current.has(id))
      const next = new Set(current)
      if (allSelected) ids.forEach((id) => next.delete(id))
      else ids.forEach((id) => next.add(id))
      return next
    })
  }

  return {
    selectedIds,
    isSelected: (id) => selectedIds.has(id),
    toggle,
    toggleAll,
    clear: () => setSelectedIds(new Set()),
    selectedCount: selectedIds.size,
    isAllSelected: (ids) => ids.length > 0 && ids.every((id) => selectedIds.has(id)),
  }
}
