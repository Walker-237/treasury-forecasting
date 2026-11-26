import { useEffect, useMemo, useRef, useState } from 'react'
import { PageHeader } from '../components/treasury/PageHeader'
import { Modal } from '../components/Modal'
import { ConfirmModal } from '../components/ConfirmModal'
import { ImportPanel, type ImportPreviewRow } from '../components/treasury/ImportPanel'
import { RowActionsMenu } from '../components/treasury/RowActionsMenu'
import { PenIcon, PlusIcon, UploadIcon, XIcon } from '../components/icons'
import {
  clearOtherInstitutionTypeLoan,
  computeOtherInstitutionTotals,
  createOtherInstitutionType,
  effectiveOtherInstitutionSchedule,
  removeOtherInstitutionType,
  renameOtherInstitutionType,
  setOtherInstitutionTypeLoan,
  useOtherInstitutionTypes,
  type OtherInstitutionLoan,
  type OtherInstitutionScheduleRow,
  type OtherInstitutionType,
} from '../lib/otherInstitutionLoan'
import {
  downloadBlankOtherInstitutionTemplate,
  exportOtherInstitutionLoanToTemplate,
  parseOtherInstitutionLoanFromFile,
} from '../lib/otherInstitutionTemplateIO'
import { downloadImportErrorReport, type ImportFieldError } from '../components/treasury/importExport'
import { toastError, toastInfo, toastSuccess } from '../lib/toast'
import { usePagination, SHOW_ALL } from '../lib/usePagination'
import { Pagination } from '../components/treasury/Pagination'
import { formatDateFr, formatPercent } from '../components/treasury/format'
import { FilterableColumnHeader } from '../components/treasury/FilterableColumnHeader'
import { useColumnFilters } from '../lib/useColumnFilters'

interface DraftLoan {
  montant: string
  tauxAnnuelPct: string
  dateDepart: string
  nombreTrimestres: string
}

const EMPTY_DRAFT: DraftLoan = {
  montant: '',
  tauxAnnuelPct: '',
  dateDepart: '',
  nombreTrimestres: '',
}

const IMPORT_COLUMNS = ['Montant emprunté', 'Taux annuel (%)', 'Date de départ', 'Nombre de trimestres']

interface LoanImportRow {
  montant: number
  tauxAnnuelPct: number
  dateDepart: string | null
  nombreTrimestres: number
  loan: OtherInstitutionLoan | null
  fieldErrors: ImportFieldError[]
}

/** Wraps the real-template parse result in the shape the preview table expects. */
function toImportRow(loan: OtherInstitutionLoan | null, error: string | null): LoanImportRow {
  return {
    montant: loan?.montant ?? 0,
    tauxAnnuelPct: loan?.tauxAnnuelPct ?? 0,
    dateDepart: loan?.dateDepart ?? null,
    nombreTrimestres: loan?.nombreTrimestres ?? 0,
    loan,
    fieldErrors: error ? [{ row: 5, field: 'Fichier', value: '', message: error }] : [],
  }
}

function formatAmount(value: number): string {
  return new Intl.NumberFormat('fr-FR').format(Math.round(value))
}

