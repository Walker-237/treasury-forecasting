import { Fragment, useMemo, useRef, useState } from 'react'
import { PageHeader } from '../components/treasury/PageHeader'
import { CASH_FLOW_GROUPS, ROW_LABEL_BY_ID } from '../components/treasury/mockData'
import { useAgencySubmissions } from '../components/treasury/useAgencySubmissions'
import { AgencySubmissionHistoryPanel } from '../components/treasury/AgencySubmissionHistoryPanel'
import { exportImportTemplateToXlsx } from '../components/treasury/exportImportTemplate'
import {
  downloadImportErrorReport,
  parseAmount,
  parseExcelDate,
  readCell,
  readWorkbookRows,
  type ImportFieldError,
} from '../components/treasury/importExport'
import { ClockIcon, DownloadIcon, SendIcon, UploadIcon } from '../components/icons'
import { toastError, toastSuccess } from '../lib/toast'
import type { SubmissionStatus, NewSubmissionInput, AgencySubmission } from '../components/treasury/useAgencySubmissions'
import { usePagination, SHOW_ALL } from '../lib/usePagination'
import { Pagination } from '../components/treasury/Pagination'

// All submitters are internal DFT agents, not external agencies — there is
// no per-submission "agency" to pick, but the underlying SharePoint list
// still has an AgenceUnite column, so we write a fixed value rather than
// changing the schema.
const SUBMITTER_UNIT = 'DFT'

const MAX_PERIOD_DAYS = 31

interface ImportRow {
  raw: Record<string, unknown>
  rowId: string | null
  rowLabelInput: string
  dateMouvement: string | null
  montant: number | null
  commentaire: string
  fieldErrors: ImportFieldError[]
  errors: string[]
}

/** Builds a lookup from normalized label text -> rowId, so an Excel cell
 * like "Encaissements clients" (any case/spacing) matches the row it means. */
function buildLabelLookup(): Map<string, string> {
  const map = new Map<string, string>()
  for (const [id, label] of Object.entries(ROW_LABEL_BY_ID)) {
    map.set(label.trim().toLowerCase(), id)
  }
  return map
}

function validateRows(rawRows: Record<string, unknown>[]): ImportRow[] {
  const labelLookup = buildLabelLookup()

  return rawRows.map((raw, index) => {
    const rowNumber = index + 2 // header occupies row 1
    const fieldErrors: ImportFieldError[] = []

    const rowLabelInput = String(readCell(raw, 'Rubrique', 'Ligne') ?? '').trim()
    const rowId = labelLookup.get(rowLabelInput.toLowerCase()) ?? null
    if (!rowLabelInput) fieldErrors.push({ row: rowNumber, field: 'Rubrique', value: '', message: 'Rubrique manquante' })
    else if (!rowId) fieldErrors.push({ row: rowNumber, field: 'Rubrique', value: rowLabelInput, message: `Rubrique inconnue : "${rowLabelInput}"` })

    const dateRaw = readCell(raw, 'Date', 'Date du mouvement', 'DateMouvement')
    const dateMouvement = parseExcelDate(dateRaw)
    if (!dateMouvement) fieldErrors.push({ row: rowNumber, field: 'Date', value: String(dateRaw ?? ''), message: 'Date invalide ou manquante' })

    const montantRaw = readCell(raw, 'Montant', 'Montant proposé', 'MontantPropose')
    const montant = parseAmount(montantRaw)
    if (montant === null) fieldErrors.push({ row: rowNumber, field: 'Montant', value: String(montantRaw ?? ''), message: 'Montant invalide ou manquant' })

    const commentaire = String(readCell(raw, 'Commentaire') ?? '').trim()

    return { raw, rowId, rowLabelInput, dateMouvement, montant, commentaire, fieldErrors, errors: fieldErrors.map((e) => e.message) }
  })
}

const GROUP_LABELS: Record<string, string> = {
  exploitation: "Flux d'Exploitation",
  investissement: "Flux d'Investissement et placements",
  financement: 'Flux de Financements',
}

