import { useMemo, useState } from 'react'
import { PageHeader } from '../components/treasury/PageHeader'
import { PageTabs } from '../components/treasury/PageTabs'
import { Modal } from '../components/Modal'
import { PrintArea } from '../components/treasury/PrintArea'
import { usePrint } from '../components/treasury/usePrint'
import { RowActionsMenu } from '../components/treasury/RowActionsMenu'
import { Mt320DocumentView } from '../components/treasury/Mt320DocumentView'
import { formatDateFr } from '../components/treasury/format'
import { DownloadIcon, EyeIcon, PrinterIcon, UploadIcon } from '../components/icons'
import { exportOperationToMt320Template } from '../lib/mt320TemplateIO'
import { isOperationComplete, useOperations, type OperationInterbancaire, type SensInterbancaire } from '../lib/interbancaire'
import { useControlDocuments, documentsForOperation, uploadControlDocument } from '../lib/controlDocuments'
import type { Session } from '../lib/auth'
import { toastError, toastSuccess } from '../lib/toast'
import { usePagination, SHOW_ALL } from '../lib/usePagination'
import { Pagination } from '../components/treasury/Pagination'
import { FilterableColumnHeader } from '../components/treasury/FilterableColumnHeader'
import { useColumnFilters } from '../lib/useColumnFilters'

const TABS = [
  { id: 'dossiers' as const, label: 'Dossiers complets' },
  { id: 'controle' as const, label: 'Envoi contrôle' },
]

type Tab = (typeof TABS)[number]['id']

function formatAmount(value: number): string {
  return new Intl.NumberFormat('fr-FR').format(Math.round(value))
}

/**
 * The Contrôleur only ever sees MT320 dossiers once every mandatory
 * signature (Opérateur/Vérificateur/Autorisation/Back office/Contrôle de
 * gestion, see lib/interbancaire.ts) has been applied — never a dossier in
 * progress. "Dossiers complets" is a
 * read-only view of that registry; "Envoi contrôle" is where the control
 * email sent to the back-office department is attached against each one.
 */