export function EmpruntsAutresInstitutionsPage() {
  const otherTypes = useOtherInstitutionTypes()
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [search, setSearch] = useState('')

  const filteredTypes = useMemo(() => {
    const term = search.trim().toLowerCase()
    if (!term) return otherTypes
    return otherTypes.filter((t) => t.nom.toLowerCase().includes(term))
  }, [otherTypes, search])

  useEffect(() => {
    if (selectedId && otherTypes.some((t) => t.id === selectedId)) return
    setSelectedId(otherTypes[0]?.id ?? null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [otherTypes])

  const selected = selectedId ? otherTypes.find((t) => t.id === selectedId) : undefined
  const loan = selected?.loan ?? null

  const [newTypeOpen, setNewTypeOpen] = useState(false)
  const [newTypeName, setNewTypeName] = useState('')
  const [newTypeError, setNewTypeError] = useState<string | null>(null)
  const [renameTarget, setRenameTarget] = useState<OtherInstitutionType | null>(null)
  const [renameValue, setRenameValue] = useState('')
  const [renameError, setRenameError] = useState<string | null>(null)
  const [deleteTypeTarget, setDeleteTypeTarget] = useState<OtherInstitutionType | null>(null)

  const [draft, setDraft] = useState<DraftLoan>(EMPTY_DRAFT)
  const [formError, setFormError] = useState<string | null>(null)
  const [editing, setEditing] = useState(false)
  const [deleteLoanConfirmOpen, setDeleteLoanConfirmOpen] = useState(false)
  const [replaceConfirmOpen, setReplaceConfirmOpen] = useState(false)
  const [pendingImportLoan, setPendingImportLoan] = useState<OtherInstitutionLoan | null>(null)
  const [importedSchedules, setImportedSchedules] = useState<Record<string, OtherInstitutionScheduleRow[]>>({})

  const schedule = useMemo(
    () => (loan ? importedSchedules[selected?.id ?? ''] ?? effectiveOtherInstitutionSchedule(loan) : []),
    [loan, importedSchedules, selected?.id],
  )
  const totaux = useMemo(() => computeOtherInstitutionTotals(schedule), [schedule])

  // --- Filters ---
  const [periodStart, setPeriodStart] = useState('')
  const [periodEnd, setPeriodEnd] = useState('')
  const [onlyEcheances, setOnlyEcheances] = useState(false)

  const filteredSchedule = useMemo(
    () =>
      schedule
        .filter((row) => !onlyEcheances || row.numeroEcheance !== null)
        .filter((row) => {
          if (!periodStart && !periodEnd) return true
          if (periodStart && row.date < periodStart) return false
          if (periodEnd && row.date > periodEnd) return false
          return true
        }),
    [schedule, periodStart, periodEnd, onlyEcheances],
  )
  const columnAccessors = useMemo(
    () => ({
      numeroEcheance: (r: OtherInstitutionScheduleRow) => (r.numeroEcheance !== null ? String(r.numeroEcheance) : ''),
      date: (r: OtherInstitutionScheduleRow) => r.date,
      trimestrialite: (r: OtherInstitutionScheduleRow) => (r.trimestrialite !== null ? formatAmount(r.trimestrialite) : ''),
      capital: (r: OtherInstitutionScheduleRow) => (r.capital !== null ? formatAmount(r.capital) : ''),
      interet: (r: OtherInstitutionScheduleRow) => (r.interet !== null ? formatAmount(r.interet) : ''),
      restantDu: (r: OtherInstitutionScheduleRow) => formatAmount(r.restantDu),
    }),
    [],
  )
  const {
    filteredRows: filteredScheduleRows,
    distinctValues,
    filters,
    toggleValue,
    clearColumn,
    resetAll,
    hasActiveFilters: hasColumnFilters,
  } = useColumnFilters(filteredSchedule, columnAccessors)

  const hasActiveFilters = !!periodStart || !!periodEnd || onlyEcheances || hasColumnFilters
  const resetFilters = () => {
    setPeriodStart('')
    setPeriodEnd('')
    setOnlyEcheances(false)
    resetAll()
  }

  const { pageItems, page, pageCount, pageSize, setPage, setPageSize, totalCount, rangeStart, rangeEnd } = usePagination(filteredScheduleRows, SHOW_ALL, 'emprunts-autres-institutions')

  // --- Excel export / import ---
  const [importOpen, setImportOpen] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [importRows, setImportRows] = useState<LoanImportRow[]>([])
  const [importFileName, setImportFileName] = useState<string | null>(null)
  const [importParseError, setImportParseError] = useState<string | null>(null)
  const [importResultMessage, setImportResultMessage] = useState<string | null>(null)

  const handleExport = async () => {
    try {
      await exportOtherInstitutionLoanToTemplate(loan)
      toastSuccess("L'emprunt a été exporté selon le modèle d'échéancier.", { title: 'Export' })
    } catch (err) {
      console.error('Failed to export other institution loan', err)
      toastError("Échec de l'export Excel.", { title: 'Export' })
    }
  }

  const closeImport = () => {
    setImportOpen(false)
    setImportRows([])
    setImportFileName(null)
    setImportParseError(null)
    setImportResultMessage(null)
  }

  const handleImportFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return

    setImportParseError(null)
    setImportResultMessage(null)
    setImportFileName(file.name)

    try {
      const { loan: parsedLoan, error } = await parseOtherInstitutionLoanFromFile(file)
      setImportRows([toImportRow(parsedLoan, error)])
    } catch (err) {
      console.error('Failed to parse Excel file', err)
      const message = "Impossible de lire ce fichier. Vérifiez qu'il s'agit bien d'un fichier Excel (.xlsx)."
      setImportParseError(message)
      setImportRows([])
      toastError(message, { title: 'Import' })
    }
  }

  const handleDownloadErrorReport = () => {
    const errors = importRows.flatMap((r) => r.fieldErrors)
    downloadImportErrorReport(errors, `Erreurs_import_emprunt_autre_institution_${importFileName ?? 'fichier'}.xlsx`)
    toastInfo("Le rapport d'erreurs a été téléchargé.", { title: 'Import' })
  }

  const handleDownloadTemplate = async () => {
    try {
      await downloadBlankOtherInstitutionTemplate()
      toastSuccess('Le modèle a été téléchargé.', { title: 'Export' })
    } catch (err) {
      console.error('Failed to download other institution template', err)
      toastError(`Échec du téléchargement du modèle : ${err instanceof Error ? err.message : String(err)}`, { title: 'Export' })
    }
  }

  const applyImportedLoan = async (newLoan: OtherInstitutionLoan) => {
    if (!selected) return
    try {
      await setOtherInstitutionTypeLoan(selected.id, newLoan)
      if (newLoan.importedSchedule) {
        setImportedSchedules((current) => ({ ...current, [selected.id]: newLoan.importedSchedule! }))
      }
      setImportResultMessage('Emprunt importé.')
      setImportRows([])
      toastSuccess(`Emprunt importé dans « ${selected.nom} ».`, { title: 'Import' })
    } catch (err) {
      toastError(err instanceof Error ? err.message : "L'import a échoué.", { title: 'Import' })
    }
  }

  const handleImportConfirm = async () => {
    if (!selected) {
      toastError("Sélectionnez d'abord un type d'emprunt.", { title: 'Import' })
      return
    }
    const valid = importRows.find((r) => r.fieldErrors.length === 0 && r.loan)
    if (!valid?.loan) {
      toastError('Aucune ligne valide à importer.', { title: 'Import' })
      return
    }
    // Only one loan is ever stored per loan type (setOtherInstitutionTypeLoan replaces it
    // outright) — confirm before silently discarding whatever's already
    // there instead of just overwriting it.
    if (loan) {
      setPendingImportLoan(valid.loan)
      setReplaceConfirmOpen(true)
      return
    }
    await applyImportedLoan(valid.loan)
  }

  const importPreviewRows: ImportPreviewRow[] = importRows.map((r) => ({
    cells: [r.montant ? String(r.montant) : '', r.tauxAnnuelPct ? `${formatPercent(r.tauxAnnuelPct)}%` : '', r.dateDepart ?? '', r.nombreTrimestres ? String(r.nombreTrimestres) : ''],
    errors: r.fieldErrors.map((e) => e.message),
  }))

  const startEdit = () => {
    setDraft(
      loan
        ? {
            montant: String(loan.montant),
            tauxAnnuelPct: String(loan.tauxAnnuelPct),
            dateDepart: loan.dateDepart,
            nombreTrimestres: String(loan.nombreTrimestres),
          }
        : EMPTY_DRAFT,
    )
    setFormError(null)
    setEditing(true)
  }

  const closeEdit = () => {
    setEditing(false)
    setFormError(null)
  }

  const submitLoan = async () => {
    if (!selected) return
    const montant = Number(draft.montant.replace(',', '.'))
    if (!Number.isFinite(montant) || montant <= 0) {
      setFormError('Montant invalide.')
      return
    }
    const tauxAnnuelPct = Number(draft.tauxAnnuelPct.replace(',', '.'))
    if (!Number.isFinite(tauxAnnuelPct) || tauxAnnuelPct < 0) {
      setFormError('Taux annuel invalide.')
      return
    }
    if (!draft.dateDepart) {
      setFormError('Date de départ requise.')
      return
    }
    const nombreTrimestres = Number(draft.nombreTrimestres)
    if (!Number.isInteger(nombreTrimestres) || nombreTrimestres <= 0) {
      setFormError('Nombre de trimestres invalide.')
      return
    }

    try {
      await setOtherInstitutionTypeLoan(selected.id, { montant, tauxAnnuelPct, dateDepart: draft.dateDepart, nombreTrimestres })
      setImportedSchedules((current) => {
        const next = { ...current }
        delete next[selected.id]
        return next
      })
      toastSuccess(loan ? "L'emprunt a été mis à jour." : "L'emprunt a été défini.", { title: selected.nom })
      setEditing(false)
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "L'enregistrement a échoué.")
    }
  }

  const submitNewType = async () => {
    if (!newTypeName.trim()) {
      setNewTypeError('Le nom est obligatoire.')
      return
    }
    try {
      const created = await createOtherInstitutionType(newTypeName)
      toastSuccess(`Type d'emprunt « ${created.nom} » créé.`, { title: "Emprunts d'autres institutions" })
      setSelectedId(created.id)
      setNewTypeOpen(false)
      setNewTypeName('')
      setNewTypeError(null)
    } catch (err) {
      setNewTypeError(err instanceof Error ? err.message : 'La création a échoué.')
    }
  }

  const openRename = (t: OtherInstitutionType) => {
    setRenameTarget(t)
    setRenameValue(t.nom)
    setRenameError(null)
  }

  const submitRename = async () => {
    if (!renameTarget) return
    if (!renameValue.trim()) {
      setRenameError('Le nom est obligatoire.')
      return
    }
    try {
      await renameOtherInstitutionType(renameTarget.id, renameValue)
      toastSuccess('Le type a été renommé.', { title: "Emprunts d'autres institutions" })
      setRenameTarget(null)
    } catch (err) {
      setRenameError(err instanceof Error ? err.message : 'Le renommage a échoué.')
    }
  }

  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      <PageHeader title="Emprunts d'autres institutions" badge="Trésorerie" onExport={selected ? handleExport : undefined} />

      <div className="flex flex-1 gap-3 overflow-hidden bg-neutral-50/55 p-4">
        <div className="flex w-[260px] shrink-0 flex-col overflow-hidden rounded border border-neutral-200 bg-white">
          <div className="flex items-center gap-2 border-b border-neutral-200 p-2">
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Rechercher un type…"
              className="w-full rounded border border-neutral-300 px-2 py-1 text-[10.5px] outline-none focus:border-brand-red"
            />
            <button
              type="button"
              onClick={() => {
                setNewTypeName('')
                setNewTypeError(null)
                setNewTypeOpen(true)
              }}
              title="Ajouter un type d'emprunt"
              className="flex shrink-0 items-center justify-center rounded bg-brand-red p-1.5 text-white hover:bg-brand-red-dark"
            >
              <PlusIcon className="h-3 w-3" />
            </button>
          </div>
          <div className="flex-1 overflow-auto">
            {filteredTypes.length === 0 ? (
              <p className="p-3 text-[10.5px] text-neutral-400">
                {otherTypes.length === 0 ? "Aucun type d'emprunt. Ajoutez-en un pour commencer." : 'Aucun type ne correspond à cette recherche.'}
              </p>
            ) : (
              <ul className="divide-y divide-neutral-100">
                {filteredTypes.map((t) => (
                  <li
                    key={t.id}
                    onClick={() => setSelectedId(t.id)}
                    className={`flex cursor-pointer items-center justify-between gap-1 px-3 py-2 text-[11px] ${
                      selectedId === t.id ? 'bg-brand-red/5' : 'hover:bg-neutral-50'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="truncate font-medium text-neutral-800">{t.nom}</div>
                      <div className="truncate text-[9.5px] text-neutral-400">
                        {t.loan ? `${formatAmount(t.loan.montant)} XAF · ${t.loan.nombreTrimestres} trim.` : 'Emprunt non défini'}
                      </div>
                    </div>
                    <div onClick={(e) => e.stopPropagation()}>
                      <RowActionsMenu
                        title={t.nom}
                        actions={[
                          { key: 'rename', label: 'Renommer', icon: PenIcon, onClick: () => openRename(t) },
                          { key: 'delete', label: 'Supprimer le type', icon: XIcon, tone: 'danger', onClick: () => setDeleteTypeTarget(t) },
                        ]}
                      />
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>

        <div className="flex flex-1 flex-col overflow-hidden">
          {!selected ? (
            <p className="p-4 text-[11px] text-neutral-400">
              {otherTypes.length === 0
                ? "Ajoutez un type d'emprunt (ex. « Emprunt BAD ») pour lui définir un emprunt."
                : "Sélectionnez un type d'emprunt pour voir son échéancier."}
            </p>
          ) : (
            <>
              <div className="mb-3 rounded border border-neutral-200 bg-white p-3">
                <div className="mb-2 flex items-center justify-between">
                  <h2 className="text-[12px] font-bold uppercase tracking-wide text-neutral-900">{selected.nom} — Échéancier (trimestrialités constantes)</h2>
                  <div className="flex gap-1.5">
                    <button
                      type="button"
                      onClick={() => setImportOpen((v) => !v)}
                      className="flex items-center gap-1 rounded border border-neutral-300 bg-white px-3 py-1.5 text-[11px] font-semibold text-neutral-700 hover:bg-neutral-50"
                    >
                      <UploadIcon className="h-3 w-3" />
                      Importer un fichier Excel
                    </button>
                    {loan && !editing && (
                      <button
                        type="button"
                        onClick={() => setDeleteLoanConfirmOpen(true)}
                        className="rounded border border-red-200 px-3 py-1.5 text-[11px] font-medium text-red-600 hover:bg-red-50"
                      >
                        Supprimer l'emprunt
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={startEdit}
                      className="rounded bg-brand-red px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-brand-red-dark"
                    >
                      {loan ? "Modifier l'emprunt" : 'Définir l’emprunt'}
                    </button>
                  </div>
                </div>

                {importOpen && (
                  <div className="mb-3">
                    <ImportPanel
                      open={importOpen}
                      onClose={closeImport}
                      title={`Import Excel — ${selected.nom}`}
                      description="Importez un fichier basé sur le modèle d'échéancier : le taux annuel, le montant emprunté et l'échéancier (N° échéance, Date, Trimestrialité, Capital, Intérêt, Restant dû) sont lus directement et remplacent l'emprunt actuel de ce type."
                      fileInputRef={fileInputRef}
                      fileName={importFileName}
                      parseError={importParseError}
                      onFileSelected={handleImportFileSelected}
                      onDownloadTemplate={handleDownloadTemplate}
                      columns={IMPORT_COLUMNS}
                      rows={importPreviewRows}
                      onDownloadErrorReport={handleDownloadErrorReport}
                      onConfirm={() => void handleImportConfirm()}
                      isSubmitting={false}
                      confirmLabel="Importer l'emprunt"
                      resultMessage={importResultMessage}
                    />
                  </div>
                )}

                <p className="text-[10.5px] text-neutral-500">
                  {loan
                    ? `${formatAmount(loan.montant)} XAF · ${formatPercent(loan.tauxAnnuelPct)}% annuel · départ ${formatDateFr(loan.dateDepart)} · ${loan.nombreTrimestres} trimestres · intérêt trimestriel = taux annuel / 4.`
                    : "Aucun emprunt défini pour ce type d'emprunt."}
                </p>
              </div>

              <div className="mb-3 flex flex-wrap items-end gap-2 rounded border border-neutral-200 bg-white p-2.5">
                <label className="flex flex-col gap-1 text-[10px] font-medium text-neutral-600">
                  Date du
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
                <label className="flex items-center gap-1.5 pb-1 text-[10.5px] font-medium text-neutral-600">
                  <input
                    type="checkbox"
                    checked={onlyEcheances}
                    onChange={(e) => setOnlyEcheances(e.target.checked)}
                    className="h-3.5 w-3.5"
                  />
                  Échéances uniquement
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
                <span className="ml-auto text-[10px] text-neutral-400">{filteredScheduleRows.length} ligne(s)</span>
              </div>

              <div className="flex flex-1 flex-col overflow-hidden rounded border border-neutral-200 bg-white">
                <div className="flex-1 overflow-auto">
                <table className="w-full table-fixed text-left text-[11px]" style={{ borderCollapse: 'separate', borderSpacing: 0 }}>
                  <colgroup>
                    <col style={{ width: '12%' }} />
                    <col style={{ width: '18%' }} />
                    <col style={{ width: '20%' }} />
                    <col style={{ width: '20%' }} />
                    <col style={{ width: '18%' }} />
                    <col style={{ width: '12%' }} />
                  </colgroup>
                  <thead className="sticky top-0 z-20 bg-neutral-50 text-[9.5px] uppercase tracking-wide text-neutral-500">
                    <tr>
                      <FilterableColumnHeader
                        label="N° échéance"
                        values={distinctValues.numeroEcheance}
                        selected={filters.numeroEcheance ?? new Set()}
                        onToggle={(v) => toggleValue('numeroEcheance', v)}
                        onClear={() => clearColumn('numeroEcheance')}
                        className="w-[12%]"
                      />
                      <FilterableColumnHeader
                        label="Date"
                        values={distinctValues.date}
                        selected={filters.date ?? new Set()}
                        onToggle={(v) => toggleValue('date', v)}
                        onClear={() => clearColumn('date')}
                        className="w-[18%]"
                      />
                      <FilterableColumnHeader
                        label="Trimestrialité"
                        align="right"
                        values={distinctValues.trimestrialite}
                        selected={filters.trimestrialite ?? new Set()}
                        onToggle={(v) => toggleValue('trimestrialite', v)}
                        onClear={() => clearColumn('trimestrialite')}
                        className="w-[20%] text-right"
                      />
                      <FilterableColumnHeader
                        label="Capital"
                        align="right"
                        values={distinctValues.capital}
                        selected={filters.capital ?? new Set()}
                        onToggle={(v) => toggleValue('capital', v)}
                        onClear={() => clearColumn('capital')}
                        className="w-[20%] text-right"
                      />
                      <FilterableColumnHeader
                        label="Intérêt"
                        align="right"
                        values={distinctValues.interet}
                        selected={filters.interet ?? new Set()}
                        onToggle={(v) => toggleValue('interet', v)}
                        onClear={() => clearColumn('interet')}
                        className="w-[18%] text-right"
                      />
                      <FilterableColumnHeader
                        label="Restant dû"
                        align="right"
                        values={distinctValues.restantDu}
                        selected={filters.restantDu ?? new Set()}
                        onToggle={(v) => toggleValue('restantDu', v)}
                        onClear={() => clearColumn('restantDu')}
                        className="w-[12%] text-right"
                      />
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-100">
                    {filteredScheduleRows.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="px-3 py-4 text-[11px] text-neutral-400">
                          {schedule.length === 0
                            ? "Aucun échéancier à afficher. Définissez l'emprunt ci-dessus."
                            : 'Aucune ligne ne correspond à ces filtres.'}
                        </td>
                      </tr>
                    ) : (
                      pageItems.map((row) => (
                        <tr key={row.date} className={row.numeroEcheance ? 'align-middle' : 'align-middle text-neutral-400'}>
                          <td className="w-[12%] px-3 py-1.5 text-neutral-700">{row.numeroEcheance ?? ''}</td>
                          <td className="w-[18%] px-3 py-1.5 text-neutral-600">{formatDateFr(row.date)}</td>
                          <td className="w-[20%] px-3 py-1.5 text-right tabular-nums text-neutral-800">
                            {row.trimestrialite !== null ? formatAmount(row.trimestrialite) : ''}
                          </td>
                          <td className="w-[20%] px-3 py-1.5 text-right tabular-nums text-neutral-800">
                            {row.capital !== null ? formatAmount(row.capital) : ''}
                          </td>
                          <td className="w-[18%] px-3 py-1.5 text-right tabular-nums text-neutral-800">
                            {row.interet !== null ? formatAmount(row.interet) : ''}
                          </td>
                          <td className="w-[12%] px-3 py-1.5 text-right tabular-nums font-semibold text-neutral-900">
                            {formatAmount(row.restantDu)}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                  {schedule.length > 0 && (
                    <tfoot className="sticky bottom-0 z-10 bg-neutral-100 text-[10.5px] font-semibold text-neutral-900">
                      <tr>
                        <td className="w-[12%] px-3 py-2" colSpan={2}>
                          Total sur {loan?.nombreTrimestres ?? 0} trimestrialités
                        </td>
                        <td className="w-[20%] px-3 py-2 text-right tabular-nums">{formatAmount(totaux.totalTrimestrialites)}</td>
                        <td className="w-[20%] px-3 py-2 text-right tabular-nums">{formatAmount(totaux.totalCapital)}</td>
                        <td className="w-[18%] px-3 py-2 text-right tabular-nums">{formatAmount(totaux.totalInterets)}</td>
                        <td className="w-[12%] px-3 py-2 text-right tabular-nums">
                          <span className={Math.abs(totaux.soldeFinal) > 1 ? 'text-red-600' : 'text-emerald-700'}>
                            {formatAmount(totaux.soldeFinal)}
                          </span>
                        </td>
                      </tr>
                    </tfoot>
                  )}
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
                  itemLabel="échéances"
                />
              </div>

              {schedule.length > 0 && (
                <p className="px-1 pt-2 text-[9.5px] italic text-neutral-400">
                  {Math.abs(totaux.soldeFinal) > 1
                    ? "Le restant dû ne retombe pas à zéro au terme : la trimestrialité ne correspond pas aux paramètres de l'emprunt."
                    : "Contrôle de cohérence : le restant dû retombe à zéro au terme. Total des intérêts = "}
                  {Math.abs(totaux.soldeFinal) > 1 ? '' : `${formatAmount(totaux.totalInterets)} XAF.`}
                </p>
              )}
            </>
          )}
        </div>
      </div>

      <Modal open={newTypeOpen} onClose={() => setNewTypeOpen(false)} title="Ajouter un type d'emprunt" widthClassName="w-[400px]">
        <div className="flex flex-col gap-3">
          <label className="flex flex-col gap-1 text-[10.5px] text-neutral-600">
            Nom du type
            <input
              type="text"
              value={newTypeName}
              onChange={(e) => setNewTypeName(e.target.value)}
              placeholder="Emprunt BAD"
              autoFocus
              className="rounded border border-neutral-300 px-2 py-1.5 text-[11px] outline-none focus:border-brand-red"
            />
          </label>
          {newTypeError && <p className="text-[10.5px] text-red-600">{newTypeError}</p>}
          <div className="mt-1 flex justify-end gap-1.5">
            <button
              type="button"
              onClick={() => setNewTypeOpen(false)}
              className="rounded border border-neutral-300 px-3 py-1.5 text-[11px] font-medium text-neutral-600 hover:bg-neutral-50"
            >
              Annuler
            </button>
            <button
              type="button"
              onClick={() => void submitNewType()}
              className="rounded bg-brand-red px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-brand-red-dark"
            >
              Ajouter
            </button>
          </div>
        </div>
      </Modal>

      <Modal open={!!renameTarget} onClose={() => setRenameTarget(null)} title="Renommer le type" widthClassName="w-[400px]">
        <div className="flex flex-col gap-3">
          <label className="flex flex-col gap-1 text-[10.5px] text-neutral-600">
            Nom du type
            <input
              type="text"
              value={renameValue}
              onChange={(e) => setRenameValue(e.target.value)}
              autoFocus
              className="rounded border border-neutral-300 px-2 py-1.5 text-[11px] outline-none focus:border-brand-red"
            />
          </label>
          {renameError && <p className="text-[10.5px] text-red-600">{renameError}</p>}
          <div className="mt-1 flex justify-end gap-1.5">
            <button
              type="button"
              onClick={() => setRenameTarget(null)}
              className="rounded border border-neutral-300 px-3 py-1.5 text-[11px] font-medium text-neutral-600 hover:bg-neutral-50"
            >
              Annuler
            </button>
            <button
              type="button"
              onClick={() => void submitRename()}
              className="rounded bg-brand-red px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-brand-red-dark"
            >
              Enregistrer
            </button>
          </div>
        </div>
      </Modal>

      <Modal open={editing} onClose={closeEdit} title={loan ? "Modifier l'emprunt" : "Définir l'emprunt"} widthClassName="w-[480px]">
        <div className="flex flex-col gap-3">
          <div className="grid grid-cols-2 gap-3">
            <label className="flex flex-col gap-1 text-[10.5px] text-neutral-600">
              Montant emprunté
              <input
                type="text"
                inputMode="decimal"
                value={draft.montant}
                onChange={(e) => setDraft((d) => ({ ...d, montant: e.target.value }))}
                autoFocus
                className="rounded border border-neutral-300 px-2 py-1.5 text-right text-[11px] tabular-nums outline-none focus:border-brand-red"
              />
            </label>
            <label className="flex flex-col gap-1 text-[10.5px] text-neutral-600">
              Taux annuel (%)
              <input
                type="text"
                inputMode="decimal"
                value={draft.tauxAnnuelPct}
                onChange={(e) => setDraft((d) => ({ ...d, tauxAnnuelPct: e.target.value }))}
                className="rounded border border-neutral-300 px-2 py-1.5 text-right text-[11px] tabular-nums outline-none focus:border-brand-red"
              />
            </label>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <label className="flex flex-col gap-1 text-[10.5px] text-neutral-600">
              Date de départ
              <input
                type="date"
                value={draft.dateDepart}
                onChange={(e) => setDraft((d) => ({ ...d, dateDepart: e.target.value }))}
                className="rounded border border-neutral-300 px-2 py-1.5 text-[11px] outline-none focus:border-brand-red"
              />
            </label>
            <label className="flex flex-col gap-1 text-[10.5px] text-neutral-600">
              Nombre de trimestres
              <input
                type="number"
                min={1}
                value={draft.nombreTrimestres}
                onChange={(e) => setDraft((d) => ({ ...d, nombreTrimestres: e.target.value }))}
                className="rounded border border-neutral-300 px-2 py-1.5 text-right text-[11px] tabular-nums outline-none focus:border-brand-red"
              />
            </label>
          </div>
          {formError && <p className="text-[10.5px] text-red-600">{formError}</p>}
          <div className="mt-1 flex justify-end gap-1.5">
            <button
              type="button"
              onClick={closeEdit}
              className="rounded border border-neutral-300 px-3 py-1.5 text-[11px] font-medium text-neutral-600 hover:bg-neutral-50"
            >
              Annuler
            </button>
            <button
              type="button"
              onClick={() => void submitLoan()}
              className="rounded bg-brand-red px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-brand-red-dark"
            >
              Enregistrer
            </button>
          </div>
        </div>
      </Modal>

      <ConfirmModal
        open={deleteLoanConfirmOpen}
        title="Supprimer l'emprunt"
        description={selected ? `L'emprunt et son échéancier de « ${selected.nom} » seront définitivement supprimés (le type reste disponible).` : ''}
        confirmLabel="Supprimer"
        tone="danger"
        onCancel={() => setDeleteLoanConfirmOpen(false)}
        onConfirm={async () => {
          if (selected) await clearOtherInstitutionTypeLoan(selected.id)
          setDeleteLoanConfirmOpen(false)
          toastSuccess("L'emprunt a été supprimé.", { title: "Emprunts d'autres institutions" })
        }}
      />

      <ConfirmModal
        open={!!deleteTypeTarget}
        title="Supprimer le type d'emprunt"
        description={deleteTypeTarget ? `Le type « ${deleteTypeTarget.nom} » et son emprunt seront définitivement supprimés.` : ''}
        confirmLabel="Supprimer"
        tone="danger"
        onCancel={() => setDeleteTypeTarget(null)}
        onConfirm={async () => {
          if (deleteTypeTarget) await removeOtherInstitutionType(deleteTypeTarget.id)
          setDeleteTypeTarget(null)
          toastSuccess('Le type a été supprimé.', { title: "Emprunts d'autres institutions" })
        }}
      />

      <ConfirmModal
        open={replaceConfirmOpen}
        title="Remplacer l'emprunt existant"
        description={
          selected ? `« ${selected.nom} » a déjà un emprunt enregistré. L'importer ce fichier le remplacera définitivement, avec l'ensemble de son échéancier.` : ''
        }
        confirmLabel="Remplacer"
        tone="danger"
        onCancel={() => {
          setReplaceConfirmOpen(false)
          setPendingImportLoan(null)
        }}
        onConfirm={async () => {
          if (pendingImportLoan) await applyImportedLoan(pendingImportLoan)
          setReplaceConfirmOpen(false)
          setPendingImportLoan(null)
        }}
      />
    </div>
  )
}
