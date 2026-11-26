import { ChevronLeftIcon, ChevronRightIcon } from '../icons'
import { OPTIONS_TAILLE_PAGE, SHOW_ALL } from '../../lib/usePagination'

interface PaginationProps {
  page: number
  pageCount: number
  pageSize: number
  totalCount: number
  rangeStart: number
  rangeEnd: number
  onPageChange: (page: number) => void
  onPageSizeChange?: (size: number) => void
  pageSizeOptions?: number[]
  itemLabel?: string
}

/** Prev/next pager with an item-range readout, shared by every table page. Renders nothing for an empty data set. */
export function Pagination({
  page,
  pageCount,
  pageSize,
  totalCount,
  rangeStart,
  rangeEnd,
  onPageChange,
  onPageSizeChange,
  pageSizeOptions = [...OPTIONS_TAILLE_PAGE],
  itemLabel = 'lignes',
}: PaginationProps) {
  if (totalCount === 0) return null

  // La taille en cours figure toujours dans la liste, même si elle n'est plus l'une des options standard : un select sans
  // l'option correspondant à sa valeur s'afficherait vide.
  const options = pageSizeOptions.includes(pageSize) || pageSize === SHOW_ALL ? pageSizeOptions : [...pageSizeOptions, pageSize].sort((a, b) => a - b)

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-neutral-200 bg-neutral-50 px-3 py-1.5 text-[10.5px] text-neutral-600">
      <div>
        {rangeStart}–{rangeEnd} sur {totalCount} {itemLabel}
      </div>
      <div className="flex items-center gap-3">
        {onPageSizeChange && (
          <label className="flex items-center gap-1">
            Par page
            <select
              value={pageSize}
              onChange={(e) => onPageSizeChange(Number(e.target.value))}
              className="rounded border border-neutral-300 bg-white px-1 py-0.5 text-[10.5px] outline-none focus:border-brand-red"
            >
              {options.map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
              {/* Always offered, regardless of pageSizeOptions — the app handles a lot of data and nothing should be hidden without an explicit, easy way to see all of it. */}
              <option value={SHOW_ALL}>Tout</option>
            </select>
          </label>
        )}
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => onPageChange(page - 1)}
            disabled={page <= 1}
            aria-label="Page précédente"
            className="flex items-center justify-center rounded border border-neutral-300 bg-white p-1 hover:bg-neutral-100 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <ChevronLeftIcon className="h-3 w-3" />
          </button>
          <span className="min-w-[64px] text-center font-medium text-neutral-700">
            Page {page} / {pageCount}
          </span>
          <button
            type="button"
            onClick={() => onPageChange(page + 1)}
            disabled={page >= pageCount}
            aria-label="Page suivante"
            className="flex items-center justify-center rounded border border-neutral-300 bg-white p-1 hover:bg-neutral-100 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <ChevronRightIcon className="h-3 w-3" />
          </button>
        </div>
      </div>
    </div>
  )
}
