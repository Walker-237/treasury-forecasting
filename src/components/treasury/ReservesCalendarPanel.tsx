import { useEffect, useMemo, useRef, useState } from 'react'
import { Modal } from '../Modal'
import { ConfirmModal } from '../ConfirmModal'
import { ImportPanel, type ImportPreviewRow } from './ImportPanel'
import { RowActionsMenu } from './RowActionsMenu'
import { BulkDeleteBar } from './BulkDeleteBar'
import { useRowSelection } from '../../lib/useRowSelection'
import { runWithConcurrency } from '../../lib/runWithConcurrency'
import { PenIcon, PlusIcon, UploadIcon, XIcon, DownloadIcon } from '../icons'
import {
  addReserveYear,
  nombreDeJours,
  removeReservePeriod,
  removeReserveYear,
  updateReserveYear,
  upsertReservePeriod,
  refreshReserves,
  useReservePeriods,
  useReserveYears,
  type ReservePeriod,
} from '../../lib/reservesCalendar'
import {
  RESERVES_CALENDAR_COLUMNS,
  downloadBlankReservesCalendarTemplate,
  exportReservesCalendarToXlsx,
  parseReservesCalendarFromFile,
  type ReservePeriodImportRow,
} from '../../lib/reservesCalendarTemplateIO'
import { downloadImportErrorReport } from './importExport'
import { toastError, toastInfo, toastSuccess } from '../../lib/toast'
import { FilterableColumnHeader } from './FilterableColumnHeader'
import { useColumnFilters } from '../../lib/useColumnFilters'
import { usePagination } from '../../lib/usePagination'
import { Pagination } from './Pagination'

interface DraftPeriod {
  id?: string
  /** Fixée à l'ouverture du formulaire (année active, ou l'année d'origine en édition) — jamais un champ affiché : une session appartient à l'année dans laquelle elle a été ajoutée. */
  annee: number
  numero: string
  datesArretesComptables: string
  debut: string
  fin: string
  montant: string
}

function emptyDraft(annee: number): DraftPeriod {
  return { annee, numero: '', datesArretesComptables: '', debut: '', fin: '', montant: '' }
}

function formatAmount(value: number): string {
  return new Intl.NumberFormat('fr-FR').format(Math.round(value))
}

function frDate(iso: string): string {
  return iso ? iso.split('-').reverse().join('/') : ''
}

/** Wraps a parsed import row in the preview-table shape ImportPanel expects. */
function toImportRow(r: ReservePeriodImportRow): ReservePeriodImportRow {
  return r
}

/**
 * « Calendrier de constitution des réserves obligatoires » — un tableau des
 * périodes de constitution BEAC (dates d'arrêtés comptables, fenêtre
 * début/fin, et le montant de réserve associé), saisi à la main période par
 * période ou importé d'un coup depuis un fichier Excel. « Nombre de jours »
 * n'est jamais saisi : toujours recalculé depuis début/fin (voir
 * reservesCalendar.ts's nombreDeJours), pour ne jamais pouvoir diverger
 * d'elles — contrairement au calendrier imprimé, où c'est une colonne figée.
 */
