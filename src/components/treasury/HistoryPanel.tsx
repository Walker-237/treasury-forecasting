import { ClockIcon } from '../icons'
import { formatAmount } from './format'
import type { EditRecord } from './types'

interface HistoryPanelProps {
  open: boolean
  history: EditRecord[]
  onClose: () => void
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

export function HistoryPanel({ open, history, onClose }: HistoryPanelProps) {
  if (!open) return null

  // Most recent first.
  const entries = [...history].reverse()

  return (
    <div className="fixed inset-0 z-40 flex justify-end">
      <button
        type="button"
        aria-label="Fermer l'historique"
        onClick={onClose}
        className="absolute inset-0 bg-black/30"
      />
      <div className="relative flex h-full w-[380px] flex-col border-l border-neutral-200 bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-neutral-200 px-4 py-3">
          <div className="flex items-center gap-2">
            <ClockIcon className="h-4 w-4 text-neutral-500" />
            <h2 className="text-[13px] font-semibold text-neutral-800">Historique des modifications</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded px-2 py-1 text-[11px] text-neutral-500 hover:bg-neutral-100"
          >
            Fermer
          </button>
        </div>

        <div className="flex-1 overflow-y-auto">
          {entries.length === 0 ? (
            <p className="px-4 py-6 text-center text-[11px] text-neutral-400">
              Aucune modification enregistrée pour cette session.
            </p>
          ) : (
            <ul className="divide-y divide-neutral-100">
              {entries.map((entry) => (
                <li key={entry.id} className="px-4 py-3">
                  <p className="text-[11px] font-semibold text-neutral-700">{entry.rowLabel}</p>
                  <p className="text-[10px] text-neutral-400">{entry.columnLabel}</p>
                  <div className="mt-1 flex items-center gap-2 font-mono text-[11px]">
                    <span className="text-neutral-400">
                      {entry.previousValue === null ? '—' : formatAmount(entry.previousValue)}
                    </span>
                    <span className="text-neutral-300">→</span>
                    <span className="font-semibold text-neutral-800">{formatAmount(entry.newValue)}</span>
                  </div>
                  <p className="mt-1 text-[10px] text-neutral-400">
                    {entry.modifiedBy} · {formatEditTimestamp(entry.modifiedAt)}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  )
}
