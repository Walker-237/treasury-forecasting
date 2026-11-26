import { useEffect, useMemo, useRef, useState } from 'react'
import { PageHeader } from '../components/treasury/PageHeader'
import { SidePanel } from '../components/SidePanel'
import { ConfirmModal } from '../components/ConfirmModal'
import { RowActionsMenu } from '../components/treasury/RowActionsMenu'
import { BulkDeleteBar } from '../components/treasury/BulkDeleteBar'
import { PrintArea } from '../components/treasury/PrintArea'
import { usePrint } from '../components/treasury/usePrint'
import { ObligationDetailView } from '../components/treasury/ObligationDetailView'
import { ImportPanel, type ImportPreviewRow } from '../components/treasury/ImportPanel'
import { DownloadIcon, PenIcon, PlusIcon, PrinterIcon, UploadIcon, XIcon } from '../components/icons'
import { useObligations, upsertObligationRow, removeObligationRow, refreshObligations, type ObligationRow } from '../lib/obligations'
import {
  OBLIGATIONS_COLUMNS,
  parseObligationsFromFile,
  exportObligationsToXlsx,
  downloadBlankObligationsTemplate,
  type ObligationIdentity,
  type ObligationImportRow,
} from '../lib/obligationsTemplateIO'
import { downloadImportErrorReport } from '../components/treasury/importExport'
import { useRowSelection } from '../lib/useRowSelection'
import { usePagination } from '../lib/usePagination'
import { Pagination } from '../components/treasury/Pagination'
import { runWithConcurrency } from '../lib/runWithConcurrency'
import { CEMAC_COUNTRIES, emetteurLabel } from '../lib/cemacCountries'
import { formatDateFr } from '../components/treasury/format'
import { toastError, toastInfo, toastSuccess } from '../lib/toast'

function formatAmount(value: number): string {
  return new Intl.NumberFormat('fr-FR').format(Math.round(value))
}

function todayIso(): string {
  const now = new Date()
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
}

/** Émetteurs offered in the picker: the 6 CEMAC states plus BDEAC (a supranational lender, not a state — see lib/placementsMatrix.ts's same convention). */
const EMETTEUR_OPTIONS = ['BDEAC', ...CEMAC_COUNTRIES]
const CUSTOM_EMETTEUR_OPTION = '__autre__'

/** A bond is identified by its issuer and label. */
function bondKey(emetteurPays: string, libelle: string): string {
  return `${emetteurPays}\u0000${libelle}`
}

interface ObligationGroup {
  key: string
  emetteurPays: string
  libelle: string
  montant: number
  rows: ObligationRow[]
  latestEncoursRestant: number
}

interface DraftRow {
  id?: string
  emetteurPays: string
  libelle: string
  montant: string
  date: string
  encoursDebut: string
  principalAmorti: string
  interets: string
  annuite: string
  encoursRestant: string
}

function emptyDraft(emetteurPays = '', libelle = '', montant = ''): DraftRow {
  return { emetteurPays, libelle, montant, date: todayIso(), encoursDebut: '', principalAmorti: '', interets: '', annuite: '', encoursRestant: '' }
}

type FormMode = 'new-obligation' | 'edit-obligation' | 'echeance'

interface PendingObligation {
  emetteurPays: string
  libelle: string
  montant: number
}

