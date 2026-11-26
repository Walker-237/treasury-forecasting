import { useMemo, useState } from 'react'
import { PageHeader } from '../components/treasury/PageHeader'
import { PageTabs } from '../components/treasury/PageTabs'
import { FilterableColumnHeader } from '../components/treasury/FilterableColumnHeader'
import { useColumnFilters } from '../lib/useColumnFilters'
import { useEditHistoryLog } from '../components/treasury/useEditHistoryLog'
import { useAgencySubmissions, type AgencySubmission, type SubmissionStatus } from '../components/treasury/useAgencySubmissions'
import { exportHistoryToXlsx } from '../components/treasury/exportHistory'
import { exportSubmissionsToXlsx } from '../components/treasury/exportSubmissions'
import { formatAmount } from '../components/treasury/format'
import { usePagination, SHOW_ALL } from '../lib/usePagination'
import { Pagination } from '../components/treasury/Pagination'
import type { EditRecord } from '../components/treasury/types'
import { isPowerAppsEnvironment } from '../lib/environment'
import { clearLocalHistorique } from '../lib/localHistorique'
import { Tresorerie_HistoriqueService } from '../generated/services/Tresorerie_HistoriqueService'
import { SendIcon } from '../components/icons'
import { APP_PLAY_URL } from '../lib/fileUploadFlow'
import { useOperations, pendingSlots } from '../lib/interbancaire'
import { triggerOperationReminder } from '../lib/reminders'
import { useUsers } from '../lib/rbac'
import { isAdministratorRole, type Session } from '../lib/auth'
import { toastError, toastInfo, toastSuccess } from '../lib/toast'

const TABS = [
  { id: 'modifications', label: 'Modifications du plan' },
  { id: 'soumissions', label: 'Soumissions & validations agences' },
  { id: 'maintenance', label: 'Maintenance' },
]

const STATUS_LABEL: Record<SubmissionStatus, string> = {
  'En Attente': 'En attente',
  Valide: 'Validé',
  Rejete: 'Rejeté',
}

