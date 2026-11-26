import { ChevronLeftIcon, ChevronRightIcon, GridIcon, InfoIcon, RefreshIcon, SearchIcon } from '../icons'

interface FiltersToolbarProps {
  week: number
  weekCount: number
  onWeekChange: (week: number) => void
  onRefresh: () => void
}

export function FiltersToolbar({ week, weekCount, onWeekChange, onRefresh }: FiltersToolbarProps) {
  return (
    <div className="flex flex-wrap items-center gap-2.5 border-b border-neutral-200 bg-neutral-50 px-4 py-1.5">
      <div className="flex items-center gap-1.5">
        <GridIcon className="h-3 w-3 text-neutral-400" />
        <button
          type="button"
          aria-label="Semaine précédente"
          disabled={week <= 1}
          onClick={() => onWeekChange(week - 1)}
          className="flex h-5 w-5 items-center justify-center rounded border border-neutral-300 text-neutral-500 disabled:opacity-30 hover:enabled:bg-neutral-100"
        >
          <ChevronLeftIcon className="h-3 w-3" />
        </button>
        <span className="rounded border border-neutral-300 bg-white px-2 py-0.5 text-[10.5px] font-medium text-neutral-700">
          Semaine {week} sur {weekCount}
        </span>
        <button
          type="button"
          aria-label="Semaine suivante"
          disabled={week >= weekCount}
          onClick={() => onWeekChange(week + 1)}
          className="flex h-5 w-5 items-center justify-center rounded border border-neutral-300 text-neutral-500 disabled:opacity-30 hover:enabled:bg-neutral-100"
        >
          <ChevronRightIcon className="h-3 w-3" />
        </button>
      </div>

      <label className="flex w-[180px] items-center gap-1.5 rounded border border-neutral-300 bg-white px-2 py-1 text-[10.5px] text-neutral-500">
        <SearchIcon className="h-3 w-3" />
        <input
          type="text"
          placeholder="Une rubrique..."
          className="w-full bg-transparent text-neutral-700 outline-none placeholder:text-neutral-400"
        />
      </label>

      <span className="flex items-center gap-1 text-[10.5px] text-neutral-500">
        <InfoIcon className="h-3 w-3" />
        Montants en XAF
      </span>

      <button
        type="button"
        onClick={onRefresh}
        className="ml-auto flex items-center gap-1.5 rounded bg-brand-red px-3 py-1 text-[10.5px] font-semibold text-white hover:bg-brand-red-dark"
      >
        <RefreshIcon className="h-3 w-3" />
        Actualiser les flux
      </button>
    </div>
  )
}
