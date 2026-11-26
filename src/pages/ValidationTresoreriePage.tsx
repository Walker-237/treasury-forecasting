import { useEffect, useMemo, useState } from 'react'
import { PageHeader } from '../components/treasury/PageHeader'
import { useValidationQueue } from '../components/treasury/useValidationQueue'
import type { PendingSubmission } from '../components/treasury/useValidationQueue'
import { useAgencySubmissions } from '../components/treasury/useAgencySubmissions'
import { AgencySubmissionHistoryPanel } from '../components/treasury/AgencySubmissionHistoryPanel'
import { ConfirmModal } from '../components/ConfirmModal'
import { CheckCheckIcon, ClockIcon, RefreshIcon, XIcon } from '../components/icons'
import { toastError, toastSuccess } from '../lib/toast'
import { usePagination, SHOW_ALL } from '../lib/usePagination'
import { Pagination } from '../components/treasury/Pagination'

function formatAmount(value: number): string {
  return new Intl.NumberFormat('fr-FR').format(Math.round(value))
}

const AUTO_REFRESH_INTERVAL_MS = 30_000

/** Groups pending submissions into "batches" — everything submitted in one
 * grid/import action shares the exact same DateSaisie timestamp, so that's
 * a reliable grouping key without needing a dedicated schema field. This is
 * what lets the shared comment show up once per batch instead of once per
 * line, visible to every DFT member reviewing the queue. */
interface PendingBatch {
  key: string
  dateSaisie: string
  saisiePar: string
  commentaire: string | null
  items: PendingSubmission[]
}

function groupIntoBatches(items: PendingSubmission[]): PendingBatch[] {
  const byKey = new Map<string, PendingBatch>()
  for (const item of items) {
    const key = `${item.dateSaisie}__${item.saisiePar}`
    const existing = byKey.get(key)
    if (existing) {
      existing.items.push(item)
      if (!existing.commentaire && item.commentaire) existing.commentaire = item.commentaire
    } else {
      byKey.set(key, {
        key,
        dateSaisie: item.dateSaisie,
        saisiePar: item.saisiePar,
        commentaire: item.commentaire,
        items: [item],
      })
    }
  }
  return Array.from(byKey.values()).sort((a, b) => (a.dateSaisie < b.dateSaisie ? 1 : -1))
}

/** Tri-state checkbox: unchecked / checked / indeterminate (some but not all selected). */
function BatchSelectAllCheckbox({
  batch,
  selectedIds,
  onToggle,
}: {
  batch: PendingBatch
  selectedIds: Set<string>
  onToggle: (batch: PendingBatch) => void
}) {
  const selectedCount = batch.items.filter((item) => selectedIds.has(item.id)).length
  const allSelected = selectedCount === batch.items.length
  const someSelected = selectedCount > 0 && !allSelected

  return (
    <input
      type="checkbox"
      checked={allSelected}
      ref={(el) => {
        if (el) el.indeterminate = someSelected
      }}
      onChange={() => onToggle(batch)}
      className="h-3.5 w-3.5"
      title="Tout sélectionner dans ce lot"
    />
  )
}

