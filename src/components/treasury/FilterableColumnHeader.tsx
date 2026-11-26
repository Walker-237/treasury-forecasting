import { useEffect, useRef, useState } from 'react'
import { FilterIcon } from '../icons'

interface FilterableColumnHeaderProps {
  label: string
  values: string[]
  selected: Set<string>
  onToggle: (value: string) => void
  onClear: () => void
  className?: string
  align?: 'left' | 'right'
}

/**
 * A <th> replacement adding an Excel-style column filter: a funnel button
 * opens a checkbox list of that column's distinct values (own search box for
 * long lists), closing on outside click. The funnel highlights when a
 * filter is active on this column.
 */
export function FilterableColumnHeader({
  label,
  values,
  selected,
  onToggle,
  onClear,
  className = '',
  align = 'left',
}: FilterableColumnHeaderProps) {
  const [open, setOpen] = useState(false)
  const [search, setSearch] = useState('')
  const containerRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const handleClickOutside = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false)
        setSearch('')
      }
    }
    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [open])

  const term = search.trim().toLowerCase()
  const visibleValues = term ? values.filter((v) => v.toLowerCase().includes(term)) : values
  const hasFilter = selected.size > 0

  return (
    <th className={`relative px-3 py-2 font-semibold ${className}`}>
      <div ref={containerRef} className={`flex w-full items-center gap-1 ${align === 'right' ? 'justify-end' : 'justify-start'}`}>
        <span className="truncate">{label}</span>
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          aria-label={`Filtrer ${label}`}
          className={`ml-auto shrink-0 rounded p-0.5 hover:bg-neutral-200 ${hasFilter ? 'text-brand-red' : 'text-neutral-400'}`}
        >
          <FilterIcon className="h-3 w-3" />
        </button>

        {open && (
          <div
            className={`absolute top-full z-30 mt-1 w-52 rounded border border-neutral-200 bg-white text-left font-normal normal-case text-neutral-700 shadow-lg ${
              align === 'right' ? 'right-0' : 'left-0'
            }`}
          >
            <div className="border-b border-neutral-100 p-1.5">
              <input
                type="text"
                autoFocus
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Rechercher…"
                className="w-full rounded border border-neutral-300 px-1.5 py-1 text-[10.5px] outline-none focus:border-brand-red"
              />
            </div>
            <div className="max-h-48 overflow-y-auto p-1">
              {visibleValues.length === 0 ? (
                <p className="px-1.5 py-1 text-[10.5px] text-neutral-400">Aucune valeur.</p>
              ) : (
                visibleValues.map((value) => (
                  <label
                    key={value}
                    className="flex items-center gap-1.5 rounded px-1.5 py-1 text-[10.5px] hover:bg-neutral-50"
                  >
                    <input
                      type="checkbox"
                      checked={selected.has(value)}
                      onChange={() => onToggle(value)}
                      className="h-3 w-3"
                    />
                    <span className="truncate">{value || '—'}</span>
                  </label>
                ))
              )}
            </div>
            {hasFilter && (
              <div className="border-t border-neutral-100 p-1.5">
                <button
                  type="button"
                  onClick={onClear}
                  className="w-full rounded px-1.5 py-1 text-left text-[10.5px] font-medium text-neutral-500 hover:bg-neutral-50 hover:text-brand-red"
                >
                  Réinitialiser
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </th>
  )
}
