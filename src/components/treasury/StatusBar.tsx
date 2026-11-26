import { ClockIcon } from '../icons'
import type { EditRecord } from './types'

interface StatusBarProps {
  lastEdit: EditRecord | null
  status: string
  onShowHistory: () => void
}

function formatEditTimestamp(iso: string) {
  return new Date(iso).toLocaleString('fr-FR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

export function StatusBar({ lastEdit, status, onShowHistory }: StatusBarProps) {
  const lastUpdatedLabel = lastEdit
    ? `Dernière modification par ${lastEdit.modifiedBy} le ${formatEditTimestamp(lastEdit.modifiedAt)}`
    : 'Aucune modification enregistrée'

  return (
    <div className="flex items-center justify-between border-t border-neutral-200 bg-neutral-50 px-4 py-1">
      <span className="text-[9px] text-neutral-400">{lastUpdatedLabel}</span>
      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={onShowHistory}
          className="flex items-center gap-1 text-[9px] font-medium text-neutral-500 hover:text-neutral-700"
        >
          <ClockIcon className="h-3 w-3" />
          Voir l'historique
        </button>
        <span className="text-[9px] text-neutral-400">{status}</span>
      </div>
    </div>
  )
}