export function ValidationTresoreriePage() {
  const { currentUser, pending, isLoading, processingId, error, approve, reject, reload, bulkProgress, approveMany, rejectMany, clearBulkProgress } =
    useValidationQueue()
  const { submissions: allSubmissions, reload: reloadHistory } = useAgencySubmissions()

  const [rejectingId, setRejectingId] = useState<string | null>(null)
  const [rejectReason, setRejectReason] = useState('')
  const [confirmingId, setConfirmingId] = useState<string | null>(null)

  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())
  const [bulkAction, setBulkAction] = useState<'approve' | 'reject' | null>(null)
  const [bulkReason, setBulkReason] = useState('')
  const [historyOpen, setHistoryOpen] = useState(false)

  // --- Filters (applied before batching, so a batch only shows its matching rows) ---
  const [search, setSearch] = useState('')
  const [periodStart, setPeriodStart] = useState('')
  const [periodEnd, setPeriodEnd] = useState('')

  const filteredPending = useMemo(() => {
    const term = search.trim().toLowerCase()
    return pending
      .filter((s) => !term || s.rowLabel.toLowerCase().includes(term) || s.saisiePar.toLowerCase().includes(term))
      .filter((s) => {
        if (!periodStart && !periodEnd) return true
        const day = s.dateSaisie.slice(0, 10)
        if (periodStart && day < periodStart) return false
        if (periodEnd && day > periodEnd) return false
        return true
      })
  }, [pending, search, periodStart, periodEnd])
  const hasActiveFilters = !!search || !!periodStart || !!periodEnd
  const resetFilters = () => {
    setSearch('')
    setPeriodStart('')
    setPeriodEnd('')
  }

  const batches = useMemo(() => groupIntoBatches(filteredPending), [filteredPending])
  const {
    pageItems: pagedBatches,
    page: batchPage,
    pageCount: batchPageCount,
    pageSize: batchPageSize,
    setPage: setBatchPage,
    setPageSize: setBatchPageSize,
    totalCount: batchTotalCount,
    rangeStart: batchRangeStart,
    rangeEnd: batchRangeEnd,
  } = usePagination(batches, SHOW_ALL, 'validation-tresorerie')
  const decidedSubmissions = useMemo(() => allSubmissions.filter((s) => s.statut !== 'En Attente'), [allSubmissions])

  const isBulkRunning = bulkProgress !== null && bulkProgress.done < bulkProgress.total
  const anySinglePanelOpen = Boolean(confirmingId || rejectingId)

  // Auto-refresh: the queue is shared by every validator, so poll
  // periodically to reduce the chance two people act on the same item.
  // Paused while a confirm/reject panel is open, or a bulk action is
  // running/pending confirmation, so a background refresh can't yank the
  // rows the person is mid-decision on.
  useEffect(() => {
    if (anySinglePanelOpen || isBulkRunning || bulkAction) return
    const interval = setInterval(() => {
      void reload()
    }, AUTO_REFRESH_INTERVAL_MS)
    return () => clearInterval(interval)
  }, [reload, anySinglePanelOpen, isBulkRunning, bulkAction])

  // Selected ids can go stale once their submission leaves the pending
  // queue (approved/rejected elsewhere, or by a completed bulk action) —
  // drop anything no longer pending so the toolbar count stays accurate.
  useEffect(() => {
    setSelectedIds((current) => {
      const pendingIds = new Set(pending.map((p) => p.id))
      const next = new Set([...current].filter((id) => pendingIds.has(id)))
      return next.size === current.size ? current : next
    })
  }, [pending])

  const startReject = (submission: PendingSubmission) => {
    setConfirmingId(null)
    setRejectingId(submission.id)
    setRejectReason('')
  }

  const cancelReject = () => {
    setRejectingId(null)
    setRejectReason('')
  }

  const confirmReject = async (submission: PendingSubmission) => {
    const ok = await reject(submission, rejectReason.trim() || undefined)
    if (ok) {
      cancelReject()
      void reloadHistory()
      toastSuccess(`Soumission de ${formatAmount(submission.montantPropose)} XAF rejetée.`, { title: 'Validation trésorerie' })
    } else {
      toastError('Le rejet a échoué. Réessayez.', { title: 'Validation trésorerie' })
    }
  }

  const startApprove = (submission: PendingSubmission) => {
    setRejectingId(null)
    setConfirmingId(submission.id)
  }

  const cancelApprove = () => {
    setConfirmingId(null)
  }

  const confirmApprove = async (submission: PendingSubmission) => {
    const ok = await approve(submission)
    if (ok) {
      setConfirmingId(null)
      void reloadHistory()
      toastSuccess(`Soumission de ${formatAmount(submission.montantPropose)} XAF validée.`, { title: 'Validation trésorerie' })
    } else {
      toastError('La validation a échoué. Réessayez.', { title: 'Validation trésorerie' })
    }
  }

  const toggleSelect = (id: string) => {
    setSelectedIds((current) => {
      const next = new Set(current)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const toggleSelectBatch = (batch: PendingBatch) => {
    setSelectedIds((current) => {
      const next = new Set(current)
      const allSelected = batch.items.every((item) => next.has(item.id))
      batch.items.forEach((item) => {
        if (allSelected) next.delete(item.id)
        else next.add(item.id)
      })
      return next
    })
  }

  const clearSelection = () => setSelectedIds(new Set())

  const selectedSubmissions = useMemo(
    () => pending.filter((item) => selectedIds.has(item.id)),
    [pending, selectedIds],
  )
  const selectedTotalAmount = useMemo(
    () => selectedSubmissions.reduce((sum, item) => sum + item.montantPropose, 0),
    [selectedSubmissions],
  )

  const openHistory = () => {
    void reloadHistory()
    setHistoryOpen(true)
  }

  const closeBulkModal = () => {
    setBulkAction(null)
    setBulkReason('')
  }

  const runBulkApprove = async () => {
    const targets = selectedSubmissions
    closeBulkModal()
    const { total, failed } = await approveMany(targets)
    clearSelection()
    void reloadHistory()
    if (failed > 0) {
      toastError(`${total - failed}/${total} soumission(s) validée(s), ${failed} échec(s).`, { title: 'Validation groupée' })
    } else {
      toastSuccess(`${total} soumission(s) validée(s).`, { title: 'Validation groupée' })
    }
  }

  const runBulkReject = async () => {
    const targets = selectedSubmissions
    const reason = bulkReason.trim() || undefined
    closeBulkModal()
    const { total, failed } = await rejectMany(targets, reason)
    clearSelection()
    void reloadHistory()
    if (failed > 0) {
      toastError(`${total - failed}/${total} soumission(s) rejetée(s), ${failed} échec(s).`, { title: 'Rejet groupé' })
    } else {
      toastSuccess(`${total} soumission(s) rejetée(s).`, { title: 'Rejet groupé' })
    }
  }

  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      <PageHeader title="Validation trésorerie" badge="Trésorerie" />

      <div className="flex flex-1 flex-col overflow-hidden bg-neutral-50/55 p-4">
        <div className="flex items-center justify-between px-1 pb-3">
          <div>
            <h2 className="text-[12px] font-bold uppercase tracking-wide text-neutral-900">File d'attente de validation</h2>
            <p className="text-[10.5px] text-neutral-500">
              Approuver une soumission l'écrit dans les mouvements et l'historique de trésorerie. Cochez plusieurs
              lignes pour les traiter en une seule fois.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <span className="rounded-[3px] bg-amber-50 px-2 py-0.5 text-[10.5px] font-semibold text-amber-700 border border-amber-200">
              {pending.length} en attente
            </span>
            <button
              type="button"
              onClick={openHistory}
              className="flex items-center gap-1 rounded border border-neutral-300 px-2 py-0.5 text-[10.5px] font-medium text-neutral-600 hover:bg-neutral-50"
            >
              <ClockIcon className="h-3 w-3" />
              Historique des validations
            </button>
            <button
              type="button"
              onClick={() => void reload()}
              disabled={isLoading}
              title="Actualiser la file (actualisation automatique toutes les 30s)"
              className="flex items-center gap-1 rounded border border-neutral-300 px-2 py-0.5 text-[10.5px] font-medium text-neutral-600 hover:bg-neutral-50 disabled:opacity-50"
            >
              <RefreshIcon className="h-3 w-3" />
              Actualiser
            </button>
          </div>
        </div>

        {error && (
          <div className="mb-3 rounded border border-red-200 bg-red-50 px-3 py-2 text-[10.5px] text-red-700">{error}</div>
        )}

        {/* Bulk selection toolbar */}
        {selectedIds.size > 0 && (
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded border border-brand-red/30 bg-brand-red/5 px-3 py-2">
            <span className="text-[11px] font-semibold text-neutral-800">
              {selectedIds.size} ligne(s) sélectionnée(s) · {formatAmount(selectedTotalAmount)} XAF
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={clearSelection}
                disabled={isBulkRunning}
                className="rounded border border-neutral-300 px-2.5 py-1 text-[10.5px] font-medium text-neutral-600 hover:bg-neutral-50 disabled:opacity-50"
              >
                Désélectionner tout
              </button>
              <button
                type="button"
                onClick={() => setBulkAction('reject')}
                disabled={isBulkRunning}
                className="flex items-center gap-1 rounded border border-neutral-300 px-2.5 py-1 text-[10.5px] font-medium text-neutral-600 hover:bg-neutral-50 disabled:opacity-50"
              >
                <XIcon className="h-3 w-3" />
                Rejeter la sélection
              </button>
              <button
                type="button"
                onClick={() => setBulkAction('approve')}
                disabled={isBulkRunning}
                className="flex items-center gap-1 rounded bg-emerald-600 px-2.5 py-1 text-[10.5px] font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
              >
                <CheckCheckIcon className="h-3 w-3" />
                Valider la sélection
              </button>
            </div>
          </div>
        )}

        {/* Bulk progress / result report */}
        {bulkProgress && (
          <div className="mb-3 rounded border border-neutral-200 bg-white px-3 py-2">
            <div className="flex items-center justify-between text-[10.5px] text-neutral-600">
              <span>
                {bulkProgress.action === 'approve' ? 'Validation groupée' : 'Rejet groupé'} —{' '}
                {bulkProgress.done}/{bulkProgress.total} traité(s)
                {bulkProgress.failed > 0 && <span className="text-red-600"> · {bulkProgress.failed} échec(s)</span>}
              </span>
              {bulkProgress.done >= bulkProgress.total && (
                <button
                  type="button"
                  onClick={clearBulkProgress}
                  className="text-[10.5px] font-medium text-neutral-400 hover:text-neutral-700"
                >
                  Fermer
                </button>
              )}
            </div>
            <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-neutral-100">
              <div
                className={`h-full rounded-full transition-[width] duration-300 ease-out ${
                  bulkProgress.failed > 0 ? 'bg-amber-500' : 'bg-emerald-500'
                }`}
                style={{ width: `${bulkProgress.total > 0 ? (bulkProgress.done / bulkProgress.total) * 100 : 0}%` }}
              />
            </div>
          </div>
        )}

        <div className="mb-3 flex flex-wrap items-end gap-2 rounded border border-neutral-200 bg-white p-2.5">
          <label className="flex min-w-[160px] flex-1 flex-col gap-1 text-[10px] font-medium text-neutral-600">
            Rechercher
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Rubrique, soumis par…"
              className="rounded border border-neutral-300 px-2 py-1 text-[10.5px] outline-none focus:border-brand-red"
            />
          </label>
          <label className="flex flex-col gap-1 text-[10px] font-medium text-neutral-600">
            Saisi le
            <input
              type="date"
              value={periodStart}
              onChange={(e) => setPeriodStart(e.target.value)}
              className="rounded border border-neutral-300 px-2 py-1 text-[10.5px] outline-none focus:border-brand-red"
            />
          </label>
          <label className="flex flex-col gap-1 text-[10px] font-medium text-neutral-600">
            au
            <input
              type="date"
              value={periodEnd}
              onChange={(e) => setPeriodEnd(e.target.value)}
              className="rounded border border-neutral-300 px-2 py-1 text-[10.5px] outline-none focus:border-brand-red"
            />
          </label>
          {hasActiveFilters && (
            <button
              type="button"
              onClick={resetFilters}
              className="text-[10px] font-medium text-neutral-400 hover:text-brand-red"
            >
              Réinitialiser
            </button>
          )}
          <span className="ml-auto text-[10px] text-neutral-400">{filteredPending.length} soumission(s)</span>
        </div>

        <div className="flex flex-1 flex-col overflow-hidden rounded border border-neutral-200 bg-white">
          <div className="flex-1 overflow-auto">
          {isLoading ? (
            <div className="p-4 text-[11px] text-neutral-400">Chargement…</div>
          ) : batches.length === 0 ? (
            <div className="p-4 text-[11px] text-neutral-400">
              {pending.length === 0
                ? 'Aucune soumission en attente de validation.'
                : 'Aucune soumission ne correspond à ces filtres.'}
            </div>
          ) : (
            <div className="divide-y divide-neutral-200">
              {pagedBatches.map((batch) => (
                <div key={batch.key} className="p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <BatchSelectAllCheckbox batch={batch} selectedIds={selectedIds} onToggle={toggleSelectBatch} />
                      <span className="text-[11px] font-semibold text-neutral-800">{batch.saisiePar}</span>
                      <span className="text-[9.5px] text-neutral-400">
                        {new Date(batch.dateSaisie).toLocaleString('fr-FR')}
                      </span>
                    </div>
                    <span className="text-[9.5px] text-neutral-400">{batch.items.length} ligne(s)</span>
                  </div>
                  {batch.commentaire && (
                    <p className="mt-1 rounded border border-neutral-100 bg-neutral-50 px-2 py-1 text-[10.5px] text-neutral-600">
                      {batch.commentaire}
                    </p>
                  )}

                  <table className="mt-2 w-full text-left text-[10.5px]">
                    <thead className="text-[9.5px] uppercase tracking-wide text-neutral-500">
                      <tr>
                        <th className="w-6 py-1 pr-2"></th>
                        <th className="py-1 pr-2 font-semibold">Rubrique</th>
                        <th className="py-1 pr-2 font-semibold">Date</th>
                        <th className="py-1 pr-2 text-right font-semibold">Montant proposé</th>
                        <th className="py-1 pr-2 font-semibold">Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {batch.items.map((submission) => {
                        const isProcessing = processingId === submission.id
                        const isRejecting = rejectingId === submission.id
                        const isConfirming = confirmingId === submission.id
                        const isSelected = selectedIds.has(submission.id)
                        return (
                          <tr key={submission.id} className="border-t border-neutral-50 align-top">
                            <td className="py-1.5 pr-2">
                              <input
                                type="checkbox"
                                checked={isSelected}
                                disabled={isProcessing || isBulkRunning}
                                onChange={() => toggleSelect(submission.id)}
                                className="h-3.5 w-3.5"
                              />
                            </td>
                            <td className="py-1.5 pr-2 text-neutral-800">{submission.rowLabel}</td>
                            <td className="py-1.5 pr-2 text-neutral-600">{submission.columnLabel}</td>
                            <td className="py-1.5 pr-2 text-right tabular-nums text-neutral-800">
                              {formatAmount(submission.montantPropose)}
                            </td>
                            <td className="py-1.5 pr-2">
                              {isRejecting ? (
                                <div className="flex flex-col gap-1.5">
                                  <input
                                    type="text"
                                    value={rejectReason}
                                    onChange={(e) => setRejectReason(e.target.value)}
                                    placeholder="Motif du rejet (optionnel)"
                                    className="w-[180px] rounded border border-neutral-300 px-2 py-1 text-[10.5px] outline-none focus:border-brand-red"
                                  />
                                  <div className="flex gap-1.5">
                                    <button
                                      type="button"
                                      disabled={isProcessing}
                                      onClick={() => confirmReject(submission)}
                                      className="rounded bg-red-600 px-2 py-1 text-[10px] font-semibold text-white hover:bg-red-700 disabled:opacity-50"
                                    >
                                      Confirmer le rejet
                                    </button>
                                    <button
                                      type="button"
                                      disabled={isProcessing}
                                      onClick={cancelReject}
                                      className="rounded border border-neutral-300 px-2 py-1 text-[10px] font-medium text-neutral-600 hover:bg-neutral-50"
                                    >
                                      Annuler
                                    </button>
                                  </div>
                                </div>
                              ) : isConfirming ? (
                                <div className="flex w-[220px] flex-col gap-1.5 rounded border border-emerald-200 bg-emerald-50/60 p-1.5">
                                  <p className="text-[10px] text-emerald-800">
                                    Écrit {formatAmount(submission.montantPropose)} XAF dans les mouvements. Confirmer ?
                                  </p>
                                  <div className="flex gap-1.5">
                                    <button
                                      type="button"
                                      disabled={isProcessing}
                                      onClick={() => confirmApprove(submission)}
                                      className="flex items-center gap-1 rounded bg-emerald-600 px-2 py-1 text-[10px] font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                                    >
                                      <CheckCheckIcon className="h-3 w-3" />
                                      {isProcessing ? '…' : 'Confirmer'}
                                    </button>
                                    <button
                                      type="button"
                                      disabled={isProcessing}
                                      onClick={cancelApprove}
                                      className="rounded border border-neutral-300 px-2 py-1 text-[10px] font-medium text-neutral-600 hover:bg-neutral-50"
                                    >
                                      Annuler
                                    </button>
                                  </div>
                                </div>
                              ) : (
                                <div className="flex gap-1.5">
                                  <button
                                    type="button"
                                    disabled={isProcessing || isBulkRunning}
                                    onClick={() => startApprove(submission)}
                                    className="flex items-center gap-1 rounded bg-emerald-600 px-2 py-1 text-[10px] font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                                  >
                                    <CheckCheckIcon className="h-3 w-3" />
                                    Valider
                                  </button>
                                  <button
                                    type="button"
                                    disabled={isProcessing || isBulkRunning}
                                    onClick={() => startReject(submission)}
                                    className="flex items-center gap-1 rounded border border-neutral-300 px-2 py-1 text-[10px] font-medium text-neutral-600 hover:bg-neutral-50 disabled:opacity-50"
                                  >
                                    <XIcon className="h-3 w-3" />
                                    Rejeter
                                  </button>
                                </div>
                              )}
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              ))}
            </div>
          )}
          </div>
          <Pagination
            page={batchPage}
            pageCount={batchPageCount}
            pageSize={batchPageSize}
            totalCount={batchTotalCount}
            rangeStart={batchRangeStart}
            rangeEnd={batchRangeEnd}
            onPageChange={setBatchPage}
            onPageSizeChange={setBatchPageSize}
            itemLabel="lots"
          />
        </div>

        <p className="pt-2 text-[9.5px] text-neutral-400">Validation en tant que {currentUser}</p>
      </div>

      <ConfirmModal
        open={bulkAction === 'approve'}
        title="Confirmer la validation groupée"
        description={`${selectedSubmissions.length} soumission(s) seront validées et écrites dans les mouvements et l'historique de trésorerie, pour un total de ${formatAmount(selectedTotalAmount)} XAF.`}
        confirmLabel="Valider la sélection"
        onCancel={closeBulkModal}
        onConfirm={() => void runBulkApprove()}
      />

      <ConfirmModal
        open={bulkAction === 'reject'}
        title="Confirmer le rejet groupé"
        description={`${selectedSubmissions.length} soumission(s) seront rejetées avec le même motif.`}
        confirmLabel="Rejeter la sélection"
        tone="danger"
        onCancel={closeBulkModal}
        onConfirm={() => void runBulkReject()}
      >
        <label className="mt-3 flex flex-col gap-1 text-[10.5px] text-neutral-600">
          Motif du rejet (appliqué à toute la sélection, optionnel)
          <textarea
            value={bulkReason}
            onChange={(e) => setBulkReason(e.target.value)}
            rows={2}
            placeholder="Ex : montants incohérents avec la période précédente"
            className="resize-none rounded border border-neutral-300 px-2 py-1.5 text-[11px] text-neutral-800 outline-none focus:border-brand-red"
          />
        </label>
      </ConfirmModal>

      <AgencySubmissionHistoryPanel
        open={historyOpen}
        submissions={decidedSubmissions}
        onClose={() => setHistoryOpen(false)}
        title="Historique des validations"
        statusOptions={[
          { value: 'all', label: 'Tous' },
          { value: 'Valide', label: 'Validé' },
          { value: 'Rejete', label: 'Rejeté' },
        ]}
        sortByValidation
        emptyMessage="Aucune validation ne correspond à ces filtres."
      />
    </div>
  )
}
