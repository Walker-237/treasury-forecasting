import { ChevronDownIcon, RotateCcwIcon } from '../icons'
import type { FlowCategory } from './types'

const MONTHS = [
  'Janvier', 'Février', 'Mars', 'Avril', 'Mai', 'Juin',
  'Juillet', 'Août', 'Septembre', 'Octobre', 'Novembre', 'Décembre',
]

const CATEGORIES: { id: FlowCategory; label: string }[] = [
  { id: 'exploitation', label: 'Exploitation' },
  { id: 'investissement', label: 'Investissement' },
  { id: 'financement', label: 'Financements' },
]

interface FiltersPanelProps {
  year: number
  month: number
  activeCategories: Set<FlowCategory>
  onYearChange: (year: number) => void
  onMonthChange: (month: number) => void
  onToggleCategory: (category: FlowCategory) => void
  onReset: () => void
}

export function FiltersPanel({
  year,
  month,
  activeCategories,
  onYearChange,
  onMonthChange,
  onToggleCategory,
  onReset,
}: FiltersPanelProps) {
  return (
    <aside className="flex w-[160px] shrink-0 flex-col gap-4 border-r border-neutral-200 bg-neutral-50 p-3">
      <div className="flex flex-col gap-1">
        <span className="text-[9px] font-semibold uppercase tracking-wide text-neutral-500">Année</span>
        <div className="relative">
          <select
            value={year}
            onChange={(event) => onYearChange(Number(event.target.value))}
            className="w-full appearance-none rounded border border-neutral-300 bg-white px-2 py-1 text-[10.5px] font-medium text-neutral-700"
          >
            {[year - 1, year, year + 1].map((y) => (
              <option key={y} value={y}>
                {y}
              </option>
            ))}
          </select>
          <ChevronDownIcon className="pointer-events-none absolute right-2 top-1/2 h-3 w-3 -translate-y-1/2 text-neutral-400" />
        </div>
      </div>

      <div className="flex flex-col gap-1">
        <span className="text-[9px] font-semibold uppercase tracking-wide text-neutral-500">Mois</span>
        <div className="relative">
          <select
            value={month}
            onChange={(event) => onMonthChange(Number(event.target.value))}
            className="w-full appearance-none rounded border border-neutral-300 bg-white px-2 py-1 text-[10.5px] font-medium text-neutral-700"
          >
            {MONTHS.map((label, index) => (
              <option key={label} value={index}>
                {label}
              </option>
            ))}
          </select>
          <ChevronDownIcon className="pointer-events-none absolute right-2 top-1/2 h-3 w-3 -translate-y-1/2 text-neutral-400" />
        </div>
      </div>

      <div className="flex flex-col gap-1.5">
        <span className="text-[9px] font-semibold uppercase tracking-wide text-neutral-500">Catégories</span>
        {CATEGORIES.map((category) => (
          <label key={category.id} className="flex items-center gap-1.5 text-[10.5px] text-neutral-600">
            <input
              type="checkbox"
              checked={activeCategories.has(category.id)}
              onChange={() => onToggleCategory(category.id)}
              className="h-3 w-3 rounded border-neutral-300 bg-white text-brand-red accent-brand-red"
            />
            {category.label}
          </label>
        ))}
      </div>

      <button
        type="button"
        onClick={onReset}
        className="flex items-center justify-center gap-1.5 rounded border border-brand-red px-2 py-1 text-[10.5px] font-semibold text-brand-red hover:bg-brand-red/10"
      >
        <RotateCcwIcon className="h-3 w-3" />
        Réinitialiser
      </button>
    </aside>
  )
}
