import { useMemo, useState } from 'react'
import { ClockIcon, DownloadIcon } from '../icons'
import type { AgencySubmission, SubmissionStatus } from './useAgencySubmissions'
import { exportSubmissionsToXlsx } from './exportSubmissions'

interface AgencySubmissionHistoryPanelProps {
  open: boolean
  /** Submissions already scoped by the caller (agent's own submissions, or every decided submission for treasury). */
  submissions: AgencySubmission[]
  onClose: () => void
  title?: string
  /** Which statuses can be picked in the filter row. Defaults to all three. */
  statusOptions?: { value: StatusFilter; label: string }[]
  /** Sorts by dateValidation instead of dateSaisie — more useful for a "who validated what, when" view. */
  sortByValidation?: boolean
  emptyMessage?: string
}

type StatusFilter = 'all' | SubmissionStatus

const DEFAULT_STATUS_FILTER_OPTIONS: { value: StatusFilter; label: string }[] = [
  { value: 'all', label: 'Tous' },
  { value: 'En Attente', label: 'En attente' },
  { value: 'Valide', label: 'Validé' },
  { value: 'Rejete', label: 'Rejeté' },
]

function StatutBadge({ statut }: { statut: SubmissionStatus }) {
  const style =
    statut === 'Valide'
      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
      : statut === 'Rejete'
        ? 'bg-red-50 text-red-700 border-red-200'
        : 'bg-amber-50 text-amber-700 border-amber-200'
  const label = statut === 'Valide' ? 'Validé' : statut === 'Rejete' ? 'Rejeté' : 'En attente'
  return (
    <span className={`rounded-[3px] border px-1.5 py-[1px] text-[9.5px] font-semibold uppercase tracking-wide ${style}`}>
      {label}
    </span>
  )
}

function formatAmount(value: number): string {
  return new Intl.NumberFormat('fr-FR').format(Math.round(value))
}