export function ControleMt320Page({ session }: { session: Session }) {
  const operations = useOperations()
  const controlDocs = useControlDocuments()
  const [activeTab, setActiveTab] = useState<Tab>('dossiers')

  const [search, setSearch] = useState('')
  const [filterSens, setFilterSens] = useState<'all' | SensInterbancaire>('all')
  const [filterEnvoi, setFilterEnvoi] = useState<'all' | 'envoye' | 'attente'>('all')
  const [periodStart, setPeriodStart] = useState('')
  const [periodEnd, setPeriodEnd] = useState('')

  const completed = useMemo(() => operations.filter(isOperationComplete), [operations])

  const rows = useMemo(() => {
    const term = search.trim().toLowerCase()
    return completed
      .filter((op) => filterSens === 'all' || op.sens === filterSens)
      .filter((op) => !term || op.contrepartieBic.toLowerCase().includes(term) || op.reference.toLowerCase().includes(term))
      .filter((op) => {
        if (!periodStart && !periodEnd) return true
        if (periodStart && op.tradeDate < periodStart) return false
        if (periodEnd && op.tradeDate > periodEnd) return false
        return true
      })
      .filter((op) => {
        if (activeTab !== 'controle' || filterEnvoi === 'all') return true
        const hasDocs = documentsForOperation(controlDocs, op.id).length > 0
        return filterEnvoi === 'envoye' ? hasDocs : !hasDocs
      })
      .sort((a, b) => b.tradeDate.localeCompare(a.tradeDate))
  }, [completed, search, filterSens, periodStart, periodEnd, filterEnvoi, activeTab, controlDocs])

  const columnAccessors = useMemo(() => {
    const base: Record<string, (op: OperationInterbancaire) => string> = {
      sens: (op) => op.sens.toUpperCase(),
      reference: (op) => op.reference,
      contrepartie: (op) => op.contrepartieBic,
      tradeDate: (op) => op.tradeDate,
      echeance: (op) => op.terminationDate,
      montant: (op) => formatAmount(op.montant),
    }
    if (activeTab === 'controle') {
      base.controle = (op) => {
        const docs = documentsForOperation(controlDocs, op.id)
        return docs.length > 0 ? (docs.length > 1 ? `Envoyé (${docs.length})` : 'Envoyé') : "En attente d'envoi"
      }
    }
    return base
  }, [activeTab, controlDocs])

  const {
    filteredRows,
    distinctValues,
    filters,
    toggleValue,
    clearColumn,
    resetAll,
    hasActiveFilters: hasColumnFilters,
  } = useColumnFilters(rows, columnAccessors)

  const hasActiveFilters =
    !!search || filterSens !== 'all' || !!periodStart || !!periodEnd || filterEnvoi !== 'all' || hasColumnFilters
  const resetFilters = () => {
    setSearch('')
    setFilterSens('all')
    setPeriodStart('')
    setPeriodEnd('')
    setFilterEnvoi('all')
    resetAll()
  }

  const { pageItems, page, pageCount, pageSize, setPage, setPageSize, totalCount, rangeStart, rangeEnd } = usePagination(filteredRows, SHOW_ALL, 'controle-mt320')

  const [detailTargetId, setDetailTargetId] = useState<string | null>(null)
  const detailTarget = detailTargetId ? operations.find((op) => op.id === detailTargetId) : undefined
  const detailDocs = detailTarget ? documentsForOperation(controlDocs, detailTarget.id) : []
  const { target: printTarget, print: printOperation } = usePrint<OperationInterbancaire>()

  const handleDownloadMt320 = async (op: OperationInterbancaire) => {
    try {
      await exportOperationToMt320Template(op)
    } catch (err) {
      console.error('Failed to export MT320 bordereau', err)
      toastError('Échec de l’export du bordereau MT320.', { title: 'Export' })
    }
  }

  const handleUploadControlEmail = (op: OperationInterbancaire, e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    const isPdf = file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf')
    if (!isPdf) {
      toastError('Le mail de contrôle doit être un fichier PDF.', { title: 'Contrôle' })
      return
    }
    const reader = new FileReader()
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        void (async () => {
          const result = await uploadControlDocument(op.id, { name: file.name, dataUrl: reader.result as string }, session.email)
          if (!result.success) {
            toastError(result.error ?? "L'envoi du document a échoué — réessayez.", { title: 'Contrôle' })
            return
          }
          toastSuccess('Le mail de contrôle (PDF) a été joint.', { title: 'Contrôle' })
        })()
      }
    }
    reader.readAsDataURL(file)
  }

  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      <PageHeader title="Contrôle MT320" badge="Trésorerie" />
      <PageTabs tabs={TABS} activeTab={activeTab} onTabChange={(id) => setActiveTab(id as Tab)} />

      <div className="flex flex-1 flex-col overflow-hidden bg-neutral-50/55 p-4">
        <div className="mb-3 flex flex-wrap items-end gap-2 rounded border border-neutral-200 bg-white p-2.5">
          <label className="flex min-w-[160px] flex-1 flex-col gap-1 text-[10px] font-medium text-neutral-600">
            Rechercher
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Contrepartie, référence…"
              className="rounded border border-neutral-300 px-2 py-1 text-[10.5px] outline-none focus:border-brand-red"
            />
          </label>
          <label className="flex flex-col gap-1 text-[10px] font-medium text-neutral-600">
            Sens
            <select
              value={filterSens}
              onChange={(e) => setFilterSens(e.target.value as typeof filterSens)}
              className="rounded border border-neutral-300 bg-white px-2 py-1 text-[10.5px] outline-none focus:border-brand-red"
            >
              <option value="all">Tous</option>
              <option value="pib">PIB</option>
              <option value="eib">EIB</option>
            </select>
          </label>
          {activeTab === 'controle' && (
            <label className="flex flex-col gap-1 text-[10px] font-medium text-neutral-600">
              Envoi contrôle
              <select
                value={filterEnvoi}
                onChange={(e) => setFilterEnvoi(e.target.value as typeof filterEnvoi)}
                className="rounded border border-neutral-300 bg-white px-2 py-1 text-[10.5px] outline-none focus:border-brand-red"
              >
                <option value="all">Tous</option>
                <option value="envoye">Envoyé</option>
                <option value="attente">En attente</option>
              </select>
            </label>
          )}
          <label className="flex flex-col gap-1 text-[10px] font-medium text-neutral-600">
            Trade date du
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
          <span className="ml-auto text-[10px] text-neutral-400">{filteredRows.length} dossier(s) complet(s)</span>
        </div>

        <div className="flex flex-1 flex-col overflow-hidden rounded border border-neutral-200 bg-white">
          <div className="flex-1 overflow-auto">
            <table className="w-full text-left text-[10.5px]">
              <thead className="sticky top-0 z-20 bg-neutral-50 text-[9px] uppercase tracking-wide text-neutral-500">
                <tr>
                  <FilterableColumnHeader
                    label="Sens"
                    values={distinctValues.sens}
                    selected={filters.sens ?? new Set()}
                    onToggle={(v) => toggleValue('sens', v)}
                    onClear={() => clearColumn('sens')}
                  />
                  <FilterableColumnHeader
                    label="Reference"
                    values={distinctValues.reference}
                    selected={filters.reference ?? new Set()}
                    onToggle={(v) => toggleValue('reference', v)}
                    onClear={() => clearColumn('reference')}
                  />
                  <FilterableColumnHeader
                    label="Contrepartie"
                    values={distinctValues.contrepartie}
                    selected={filters.contrepartie ?? new Set()}
                    onToggle={(v) => toggleValue('contrepartie', v)}
                    onClear={() => clearColumn('contrepartie')}
                  />
                  <FilterableColumnHeader
                    label="Trade date"
                    values={distinctValues.tradeDate}
                    selected={filters.tradeDate ?? new Set()}
                    onToggle={(v) => toggleValue('tradeDate', v)}
                    onClear={() => clearColumn('tradeDate')}
                  />
                  <FilterableColumnHeader
                    label="Échéance"
                    values={distinctValues.echeance}
                    selected={filters.echeance ?? new Set()}
                    onToggle={(v) => toggleValue('echeance', v)}
                    onClear={() => clearColumn('echeance')}
                  />
                  <FilterableColumnHeader
                    label="Montant"
                    align="right"
                    values={distinctValues.montant}
                    selected={filters.montant ?? new Set()}
                    onToggle={(v) => toggleValue('montant', v)}
                    onClear={() => clearColumn('montant')}
                    className="text-right"
                  />
                  {activeTab === 'controle' && (
                    <FilterableColumnHeader
                      label="Contrôle"
                      values={distinctValues.controle}
                      selected={filters.controle ?? new Set()}
                      onToggle={(v) => toggleValue('controle', v)}
                      onClear={() => clearColumn('controle')}
                    />
                  )}
                  <th className="px-2 py-2 font-semibold">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-100">
                {filteredRows.length === 0 ? (
                  <tr>
                    <td colSpan={activeTab === 'controle' ? 8 : 7} className="px-3 py-4 text-[11px] text-neutral-400">
                      Aucun dossier complet ne correspond à ces filtres.
                    </td>
                  </tr>
                ) : (
                  pageItems.map((op) => (
                    <tr key={op.id} className="align-middle">
                      <td className="px-2 py-1.5">
                        <span
                          className={`rounded-[3px] border px-1.5 py-0.5 text-[9px] font-semibold uppercase ${
                            op.sens === 'pib'
                              ? 'border-blue-200 bg-blue-50 text-blue-700'
                              : 'border-purple-200 bg-purple-50 text-purple-700'
                          }`}
                        >
                          {op.sens}
                        </span>
                      </td>
                      <td className="px-2 py-1.5 text-neutral-600">{op.reference}</td>
                      <td className="px-2 py-1.5 font-medium text-neutral-800">{op.contrepartieBic}</td>
                      <td className="px-2 py-1.5 text-neutral-600">{formatDateFr(op.tradeDate)}</td>
                      <td className="px-2 py-1.5 text-neutral-600">{formatDateFr(op.terminationDate)}</td>
                      <td className="px-2 py-1.5 text-right tabular-nums text-neutral-800">{formatAmount(op.montant)}</td>
                      {activeTab === 'controle' && (
                        <td className="px-2 py-1.5">
                          {documentsForOperation(controlDocs, op.id).length > 0 ? (
                            <span className="rounded-[3px] border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-[9px] font-semibold text-emerald-700">
                              {documentsForOperation(controlDocs, op.id).length > 1
                                ? `Envoyé (${documentsForOperation(controlDocs, op.id).length})`
                                : 'Envoyé'}
                            </span>
                          ) : (
                            <span className="rounded-[3px] border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[9px] font-semibold text-amber-700">
                              En attente d'envoi
                            </span>
                          )}
                        </td>
                      )}
                      <td className="px-2 py-1.5">
                        {activeTab === 'controle' ? (
                          <div className="flex flex-wrap items-center gap-2">
                            {documentsForOperation(controlDocs, op.id).length > 0 && (
                              <div className="flex flex-col gap-0.5">
                                {documentsForOperation(controlDocs, op.id).map((doc) => (
                                  <button
                                    key={doc.id}
                                    type="button"
                                    onClick={() => window.open(doc.link, '_blank')}
                                    className="max-w-[120px] truncate text-left text-[10.5px] text-blue-700 underline underline-offset-2"
                                    title="Ouvrir le PDF"
                                  >
                                    {doc.name}
                                  </button>
                                ))}
                              </div>
                            )}
                            <label className="flex cursor-pointer items-center gap-1 rounded border border-neutral-300 bg-white px-2 py-1 text-[10px] font-semibold text-neutral-700 hover:bg-neutral-50">
                              <UploadIcon className="h-3 w-3" />
                              Ajouter un document (PDF)
                              <input
                                type="file"
                                accept="application/pdf,.pdf"
                                className="hidden"
                                onChange={(e) => handleUploadControlEmail(op, e)}
                              />
                            </label>
                          </div>
                        ) : (
                          <RowActionsMenu
                            title={`Opération ${op.reference}`}
                            actions={[
                              { key: 'details', label: 'Voir les détails', icon: EyeIcon, onClick: () => setDetailTargetId(op.id) },
                              { key: 'print', label: 'Imprimer', icon: PrinterIcon, onClick: () => printOperation(op) },
                              {
                                key: 'mt320',
                                label: 'Télécharger le bordereau MT320',
                                icon: DownloadIcon,
                                onClick: () => handleDownloadMt320(op),
                              },
                            ]}
                          />
                        )}
                      </td>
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
            itemLabel="dossiers"
          />
        </div>
      </div>

      <Modal
        open={!!detailTargetId}
        onClose={() => setDetailTargetId(null)}
        title={detailTarget ? `Détails — ${detailTarget.reference}` : 'Détails'}
        widthClassName="w-[780px]"
      >
        {detailTarget && (
          <div className="flex flex-col gap-3">
            <Mt320DocumentView op={detailTarget} />
            <div className="flex flex-col gap-2 rounded border border-neutral-200 bg-neutral-50 px-3 py-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold text-neutral-700">Documents de contrôle :</span>
                {detailDocs.length > 0 ? (
                  <span className="rounded-[3px] border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-[9px] font-semibold text-emerald-700">
                    Envoyé{detailDocs.length > 1 ? ` (${detailDocs.length})` : ''}
                  </span>
                ) : (
                  <span className="rounded-[3px] border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[9px] font-semibold text-amber-700">
                    En attente d'envoi
                  </span>
                )}
              </div>
              {detailDocs.length > 0 && (
                <ul className="flex flex-col gap-1">
                  {detailDocs.map((doc) => (
                    <li key={doc.id} className="flex items-center justify-between gap-2 text-[11px]">
                      <button
                        type="button"
                        onClick={() => window.open(doc.link, '_blank')}
                        className="max-w-[300px] truncate text-left text-blue-700 underline underline-offset-2"
                        title="Ouvrir le PDF"
                      >
                        {doc.name}
                      </button>
                      <span className="text-[9.5px] text-neutral-400">
                        {doc.deposePar} · {doc.createdAt ? new Date(doc.createdAt).toLocaleDateString('fr-FR') : ''}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              <label className="flex w-fit cursor-pointer items-center gap-1.5 self-end rounded bg-brand-red px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-brand-red-dark">
                <UploadIcon className="h-3 w-3" />
                Ajouter un document (PDF)
                <input
                  type="file"
                  accept="application/pdf,.pdf"
                  className="hidden"
                  onChange={(e) => handleUploadControlEmail(detailTarget, e)}
                />
              </label>
            </div>
          </div>
        )}
      </Modal>

      <PrintArea>{printTarget && <Mt320DocumentView op={printTarget} />}</PrintArea>
    </div>
  )
}