export function ReservesCalendarPanel() {
  const years = useReserveYears()
  const sortedYears = useMemo(() => [...years].sort((a, b) => a.annee - b.annee), [years])

  // The user explicitly picks a year, or (no explicit pick yet) the most
  // recently added one is active by default — never "no year" once at least
  // one exists, since every session has to belong to one.
  const [pickedYear, setPickedYear] = useState<number | null>(null)
  const activeYear = pickedYear ?? sortedYears[sortedYears.length - 1]?.annee ?? null

  const [addingYear, setAddingYear] = useState(false)
  const [newYearInput, setNewYearInput] = useState(() => String(new Date().getFullYear()))

  const activeYearRecord = sortedYears.find((y) => y.annee === activeYear) ?? null
  const [renamingYear, setRenamingYear] = useState(false)
  const [renameYearInput, setRenameYearInput] = useState('')
  const [deleteYearConfirmOpen, setDeleteYearConfirmOpen] = useState(false)

  const periods = useReservePeriods()
  const sorted = useMemo(
    () => periods.filter((p) => p.annee === activeYear).sort((a, b) => (a.debut < b.debut ? -1 : 1)),
    [periods, activeYear],
  )

  const columnAccessors = useMemo(
    () => ({
      periode: (p: ReservePeriod) => `Période ${p.numero}`,
      datesArretes: (p: ReservePeriod) => p.datesArretesComptables || '—',
      debut: (p: ReservePeriod) => frDate(p.debut),
      au: () => 'au',
      fin: (p: ReservePeriod) => frDate(p.fin),
      nombreDeJours: (p: ReservePeriod) => String(nombreDeJours(p)),
      montant: (p: ReservePeriod) => formatAmount(p.montant),
    }),
    [],
  )
  const { filteredRows, distinctValues, filters, toggleValue, clearColumn } = useColumnFilters(
    sorted,
    columnAccessors,
  )

  const totalMontant = useMemo(() => filteredRows.reduce((sum, p) => sum + p.montant, 0), [filteredRows])
  // Le total reste celui de TOUTES les périodes filtrées ; la pagination ne découpe que l'affichage.
  const periodesPagination = usePagination(filteredRows, 25, 'reserves-obligatoires')

  const [draft, setDraft] = useState<DraftPeriod>(emptyDraft(activeYear ?? new Date().getFullYear()))
  const [formOpen, setFormOpen] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)
  const [deleteTargetId, setDeleteTargetId] = useState<string | null>(null)
  const rowSelection = useRowSelection()
  const [bulkDeleteOpen, setBulkDeleteOpen] = useState(false)
  const [isBulkDeleting, setIsBulkDeleting] = useState(false)
  // The table only shows one year's periods at a time — clear stale
  // selection when switching years so the bulk bar never claims rows
  // selected that aren't even visible anymore.
  useEffect(() => {
    rowSelection.clear()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeYear])
  const deleteTarget = deleteTargetId ? periods.find((p) => p.id === deleteTargetId) : undefined

  const handleAddYear = async () => {
    const annee = Number(newYearInput)
    if (!Number.isFinite(annee) || annee < 2000 || annee > 2100) {
      toastError('Année invalide.', { title: 'Calendrier réserves obligatoires' })
      return
    }
    try {
      await addReserveYear(annee)
      setPickedYear(annee)
      setAddingYear(false)
      toastSuccess(`Année ${annee} créée.`, { title: 'Calendrier réserves obligatoires' })
    } catch (err) {
      toastError(err instanceof Error ? err.message : 'La création a échoué.', { title: 'Calendrier réserves obligatoires' })
    }
  }

  const startRenameYear = () => {
    if (!activeYearRecord) return
    setRenameYearInput(String(activeYearRecord.annee))
    setRenamingYear(true)
  }

  const handleRenameYear = async () => {
    if (!activeYearRecord) return
    const annee = Number(renameYearInput)
    if (!Number.isFinite(annee) || annee < 2000 || annee > 2100) {
      toastError('Année invalide.', { title: 'Calendrier réserves obligatoires' })
      return
    }
    if (sortedYears.some((y) => y.id !== activeYearRecord.id && y.annee === annee)) {
      toastError(`L'année ${annee} existe déjà.`, { title: 'Calendrier réserves obligatoires' })
      return
    }
    try {
      await updateReserveYear(activeYearRecord.id, annee)
      setPickedYear(annee)
      setRenamingYear(false)
      toastSuccess(`Année renommée en ${annee}.`, { title: 'Calendrier réserves obligatoires' })
    } catch (err) {
      toastError(err instanceof Error ? err.message : 'Le renommage a échoué.', { title: 'Calendrier réserves obligatoires' })
    }
  }

  const handleDeleteYear = async () => {
    if (!activeYearRecord) return
    await removeReserveYear(activeYearRecord.id)
    setPickedYear(null)
    setDeleteYearConfirmOpen(false)
    toastSuccess(`Année ${activeYearRecord.annee} supprimée.`, { title: 'Calendrier réserves obligatoires' })
  }

  const [importOpen, setImportOpen] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [importRows, setImportRows] = useState<ReservePeriodImportRow[]>([])
  const [importFileName, setImportFileName] = useState<string | null>(null)
  const [importParseError, setImportParseError] = useState<string | null>(null)
  const [isImportSubmitting, setIsImportSubmitting] = useState(false)
  const [importResultMessage, setImportResultMessage] = useState<string | null>(null)

  const openCreateForm = () => {
    if (activeYear === null) return
    setDraft(emptyDraft(activeYear))
    setFormError(null)
    setFormOpen(true)
  }

  const openEditForm = (p: ReservePeriod) => {
    setDraft({
      id: p.id,
      annee: p.annee,
      numero: String(p.numero),
      datesArretesComptables: p.datesArretesComptables,
      debut: p.debut,
      fin: p.fin,
      montant: String(p.montant),
    })
    setFormError(null)
    setFormOpen(true)
  }

  const closeForm = () => {
    setFormOpen(false)
    setFormError(null)
  }

  const submitForm = async () => {
    const numero = Number(draft.numero)
    if (!Number.isFinite(numero) || numero <= 0) {
      setFormError('Le numéro de période doit être un nombre positif.')
      return
    }
    if (!draft.debut || !draft.fin) {
      setFormError('Début et fin de la fenêtre de constitution sont requis.')
      return
    }
    if (draft.fin < draft.debut) {
      setFormError('La date de fin doit être postérieure ou égale à la date de début.')
      return
    }
    const montant = Number(draft.montant.replace(',', '.'))
    if (!Number.isFinite(montant) || montant <= 0) {
      setFormError('Montant invalide.')
      return
    }

    try {
      await upsertReservePeriod({
        id: draft.id,
        annee: draft.annee,
        numero,
        datesArretesComptables: draft.datesArretesComptables.trim(),
        debut: draft.debut,
        fin: draft.fin,
        montant,
      })
      toastSuccess(draft.id ? 'La période a été mise à jour.' : 'La période a été créée.', { title: 'Calendrier réserves obligatoires' })
      closeForm()
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "L'enregistrement a échoué.")
    }
  }

  const handleExport = () => {
    if (activeYear === null) return
    exportReservesCalendarToXlsx(sorted, `Calendrier_Reserves_Obligatoires_${activeYear}.xlsx`)
    toastSuccess('Le calendrier a été exporté.', { title: 'Export' })
  }

  const handleDownloadTemplate = () => {
    downloadBlankReservesCalendarTemplate()
    toastSuccess('Le modèle a été téléchargé.', { title: 'Export' })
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
      const { rows, error } = await parseReservesCalendarFromFile(file)
      if (error) {
        setImportParseError(error)
        setImportRows([])
        return
      }
      if (rows.length === 0) {
        setImportParseError('Aucune période trouvée dans le fichier.')
        setImportRows([])
        return
      }
      setImportRows(rows.map(toImportRow))
    } catch (err) {
      console.error('Failed to parse reserves calendar file', err)
      const message = "Impossible de lire ce fichier. Vérifiez qu'il s'agit bien d'un fichier Excel (.xlsx)."
      setImportParseError(message)
      setImportRows([])
      toastError(message, { title: 'Import' })
    }
  }

  const handleDownloadErrorReport = () => {
    const errors = importRows.flatMap((r) => r.fieldErrors)
    downloadImportErrorReport(errors, `Erreurs_import_calendrier_reserves_${importFileName ?? 'fichier'}.xlsx`)
    toastInfo("Le rapport d'erreurs a été téléchargé.", { title: 'Import' })
  }

  const handleImportConfirm = async () => {
    if (activeYear === null) return
    setIsImportSubmitting(true)
    const validRows = importRows.filter((r) => r.fieldErrors.length === 0)
    for (const r of validRows) {
      try {
        await upsertReservePeriod(
          {
            annee: activeYear,
            numero: r.numero as number,
            datesArretesComptables: r.datesArretesComptables,
            debut: r.debut as string,
            fin: r.fin as string,
            montant: r.montant,
          },
          { skipReload: true },
        )
      } catch (err) {
        console.error('Failed to import reserve period', r, err)
      }
    }
    await refreshReserves()
    setIsImportSubmitting(false)
    setImportResultMessage(`${validRows.length} période(s) importée(s).`)
    const remaining = importRows.filter((r) => r.fieldErrors.length > 0)
    setImportRows(remaining)
    if (remaining.length > 0) {
      toastError(`${validRows.length} période(s) importée(s), ${remaining.length} en erreur — voir le rapport.`, { title: 'Import partiel' })
    } else {
      toastSuccess(`${validRows.length} période(s) importée(s) avec succès.`, { title: 'Import' })
    }
  }

  const importPreviewRows: ImportPreviewRow[] = importRows.map((r) => ({
    cells: [
      r.numero !== null ? String(r.numero) : '',
      r.datesArretesComptables,
      r.debut ?? '',
      'au',
      r.fin ?? '',
      r.debut && r.fin ? String(nombreDeJours({ debut: r.debut, fin: r.fin })) : '',
      r.montant ? String(r.montant) : '',
    ],
    errors: r.fieldErrors.map((e) => e.message),
  }))

  return (
    <div className="flex flex-1 flex-col overflow-y-auto bg-neutral-50/55 p-4">
      <div className="flex items-center justify-between px-1 pb-3">
        <div>
          <h2 className="text-[12px] font-bold uppercase tracking-wide text-neutral-900">
            Calendrier de constitution des réserves obligatoires{activeYear !== null ? ` ${activeYear}` : ''}
          </h2>
          <p className="mt-0.5 text-[10.5px] text-neutral-500">
            Une ligne par période ("session") de constitution BEAC, à l'intérieur d'une année — saisie manuelle ou import Excel.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleExport}
            disabled={activeYear === null || sorted.length === 0}
            className="flex items-center gap-1 rounded border border-neutral-300 bg-white px-3 py-1.5 text-[11px] font-semibold text-neutral-700 hover:bg-neutral-50 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <DownloadIcon className="h-3 w-3" />
            Exporter
          </button>
          <button
            type="button"
            onClick={() => setImportOpen((v) => !v)}
            disabled={activeYear === null}
            className="flex items-center gap-1 rounded border border-neutral-300 bg-white px-3 py-1.5 text-[11px] font-semibold text-neutral-700 hover:bg-neutral-50 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <UploadIcon className="h-3 w-3" />
            Importer un fichier Excel
          </button>
          <button
            type="button"
            onClick={openCreateForm}
            disabled={activeYear === null}
            className="flex items-center gap-1 rounded bg-brand-red px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-brand-red-dark disabled:cursor-not-allowed disabled:opacity-50"
          >
            <PlusIcon className="h-3 w-3" />
            Ajouter une période
          </button>
        </div>
      </div>

      <div className="mb-3 flex flex-wrap items-center gap-2 rounded border border-neutral-200 bg-white p-2.5">
        <label className="flex flex-col gap-1 text-[10px] font-medium text-neutral-600">
          Année
          <select
            value={activeYear ?? ''}
            onChange={(e) => setPickedYear(Number(e.target.value))}
            disabled={sortedYears.length === 0 || renamingYear}
            className="rounded border border-neutral-300 bg-white px-2 py-1 text-[10.5px] outline-none focus:border-brand-red disabled:cursor-not-allowed disabled:opacity-50"
          >
            {sortedYears.length === 0 && <option value="">Aucune</option>}
            {sortedYears.map((y) => (
              <option key={y.id} value={y.annee}>
                {y.annee}
              </option>
            ))}
          </select>
        </label>

        {renamingYear ? (
          <>
            <label className="flex flex-col gap-1 text-[10px] font-medium text-neutral-600">
              Renommer en
              <input
                type="text"
                inputMode="numeric"
                autoFocus
                value={renameYearInput}
                onChange={(e) => setRenameYearInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleRenameYear()
                  if (e.key === 'Escape') setRenamingYear(false)
                }}
                className="w-24 rounded border border-neutral-300 px-2 py-1 text-[10.5px] tabular-nums outline-none focus:border-brand-red"
              />
            </label>
            <button
              type="button"
              onClick={handleRenameYear}
              className="rounded bg-brand-red px-2.5 py-1 text-[10.5px] font-semibold text-white hover:bg-brand-red-dark"
            >
              Enregistrer
            </button>
            <button
              type="button"
              onClick={() => setRenamingYear(false)}
              className="text-[10.5px] font-medium text-neutral-400 hover:text-brand-red"
            >
              Annuler
            </button>
          </>
        ) : addingYear ? (
          <>
            <label className="flex flex-col gap-1 text-[10px] font-medium text-neutral-600">
              Nouvelle année
              <input
                type="text"
                inputMode="numeric"
                autoFocus
                value={newYearInput}
                onChange={(e) => setNewYearInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleAddYear()
                  if (e.key === 'Escape') setAddingYear(false)
                }}
                className="w-24 rounded border border-neutral-300 px-2 py-1 text-[10.5px] tabular-nums outline-none focus:border-brand-red"
              />
            </label>
            <button
              type="button"
              onClick={handleAddYear}
              className="rounded bg-brand-red px-2.5 py-1 text-[10.5px] font-semibold text-white hover:bg-brand-red-dark"
            >
              Créer
            </button>
            <button
              type="button"
              onClick={() => setAddingYear(false)}
              className="text-[10.5px] font-medium text-neutral-400 hover:text-brand-red"
            >
              Annuler
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              onClick={() => {
                setNewYearInput(String((sortedYears[sortedYears.length - 1]?.annee ?? new Date().getFullYear() - 1) + 1))
                setAddingYear(true)
              }}
              className="flex items-center gap-1 rounded border border-neutral-300 bg-white px-2.5 py-1 text-[10.5px] font-semibold text-neutral-700 hover:bg-neutral-50"
            >
              <PlusIcon className="h-3 w-3" />
              Nouvelle année
            </button>
            {activeYearRecord && (
              <>
                <button
                  type="button"
                  onClick={startRenameYear}
                  title="Renommer l'année active"
                  className="flex items-center gap-1 rounded border border-neutral-300 bg-white px-2.5 py-1 text-[10.5px] font-semibold text-neutral-700 hover:bg-neutral-50"
                >
                  <PenIcon className="h-3 w-3" />
                  Renommer
                </button>
                <button
                  type="button"
                  onClick={() => setDeleteYearConfirmOpen(true)}
                  title="Supprimer l'année active"
                  className="flex items-center gap-1 rounded border border-red-200 bg-white px-2.5 py-1 text-[10.5px] font-semibold text-red-600 hover:bg-red-50"
                >
                  <XIcon className="h-3 w-3" />
                  Supprimer l'année
                </button>
              </>
            )}
          </>
        )}

        {activeYear === null && (
          <span className="text-[10.5px] text-neutral-500">Créez une année pour commencer à ajouter des sessions.</span>
        )}
      </div>

      {importOpen && (
        <div className="pb-3">
          <ImportPanel
            open={importOpen}
            onClose={closeImport}
            title="Import Excel — Calendrier réserves obligatoires"
            description="Une ligne par période : Période, Dates d'arrêtés comptables (facultatif), Début, Fin, Montant. « Nombre de jours » n'est jamais lu — toujours recalculé depuis Début/Fin."
            fileInputRef={fileInputRef}
            fileName={importFileName}
            parseError={importParseError}
            onFileSelected={handleImportFileSelected}
            onDownloadTemplate={handleDownloadTemplate}
            columns={RESERVES_CALENDAR_COLUMNS}
            rows={importPreviewRows}
            onDownloadErrorReport={handleDownloadErrorReport}
            onConfirm={handleImportConfirm}
            isSubmitting={isImportSubmitting}
            confirmLabel="Importer"
            resultMessage={importResultMessage}
          />
        </div>
      )}

      <div className="rounded border border-neutral-200 bg-white">
        <BulkDeleteBar
          count={rowSelection.selectedCount}
          onDelete={() => setBulkDeleteOpen(true)}
          onClear={rowSelection.clear}
          itemLabel="période(s)"
        />
        <div className="overflow-auto">
          <table className="w-full text-left text-[10.5px]">
            <thead className="sticky top-0 z-20 bg-neutral-50 text-[9px] uppercase tracking-wide text-neutral-500">
              <tr>
                <th className="w-6 px-2 py-1.5">
                  <input
                    type="checkbox"
                    aria-label="Tout sélectionner"
                    checked={rowSelection.isAllSelected(filteredRows.map((p) => p.id))}
                    onChange={() => rowSelection.toggleAll(filteredRows.map((p) => p.id))}
                  />
                </th>
                <FilterableColumnHeader
                  label="Période"
                  values={distinctValues.periode}
                  selected={filters.periode ?? new Set()}
                  onToggle={(v) => toggleValue('periode', v)}
                  onClear={() => clearColumn('periode')}
                />
                <FilterableColumnHeader
                  label="Dates d'arrêtés comptables"
                  values={distinctValues.datesArretes}
                  selected={filters.datesArretes ?? new Set()}
                  onToggle={(v) => toggleValue('datesArretes', v)}
                  onClear={() => clearColumn('datesArretes')}
                />
                <FilterableColumnHeader
                  label="Début"
                  values={distinctValues.debut}
                  selected={filters.debut ?? new Set()}
                  onToggle={(v) => toggleValue('debut', v)}
                  onClear={() => clearColumn('debut')}
                />
                <FilterableColumnHeader
                  label="Au"
                  values={distinctValues.au}
                  selected={filters.au ?? new Set()}
                  onToggle={(v) => toggleValue('au', v)}
                  onClear={() => clearColumn('au')}
                />
                <FilterableColumnHeader
                  label="Fin"
                  values={distinctValues.fin}
                  selected={filters.fin ?? new Set()}
                  onToggle={(v) => toggleValue('fin', v)}
                  onClear={() => clearColumn('fin')}
                />
                <FilterableColumnHeader
                  label="Nombre de jours"
                  align="right"
                  values={distinctValues.nombreDeJours}
                  selected={filters.nombreDeJours ?? new Set()}
                  onToggle={(v) => toggleValue('nombreDeJours', v)}
                  onClear={() => clearColumn('nombreDeJours')}
                  className="text-right"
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
                <th className="px-2 py-2 font-semibold">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-100">
              {filteredRows.length === 0 ? (
                <tr>
                  <td colSpan={9} className="px-3 py-4 text-[11px] text-neutral-400">
                    {sorted.length === 0 ? 'Aucune période dans le calendrier.' : 'Aucune période ne correspond à ces filtres.'}
                  </td>
                </tr>
              ) : (
                periodesPagination.pageItems.map((p) => (
                  <tr key={p.id} className="align-middle">
                    <td className="px-2 py-1.5">
                      <input
                        type="checkbox"
                        aria-label={`Sélectionner la période ${p.numero}`}
                        checked={rowSelection.isSelected(p.id)}
                        onChange={() => rowSelection.toggle(p.id)}
                      />
                    </td>
                    <td className="px-2 py-1.5 font-medium text-neutral-800">Période {p.numero}</td>
                    <td className="px-2 py-1.5 text-neutral-600">{p.datesArretesComptables || '—'}</td>
                    <td className="px-2 py-1.5 text-neutral-600">{frDate(p.debut)}</td>
                    <td className="px-2 py-1.5 text-center text-neutral-400">au</td>
                    <td className="px-2 py-1.5 text-neutral-600">{frDate(p.fin)}</td>
                    <td className="px-2 py-1.5 text-right tabular-nums text-neutral-800">{nombreDeJours(p)}</td>
                    <td className="px-2 py-1.5 text-right tabular-nums text-neutral-800">{formatAmount(p.montant)}</td>
                    <td className="px-2 py-1.5">
                      <RowActionsMenu
                        title={`Période ${p.numero}`}
                        actions={[
                          { key: 'edit', label: 'Modifier', icon: PenIcon, onClick: () => openEditForm(p) },
                          { key: 'delete', label: 'Supprimer', icon: XIcon, tone: 'danger', onClick: () => setDeleteTargetId(p.id) },
                        ]}
                      />
                    </td>
                  </tr>
                ))
              )}
            </tbody>
            {filteredRows.length > 0 && (
              <tfoot className="sticky bottom-0 z-10 bg-neutral-100 text-[10.5px] font-semibold text-neutral-900">
                <tr>
                  <td className="px-2 py-2" colSpan={7}>
                    Total des montants
                  </td>
                  <td className="px-2 py-2 text-right tabular-nums">{formatAmount(totalMontant)}</td>
                  <td className="px-2 py-2" />
                </tr>
              </tfoot>
            )}
          </table>
        </div>
        <Pagination
          page={periodesPagination.page}
          pageCount={periodesPagination.pageCount}
          pageSize={periodesPagination.pageSize}
          totalCount={periodesPagination.totalCount}
          rangeStart={periodesPagination.rangeStart}
          rangeEnd={periodesPagination.rangeEnd}
          onPageChange={periodesPagination.setPage}
          onPageSizeChange={periodesPagination.setPageSize}
          itemLabel="période(s)"
        />
      </div>

      <Modal open={formOpen} onClose={closeForm} title={draft.id ? 'Modifier la période' : 'Nouvelle période'} widthClassName="w-[480px]">
        <div className="flex flex-col gap-3">
          <label className="flex flex-col gap-1 text-[10.5px] text-neutral-600">
            Période (numéro)
            <input
              type="text"
              inputMode="numeric"
              value={draft.numero}
              onChange={(e) => setDraft((d) => ({ ...d, numero: e.target.value }))}
              autoFocus
              className="w-24 rounded border border-neutral-300 px-2 py-1.5 text-[11px] tabular-nums outline-none focus:border-brand-red"
            />
          </label>

          <label className="flex flex-col gap-1 text-[10.5px] text-neutral-600">
            Dates d'arrêtés comptables
            <input
              type="text"
              value={draft.datesArretesComptables}
              onChange={(e) => setDraft((d) => ({ ...d, datesArretesComptables: e.target.value }))}
              placeholder="ex. 10, 20, et 31 décembre 2025"
              className="rounded border border-neutral-300 px-2 py-1.5 text-[11px] outline-none focus:border-brand-red"
            />
          </label>

          <div className="grid grid-cols-2 gap-3">
            <label className="flex flex-col gap-1 text-[10.5px] text-neutral-600">
              Début
              <input
                type="date"
                value={draft.debut}
                onChange={(e) => setDraft((d) => ({ ...d, debut: e.target.value }))}
                className="rounded border border-neutral-300 px-2 py-1.5 text-[11px] outline-none focus:border-brand-red"
              />
            </label>
            <label className="flex flex-col gap-1 text-[10.5px] text-neutral-600">
              Fin
              <input
                type="date"
                value={draft.fin}
                onChange={(e) => setDraft((d) => ({ ...d, fin: e.target.value }))}
                className="rounded border border-neutral-300 px-2 py-1.5 text-[11px] outline-none focus:border-brand-red"
              />
            </label>
          </div>

          {draft.debut && draft.fin && draft.fin >= draft.debut && (
            <p className="text-[10.5px] text-neutral-500">
              Nombre de jours : <span className="font-semibold text-neutral-800">{nombreDeJours({ debut: draft.debut, fin: draft.fin })}</span>
            </p>
          )}

          <label className="flex flex-col gap-1 text-[10.5px] text-neutral-600">
            Montant
            <input
              type="text"
              inputMode="decimal"
              value={draft.montant}
              onChange={(e) => setDraft((d) => ({ ...d, montant: e.target.value }))}
              className="rounded border border-neutral-300 px-2 py-1.5 text-right text-[11px] tabular-nums outline-none focus:border-brand-red"
            />
          </label>

          {formError && <p className="text-[10.5px] text-red-600">{formError}</p>}

          <div className="mt-1 flex justify-end gap-1.5">
            <button
              type="button"
              onClick={closeForm}
              className="rounded border border-neutral-300 px-3 py-1.5 text-[11px] font-medium text-neutral-600 hover:bg-neutral-50"
            >
              Annuler
            </button>
            <button
              type="button"
              onClick={submitForm}
              className="rounded bg-brand-red px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-brand-red-dark"
            >
              {draft.id ? 'Enregistrer' : 'Créer la période'}
            </button>
          </div>
        </div>
      </Modal>

      <ConfirmModal
        open={!!deleteTargetId}
        title="Supprimer la période"
        description={deleteTarget ? `La période ${deleteTarget.numero} (${frDate(deleteTarget.debut)} au ${frDate(deleteTarget.fin)}) sera définitivement supprimée.` : ''}
        confirmLabel="Supprimer"
        tone="danger"
        onCancel={() => setDeleteTargetId(null)}
        onConfirm={async () => {
          if (deleteTargetId) await removeReservePeriod(deleteTargetId)
          setDeleteTargetId(null)
          toastSuccess('La période a été supprimée.', { title: 'Calendrier réserves obligatoires' })
        }}
      />

      <ConfirmModal
        open={bulkDeleteOpen}
        title="Supprimer les périodes sélectionnées"
        description={`${rowSelection.selectedCount} période(s) sélectionnée(s) seront définitivement supprimées.`}
        confirmLabel={isBulkDeleting ? 'Suppression…' : 'Supprimer'}
        tone="danger"
        onCancel={() => setBulkDeleteOpen(false)}
        onConfirm={async () => {
          setIsBulkDeleting(true)
          try {
            const ids = [...rowSelection.selectedIds]
            await runWithConcurrency(ids, 6, (id) => removeReservePeriod(id))
            rowSelection.clear()
            setBulkDeleteOpen(false)
            toastSuccess(`${ids.length} période(s) supprimée(s).`, { title: 'Calendrier réserves obligatoires' })
          } finally {
            setIsBulkDeleting(false)
          }
        }}
      />

      <ConfirmModal
        open={deleteYearConfirmOpen}
        title="Supprimer l'année"
        description={
          activeYearRecord
            ? sorted.length > 0
              ? `L'année ${activeYearRecord.annee} et ${sorted.length === 1 ? 'sa période seront' : `ses ${sorted.length} périodes seront`} définitivement supprimées.`
              : `L'année ${activeYearRecord.annee} (aucune période) sera définitivement supprimée.`
            : ''
        }
        confirmLabel="Supprimer"
        tone="danger"
        onCancel={() => setDeleteYearConfirmOpen(false)}
        onConfirm={handleDeleteYear}
      />
    </div>
  )
}