function formatDateTime(iso: string): string {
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

function PeriodFilter({
  periodStart,
  periodEnd,
  onStartChange,
  onEndChange,
}: {
  periodStart: string
  periodEnd: string
  onStartChange: (value: string) => void
  onEndChange: (value: string) => void
}) {
  return (
    <div className="flex items-end gap-2">
      <label className="flex flex-col gap-1 text-[10px] font-medium text-neutral-600">
        Du
        <input
          type="date"
          value={periodStart}
          onChange={(e) => onStartChange(e.target.value)}
          className="rounded border border-neutral-300 px-2 py-1 text-[10.5px] outline-none focus:border-brand-red"
        />
      </label>
      <label className="flex flex-col gap-1 text-[10px] font-medium text-neutral-600">
        Au
        <input
          type="date"
          value={periodEnd}
          onChange={(e) => onEndChange(e.target.value)}
          className="rounded border border-neutral-300 px-2 py-1 text-[10.5px] outline-none focus:border-brand-red"
        />
      </label>
    </div>
  )
}

function ModificationsTab({ history, isLoading }: { history: EditRecord[]; isLoading: boolean }) {
  const [periodStart, setPeriodStart] = useState('')
  const [periodEnd, setPeriodEnd] = useState('')

  const periodFiltered = useMemo(() => {
    const sorted = [...history].reverse() // most recent first
    if (!periodStart && !periodEnd) return sorted
    return sorted.filter((entry) => {
      const day = isoDateOnly(entry.modifiedAt)
      if (periodStart && day < periodStart) return false
      if (periodEnd && day > periodEnd) return false
      return true
    })
  }, [history, periodStart, periodEnd])

  const accessors = useMemo(
    () => ({
      rubrique: (e: EditRecord) => e.rowLabel,
      date: (e: EditRecord) => e.columnLabel,
      utilisateur: (e: EditRecord) => e.modifiedBy,
    }),
    [],
  )
  const { filteredRows, distinctValues, filters, toggleValue, clearColumn, resetAll, hasActiveFilters } =
    useColumnFilters(periodFiltered, accessors)

  const { pageItems, page, pageCount, pageSize, setPage, setPageSize, totalCount, rangeStart, rangeEnd } =
    usePagination(filteredRows, SHOW_ALL, 'journal-activite-modifications')

  return (
    <div className="flex flex-1 flex-col overflow-hidden p-4">
      <div className="mb-3 flex flex-wrap items-end gap-3 rounded border border-neutral-200 bg-white p-2.5">
        <PeriodFilter periodStart={periodStart} periodEnd={periodEnd} onStartChange={setPeriodStart} onEndChange={setPeriodEnd} />
        {(hasActiveFilters || periodStart || periodEnd) && (
          <button
            type="button"
            onClick={() => {
              setPeriodStart('')
              setPeriodEnd('')
              resetAll()
            }}
            className="text-[10px] font-medium text-neutral-400 hover:text-brand-red"
          >
            Réinitialiser
          </button>
        )}
        <span className="ml-auto text-[10px] text-neutral-400">{filteredRows.length} modification(s)</span>
      </div>

      <div className="flex flex-1 flex-col overflow-hidden rounded border border-neutral-200 bg-white">
        <div className="flex-1 overflow-auto">
          <table className="w-full text-left text-[11px]">
            <thead className="sticky top-0 z-20 bg-neutral-50 text-[9.5px] uppercase tracking-wide text-neutral-500">
              <tr>
                <FilterableColumnHeader
                  label="Rubrique"
                  values={distinctValues.rubrique}
                  selected={filters.rubrique ?? new Set()}
                  onToggle={(v) => toggleValue('rubrique', v)}
                  onClear={() => clearColumn('rubrique')}
                />
                <FilterableColumnHeader
                  label="Date"
                  values={distinctValues.date}
                  selected={filters.date ?? new Set()}
                  onToggle={(v) => toggleValue('date', v)}
                  onClear={() => clearColumn('date')}
                />
                <th className="px-3 py-2 font-semibold">Ancienne valeur</th>
                <th className="px-3 py-2 font-semibold">Nouvelle valeur</th>
                <FilterableColumnHeader
                  label="Utilisateur"
                  values={distinctValues.utilisateur}
                  selected={filters.utilisateur ?? new Set()}
                  onToggle={(v) => toggleValue('utilisateur', v)}
                  onClear={() => clearColumn('utilisateur')}
                />
                <th className="px-3 py-2 font-semibold">Modifié le</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-100">
              {isLoading ? (
                <tr>
                  <td colSpan={6} className="px-3 py-4 text-[11px] text-neutral-400">
                    Chargement de l'historique…
                  </td>
                </tr>
              ) : pageItems.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-3 py-4 text-[11px] text-neutral-400">
                    {history.length === 0 ? 'Aucune modification enregistrée.' : 'Aucune modification ne correspond à ces filtres.'}
                  </td>
                </tr>
              ) : (
                pageItems.map((entry) => (
                  <tr key={entry.id} className="align-middle">
                    <td className="px-3 py-2 font-medium text-neutral-800">{entry.rowLabel}</td>
                    <td className="px-3 py-2 text-neutral-600">{entry.columnLabel}</td>
                    <td className="px-3 py-2 font-mono text-neutral-500">
                      {entry.previousValue === null ? '—' : formatAmount(entry.previousValue)}
                    </td>
                    <td className="px-3 py-2 font-mono font-semibold text-neutral-800">{formatAmount(entry.newValue)}</td>
                    <td className="px-3 py-2 text-neutral-600">{entry.modifiedBy}</td>
                    <td className="px-3 py-2 text-neutral-500">{formatDateTime(entry.modifiedAt)}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        <Pagination
          page={page}
          pageCount={pageCount}
          pageSize={pageSize}
          totalCount={totalCount}
          rangeStart={rangeStart}
          rangeEnd={rangeEnd}
          onPageChange={setPage}
          onPageSizeChange={setPageSize}
          itemLabel="modifications"
        />
      </div>
    </div>
  )
}

function SoumissionsTab({ submissions, isLoading }: { submissions: AgencySubmission[]; isLoading: boolean }) {
  const [periodStart, setPeriodStart] = useState('')
  const [periodEnd, setPeriodEnd] = useState('')

  const periodFiltered = useMemo(() => {
    const sorted = [...submissions].sort((a, b) => (a.dateSaisie < b.dateSaisie ? 1 : -1))
    if (!periodStart && !periodEnd) return sorted
    return sorted.filter((s) => {
      const day = isoDateOnly(s.dateSaisie)
      if (periodStart && day < periodStart) return false
      if (periodEnd && day > periodEnd) return false
      return true
    })
  }, [submissions, periodStart, periodEnd])

  const accessors = useMemo(
    () => ({
      agence: (s: AgencySubmission) => s.agenceUnite,
      rubrique: (s: AgencySubmission) => s.rowLabel,
      statut: (s: AgencySubmission) => STATUS_LABEL[s.statut],
      saisiePar: (s: AgencySubmission) => s.saisiePar,
      validePar: (s: AgencySubmission) => s.validePar ?? '—',
    }),
    [],
  )
  const { filteredRows, distinctValues, filters, toggleValue, clearColumn, resetAll, hasActiveFilters } =
    useColumnFilters(periodFiltered, accessors)

  const { pageItems, page, pageCount, pageSize, setPage, setPageSize, totalCount, rangeStart, rangeEnd } =
    usePagination(filteredRows, SHOW_ALL, 'journal-activite-soumissions')

  return (
    <div className="flex flex-1 flex-col overflow-hidden p-4">
      <div className="mb-3 flex flex-wrap items-end gap-3 rounded border border-neutral-200 bg-white p-2.5">
        <PeriodFilter periodStart={periodStart} periodEnd={periodEnd} onStartChange={setPeriodStart} onEndChange={setPeriodEnd} />
        {(hasActiveFilters || periodStart || periodEnd) && (
          <button
            type="button"
            onClick={() => {
              setPeriodStart('')
              setPeriodEnd('')
              resetAll()
            }}
            className="text-[10px] font-medium text-neutral-400 hover:text-brand-red"
          >
            Réinitialiser
          </button>
        )}
        <span className="ml-auto text-[10px] text-neutral-400">{filteredRows.length} soumission(s)</span>
      </div>

      <div className="flex flex-1 flex-col overflow-hidden rounded border border-neutral-200 bg-white">
        <div className="flex-1 overflow-auto">
          <table className="w-full text-left text-[11px]">
            <thead className="sticky top-0 z-20 bg-neutral-50 text-[9.5px] uppercase tracking-wide text-neutral-500">
              <tr>
                <FilterableColumnHeader
                  label="Agence"
                  values={distinctValues.agence}
                  selected={filters.agence ?? new Set()}
                  onToggle={(v) => toggleValue('agence', v)}
                  onClear={() => clearColumn('agence')}
                />
                <FilterableColumnHeader
                  label="Rubrique"
                  values={distinctValues.rubrique}
                  selected={filters.rubrique ?? new Set()}
                  onToggle={(v) => toggleValue('rubrique', v)}
                  onClear={() => clearColumn('rubrique')}
                />
                <th className="px-3 py-2 font-semibold">Date</th>
                <th className="px-3 py-2 font-semibold">Montant</th>
                <FilterableColumnHeader
                  label="Statut"
                  values={distinctValues.statut}
                  selected={filters.statut ?? new Set()}
                  onToggle={(v) => toggleValue('statut', v)}
                  onClear={() => clearColumn('statut')}
                />
                <FilterableColumnHeader
                  label="Soumis par"
                  values={distinctValues.saisiePar}
                  selected={filters.saisiePar ?? new Set()}
                  onToggle={(v) => toggleValue('saisiePar', v)}
                  onClear={() => clearColumn('saisiePar')}
                />
                <FilterableColumnHeader
                  label="Validé/rejeté par"
                  values={distinctValues.validePar}
                  selected={filters.validePar ?? new Set()}
                  onToggle={(v) => toggleValue('validePar', v)}
                  onClear={() => clearColumn('validePar')}
                />
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-100">
              {isLoading ? (
                <tr>
                  <td colSpan={7} className="px-3 py-4 text-[11px] text-neutral-400">
                    Chargement des soumissions…
                  </td>
                </tr>
              ) : pageItems.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-3 py-4 text-[11px] text-neutral-400">
                    {submissions.length === 0 ? 'Aucune soumission enregistrée.' : 'Aucune soumission ne correspond à ces filtres.'}
                  </td>
                </tr>
              ) : (
                pageItems.map((s) => (
                  <tr key={s.id} className="align-middle">
                    <td className="px-3 py-2 font-medium text-neutral-800">{s.agenceUnite}</td>
                    <td className="px-3 py-2 text-neutral-600">{s.rowLabel}</td>
                    <td className="px-3 py-2 text-neutral-500">{s.columnLabel}</td>
                    <td className="px-3 py-2 font-mono font-semibold text-neutral-800">{formatAmount(s.montantPropose)}</td>
                    <td className="px-3 py-2">
                      <span
                        className={`rounded-[3px] border px-1.5 py-0.5 text-[9.5px] font-semibold ${
                          s.statut === 'Valide'
                            ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                            : s.statut === 'Rejete'
                              ? 'border-red-200 bg-red-50 text-red-600'
                              : 'border-amber-200 bg-amber-50 text-amber-700'
                        }`}
                      >
                        {STATUS_LABEL[s.statut]}
                      </span>
                    </td>
                    <td className="px-3 py-2 text-neutral-600">{s.saisiePar}</td>
                    <td className="px-3 py-2 text-neutral-600">{s.validePar ?? '—'}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        <Pagination
          page={page}
          pageCount={pageCount}
          pageSize={pageSize}
          totalCount={totalCount}
          rangeStart={rangeStart}
          rangeEnd={rangeEnd}
          onPageChange={setPage}
          onPageSizeChange={setPageSize}
          itemLabel="soumissions"
        />
      </div>
    </div>
  )
}

const WIPE_CONFIRM_PHRASE = 'SUPPRIMER TOUT'

/**
 * One-time "start fresh" tool for Tresorerie_Historique — repeated test
 * imports each `.create()` new rows rather than updating existing ones (see
 * useCashFlowData's importEntries), so a list used for testing accumulates
 * duplicate history fast (confirmed: 21k+ rows from a handful of test
 * imports). This wipes every row so the projection grid starts from a clean
 * slate. Deliberately requires typing a confirmation phrase — there's no
 * undo beyond SharePoint's own recycle bin, and Tresorerie_Mouvements is
 * left untouched on purpose (a separate decision).
 */
function MaintenanceTab() {
  const [confirmText, setConfirmText] = useState('')
  const [isDeleting, setIsDeleting] = useState(false)
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null)
  const [result, setResult] = useState<{ deleted: number; failed: number } | null>(null)

  const canDelete = confirmText.trim() === WIPE_CONFIRM_PHRASE && !isDeleting

  const handleWipe = async () => {
    if (!canDelete) return
    setIsDeleting(true)
    setResult(null)
    setProgress(null)

    try {
      if (!isPowerAppsEnvironment()) {
        clearLocalHistorique()
        setResult({ deleted: 0, failed: 0 })
        return
      }

      // NOT listing rows via getAll+skipToken first: that pagination only
      // ever returns its first page in practice (confirmed live — it capped
      // at ~100 records regardless of skipToken), so any loop built on it
      // silently processes a tiny fraction of the list. SharePoint list IDs
      // are sequential integers instead, so the highest one (found via a
      // single top:1/orderBy-ID-desc call — ID is the indexed primary key,
      // safe to sort on, unlike ModifieLe elsewhere in this codebase) gives
      // every id to try deleting without ever needing to enumerate them.
      let maxId = 0
      try {
        const res = await Tresorerie_HistoriqueService.getAll({ top: 1, orderBy: ['ID desc'] })
        if (!res.success) {
          console.error('Failed to read max ID from Tresorerie_Historique', res.error)
        } else {
          maxId = res.data?.[0]?.ID ?? 0
        }
      } catch (err) {
        console.error('Failed to read max ID from Tresorerie_Historique', err)
      }

      if (maxId === 0) {
        setResult({ deleted: 0, failed: 0 })
        return
      }

      setProgress({ done: 0, total: maxId })
      let done = 0
      let failed = 0
      const CONCURRENCY = 8
      let cursor = 1
      async function lane() {
        while (cursor <= maxId) {
          const id = String(cursor++)
          try {
            await Tresorerie_HistoriqueService.delete(id)
          } catch {
            // Expected for any id already deleted (e.g. a gap from earlier
            // manual cleanup) — not logged as an error, just tallied below.
            failed += 1
          } finally {
            done += 1
            setProgress({ done, total: maxId })
          }
        }
      }
      await Promise.all(Array.from({ length: Math.min(CONCURRENCY, maxId) }, lane))
      // `failed` here mixes real failures with ids that simply never existed
      // (gaps from earlier one-off deletes) — both look identical from this
      // loop's perspective, so "deleted" undercounts slightly rather than
      // claiming a false precise success count.
      setResult({ deleted: maxId - failed, failed })
    } finally {
      setIsDeleting(false)
      setConfirmText('')
    }
  }

  return (
    <div className="flex flex-1 flex-col overflow-hidden p-4">
      <div className="max-w-xl rounded border border-red-300 bg-red-50 p-4">
        <h3 className="text-[12px] font-semibold text-red-800">Zone de danger — Réinitialiser l'historique</h3>
        <p className="mt-1 text-[11px] text-red-700">
          Supprime définitivement TOUS les enregistrements de Tresorerie_Historique (la liste « Modifications du plan »
          ci-dessus, et donc toutes les valeurs affichées dans « Vue détaillée »). Tresorerie_Mouvements n'est pas touché.
          Irréversible au-delà de la corbeille SharePoint — à utiliser uniquement pour repartir d'une base propre après des
          tests.
        </p>
        <label className="mt-3 block text-[10.5px] font-medium text-red-800">
          Tapez « {WIPE_CONFIRM_PHRASE} » pour confirmer
          <input
            type="text"
            value={confirmText}
            onChange={(e) => setConfirmText(e.target.value)}
            disabled={isDeleting}
            className="mt-1 block w-full rounded border border-red-300 bg-white px-2 py-1 text-[11px] outline-none focus:border-red-500"
          />
        </label>
        <button
          type="button"
          onClick={handleWipe}
          disabled={!canDelete}
          className="mt-3 rounded bg-red-600 px-3 py-1.5 text-[11px] font-semibold text-white hover:enabled:bg-red-700 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {isDeleting ? 'Suppression en cours…' : "Supprimer tout l'historique"}
        </button>

        {progress && (
          <p className="mt-2 text-[10.5px] text-red-700">
            {progress.done} / {progress.total} traité(s)…
          </p>
        )}
        {result && (
          <p className="mt-2 text-[10.5px] font-semibold text-red-800">
            Terminé : ~{result.deleted} supprimé(s) ({result.failed} id(s) sans effet — déjà absent(s) ou échec réel, les deux
            sont indistinguables ici). Rechargez la page pour voir la grille à jour.
          </p>
        )}
      </div>
    </div>
  )
}

export function JournalActivitePage({ session }: { session: Session }) {
  const [activeTab, setActiveTab] = useState('modifications')
  const { history, isLoading: isLoadingHistory } = useEditHistoryLog()
  const { submissions, isLoading: isLoadingSubmissions } = useAgencySubmissions()
  const operations = useOperations()
  const users = useUsers()
  const [isLaunchingReminder, setIsLaunchingReminder] = useState(false)

  const pendingReminderOperations = useMemo(
    () => operations.filter((op) => pendingSlots(op).length > 0),
    [operations],
  )

  const handleExport = () => {
    const today = new Date().toISOString().slice(0, 10)
    if (activeTab === 'modifications') {
      exportHistoryToXlsx(history, `journal_modifications_${today}.xlsx`)
    } else if (activeTab === 'soumissions') {
      exportSubmissionsToXlsx(submissions, `journal_soumissions_${today}.xlsx`)
    }
  }

  const handleReminderPulse = async () => {
    if (pendingReminderOperations.length === 0) {
      toastInfo('Aucune opération MT320 en attente de signature pour la relance 20 min.', { title: 'Relance' })
      return
    }

    setIsLaunchingReminder(true)
    try {
      let launched = 0
      let skipped = 0

      for (const op of pendingReminderOperations) {
        const result = await triggerOperationReminder(op, users, APP_PLAY_URL, isAdministratorRole(session.role))
        if (result.success) launched += 1
        else if (result.skipped) skipped += 1
      }

      if (launched > 0) {
        toastSuccess(
          `${launched} opération(s) relancée(s). Le flux continuera à rappeler toutes les 20 minutes tant que le dossier reste incomplet.`,
          { title: 'Relance' },
        )
      }
      if (skipped > 0 && launched === 0) {
        toastInfo(`Aucune relance n'a pu être envoyée (${skipped} opération(s) sans destinataire valide).`, {
          title: 'Relance',
        })
      }
      if (launched === 0 && skipped === 0) {
        toastError('La relance 20 min a échoué pour toutes les opérations en attente.', { title: 'Relance' })
      }
    } finally {
      setIsLaunchingReminder(false)
    }
  }

  return (
    <div className="flex flex-1 flex-col overflow-hidden bg-white/60">
      <PageHeader title="Journal d'activité" badge="Administration" onExport={activeTab === 'maintenance' ? undefined : handleExport} />

      <div className="flex items-center justify-end border-b border-neutral-200 bg-white px-4 py-2">
        {isAdministratorRole(session.role) && <button
          type="button"
          onClick={() => void handleReminderPulse()}
          disabled={isLaunchingReminder}
          className="flex items-center gap-1.5 rounded bg-brand-red px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-brand-red-dark disabled:cursor-not-allowed disabled:opacity-60"
        >
          <SendIcon className="h-3 w-3" />
          {isLaunchingReminder ? 'Relance…' : `Relance 20 min (${pendingReminderOperations.length})`}
        </button>}
      </div>

      <PageTabs tabs={TABS} activeTab={activeTab} onTabChange={setActiveTab} />
      {activeTab === 'modifications' ? (
        <ModificationsTab history={history} isLoading={isLoadingHistory} />
      ) : activeTab === 'soumissions' ? (
        <SoumissionsTab submissions={submissions} isLoading={isLoadingSubmissions} />
      ) : (
        <MaintenanceTab />
      )}
    </div>
  )
}
