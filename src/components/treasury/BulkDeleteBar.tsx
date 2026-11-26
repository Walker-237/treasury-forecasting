import { XIcon } from '../icons'

interface BulkDeleteBarProps {
  /** Number of currently selected rows — the bar renders nothing when this is 0. */
  count: number
  onDelete: () => void
  onClear: () => void
  /** Plural-aware noun for the count, e.g. "opération(s)", "titre(s)" — defaults to the generic "ligne(s)". */
  itemLabel?: string
}

/**
 * Compact toolbar shown above a table once at least one row is checkbox-
 * selected — "N sélectionné(s)" plus "Supprimer la sélection" / "Annuler".
 * Deliberately just opens the caller's own confirmation step (onDelete);
 * this component never deletes anything itself, so each page keeps using
 * whatever ConfirmModal/business rules it already has for a single delete.
 */
export function BulkDeleteBar({ count, onDelete, onClear, itemLabel = 'ligne(s)' }: BulkDeleteBarProps) {
  if (count === 0) return null

  return (
    <div className="flex items-center gap-3 border-b border-red-200 bg-red-50 px-3 py-1.5 text-[10.5px]">
      <span className="font-semibold text-red-800">
        {count} {itemLabel} sélectionnée{count > 1 ? 's' : ''}
      </span>
      <button
        type="button"
        onClick={onDelete}
        className="flex items-center gap-1 rounded bg-red-600 px-2.5 py-1 font-semibold text-white hover:bg-red-700"
      >
        <XIcon className="h-3 w-3" />
        Supprimer la sélection
      </button>
      <button type="button" onClick={onClear} className="font-medium text-red-700 underline hover:text-red-900">
        Annuler la sélection
      </button>
    </div>
  )
}