function todayIso(): string {
  const now = new Date()
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
}

function addDaysIso(iso: string, days: number): string {
  const [y, m, d] = iso.split('-').map(Number)
  const date = new Date(y, (m ?? 1) - 1, (d ?? 1) + days)
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

/** Every date (inclusive) between start and end, as ISO keys. */
function datesBetween(startIso: string, endIso: string): string[] {
  const dates: string[] = []
  let cursor = startIso
  let guard = 0
  while (cursor <= endIso && guard <= MAX_PERIOD_DAYS + 1) {
    dates.push(cursor)
    cursor = addDaysIso(cursor, 1)
    guard += 1
  }
  return dates
}

function formatAmount(value: number): string {
  return new Intl.NumberFormat('fr-FR').format(Math.round(value))
}

function formatShortDate(isoDate: string): string {
  const [y, m, d] = isoDate.split('-').map(Number)
  if (!y || !m || !d) return isoDate
  return new Date(y, m - 1, d).toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit' })
}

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

/** Groups a flat submission list into "batches" — everything submitted in
 * one grid/import action shares the exact same DateSaisie timestamp (set
 * once per submitBatch call), so that timestamp is a reliable, schema-free
 * grouping key. This is what lets the shared comment + period show up as a
 * single entry instead of once per row. */
interface SubmissionBatch {
  key: string
  dateSaisie: string
  saisiePar: string
  commentaire: string | null
  items: AgencySubmission[]
}

function groupIntoBatches(items: AgencySubmission[]): SubmissionBatch[] {
  const byKey = new Map<string, SubmissionBatch>()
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

export function SaisieAgencesPage() {
  const { currentUser, submissions, isLoading, error, submitBatch } = useAgencySubmissions()
  const [historyOpen, setHistoryOpen] = useState(false)

  const rowOptions = useMemo(
    () =>
      CASH_FLOW_GROUPS.flatMap((group) =>
        group.sections.flatMap((section) => [
          ...section.rows.map((row) => ({ id: row.id, label: row.label, group: GROUP_LABELS[group.category] })),
          ...(section.nested?.rows.map((row) => ({ id: row.id, label: row.label, group: GROUP_LABELS[group.category] })) ?? []),
        ]),
      ),
    [],
  )

  const groupedRowOptions = useMemo(() => {
    const byGroup = new Map<string, { id: string; label: string }[]>()
    for (const option of rowOptions) {
      const list = byGroup.get(option.group) ?? []
      list.push({ id: option.id, label: option.label })
      byGroup.set(option.group, list)
    }
    return Array.from(byGroup.entries())
  }, [rowOptions])

  // --- Period + grid ---
  const [startDate, setStartDate] = useState(todayIso())
  const [endDate, setEndDate] = useState(addDaysIso(todayIso(), 6))
  const [gridValues, setGridValues] = useState<Record<string, string>>({})
  const [gridComment, setGridComment] = useState('')
  const [gridMessage, setGridMessage] = useState<string | null>(null)
  const [isGridSubmitting, setIsGridSubmitting] = useState(false)

  const periodDates = useMemo(() => {
    if (!startDate || !endDate || startDate > endDate) return []
    return datesBetween(startDate, endDate)
  }, [startDate, endDate])

  const periodTooLong = Boolean(startDate && endDate && startDate <= endDate && periodDates.length > MAX_PERIOD_DAYS)
  const periodInvalid = Boolean(startDate && endDate && startDate > endDate)

  const cellKey = (rowId: string, dateKey: string) => `${rowId}__${dateKey}`

  const setCellValue = (rowId: string, dateKey: string, value: string) => {
    setGridValues((current) => ({ ...current, [cellKey(rowId, dateKey)]: value }))
  }

  const filledCells = useMemo(
    () =>
      Object.entries(gridValues)
        .map(([key, value]) => {
          const trimmed = value.trim()
          if (!trimmed) return null
          const parsed = Number(trimmed.replace(/\s/g, '').replace(',', '.'))
          if (!Number.isFinite(parsed)) return null
          const separatorIndex = key.indexOf('__')
          return { rowId: key.slice(0, separatorIndex), dateKey: key.slice(separatorIndex + 2), montant: parsed }
        })
        .filter((entry): entry is { rowId: string; dateKey: string; montant: number } => entry !== null),
    [gridValues],
  )

  const canSubmitGrid = filledCells.length > 0 && !periodInvalid && !periodTooLong && !isGridSubmitting

  const handleGridSubmit = async () => {
    if (!canSubmitGrid) return
    setIsGridSubmitting(true)
    setGridMessage(null)

    const inputs: NewSubmissionInput[] = filledCells.map((cell) => ({
      agenceUnite: SUBMITTER_UNIT,
      rowId: cell.rowId,
      columnKey: cell.dateKey,
      montantPropose: cell.montant,
      commentaire: gridComment.trim() || undefined,
    }))

    const results = await submitBatch(inputs)
    const okCount = results.filter((r) => r.ok).length
    setIsGridSubmitting(false)

    if (okCount === inputs.length) {
      setGridMessage(`${okCount} valeur(s) soumise(s) pour validation.`)
      setGridValues({})
      setGridComment('')
      toastSuccess(`${okCount} valeur(s) soumise(s) pour validation.`, { title: 'Saisie agences' })
    } else {
      setGridMessage(`${okCount} valeur(s) sur ${inputs.length} soumise(s). Certaines lignes ont échoué.`)
      toastError(`${okCount} valeur(s) sur ${inputs.length} soumise(s) — certaines lignes ont échoué.`, { title: 'Saisie agences' })
    }
  }

  const clearGrid = () => {
    setGridValues({})
    setGridComment('')
    setGridMessage(null)
  }

  // --- Excel import ---
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [importRows, setImportRows] = useState<ImportRow[]>([])
  const [importFileName, setImportFileName] = useState<string | null>(null)
  const [importError, setImportError] = useState<string | null>(null)
  const [importComment, setImportComment] = useState('')
  const [isImportSubmitting, setIsImportSubmitting] = useState(false)
  const [importResultMessage, setImportResultMessage] = useState<string | null>(null)

  const validImportRows = importRows.filter((r) => r.errors.length === 0)

  const handleFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return

    setImportError(null)
    setImportResultMessage(null)
    setImportFileName(file.name)

    try {
      const rawRows = await readWorkbookRows(file)
      if (rawRows.length === 0) {
        setImportError('Aucune ligne trouvée dans le fichier.')
        setImportRows([])
        return
      }
      setImportRows(validateRows(rawRows))
    } catch (err) {
      console.error('Failed to parse Excel file', err)
      const message = "Impossible de lire ce fichier. Vérifiez qu'il s'agit bien d'un fichier Excel (.xlsx)."
      setImportError(message)
      setImportRows([])
      toastError(message, { title: 'Import' })
    }
  }

  const clearImport = () => {
    setImportRows([])
    setImportFileName(null)
    setImportError(null)
    setImportComment('')
    setImportResultMessage(null)
  }

  // Falls back to a default 7-day period starting today when the grid's
  // own period selection is empty/invalid, so the template button always
  // produces something usable rather than being silently disabled.
  const handleExportTemplate = () => {
    const dates = periodDates.length > 0 ? periodDates : datesBetween(todayIso(), addDaysIso(todayIso(), 6))
    exportImportTemplateToXlsx(rowOptions, dates, `Modele_import_saisie_agences_${dates[0]}_au_${dates[dates.length - 1]}.xlsx`)
    toastSuccess('Le modèle a été téléchargé.', { title: 'Export' })
  }

  const handleImportSubmit = async () => {
    if (validImportRows.length === 0) return
    setIsImportSubmitting(true)
    setImportResultMessage(null)

    const inputs: NewSubmissionInput[] = validImportRows.map((r) => ({
      agenceUnite: SUBMITTER_UNIT,
      rowId: r.rowId as string,
      columnKey: r.dateMouvement as string,
      montantPropose: r.montant as number,
      commentaire: (r.commentaire || importComment).trim() || undefined,
    }))

    const results = await submitBatch(inputs)
    const okCount = results.filter((r) => r.ok).length
    setIsImportSubmitting(false)

    if (okCount === inputs.length) {
      setImportResultMessage(`${okCount} ligne(s) soumise(s) pour validation.`)
      toastSuccess(`${okCount} ligne(s) soumise(s) pour validation.`, { title: 'Import' })
      clearImport()
    } else {
      setImportResultMessage(`${okCount} ligne(s) sur ${inputs.length} soumise(s). Voir le détail ci-dessus.`)
      toastError(`${okCount} ligne(s) sur ${inputs.length} soumise(s) — certaines lignes ont échoué.`, { title: 'Import partiel' })
    }
  }

  const handleDownloadImportErrorReport = () => {
    const errors = importRows.flatMap((r) => r.fieldErrors)
    downloadImportErrorReport(errors, `Erreurs_import_saisie_agences_${importFileName ?? 'fichier'}.xlsx`)
  }

  // "My submissions" is scoped to the current agent (SaisiePar), not an
  // agency, since submitters are internal DFT agents.
  const mySubmissions = useMemo(
    () => submissions.filter((s) => s.saisiePar === currentUser),
    [submissions, currentUser],
  )

  // --- Filters on "Mes soumissions" (applied before batching) ---
  const [mySearch, setMySearch] = useState('')
  const [myStatutFilter, setMyStatutFilter] = useState<'all' | SubmissionStatus>('all')
  const [myPeriodStart, setMyPeriodStart] = useState('')
  const [myPeriodEnd, setMyPeriodEnd] = useState('')

  const myFilteredSubmissions = useMemo(() => {
    const term = mySearch.trim().toLowerCase()
    return mySubmissions
      .filter((s) => !term || s.rowLabel.toLowerCase().includes(term))
      .filter((s) => myStatutFilter === 'all' || s.statut === myStatutFilter)
      .filter((s) => {
        if (!myPeriodStart && !myPeriodEnd) return true
        const day = s.dateSaisie.slice(0, 10)
        if (myPeriodStart && day < myPeriodStart) return false
        if (myPeriodEnd && day > myPeriodEnd) return false
        return true
      })
  }, [mySubmissions, mySearch, myStatutFilter, myPeriodStart, myPeriodEnd])
  const hasActiveMyFilters = !!mySearch || myStatutFilter !== 'all' || !!myPeriodStart || !!myPeriodEnd
  const resetMyFilters = () => {
    setMySearch('')
    setMyStatutFilter('all')
    setMyPeriodStart('')
    setMyPeriodEnd('')
  }

  const myBatches = useMemo(() => groupIntoBatches(myFilteredSubmissions), [myFilteredSubmissions])
  const {
    pageItems: pagedMyBatches,
    page: myBatchPage,
    pageCount: myBatchPageCount,
    pageSize: myBatchPageSize,
    setPage: setMyBatchPage,
    setPageSize: setMyBatchPageSize,
    totalCount: myBatchTotalCount,
    rangeStart: myBatchRangeStart,
    rangeEnd: myBatchRangeEnd,
  } = usePagination(myBatches, SHOW_ALL, 'saisie-agences')

  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      <PageHeader title="Saisie agences" badge="Agence" />

      <div className="flex flex-1 flex-col gap-3 overflow-auto bg-neutral-50/55 p-4">
        {/* Period + grid entry */}
        <div className="flex flex-col overflow-hidden rounded border border-neutral-200 bg-white">
          <div className="flex flex-wrap items-end justify-between gap-3 border-b border-neutral-200 px-4 py-2">
            <div>
              <h2 className="text-[12px] font-bold uppercase tracking-wide text-neutral-900">Nouvelle proposition</h2>
              <p className="mt-1 text-[10.5px] text-neutral-500">
                Choisissez une période, remplissez les montants dans la grille, ajoutez un commentaire et soumettez
                l'ensemble en une seule fois.
              </p>
            </div>
            <div className="flex items-end gap-2">
              <label className="flex flex-col gap-1 text-[10.5px] font-medium text-neutral-600">
                Date début
                <input
                  type="date"
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  className="rounded border border-neutral-300 px-2 py-1.5 text-[11px] text-neutral-800 outline-none focus:border-brand-red"
                />
              </label>
              <label className="flex flex-col gap-1 text-[10.5px] font-medium text-neutral-600">
                Date fin
                <input
                  type="date"
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                  className="rounded border border-neutral-300 px-2 py-1.5 text-[11px] text-neutral-800 outline-none focus:border-brand-red"
                />
              </label>
            </div>
          </div>

          {periodInvalid && (
            <div className="border-b border-red-200 bg-red-50 px-4 py-2 text-[10.5px] text-red-700">
              La date de fin doit être postérieure ou égale à la date de début.
            </div>
          )}
          {periodTooLong && (
            <div className="border-b border-red-200 bg-red-50 px-4 py-2 text-[10.5px] text-red-700">
              La période sélectionnée dépasse {MAX_PERIOD_DAYS} jours. Réduisez la période.
            </div>
          )}

          {!periodInvalid && !periodTooLong && periodDates.length > 0 && (
            <>
              <div className="max-h-[360px] overflow-auto">
                <table className="w-full border-collapse text-left text-[10.5px]">
                  <thead className="sticky top-0 z-20 bg-neutral-50 text-[9.5px] uppercase tracking-wide text-neutral-500">
                    <tr>
                      <th className="sticky left-0 z-20 min-w-[220px] bg-neutral-50 px-3 py-2 font-semibold">
                        Rubrique
                      </th>
                      {periodDates.map((dateKey) => (
                        <th key={dateKey} className="min-w-[84px] px-2 py-2 text-right font-semibold">
                          {formatShortDate(dateKey)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {groupedRowOptions.map(([groupLabel, options]) => (
                      <Fragment key={groupLabel}>
                        <tr className="border-t border-neutral-200 bg-neutral-50/70">
                          <td
                            colSpan={periodDates.length + 1}
                            className="sticky left-0 px-3 py-1 text-[9.5px] font-bold uppercase tracking-wide text-neutral-500"
                          >
                            {groupLabel}
                          </td>
                        </tr>
                        {options.map((option) => (
                          <tr key={option.id} className="border-t border-neutral-100">
                            <td className="sticky left-0 z-10 min-w-[220px] bg-white px-3 py-1.5 text-neutral-800">
                              {option.label}
                            </td>
                            {periodDates.map((dateKey) => (
                              <td key={dateKey} className="px-1 py-1">
                                <input
                                  type="text"
                                  inputMode="decimal"
                                  value={gridValues[cellKey(option.id, dateKey)] ?? ''}
                                  onChange={(e) => setCellValue(option.id, dateKey, e.target.value)}
                                  placeholder="—"
                                  className="w-full rounded border border-neutral-200 px-1.5 py-1 text-right text-[10.5px] tabular-nums text-neutral-800 outline-none focus:border-brand-red"
                                />
                              </td>
                            ))}
                          </tr>
                        ))}
                      </Fragment>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="flex flex-wrap items-end justify-between gap-3 border-t border-neutral-200 px-4 py-2">
                <label className="flex flex-1 min-w-[260px] flex-col gap-1 text-[10.5px] font-medium text-neutral-600">
                  Commentaire (visible par la trésorerie centrale)
                  <textarea
                    value={gridComment}
                    onChange={(e) => setGridComment(e.target.value)}
                    rows={2}
                    placeholder="Contexte sur cette période, opérations exceptionnelles, etc."
                    className="resize-none rounded border border-neutral-300 px-2 py-1.5 text-[11px] text-neutral-800 outline-none focus:border-brand-red"
                  />
                </label>
                <div className="flex flex-col items-end gap-1.5">
                  <span className="text-[10.5px] text-neutral-500">{filledCells.length} valeur(s) saisie(s)</span>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={clearGrid}
                      className="rounded border border-neutral-300 px-3 py-1.5 text-[11px] font-medium text-neutral-600 hover:bg-neutral-50"
                    >
                      Effacer
                    </button>
                    <button
                      type="button"
                      disabled={!canSubmitGrid}
                      onClick={handleGridSubmit}
                      className="flex items-center gap-1.5 rounded bg-brand-red px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-brand-red-dark disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <SendIcon className="h-3 w-3" />
                      {isGridSubmitting ? 'Envoi en cours…' : 'Soumettre pour validation'}
                    </button>
                  </div>
                </div>
              </div>
            </>
          )}

          {error && <div className="border-t border-red-200 bg-red-50 px-4 py-2 text-[10.5px] text-red-700">{error}</div>}
          {gridMessage && (
            <div className="border-t border-emerald-200 bg-emerald-50 px-4 py-2 text-[10.5px] text-emerald-700">
              {gridMessage}
            </div>
          )}
          <p className="border-t border-neutral-100 px-4 py-2 text-[9.5px] text-neutral-400">
            Saisi en tant que {currentUser}
          </p>
        </div>

        {/* Excel import */}
        <div className="flex flex-col overflow-hidden rounded border border-neutral-200 bg-white">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-neutral-200 px-4 py-2">
            <div>
              <h2 className="text-[12px] font-bold uppercase tracking-wide text-neutral-900">Import Excel</h2>
              <p className="mt-1 text-[10.5px] text-neutral-500">
                Colonnes attendues : Rubrique, Date, Montant, Commentaire (optionnel).
              </p>
            </div>
            <input ref={fileInputRef} type="file" accept=".xlsx,.xls" onChange={handleFileSelected} className="hidden" />
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleExportTemplate}
                className="flex items-center gap-1.5 rounded bg-brand-red px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-brand-red-dark"
              >
                <DownloadIcon className="h-3 w-3" />
                Exporter le modèle
              </button>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="flex items-center gap-1.5 rounded border border-neutral-300 bg-white px-3 py-1.5 text-[11px] font-semibold text-neutral-700 hover:bg-neutral-50"
              >
                <UploadIcon className="h-3 w-3" />
                {importFileName ? 'Choisir un autre fichier' : 'Choisir un fichier Excel'}
              </button>
            </div>
          </div>
          {importError && <div className="border-b border-red-200 bg-red-50 px-4 py-2 text-[10.5px] text-red-700">{importError}</div>}

          {importRows.length > 0 && (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-neutral-200 bg-neutral-50 px-4 py-2 text-[10.5px]">
                <span className="text-neutral-600">
                  {validImportRows.length} ligne(s) valide(s)
                  {importRows.length - validImportRows.length > 0
                    ? ` · ${importRows.length - validImportRows.length} ligne(s) en erreur`
                    : ''}{' '}
                  sur {importRows.length}
                </span>
                {validImportRows.length < importRows.length && (
                  <button
                    type="button"
                    onClick={handleDownloadImportErrorReport}
                    className="flex items-center gap-1.5 rounded bg-brand-red px-2.5 py-1 text-[10.5px] font-semibold text-white hover:bg-brand-red-dark"
                  >
                    <DownloadIcon className="h-3 w-3" />
                    Télécharger le rapport d'erreurs
                  </button>
                )}
              </div>
              <div className="max-h-[240px] overflow-auto">
                <table className="w-full text-left text-[10.5px]">
                  <thead className="sticky top-0 z-20 bg-neutral-50 text-[9.5px] uppercase tracking-wide text-neutral-500">
                    <tr>
                      <th className="px-3 py-2 font-semibold">Rubrique</th>
                      <th className="px-3 py-2 font-semibold">Date</th>
                      <th className="px-3 py-2 text-right font-semibold">Montant</th>
                      <th className="px-3 py-2 font-semibold">Commentaire</th>
                      <th className="px-3 py-2 font-semibold">Statut</th>
                    </tr>
                  </thead>
                  <tbody>
                    {importRows.map((row, i) => (
                      <tr key={i} className={`border-t border-neutral-100 ${row.errors.length > 0 ? 'bg-red-50/60' : ''}`}>
                        <td className="px-3 py-2 text-neutral-800">{row.rowLabelInput || '—'}</td>
                        <td className="px-3 py-2 text-neutral-600">{row.dateMouvement ?? '—'}</td>
                        <td className="px-3 py-2 text-right tabular-nums text-neutral-800">
                          {row.montant !== null ? formatAmount(row.montant) : '—'}
                        </td>
                        <td className="px-3 py-2 text-neutral-500">{row.commentaire || '—'}</td>
                        <td className="px-3 py-2">
                          {row.errors.length === 0 ? (
                            <span className="rounded-[3px] border border-emerald-200 bg-emerald-50 px-1.5 py-[1px] text-[9.5px] font-semibold uppercase tracking-wide text-emerald-700">
                              OK
                            </span>
                          ) : (
                            <span
                              className="rounded-[3px] border border-red-200 bg-red-50 px-1.5 py-[1px] text-[9.5px] font-semibold uppercase tracking-wide text-red-700"
                              title={row.errors.join(' · ')}
                            >
                              {row.errors[0]}
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="flex flex-wrap items-end justify-between gap-3 border-t border-neutral-200 px-4 py-2">
                <label className="flex flex-1 min-w-[260px] flex-col gap-1 text-[10.5px] font-medium text-neutral-600">
                  Commentaire par défaut (utilisé si la colonne Commentaire est vide)
                  <input
                    type="text"
                    value={importComment}
                    onChange={(e) => setImportComment(e.target.value)}
                    className="rounded border border-neutral-300 px-2 py-1.5 text-[11px] text-neutral-800 outline-none focus:border-brand-red"
                  />
                </label>
                <div className="flex items-center gap-2">
                  {importResultMessage && (
                    <span className="text-[10.5px] font-medium text-emerald-600">{importResultMessage}</span>
                  )}
                  <button
                    type="button"
                    onClick={clearImport}
                    className="rounded border border-neutral-300 px-2.5 py-1.5 text-[10.5px] font-medium text-neutral-600 hover:bg-neutral-50"
                  >
                    Annuler
                  </button>
                  <button
                    type="button"
                    disabled={validImportRows.length === 0 || isImportSubmitting}
                    onClick={handleImportSubmit}
                    className="flex items-center gap-1.5 rounded bg-brand-red px-3 py-1.5 text-[10.5px] font-semibold text-white hover:bg-brand-red-dark disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <SendIcon className="h-3 w-3" />
                    {isImportSubmitting ? 'Envoi en cours…' : `Soumettre ${validImportRows.length} ligne(s)`}
                  </button>
                </div>
              </div>
            </>
          )}
        </div>

        {/* Submission history, grouped by batch so the shared comment shows once */}
        <div className="flex flex-1 flex-col overflow-hidden rounded border border-neutral-200 bg-white">
          <div className="flex items-center justify-between border-b border-neutral-200 px-4 py-2">
            <h2 className="text-[12px] font-bold uppercase tracking-wide text-neutral-900">Mes soumissions</h2>
            <div className="flex items-center gap-3">
              <span className="text-[10.5px] text-neutral-400">{myBatches.length} soumission(s) · {myFilteredSubmissions.length} ligne(s)</span>
              <button
                type="button"
                onClick={() => setHistoryOpen(true)}
                className="flex items-center gap-1 rounded border border-neutral-300 px-2 py-1 text-[10.5px] font-medium text-neutral-600 hover:bg-neutral-50"
              >
                <ClockIcon className="h-3 w-3" />
                Historique détaillé
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-end gap-2 border-b border-neutral-200 bg-neutral-50/60 px-4 py-2.5">
            <label className="flex min-w-[160px] flex-1 flex-col gap-1 text-[10px] font-medium text-neutral-600">
              Rechercher
              <input
                type="text"
                value={mySearch}
                onChange={(e) => setMySearch(e.target.value)}
                placeholder="Rubrique…"
                className="rounded border border-neutral-300 px-2 py-1 text-[10.5px] outline-none focus:border-brand-red"
              />
            </label>
            <label className="flex flex-col gap-1 text-[10px] font-medium text-neutral-600">
              Statut
              <select
                value={myStatutFilter}
                onChange={(e) => setMyStatutFilter(e.target.value as typeof myStatutFilter)}
                className="rounded border border-neutral-300 bg-white px-2 py-1 text-[10.5px] outline-none focus:border-brand-red"
              >
                <option value="all">Tous</option>
                <option value="En Attente">En attente</option>
                <option value="Valide">Validé</option>
                <option value="Rejete">Rejeté</option>
              </select>
            </label>
            <label className="flex flex-col gap-1 text-[10px] font-medium text-neutral-600">
              Saisi le
              <input
                type="date"
                value={myPeriodStart}
                onChange={(e) => setMyPeriodStart(e.target.value)}
                className="rounded border border-neutral-300 px-2 py-1 text-[10.5px] outline-none focus:border-brand-red"
              />
            </label>
            <label className="flex flex-col gap-1 text-[10px] font-medium text-neutral-600">
              au
              <input
                type="date"
                value={myPeriodEnd}
                onChange={(e) => setMyPeriodEnd(e.target.value)}
                className="rounded border border-neutral-300 px-2 py-1 text-[10.5px] outline-none focus:border-brand-red"
              />
            </label>
            {hasActiveMyFilters && (
              <button
                type="button"
                onClick={resetMyFilters}
                className="text-[10px] font-medium text-neutral-400 hover:text-brand-red"
              >
                Réinitialiser
              </button>
            )}
          </div>

          <div className="flex-1 overflow-auto">
            {isLoading ? (
              <div className="p-4 text-[11px] text-neutral-400">Chargement…</div>
            ) : myBatches.length === 0 ? (
              <div className="p-4 text-[11px] text-neutral-400">
                {mySubmissions.length === 0 ? 'Aucune soumission pour le moment.' : 'Aucune soumission ne correspond à ces filtres.'}
              </div>
            ) : (
              <div className="divide-y divide-neutral-100">
                {pagedMyBatches.map((batch) => (
                  <div key={batch.key} className="p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="text-[10.5px] font-semibold text-neutral-800">{batch.saisiePar}</span>
                        <span className="text-[9.5px] text-neutral-400">
                          {new Date(batch.dateSaisie).toLocaleString('fr-FR')}
                        </span>
                      </div>
                      <span className="text-[9.5px] text-neutral-400">{batch.items.length} valeur(s)</span>
                    </div>
                    {batch.commentaire && (
                      <p className="mt-1 rounded border border-neutral-100 bg-neutral-50 px-2 py-1 text-[10.5px] text-neutral-600">
                        {batch.commentaire}
                      </p>
                    )}
                    <table className="mt-2 w-full text-left text-[10.5px]">
                      <tbody>
                        {batch.items.map((item) => (
                          <tr key={item.id} className="border-t border-neutral-50">
                            <td className="py-1 pr-2 text-neutral-800">{item.rowLabel}</td>
                            <td className="py-1 pr-2 text-neutral-500">{item.columnLabel}</td>
                            <td className="py-1 pr-2 text-right tabular-nums text-neutral-800">
                              {formatAmount(item.montantPropose)}
                            </td>
                            <td className="py-1 text-right">
                              <StatutBadge statut={item.statut} />
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ))}
              </div>
            )}
          </div>
          <Pagination
            page={myBatchPage}
            pageCount={myBatchPageCount}
            pageSize={myBatchPageSize}
            totalCount={myBatchTotalCount}
            rangeStart={myBatchRangeStart}
            rangeEnd={myBatchRangeEnd}
            onPageChange={setMyBatchPage}
            onPageSizeChange={setMyBatchPageSize}
            itemLabel="soumissions"
          />
        </div>
      </div>

      <AgencySubmissionHistoryPanel
        open={historyOpen}
        submissions={mySubmissions}
        onClose={() => setHistoryOpen(false)}
      />
    </div>
  )
}