function formatDateTime(iso: string) {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  return date.toLocaleString('fr-FR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

/** ISO date-time -> yyyy-mm-dd, for comparing against <input type="date"> values. */
function isoDateOnly(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

/**
 * Slide-in submission history for "Saisie agences", mirroring the visual
 * language of HistoryPanel (used on the Projection page) but adapted to
 * agency submissions: status + period filters, and validator traceability
 * (who validated/rejected, when, and the rejection reason when there is
 * one).
 */
export function AgencySubmissionHistoryPanel({
  open,
  submissions,
  onClose,
  title = 'Historique de mes soumissions',
  statusOptions = DEFAULT_STATUS_FILTER_OPTIONS,
  sortByValidation = false,
  emptyMessage = 'Aucune soumission ne correspond à ces filtres.',
}: AgencySubmissionHistoryPanelProps) {
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all')
  const [periodStart, setPeriodStart] = useState('')
  const [periodEnd, setPeriodEnd] = useState('')

  const filtered = useMemo(() => {
    const dateField = (s: AgencySubmission) => (sortByValidation ? s.dateValidation ?? s.dateSaisie : s.dateSaisie)
    return submissions
      .filter((s) => statusFilter === 'all' || s.statut === statusFilter)
      .filter((s) => {
        if (!periodStart && !periodEnd) return true
        const day = isoDateOnly(dateField(s))
        if (periodStart && day < periodStart) return false
        if (periodEnd && day > periodEnd) return false
        return true
      })
      .sort((a, b) => (dateField(a) < dateField(b) ? 1 : -1))
  }, [submissions, statusFilter, periodStart, periodEnd, sortByValidation])

  const resetFilters = () => {
    setStatusFilter('all')
    setPeriodStart('')
    setPeriodEnd('')
  }

  const handleExport = () => {
    const slug = title
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
    const today = new Date().toISOString().slice(0, 10)
    exportSubmissionsToXlsx(filtered, `${slug || 'soumissions'}_${today}.xlsx`)
  }

  if (!open) return null

  return (
    <div className="fixed inset-0 z-40 flex justify-end">
      <button
        type="button"
        aria-label="Fermer l'historique"
        onClick={onClose}
        className="absolute inset-0 bg-black/30 [animation:overlay-in_0.18s_ease-out]"
      />
      <div className="relative flex h-full w-[420px] flex-col border-l border-neutral-200 bg-white shadow-xl [animation:modal-in_0.22s_cubic-bezier(0.16,1,0.3,1)]">
        <div className="flex items-center justify-between border-b border-neutral-200 px-4 py-3">
          <div className="flex items-center gap-2">
            <ClockIcon className="h-4 w-4 text-neutral-500" />
            <h2 className="text-[13px] font-semibold text-neutral-800">{title}</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded px-2 py-1 text-[11px] text-neutral-500 hover:bg-neutral-100"
          >
            Fermer
          </button>
        </div>

        <div className="flex flex-col gap-2 border-b border-neutral-200 bg-neutral-50 px-4 py-3">
          <div className="flex items-center gap-2">
            <label className="flex flex-1 flex-col gap-1 text-[10px] font-medium text-neutral-600">
              Du
              <input
                type="date"
                value={periodStart}
                onChange={(e) => setPeriodStart(e.target.value)}
                className="rounded border border-neutral-300 px-2 py-1 text-[10.5px] outline-none focus:border-brand-red"
              />
            </label>
            <label className="flex flex-1 flex-col gap-1 text-[10px] font-medium text-neutral-600">
              Au
              <input
                type="date"
                value={periodEnd}
                onChange={(e) => setPeriodEnd(e.target.value)}
                className="rounded border border-neutral-300 px-2 py-1 text-[10.5px] outline-none focus:border-brand-red"
              />
            </label>
          </div>

          <div className="flex items-center gap-1.5">
            {statusOptions.map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => setStatusFilter(opt.value)}
                className={`rounded-[3px] border px-2 py-1 text-[10px] font-semibold ${
                  statusFilter === opt.value
                    ? 'border-brand-red bg-brand-red text-white'
                    : 'border-neutral-300 bg-white text-neutral-600 hover:bg-neutral-100'
                }`}
              >
                {opt.label}
              </button>
            ))}
            {(statusFilter !== 'all' || periodStart || periodEnd) && (
              <button
                type="button"
                onClick={resetFilters}
                className="ml-auto text-[10px] font-medium text-neutral-400 hover:text-neutral-700"
              >
                Réinitialiser
              </button>
            )}
          </div>

          <div className="flex items-center justify-between">
            <span className="text-[10px] text-neutral-400">{filtered.length} soumission(s)</span>
            <button
              type="button"
              onClick={handleExport}
              disabled={filtered.length === 0}
              className="flex items-center gap-1 rounded bg-brand-red px-2 py-1 text-[10px] font-semibold text-white hover:bg-brand-red-dark disabled:cursor-not-allowed disabled:opacity-40"
            >
              <DownloadIcon className="h-3 w-3" />
              Exporter XLS
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto">
          {filtered.length === 0 ? (
            <p className="px-4 py-6 text-center text-[11px] text-neutral-400">{emptyMessage}</p>
          ) : (
            <ul className="divide-y divide-neutral-100">
              {filtered.map((entry) => (
                <li key={entry.id} className="px-4 py-3">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="text-[11px] font-semibold text-neutral-700">{entry.rowLabel}</p>
                      <p className="text-[10px] text-neutral-400">{entry.columnLabel}</p>
                    </div>
                    <StatutBadge statut={entry.statut} />
                  </div>

                  <p className="mt-1.5 font-mono text-[11.5px] font-semibold text-neutral-800">
                    {formatAmount(entry.montantPropose)} XAF
                  </p>

                  <p className="mt-1 text-[10px] text-neutral-400">
                    Soumis par {entry.saisiePar} · {formatDateTime(entry.dateSaisie)}
                  </p>

                  {entry.validePar && entry.dateValidation && (
                    <p className={`mt-0.5 text-[10px] ${entry.statut === 'Rejete' ? 'text-red-600' : 'text-emerald-700'}`}>
                      {entry.statut === 'Rejete' ? 'Rejeté' : 'Validé'} par {entry.validePar} ·{' '}
                      {formatDateTime(entry.dateValidation)}
                    </p>
                  )}

                  {entry.statut === 'Rejete' && entry.rejectReason && (
                    <p className="mt-1 rounded border border-red-100 bg-red-50 px-2 py-1 text-[10.5px] text-red-700">
                      Motif : {entry.rejectReason}
                    </p>
                  )}

                  {entry.commentaire && (
                    <p className="mt-1 rounded border border-neutral-100 bg-neutral-50 px-2 py-1 text-[10.5px] text-neutral-600">
                      {entry.commentaire}
                    </p>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  )
}