export function ObligationsPage() {
  const obligations = useObligations()
  const [search, setSearch] = useState('')
  const [draft, setDraft] = useState<DraftRow>(emptyDraft())
  const [formOpen, setFormOpen] = useState(false)
  const [formMode, setFormMode] = useState<FormMode>('echeance')
  const [customEmetteur, setCustomEmetteur] = useState('')
  const [formError, setFormError] = useState<string | null>(null)
  const [selectedKey, setSelectedKey] = useState<string | null>(null)
  const [pendingObligations, setPendingObligations] = useState<PendingObligation[]>([])
  const [deleteTargetId, setDeleteTargetId] = useState<string | null>(null)
  const [deleteGroupKey, setDeleteGroupKey] = useState<string | null>(null)
  const rowSelection = useRowSelection()
  const [bulkDeleteOpen, setBulkDeleteOpen] = useState(false)
  const [isBulkDeleting, setIsBulkDeleting] = useState(false)
  const { target: printTarget, print: printGroup } = usePrint<ObligationGroup>()

  // --- Excel import/export ---
  const [importOpen, setImportOpen] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [importRows, setImportRows] = useState<ObligationImportRow[]>([])
  const [importFileName, setImportFileName] = useState<string | null>(null)
  const [importParseError, setImportParseError] = useState<string | null>(null)
  const [isImportSubmitting, setIsImportSubmitting] = useState(false)
  const [importResultMessage, setImportResultMessage] = useState<string | null>(null)

  const groups = useMemo<ObligationGroup[]>(() => {
    const byBond = new Map<string, ObligationRow[]>()
    for (const row of obligations) {
      const key = bondKey(row.emetteurPays, row.libelle)
      const list = byBond.get(key) ?? []
      list.push(row)
      byBond.set(key, list)
    }
    return Array.from(byBond.entries())
      .map(([key, rows]) => {
        const sorted = [...rows].sort((a, b) => a.date.localeCompare(b.date))
        const last = sorted[sorted.length - 1]
        return { key, emetteurPays: last.emetteurPays, libelle: last.libelle, montant: last.montant, rows: sorted, latestEncoursRestant: last.encoursRestant }
      })
      .concat(
        pendingObligations
          .filter((pending) => !obligations.some((row) => row.emetteurPays === pending.emetteurPays && row.libelle === pending.libelle))
          .map((pending) => ({ key: bondKey(pending.emetteurPays, pending.libelle), ...pending, rows: [], latestEncoursRestant: 0 })),
      )
      .sort((a, b) => a.libelle.localeCompare(b.libelle))
  }, [obligations, pendingObligations])

  const filteredGroups = useMemo(() => {
    const term = search.trim().toLowerCase()
    if (!term) return groups
    return groups.filter((g) => g.libelle.toLowerCase().includes(term) || emetteurLabel(g.emetteurPays).toLowerCase().includes(term))
  }, [groups, search])

  useEffect(() => {
    if (selectedKey && groups.some((g) => g.key === selectedKey)) return
    setSelectedKey(groups[0]?.key ?? null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groups])

  const selectedGroup = selectedKey ? groups.find((g) => g.key === selectedKey) : undefined
  const groupsPagination = usePagination(filteredGroups, 25, 'obligations-liste')
  const echeancesPagination = usePagination(selectedGroup?.rows ?? [], 25, 'obligations-echeances')
  const deleteTarget = deleteTargetId ? obligations.find((o) => o.id === deleteTargetId) : undefined
  const deleteGroupTarget = deleteGroupKey ? groups.find((group) => group.key === deleteGroupKey) : undefined

  const openCreateForm = () => {
    setFormMode('new-obligation')
    setDraft(emptyDraft())
    setCustomEmetteur('')
    setFormError(null)
    setFormOpen(true)
  }

  const openAddEcheanceForm = () => {
    if (!selectedGroup) return
    setFormMode('echeance')
    setDraft(emptyDraft(selectedGroup.emetteurPays, selectedGroup.libelle, String(selectedGroup.montant)))
    setFormError(null)
    setFormOpen(true)
  }

  const openEditObligationForm = () => {
    if (!selectedGroup) return
    setFormMode('edit-obligation')
    const isKnownEmetteur = EMETTEUR_OPTIONS.includes(selectedGroup.emetteurPays)
    setDraft(emptyDraft(isKnownEmetteur ? selectedGroup.emetteurPays : CUSTOM_EMETTEUR_OPTION, selectedGroup.libelle, String(selectedGroup.montant)))
    setCustomEmetteur(isKnownEmetteur ? '' : selectedGroup.emetteurPays)
    setFormError(null)
    setFormOpen(true)
  }

  const openEditForm = (row: ObligationRow) => {
    setDraft({
      id: row.id,
      emetteurPays: row.emetteurPays,
      libelle: row.libelle,
      montant: String(row.montant),
      date: row.date,
      encoursDebut: String(row.encoursDebut),
      principalAmorti: String(row.principalAmorti),
      interets: String(row.interets),
      annuite: String(row.annuite),
      encoursRestant: String(row.encoursRestant),
    })
    setFormMode('echeance')
    setCustomEmetteur('')
    setFormError(null)
    setFormOpen(true)
  }

  const closeForm = () => {
    setFormOpen(false)
    setFormError(null)
  }

  const submitForm = async () => {
    const montant = Number(draft.montant.replace(',', '.'))
    const encoursDebut = Number(draft.encoursDebut.replace(',', '.'))
    const principalAmorti = Number(draft.principalAmorti.replace(',', '.'))
    const interets = Number(draft.interets.replace(',', '.'))
    const annuite = Number(draft.annuite.replace(',', '.'))
    const encoursRestant = Number(draft.encoursRestant.replace(',', '.'))

    if (!draft.emetteurPays.trim() || (draft.emetteurPays === CUSTOM_EMETTEUR_OPTION && !customEmetteur.trim())) {
      return setFormError("L'émetteur est obligatoire.")
    }
    if (!draft.libelle.trim()) return setFormError('Le libellé est obligatoire.')
    if (!Number.isFinite(montant) || montant <= 0) return setFormError('Montant invalide.')
    if (formMode === 'new-obligation') {
      const emetteurPays = (draft.emetteurPays === CUSTOM_EMETTEUR_OPTION ? customEmetteur : draft.emetteurPays).trim()
      const libelle = draft.libelle.trim()
      const key = bondKey(emetteurPays, libelle)
      if (groups.some((group) => group.key === key)) return setFormError('Cette obligation existe déjà.')
      setPendingObligations((current) => [...current, { emetteurPays, libelle, montant }])
      setSelectedKey(key)
      toastSuccess("La fiche de l'obligation a été créée. Ajoutez maintenant une échéance.", { title: 'Obligations' })
      closeForm()
      return
    }
    if (formMode === 'edit-obligation') {
      const currentGroup = selectedGroup
      if (!currentGroup) return setFormError("L'obligation sélectionnée n'existe plus.")
      const emetteurPays = (draft.emetteurPays === CUSTOM_EMETTEUR_OPTION ? customEmetteur : draft.emetteurPays).trim()
      const libelle = draft.libelle.trim()
      const key = bondKey(emetteurPays, libelle)
      if (key !== currentGroup.key && groups.some((group) => group.key === key)) {
        return setFormError('Cette obligation existe déjà.')
      }
      try {
        if (currentGroup.rows.length === 0) {
          setPendingObligations((current) =>
            current.map((pending) =>
              pending.emetteurPays === currentGroup.emetteurPays && pending.libelle === currentGroup.libelle
                ? { emetteurPays, libelle, montant }
                : pending,
            ),
          )
          setSelectedKey(key)
          toastSuccess("L'obligation a été modifiée.", { title: 'Obligations' })
          closeForm()
          return
        }
        await runWithConcurrency(currentGroup.rows, 6, async (row) =>
          upsertObligationRow(
            {
              id: row.id,
              emetteurPays,
              libelle,
              montant,
              date: row.date,
              encoursDebut: row.encoursDebut,
              principalAmorti: row.principalAmorti,
              interets: row.interets,
              annuite: row.annuite,
              encoursRestant: row.encoursRestant,
            },
            { skipReload: true },
          ),
        )
        await refreshObligations()
        setSelectedKey(key)
        toastSuccess("L'obligation a été modifiée.", { title: 'Obligations' })
        closeForm()
      } catch (err) {
        setFormError(err instanceof Error ? err.message : "La modification a échoué.")
      }
      return
    }
    if (!draft.date) return setFormError("La date de l'échéance est obligatoire.")
    if (!Number.isFinite(encoursDebut)) return setFormError('Encours début invalide.')
    if (!Number.isFinite(principalAmorti)) return setFormError('Principal amorti invalide.')
    if (!Number.isFinite(interets)) return setFormError('Intérêts invalide.')
    if (!Number.isFinite(annuite)) return setFormError('Annuités invalide.')
    if (!Number.isFinite(encoursRestant)) return setFormError('Encours restant invalide.')

    try {
      const emetteurPays = draft.emetteurPays.trim()
      const libelle = draft.libelle.trim()
      await upsertObligationRow({
        id: draft.id,
        emetteurPays,
        libelle,
        montant,
        date: draft.date,
        encoursDebut,
        principalAmorti,
        interets,
        annuite,
        encoursRestant,
      })
      toastSuccess(draft.id ? "L'échéance a été modifiée." : "L'échéance a été ajoutée.", { title: 'Obligations' })
      setPendingObligations((current) => current.filter((pending) => pending.emetteurPays !== emetteurPays || pending.libelle !== libelle))
      setSelectedKey(bondKey(emetteurPays, libelle))
      closeForm()
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "L'enregistrement a échoué.")
    }
  }

  const handleBulkDelete = async () => {
    setIsBulkDeleting(true)
    try {
      const ids = [...rowSelection.selectedIds]
      await runWithConcurrency(ids, 6, async (id) => removeObligationRow(id))
      rowSelection.clear()
      setBulkDeleteOpen(false)
      toastSuccess(`${ids.length} échéance(s) supprimée(s).`, { title: 'Obligations' })
    } catch (err) {
      toastError(err instanceof Error ? err.message : 'La suppression a échoué.', { title: 'Obligations' })
    } finally {
      setIsBulkDeleting(false)
    }
  }

  const handleGroupDelete = async () => {
    if (!deleteGroupTarget) return
    setIsBulkDeleting(true)
    try {
      await runWithConcurrency(deleteGroupTarget.rows.map((row) => row.id), 6, async (id) => removeObligationRow(id))
      setPendingObligations((current) =>
        current.filter(
          (pending) => pending.emetteurPays !== deleteGroupTarget.emetteurPays || pending.libelle !== deleteGroupTarget.libelle,
        ),
      )
      rowSelection.clear()
      setSelectedKey(null)
      setDeleteGroupKey(null)
      toastSuccess(`L'obligation « ${deleteGroupTarget.libelle} » a été supprimée.`, { title: 'Obligations' })
    } catch (err) {
      toastError(err instanceof Error ? err.message : "La suppression de l'obligation a échoué.", { title: 'Obligations' })
    } finally {
      setIsBulkDeleting(false)
    }
  }

  const handleExport = () => {
    exportObligationsToXlsx(obligations)
    toastSuccess("L'échéancier a été exporté.", { title: 'Export' })
  }

  const handleDownloadTemplate = () => {
    if (!selectedGroup) return
    const identity: ObligationIdentity = {
      emetteurPays: selectedGroup.emetteurPays,
      libelle: selectedGroup.libelle,
      montant: selectedGroup.montant,
    }
    downloadBlankObligationsTemplate(identity)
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
      if (!selectedGroup) return
      const { rows, error } = await parseObligationsFromFile(file, {
        emetteurPays: selectedGroup.emetteurPays,
        libelle: selectedGroup.libelle,
        montant: selectedGroup.montant,
      })
      if (error) {
        setImportParseError(error)
        setImportRows([])
        return
      }
      if (rows.length === 0) {
        setImportParseError('Aucune échéance trouvée dans le fichier.')
        setImportRows([])
        return
      }
      setImportRows(rows)
    } catch (err) {
      console.error('Failed to parse obligations file', err)
      const message = "Impossible de lire ce fichier. Vérifiez qu'il s'agit bien d'un fichier Excel (.xlsx)."
      setImportParseError(message)
      setImportRows([])
      toastError(message, { title: 'Import' })
    }
  }

  const handleDownloadErrorReport = () => {
    const errors = importRows.flatMap((r) => [...r.fieldErrors, ...r.warnings])
    downloadImportErrorReport(errors, `Erreurs_import_obligations_${importFileName ?? 'fichier'}.xlsx`)
    toastInfo("Le rapport d'erreurs a été téléchargé.", { title: 'Import' })
  }

  const handleImportConfirm = async () => {
    setIsImportSubmitting(true)
    const validRows = importRows.filter((r) => r.fieldErrors.length === 0)
    for (const r of validRows) {
      try {
        await upsertObligationRow(
          {
            emetteurPays: selectedGroup?.emetteurPays ?? r.emetteurPays,
            libelle: selectedGroup?.libelle ?? r.libelle,
            montant: selectedGroup?.montant ?? (r.montant as number),
            date: r.date as string,
            encoursDebut: r.encoursDebut as number,
            principalAmorti: r.principalAmorti as number,
            interets: r.interets as number,
            annuite: r.annuite as number,
            encoursRestant: r.encoursRestant as number,
          },
          { skipReload: true },
        )
      } catch (err) {
        console.error('Failed to import obligation row', r, err)
      }
    }
    await refreshObligations()
    setIsImportSubmitting(false)
    setImportResultMessage(`${validRows.length} échéance(s) importée(s).`)
    const remaining = importRows.filter((r) => r.fieldErrors.length > 0)
    setImportRows(remaining)
    if (remaining.length > 0) {
      toastError(`${validRows.length} échéance(s) importée(s), ${remaining.length} en erreur — voir le rapport.`, { title: 'Import partiel' })
    } else {
      toastSuccess(`${validRows.length} échéance(s) importée(s) avec succès.`, { title: 'Import' })
    }
  }

  const importPreviewRows: ImportPreviewRow[] = importRows.map((r) => ({
    cells: [
      r.emetteurPays,
      r.libelle,
      r.montant !== null ? String(r.montant) : '',
      r.date ?? '',
      r.encoursDebut !== null ? String(r.encoursDebut) : '',
      r.principalAmorti !== null ? String(r.principalAmorti) : '',
      r.interets !== null ? String(r.interets) : '',
      r.annuite !== null ? String(r.annuite) : '',
      r.encoursRestant !== null ? String(r.encoursRestant) : '',
    ],
    errors: r.fieldErrors.map((e) => e.message),
    warnings: r.warnings.map((warning) => warning.message),
  }))

  return (
    <div className="flex flex-1 flex-col overflow-hidden bg-white/60">
      <PageHeader title="Obligations" badge="Titres" />

      <div className="flex flex-wrap items-center gap-3 border-b border-neutral-200 bg-neutral-50 px-4 py-1.5">
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Rechercher un libellé, un émetteur…"
          className="w-64 rounded border border-neutral-300 px-2 py-1 text-[10.5px] outline-none focus:border-brand-red"
        />
        <span className="text-[10px] text-neutral-400">{filteredGroups.length} obligation(s)</span>
        <button
          type="button"
          onClick={() => setImportOpen((v) => !v)}
          disabled={!selectedGroup}
          className="ml-auto flex items-center gap-1.5 rounded border border-neutral-300 bg-white px-2.5 py-1 text-[10.5px] font-semibold text-neutral-700 hover:bg-neutral-50"
        >
          <UploadIcon className="h-3 w-3" />
          Importer les échéances Excel
        </button>
        <button
          type="button"
          onClick={handleExport}
          className="flex items-center gap-1.5 rounded border border-neutral-300 bg-white px-2.5 py-1 text-[10.5px] font-semibold text-neutral-700 hover:bg-neutral-50"
        >
          <DownloadIcon className="h-3 w-3" />
          Exporter XLS
        </button>
        <button
          type="button"
          onClick={openCreateForm}
          className="flex items-center gap-1.5 rounded bg-brand-red px-2.5 py-1 text-[10.5px] font-semibold text-white hover:bg-brand-red-dark"
        >
          <PlusIcon className="h-3 w-3" />
          Nouvelle obligation
        </button>
      </div>

      {importOpen && (
        <div className="border-b border-neutral-200 bg-neutral-50 px-4 py-3">
          <ImportPanel
            open={importOpen}
            onClose={closeImport}
            title="Import Excel — Obligations"
            description="Import contextuel de l'échéancier de l'obligation ouverte. Les colonnes Émetteur, Libellé et Montant du fichier sont ignorées et remplacées par celles de la fiche courante."
            fileInputRef={fileInputRef}
            fileName={importFileName}
            parseError={importParseError}
            onFileSelected={handleImportFileSelected}
            onDownloadTemplate={handleDownloadTemplate}
            columns={OBLIGATIONS_COLUMNS}
            rows={importPreviewRows}
            onDownloadErrorReport={handleDownloadErrorReport}
            onConfirm={() => void handleImportConfirm()}
            isSubmitting={isImportSubmitting}
            confirmLabel="Importer"
            resultMessage={importResultMessage}
          />
        </div>
      )}

      <div className="flex flex-1 gap-3 overflow-hidden p-4">
        <div className="flex w-[300px] shrink-0 flex-col overflow-hidden rounded border border-neutral-200 bg-white">
          <div className="flex-1 overflow-auto">
            <table className="w-full text-left text-[10.5px]">
              <thead className="sticky top-0 z-20 bg-neutral-50 text-[9px] uppercase tracking-wide text-neutral-500">
                <tr>
                  <th className="px-3 py-2 font-semibold">Libellé</th>
                  <th className="px-3 py-2 font-semibold">Émetteur</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-100">
                {filteredGroups.length === 0 ? (
                  <tr>
                    <td colSpan={2} className="px-3 py-4 text-[11px] text-neutral-400">
                      {groups.length === 0 ? 'Aucune obligation enregistrée.' : 'Aucune obligation ne correspond à cette recherche.'}
                    </td>
                  </tr>
                ) : (
                  groupsPagination.pageItems.map((g) => (
                    <tr
                      key={g.key}
                      onClick={() => setSelectedKey(g.key)}
                      className={`cursor-pointer align-middle ${selectedKey === g.key ? 'bg-brand-red/5' : 'hover:bg-neutral-50'}`}
                    >
                      <td className="px-3 py-1.5 font-medium text-neutral-800">
                        {g.libelle}
                        <div className="font-normal text-neutral-400">
                          {formatAmount(g.montant)} · {g.rows.length} échéance(s) · restant {formatAmount(g.latestEncoursRestant)}
                        </div>
                      </td>
                      <td className="px-3 py-1.5 text-neutral-600">{emetteurLabel(g.emetteurPays)}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
          <Pagination
            page={groupsPagination.page}
            pageCount={groupsPagination.pageCount}
            pageSize={groupsPagination.pageSize}
            totalCount={groupsPagination.totalCount}
            rangeStart={groupsPagination.rangeStart}
            rangeEnd={groupsPagination.rangeEnd}
            onPageChange={groupsPagination.setPage}
            onPageSizeChange={groupsPagination.setPageSize}
            itemLabel="obligations"
          />
        </div>

        <div className="flex-1 overflow-auto">
          {selectedGroup ? (
            <div className="border-2 border-blue-800 bg-white text-[11px]">
              <div className="grid grid-cols-[auto_1fr_auto] items-start gap-x-3 gap-y-1 border-b border-blue-800 p-3">
                <span className="font-semibold text-neutral-800">Nature du titre :</span>
                <span className="text-neutral-900">OBLIGATIONS</span>
                <button
                  type="button"
                  onClick={() => printGroup(selectedGroup)}
                  className="row-span-3 flex items-center gap-1 self-start rounded border border-neutral-300 px-2 py-1 text-[10px] font-medium text-neutral-600 hover:bg-neutral-50"
                >
                  <PrinterIcon className="h-2.5 w-2.5" />
                  Imprimer
                </button>
                <span className="font-semibold text-neutral-800">Libellé :</span>
                <span className="text-neutral-900">{selectedGroup.libelle}</span>
                <span className="font-semibold text-neutral-800">EMETTEUR</span>
                <span className="text-neutral-900">{emetteurLabel(selectedGroup.emetteurPays)}</span>
              </div>

              <div className="flex items-center justify-between border-b border-blue-800 p-3">
                <span className="font-semibold text-neutral-800">Montant (FCFA)</span>
                <div className="flex items-center gap-2">
                  <span className="font-mono text-neutral-900">{formatAmount(selectedGroup.montant)}</span>
                  <button
                    type="button"
                    onClick={() => setDeleteGroupKey(selectedGroup.key)}
                    className="flex items-center gap-1 rounded border border-red-200 px-2 py-1 text-[10px] font-medium text-red-600 hover:bg-red-50"
                  >
                    <XIcon className="h-3 w-3" />
                    Supprimer l'obligation
                  </button>
                  <button
                    type="button"
                    onClick={openEditObligationForm}
                    className="flex items-center gap-1 rounded border border-neutral-300 px-2 py-1 text-[10px] font-medium text-neutral-700 hover:bg-neutral-50"
                  >
                    <PenIcon className="h-3 w-3" />
                    Modifier l'obligation
                  </button>
                </div>
              </div>

              <BulkDeleteBar
                count={rowSelection.selectedCount}
                onDelete={() => setBulkDeleteOpen(true)}
                onClear={rowSelection.clear}
                itemLabel="échéance(s)"
              />

              <div className="flex items-center justify-end border-b border-blue-800 px-3 py-2">
                <button
                  type="button"
                  onClick={openAddEcheanceForm}
                  className="flex items-center gap-1 rounded bg-brand-red px-2.5 py-1 text-[10.5px] font-semibold text-white hover:bg-brand-red-dark"
                >
                  <PlusIcon className="h-3 w-3" />
                  Ajouter une échéance
                </button>
              </div>

              <table className="w-full text-center">
                <thead>
                  <tr className="border-b border-blue-800 bg-neutral-50 text-[10px] font-semibold uppercase text-neutral-700">
                    <th className="w-6 border-r border-blue-800 px-2 py-1.5">
                      <input
                        type="checkbox"
                        aria-label="Tout sélectionner"
                        checked={rowSelection.isAllSelected(selectedGroup.rows.map((r) => r.id))}
                        onChange={() => rowSelection.toggleAll(selectedGroup.rows.map((r) => r.id))}
                      />
                    </th>
                    <th className="border-r border-blue-800 px-2 py-1.5">Echéances</th>
                    <th className="border-r border-blue-800 px-2 py-1.5">Encours début</th>
                    <th className="border-r border-blue-800 px-2 py-1.5">Principal amorti</th>
                    <th className="border-r border-blue-800 px-2 py-1.5">Intérêts</th>
                    <th className="border-r border-blue-800 px-2 py-1.5">Annuités</th>
                    <th className="border-r border-blue-800 px-2 py-1.5">ENCOURS RESTANT</th>
                    <th className="px-2 py-1.5">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-200">
                  {echeancesPagination.pageItems.map((row) => (
                    <tr key={row.id}>
                      <td className="border-r border-neutral-200 px-2 py-1" onClick={(e) => e.stopPropagation()}>
                        <input
                          type="checkbox"
                          aria-label={`Sélectionner l'échéance du ${formatDateFr(row.date)}`}
                          checked={rowSelection.isSelected(row.id)}
                          onChange={() => rowSelection.toggle(row.id)}
                        />
                      </td>
                      <td className="border-r border-neutral-200 px-2 py-1 font-mono">{formatDateFr(row.date)}</td>
                      <td className="border-r border-neutral-200 px-2 py-1 font-mono">{formatAmount(row.encoursDebut)}</td>
                      <td className="border-r border-neutral-200 px-2 py-1 font-mono">{formatAmount(row.principalAmorti)}</td>
                      <td className="border-r border-neutral-200 px-2 py-1 font-mono">{formatAmount(row.interets)}</td>
                      <td className="border-r border-neutral-200 px-2 py-1 font-mono">{formatAmount(row.annuite)}</td>
                      <td className="border-r border-neutral-200 px-2 py-1 font-mono">{formatAmount(row.encoursRestant)}</td>
                      <td className="px-2 py-1">
                        <RowActionsMenu
                          title={`Échéance ${formatDateFr(row.date)}`}
                          actions={[
                            { key: 'edit', label: 'Modifier', icon: PenIcon, onClick: () => openEditForm(row) },
                            { key: 'delete', label: 'Supprimer', icon: XIcon, tone: 'danger', onClick: () => setDeleteTargetId(row.id) },
                          ]}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <Pagination
                page={echeancesPagination.page}
                pageCount={echeancesPagination.pageCount}
                pageSize={echeancesPagination.pageSize}
                totalCount={echeancesPagination.totalCount}
                rangeStart={echeancesPagination.rangeStart}
                rangeEnd={echeancesPagination.rangeEnd}
                onPageChange={echeancesPagination.setPage}
                onPageSizeChange={echeancesPagination.setPageSize}
                itemLabel="échéances"
              />
            </div>
          ) : (
            <p className="p-4 text-[11px] text-neutral-400">
              {groups.length === 0 ? "Ajoutez une échéance pour voir l'échéancier ici." : 'Sélectionnez une obligation pour voir son échéancier.'}
            </p>
          )}
        </div>
      </div>

      <SidePanel
        open={formOpen}
        onClose={closeForm}
        title={formMode === 'new-obligation' ? 'Nouvelle obligation' : formMode === 'edit-obligation' ? "Modifier l'obligation" : draft.id ? "Modifier l'échéance" : 'Nouvelle échéance'}
        widthClassName="w-[480px]"
      >
        <div className="flex flex-col gap-3">
          {(formMode === 'new-obligation' || formMode === 'edit-obligation') && <label className="flex flex-col gap-1 text-[10.5px] text-neutral-600">
            Libellé
            <input
              type="text"
              value={draft.libelle}
              onChange={(e) => setDraft((d) => ({ ...d, libelle: e.target.value }))}
              placeholder="ECMR 5,6% 2018-2023"
              autoFocus
              className="rounded border border-neutral-300 px-2 py-1.5 text-[11px] outline-none focus:border-brand-red"
            />
          </label>}

          {(formMode === 'new-obligation' || formMode === 'edit-obligation') && <div className="grid grid-cols-2 gap-3">
            <label className="flex flex-col gap-1 text-[10.5px] text-neutral-600">
              Émetteur
              <select
                value={draft.emetteurPays}
                onChange={(e) => {
                  setDraft((d) => ({ ...d, emetteurPays: e.target.value }))
                  if (e.target.value !== CUSTOM_EMETTEUR_OPTION) setCustomEmetteur('')
                }}
                className="rounded border border-neutral-300 bg-white px-2 py-1.5 text-[11px] outline-none focus:border-brand-red"
              >
                <option value="">Sélectionner…</option>
                {EMETTEUR_OPTIONS.map((country) => (
                  <option key={country} value={country}>
                    {country}
                  </option>
                ))}
                <option value={CUSTOM_EMETTEUR_OPTION}>Autre…</option>
              </select>
              {draft.emetteurPays === CUSTOM_EMETTEUR_OPTION && (
                <input
                  type="text"
                  value={customEmetteur}
                  onChange={(e) => setCustomEmetteur(e.target.value)}
                  placeholder="Nom de l'émetteur"
                  className="rounded border border-neutral-300 px-2 py-1.5 text-[11px] outline-none focus:border-brand-red"
                />
              )}
            </label>
            <label className="flex flex-col gap-1 text-[10.5px] text-neutral-600">
              Montant (FCFA)
              <input
                type="text"
                inputMode="decimal"
                value={draft.montant}
                onChange={(e) => setDraft((d) => ({ ...d, montant: e.target.value }))}
                className="rounded border border-neutral-300 px-2 py-1.5 text-right text-[11px] tabular-nums outline-none focus:border-brand-red"
              />
            </label>
          </div>}

          {formMode === 'echeance' && <label className="flex flex-col gap-1 text-[10.5px] text-neutral-600">
            Echéances (date)
            <input
              type="date"
              value={draft.date}
              onChange={(e) => setDraft((d) => ({ ...d, date: e.target.value }))}
              className="rounded border border-neutral-300 px-2 py-1.5 text-[11px] outline-none focus:border-brand-red"
            />
          </label>}

          {formMode === 'echeance' && <div className="grid grid-cols-2 gap-3">
            <label className="flex flex-col gap-1 text-[10.5px] text-neutral-600">
              Encours début
              <input
                type="text"
                inputMode="decimal"
                value={draft.encoursDebut}
                onChange={(e) => setDraft((d) => ({ ...d, encoursDebut: e.target.value }))}
                className="rounded border border-neutral-300 px-2 py-1.5 text-right text-[11px] tabular-nums outline-none focus:border-brand-red"
              />
            </label>
            <label className="flex flex-col gap-1 text-[10.5px] text-neutral-600">
              Principal amorti
              <input
                type="text"
                inputMode="decimal"
                value={draft.principalAmorti}
                onChange={(e) => setDraft((d) => ({ ...d, principalAmorti: e.target.value }))}
                className="rounded border border-neutral-300 px-2 py-1.5 text-right text-[11px] tabular-nums outline-none focus:border-brand-red"
              />
            </label>
          </div>}

          {formMode === 'echeance' && <div className="grid grid-cols-2 gap-3">
            <label className="flex flex-col gap-1 text-[10.5px] text-neutral-600">
              Intérêts
              <input
                type="text"
                inputMode="decimal"
                value={draft.interets}
                onChange={(e) => setDraft((d) => ({ ...d, interets: e.target.value }))}
                className="rounded border border-neutral-300 px-2 py-1.5 text-right text-[11px] tabular-nums outline-none focus:border-brand-red"
              />
            </label>
            <label className="flex flex-col gap-1 text-[10.5px] text-neutral-600">
              Annuités
              <input
                type="text"
                inputMode="decimal"
                value={draft.annuite}
                onChange={(e) => setDraft((d) => ({ ...d, annuite: e.target.value }))}
                className="rounded border border-neutral-300 px-2 py-1.5 text-right text-[11px] tabular-nums outline-none focus:border-brand-red"
              />
            </label>
          </div>}

          {formMode === 'echeance' && <label className="flex flex-col gap-1 text-[10.5px] text-neutral-600">
            Encours restant
            <input
              type="text"
              inputMode="decimal"
              value={draft.encoursRestant}
              onChange={(e) => setDraft((d) => ({ ...d, encoursRestant: e.target.value }))}
              className="rounded border border-neutral-300 px-2 py-1.5 text-right text-[11px] tabular-nums outline-none focus:border-brand-red"
            />
          </label>}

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
              onClick={() => void submitForm()}
              className="rounded bg-brand-red px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-brand-red-dark"
            >
                  {formMode === 'new-obligation' ? "Créer l'obligation" : formMode === 'edit-obligation' ? "Enregistrer l'obligation" : draft.id ? 'Enregistrer' : "Ajouter l'échéance"}
            </button>
          </div>
        </div>
      </SidePanel>

      <PrintArea>{printTarget && <ObligationDetailView rows={printTarget.rows} />}</PrintArea>

      <ConfirmModal
        open={!!deleteTargetId}
        title="Supprimer l'échéance"
        description={
          deleteTarget ? `L'échéance du ${formatDateFr(deleteTarget.date)} (${deleteTarget.libelle}) sera définitivement supprimée.` : ''
        }
        confirmLabel="Supprimer"
        tone="danger"
        onCancel={() => setDeleteTargetId(null)}
        onConfirm={async () => {
          if (deleteTargetId) await removeObligationRow(deleteTargetId)
          setDeleteTargetId(null)
          toastSuccess("L'échéance a été supprimée.", { title: 'Obligations' })
        }}
      />

      <ConfirmModal
        open={!!deleteGroupKey}
        title="Supprimer l'obligation"
        description={
          deleteGroupTarget
            ? deleteGroupTarget.rows.length > 0
              ? `L'obligation « ${deleteGroupTarget.libelle} » et ses ${deleteGroupTarget.rows.length} échéance(s) seront définitivement supprimées.`
              : `La fiche « ${deleteGroupTarget.libelle} » sera supprimée.`
            : ''
        }
        confirmLabel={isBulkDeleting ? 'Suppression…' : "Supprimer l'obligation"}
        tone="danger"
        onCancel={() => setDeleteGroupKey(null)}
        onConfirm={() => void handleGroupDelete()}
      />

      <ConfirmModal
        open={bulkDeleteOpen}
        title="Supprimer les échéances sélectionnées"
        description={`${rowSelection.selectedCount} échéance(s) sélectionnée(s) seront définitivement supprimées.`}
        confirmLabel={isBulkDeleting ? 'Suppression…' : 'Supprimer'}
        tone="danger"
        onCancel={() => setBulkDeleteOpen(false)}
        onConfirm={handleBulkDelete}
      />
    </div>
  )
}
