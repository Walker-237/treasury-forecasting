import { useMemo, useRef, useState } from 'react'
import { PageHeader } from '../components/treasury/PageHeader'
import { upsertOperationTitre } from '../lib/operationsTitres'
import { PageTabs } from '../components/treasury/PageTabs'
import { Modal } from '../components/Modal'
import { ConfirmModal } from '../components/ConfirmModal'
import { ImportPanel, type ImportPreviewRow } from '../components/treasury/ImportPanel'
import { RowActionsMenu } from '../components/treasury/RowActionsMenu'
import { BulkDeleteBar } from '../components/treasury/BulkDeleteBar'
import { useRowSelection } from '../lib/useRowSelection'
import { runWithConcurrency } from '../lib/runWithConcurrency'
import { PrintArea } from '../components/treasury/PrintArea'
import { usePrint } from '../components/treasury/usePrint'
import { useSignatureActions } from '../components/treasury/useSignatureActions'
import { DownloadIcon, EyeIcon, PenIcon, PlusIcon, PrinterIcon, SendIcon, UploadIcon, XIcon } from '../components/icons'
import { Mt320Document } from '../components/treasury/Mt320Document'
import { Mt320DocumentView } from '../components/treasury/Mt320DocumentView'
import { Mt320SignatureProgress } from '../components/treasury/Mt320SignatureProgress'
import { computeEibPortage, computeOperationDerived, isTvaExemptCounterparty } from '../lib/interbancaireCalc'
import type { Session } from '../lib/auth'
import { useUsers } from '../lib/rbac'
import { toastError, toastInfo, toastSuccess } from '../lib/toast'
import {
  SIGNATURE_SLOTS,
  SIGNATURE_SLOT_LABELS,
  isOperationComplete,
  nextReference,
  pendingSlots,
  removeOperation,
  upsertOperation,
  refreshOperations,
  useOperations,
  type OperationInterbancaire,
  type SensInterbancaire,
  type StatutOps,
} from '../lib/interbancaire'
import { downloadImportErrorReport, type ImportFieldError } from '../components/treasury/importExport'
import {
  downloadBlankRecapTemplate,
  exportOperationsToTemplate,
  parseOperationsFromFile,
  referenceOrNext,
  type OperationImportRow as RecapImportRow,
} from '../lib/recapTemplateIO'
import {
  downloadBlankMt320Template,
  exportOperationToMt320Template,
  parseMt320FromFile,
  type Mt320ParseResult,
} from '../lib/mt320TemplateIO'
import { usePagination, SHOW_ALL } from '../lib/usePagination'
import { Pagination } from '../components/treasury/Pagination'
import { FilterableColumnHeader } from '../components/treasury/FilterableColumnHeader'
import { formatDateFr, formatPercent } from '../components/treasury/format'
import { useColumnFilters } from '../lib/useColumnFilters'
import { APP_PLAY_URL } from '../lib/fileUploadFlow'
import { triggerOperationReminder } from '../lib/reminders'
import { isAdministratorRole } from '../lib/auth'

const IMPORT_COLUMNS = ['Contrepartie', 'Trade date', 'Value date', 'Échéance', 'Devise', 'Nominal', "Taux d'I (%)", 'Statut ops']

interface OperationImportRow extends RecapImportRow {
  tauxTvaPct: number
}

/** TVA (T17 in the source sheet) isn't a stored column — 19,25 % in XAF, 0 otherwise. */
function toImportRow(row: RecapImportRow): OperationImportRow {
  return { ...row, tauxTvaPct: row.currency === 'XAF' ? 19.25 : 0 }
}

interface Mt320ImportRow {
  operation: Mt320ParseResult['operation']
  fieldErrors: ImportFieldError[]
}

const TABS = [
  { id: 'pib' as const, label: 'Recapitulatif PIB' },
  { id: 'eib' as const, label: 'Recapitulatif EIB' },
]

type SheetTab = (typeof TABS)[number]['id']

interface DraftOperation {
  id?: string
  contrepartieBic: string
  currency: string
  tradeDate: string
  valueDate: string
  terminationDate: string
  montant: string
  tauxPct: string
  baseInteret: string
  tauxTvaPct: string
  collateral: boolean
  valeurCollateral: string
  nomCollateral: string
  statutOps: StatutOps
  nosSsi: string
  tauxRefinancementPct: string
  ticketTresorerie: string
  appliquerTva: boolean
}

const EMPTY_DRAFT: DraftOperation = {
  contrepartieBic: '',
  currency: 'XAF',
  tradeDate: '',
  valueDate: '',
  terminationDate: '',
  montant: '',
  tauxPct: '',
  baseInteret: '360',
  tauxTvaPct: '0',
  collateral: false,
  valeurCollateral: '',
  nomCollateral: '',
  statutOps: 'non-confirme',
  nosSsi: '',
  tauxRefinancementPct: '',
  ticketTresorerie: '',
  appliquerTva: true,
}

function todayIso(): string {
  const now = new Date()
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
}

function formatAmount(value: number): string {
  return new Intl.NumberFormat('fr-FR').format(Math.round(value))
}

export function EmpruntsPage({ session }: { session: Session }) {
  const operations = useOperations()
  const [activeTab, setActiveTab] = useState<SheetTab>('pib')
  const sens: SensInterbancaire = activeTab
  const [draft, setDraft] = useState<DraftOperation>(EMPTY_DRAFT)
  const [formOpen, setFormOpen] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)
  const [deleteTargetId, setDeleteTargetId] = useState<string | null>(null)
  const rowSelection = useRowSelection()
  const [bulkDeleteOpen, setBulkDeleteOpen] = useState(false)
  const [isBulkDeleting, setIsBulkDeleting] = useState(false)

  // --- Filters ---
  const [search, setSearch] = useState('')
  const [filterStatutOps, setFilterStatutOps] = useState<'all' | StatutOps>('all')
  const [filterStatutDossier, setFilterStatutDossier] = useState<'all' | 'complet' | 'incomplet'>('all')
  const [periodStart, setPeriodStart] = useState('')
  const [periodEnd, setPeriodEnd] = useState('')

  const rows = useMemo(() => {
    const term = search.trim().toLowerCase()
    return operations
      .filter((op) => op.sens === sens)
      .filter((op) => !term || op.contrepartieBic.toLowerCase().includes(term) || op.reference.toLowerCase().includes(term))
      .filter((op) => filterStatutOps === 'all' || op.statutOps === filterStatutOps)
      .filter((op) => {
        if (filterStatutDossier === 'all') return true
        return filterStatutDossier === 'complet' ? isOperationComplete(op) : !isOperationComplete(op)
      })
      .filter((op) => {
        if (!periodStart && !periodEnd) return true
        if (periodStart && op.tradeDate < periodStart) return false
        if (periodEnd && op.tradeDate > periodEnd) return false
        return true
      })
      .sort((a, b) => a.tradeDate.localeCompare(b.tradeDate))
  }, [operations, sens, search, filterStatutOps, filterStatutDossier, periodStart, periodEnd])
  // --- Per-column (Excel-style) filters, applied on top of the filters above ---
  const numeroByOperationId = useMemo(() => {
    const map = new Map<string, number>()
    rows.forEach((op, i) => map.set(op.id, i + 1))
    return map
  }, [rows])

  const columnAccessors = useMemo(
    () => ({
      numero: (op: OperationInterbancaire) => String(numeroByOperationId.get(op.id) ?? ''),
      contrepartie: (op: OperationInterbancaire) => op.contrepartieBic,
      tradeDate: (op: OperationInterbancaire) => op.tradeDate,
      valueDate: (op: OperationInterbancaire) => op.valueDate,
      echeance: (op: OperationInterbancaire) => op.terminationDate,
      devise: (op: OperationInterbancaire) => op.currency,
      nominal: (op: OperationInterbancaire) => formatAmount(op.montant),
      taux: (op: OperationInterbancaire) => `${formatPercent(op.tauxPct)}%`,
      base: (op: OperationInterbancaire) => String(op.baseInteret),
      duree: (op: OperationInterbancaire) => String(computeOperationDerived(op).duree),
      interets: (op: OperationInterbancaire) => formatAmount(computeOperationDerived(op).interets),
      tva: (op: OperationInterbancaire) => formatAmount(computeOperationDerived(op).tva),
      interetTva: (op: OperationInterbancaire) => formatAmount(computeOperationDerived(op).interetTva),
      montantGlobal: (op: OperationInterbancaire) => formatAmount(computeOperationDerived(op).montantGlobal),
      nosSsi: (op: OperationInterbancaire) => op.nosSsi || '—',
      reference: (op: OperationInterbancaire) => op.reference,
      statutOps: (op: OperationInterbancaire) => (op.statutOps === 'confirme' ? 'Confirmé' : 'Non confirmé'),
      dossier: (op: OperationInterbancaire) => (isOperationComplete(op) ? 'Complet' : 'Incomplet'),
      collateral: (op: OperationInterbancaire) => (op.collateral ? 'OUI' : 'NON'),
      montantGaranti: (op: OperationInterbancaire) => (op.collateral ? formatAmount(op.valeurCollateral) : '—'),
      portage: (op: OperationInterbancaire) => {
        if (op.tauxRefinancementPct === undefined) return '—'
        const d = computeOperationDerived(op)
        return formatAmount(computeEibPortage(op.montant, op.tauxPct, op.tauxRefinancementPct, d.duree).margePortage)
      },
      portageMontant: (op: OperationInterbancaire) => {
        if (op.tauxRefinancementPct === undefined) return '—'
        const d = computeOperationDerived(op)
        return formatAmount(
          computeEibPortage(op.montant, op.tauxPct, op.tauxRefinancementPct, d.duree).margePortageExtrapolee,
        )
      },
    }),
    [numeroByOperationId],
  )
  const {
    filteredRows,
    distinctValues,
    filters,
    toggleValue,
    clearColumn,
    resetAll: resetColumnFilters,
    hasActiveFilters: hasColumnFilters,
  } = useColumnFilters(rows, columnAccessors)

  const hasActiveFilters =
    !!search || filterStatutOps !== 'all' || filterStatutDossier !== 'all' || !!periodStart || !!periodEnd || hasColumnFilters
  const resetFilters = () => {
    setSearch('')
    setFilterStatutOps('all')
    setFilterStatutDossier('all')
    setPeriodStart('')
    setPeriodEnd('')
    resetColumnFilters()
  }
  const { pageItems, page, pageCount, pageSize, setPage, setPageSize, totalCount, rangeStart, rangeEnd } =
    usePagination(filteredRows, SHOW_ALL, 'emprunts')
  const deleteTarget = deleteTargetId ? operations.find((op) => op.id === deleteTargetId) : undefined

  const [detailTargetId, setDetailTargetId] = useState<string | null>(null)
  const detailTarget = detailTargetId ? operations.find((op) => op.id === detailTargetId) : undefined
  const { target: printTarget, print: printOperation } = usePrint<OperationInterbancaire>()
  const { allowedSlots: allowedSignatureSlots, handleSign, modal: signModal } = useSignatureActions(session)
  const users = useUsers()

  /**
   * Manual, one-off reminder: opens a pre-filled email to the Trésoriers
   * whose slot is still pending. The automated reminder is the RAPPEL
   * SIGNATURES MT320 flow, started when the Opérateur slot is signed (see
   * useSignatureActions) — it emails every 20 minutes until all slots are
   * signed. This button deliberately does not start that flow, so it can
   * never launch a second reminder loop for the same operation.
   */
  const openReminderEmail = (op: OperationInterbancaire) => {
    const pending = pendingSlots(op)
    const emails = Array.from(
      new Set(
        users
          .filter((u) => u.role === 'Tresorier' && u.actif && u.signerActor && pending.includes(u.signerActor))
          .map((u) => u.email),
      ),
    )
    if (emails.length === 0) {
      toastError('Aucun trésorier actif n\'est assigné aux créneaux encore en attente.', { title: 'Relance' })
      return
    }
    const slotLabels = pending.map((slot) => SIGNATURE_SLOT_LABELS[slot]).join(', ')
    const subject = `Signature MT320 en attente — ${op.reference}`
    const body = [
      'Bonjour,',
      '',
      `Une signature est en attente sur l'opération ${op.reference} (${op.sens.toUpperCase()} — ${op.contrepartieBic}, ${formatAmount(op.montant)} ${op.currency}).`,
      '',
      `Créneau(x) encore à signer : ${slotLabels}.`,
      '',
      "Merci de vous connecter à l'application Trésorerie pour signer dès que possible.",
    ].join('\n')
    window.open(`mailto:${emails.join(',')}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`, '_blank')
  }

  const triggerReminderFlow = async (op: OperationInterbancaire) => {
    const result = await triggerOperationReminder(op, users, APP_PLAY_URL, isAdministratorRole(session.role))
    if (result.success) {
      toastSuccess('La relance automatique a été déclenchée. Le flux enverra un rappel toutes les 20 minutes tant que le dossier n\'est pas signé.', {
        title: 'Relance',
      })
      return
    }
    if (result.skipped) {
      toastInfo(result.message ?? 'La relance automatique n\'a pas pu être déclenchée.', { title: 'Relance' })
      return
    }
    toastError(result.message ?? 'La relance automatique a échoué.', { title: 'Relance' })
  }

  // --- Excel export / import (scoped to the active PIB/EIB tab) ---
  const [importOpen, setImportOpen] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [importRows, setImportRows] = useState<OperationImportRow[]>([])
  const [importFileName, setImportFileName] = useState<string | null>(null)
  const [importParseError, setImportParseError] = useState<string | null>(null)
  const [isImportSubmitting, setIsImportSubmitting] = useState(false)
  const [importResultMessage, setImportResultMessage] = useState<string | null>(null)

  const handleExport = async () => {
    try {
      const { truncated } = await exportOperationsToTemplate(rows, sens)
      if (truncated) {
        const capacity = sens === 'eib' ? 255 : 128
        toastError(
          `Le modèle ne peut recevoir que ${capacity} opérations : seules les ${capacity} premières ont été exportées (sur ${rows.length}).`,
          { title: 'Export' },
        )
      } else {
        toastSuccess('Le récapitulatif a été exporté selon le modèle bancaire.', { title: 'Export' })
      }
    } catch (err) {
      console.error('Failed to export operations', err)
      toastError("Échec de l'export Excel.", { title: 'Export' })
    }
  }

  const handleDownloadTemplate = async () => {
    try {
      await downloadBlankRecapTemplate(sens)
      toastSuccess('Le modèle a été téléchargé.', { title: 'Export' })
    } catch (err) {
      console.error('Failed to download recap template', err)
      // Detail included directly in the toast (not just the console) — the
      // generic message alone gave no way to tell a CSP block apart from
      // any other failure without digging through devtools.
      toastError(`Échec du téléchargement du modèle : ${err instanceof Error ? err.message : String(err)}`, { title: 'Export' })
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
      const { rows: parsedRows, error } = await parseOperationsFromFile(file, sens)
      if (error) {
        setImportParseError(error)
        setImportRows([])
        return
      }
      if (parsedRows.length === 0) {
        setImportParseError('Aucune opération trouvée dans le fichier.')
        setImportRows([])
        return
      }
      setImportRows(parsedRows.map(toImportRow))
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
    downloadImportErrorReport(errors, `Erreurs_import_${sens}_${importFileName ?? 'fichier'}.xlsx`)
    toastInfo("Le rapport d'erreurs a été téléchargé.", { title: 'Import' })
  }

  const handleImportConfirm = async () => {
    setIsImportSubmitting(true)
    const validRows = importRows.filter((r) => r.fieldErrors.length === 0)
    const failedRows: OperationImportRow[] = []
    // Bulk import uses skipReload (see upsertOperation's doc) so the live
    // operations count doesn't grow mid-loop — track our own running count
    // for auto-generated references instead, or every row without an
    // explicit reference would collide on the same number.
    let autoRefCount = operations.filter((op) => op.sens === sens).length
    for (const r of validRows) {
      try {
        const finalReference = referenceOrNext(r, sens, autoRefCount)
        if (!r.reference) autoRefCount += 1
        await upsertOperation(
          {
            sens,
            reference: finalReference,
            contrepartieBic: r.contrepartieBic,
            currency: r.currency,
            tradeDate: r.tradeDate as string,
            valueDate: r.valueDate as string,
            terminationDate: r.terminationDate as string,
            montant: r.montant,
            tauxPct: r.tauxPct,
            baseInteret: r.baseInteret,
            tauxTvaPct: isTvaExemptCounterparty(r.contrepartieBic) ? 0 : r.tauxTvaPct,
            collateral: r.collateral,
            valeurCollateral: r.valeurCollateral,
            nomCollateral: '',
            statutOps: r.statutOps,
            nosSsi: r.nosSsi,
            appliquerTva: !isTvaExemptCounterparty(r.contrepartieBic),
          },
          { skipReload: true },
        )
      } catch (err) {
        console.error('Failed to import operation', r, err)
        failedRows.push({
          ...r,
          fieldErrors: [
            ...r.fieldErrors,
            {
              row: 0,
              field: 'Enregistrement',
              value: r.reference || r.contrepartieBic,
              message: err instanceof Error ? err.message : "L'enregistrement a échoué",
            },
          ],
        })
      }
    }
    await refreshOperations()
    setIsImportSubmitting(false)
    const successfulCount = validRows.length - failedRows.length
    setImportResultMessage(`${successfulCount} opération(s) importée(s)${failedRows.length > 0 ? `, ${failedRows.length} en échec` : ''}.`)
    const remaining = importRows.filter((r) => r.fieldErrors.length > 0)
    setImportRows([...remaining, ...failedRows])
    if (remaining.length > 0 || failedRows.length > 0) {
      toastError(`${successfulCount} opération(s) importée(s), ${remaining.length + failedRows.length} en erreur — voir le rapport.`, { title: 'Import partiel' })
    } else {
      toastSuccess(`${validRows.length} opération(s) importée(s) avec succès.`, { title: 'Import' })
    }
  }

  // --- MT320 bordereau import/export (one operation at a time, distinct from the Recap register above) ---
  const [mt320ImportOpen, setMt320ImportOpen] = useState(false)
  const mt320FileInputRef = useRef<HTMLInputElement>(null)
  const [mt320ImportRows, setMt320ImportRows] = useState<Mt320ImportRow[]>([])
  const [mt320ImportFileName, setMt320ImportFileName] = useState<string | null>(null)
  const [mt320ImportParseError, setMt320ImportParseError] = useState<string | null>(null)
  const [mt320ImportResultMessage, setMt320ImportResultMessage] = useState<string | null>(null)

  const closeMt320Import = () => {
    setMt320ImportOpen(false)
    setMt320ImportRows([])
    setMt320ImportFileName(null)
    setMt320ImportParseError(null)
    setMt320ImportResultMessage(null)
  }

  const handleMt320FileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return

    setMt320ImportParseError(null)
    setMt320ImportResultMessage(null)
    setMt320ImportFileName(file.name)

    try {
      const { operation, error } = await parseMt320FromFile(file, sens)
      setMt320ImportRows([
        {
          operation,
          fieldErrors: error ? [{ row: 5, field: 'Fichier', value: '', message: error }] : [],
        },
      ])
    } catch (err) {
      console.error('Failed to parse MT320 file', err)
      const message = "Impossible de lire ce fichier. Vérifiez qu'il s'agit bien d'un fichier Excel (.xlsx)."
      setMt320ImportParseError(message)
      setMt320ImportRows([])
      toastError(message, { title: 'Import' })
    }
  }

  const handleMt320DownloadTemplate = async () => {
    try {
      await downloadBlankMt320Template(sens)
      toastSuccess('Le modèle a été téléchargé.', { title: 'Export' })
    } catch (err) {
      console.error('Failed to download MT320 template', err)
      toastError(`Échec du téléchargement du modèle : ${err instanceof Error ? err.message : String(err)}`, { title: 'Export' })
    }
  }

  const handleMt320ImportConfirm = async () => {
    const valid = mt320ImportRows.find((r) => r.fieldErrors.length === 0 && r.operation)
    if (!valid?.operation) {
      toastError('Aucune opération valide à importer.', { title: 'Import' })
      return
    }
    try {
      await upsertOperation({
        sens,
        reference: nextReference(sens, valid.operation.contrepartieBic, valid.operation.tradeDate),
        baseInteret: 360,
        tauxTvaPct: isTvaExemptCounterparty(valid.operation.contrepartieBic) ? 0 : valid.operation.currency === 'XAF' ? 19.25 : 0,
        statutOps: 'non-confirme',
        nosSsi: '',
        appliquerTva: !isTvaExemptCounterparty(valid.operation.contrepartieBic),
        ...valid.operation,
      })
      setMt320ImportResultMessage('Opération importée.')
      setMt320ImportRows([])
      toastSuccess('Opération importée depuis le bordereau MT320.', { title: 'Import' })
    } catch (err) {
      toastError(err instanceof Error ? err.message : "L'import a échoué.", { title: 'Import' })
    }
  }

  const mt320ImportPreviewRows: ImportPreviewRow[] = mt320ImportRows.map((r) => ({
    cells: r.operation
      ? [
          r.operation.contrepartieBic,
          r.operation.tradeDate,
          r.operation.valueDate,
          r.operation.terminationDate,
          r.operation.currency,
          String(r.operation.montant),
          `${formatPercent(r.operation.tauxPct)}%`,
        ]
      : ['', '', '', '', '', '', ''],
    errors: r.fieldErrors.map((e) => e.message),
  }))

  const handleMt320DownloadErrorReport = () => {
    const errors = mt320ImportRows.flatMap((r) => r.fieldErrors)
    downloadImportErrorReport(errors, `Erreurs_import_mt320_${sens}_${mt320ImportFileName ?? 'fichier'}.xlsx`)
    toastInfo("Le rapport d'erreurs a été téléchargé.", { title: 'Import' })
  }

  const handleDownloadMt320 = async (op: OperationInterbancaire) => {
    try {
      await exportOperationToMt320Template(op)
    } catch (err) {
      console.error('Failed to export MT320 bordereau', err)
      toastError('Échec de l’export du bordereau MT320.', { title: 'Export' })
    }
  }

  const importPreviewRows: ImportPreviewRow[] = importRows.map((r) => ({
    cells: [
      r.contrepartieBic,
      r.tradeDate ?? '',
      r.valueDate ?? '',
      r.terminationDate ?? '',
      r.currency,
      r.montant ? String(r.montant) : '',
      r.tauxPct ? `${formatPercent(r.tauxPct)}%` : '',
      r.statutOps === 'confirme' ? 'Confirmé' : 'Non confirmé',
    ],
    errors: r.fieldErrors.map((e) => e.message),
  }))

  const openCreateForm = () => {
    setDraft({ ...EMPTY_DRAFT, tradeDate: todayIso(), valueDate: todayIso() })
    setFormError(null)
    setFormOpen(true)
  }

  const openEditForm = (op: OperationInterbancaire) => {
    setDraft({
      id: op.id,
      contrepartieBic: op.contrepartieBic,
      currency: op.currency,
      tradeDate: op.tradeDate,
      valueDate: op.valueDate,
      terminationDate: op.terminationDate,
      montant: String(op.montant),
      tauxPct: String(op.tauxPct),
      baseInteret: String(op.baseInteret),
      tauxTvaPct: String(op.tauxTvaPct),
      collateral: op.collateral,
      valeurCollateral: String(op.valeurCollateral ?? ''),
      nomCollateral: op.nomCollateral ?? '',
      statutOps: op.statutOps,
      nosSsi: op.nosSsi,
      tauxRefinancementPct: op.tauxRefinancementPct !== undefined ? String(op.tauxRefinancementPct) : '',
      ticketTresorerie: op.ticketTresorerie ?? '',
      appliquerTva: op.appliquerTva ?? !isTvaExemptCounterparty(op.contrepartieBic),
    })
    setFormError(null)
    setFormOpen(true)
  }

  const closeForm = () => {
    setFormOpen(false)
    setFormError(null)
  }

  const previewReference = draft.id
    ? operations.find((op) => op.id === draft.id)?.reference ?? ''
    : nextReference(sens, draft.contrepartieBic, draft.tradeDate)

  const previewComputed = computeOperationDerived({
    contrepartieBic: draft.contrepartieBic,
    valueDate: draft.valueDate,
    terminationDate: draft.terminationDate,
    montant: Number(draft.montant.replace(',', '.')) || 0,
    tauxPct: Number(draft.tauxPct.replace(',', '.')) || 0,
    baseInteret: Number(draft.baseInteret) || 360,
    currency: draft.currency,
    appliquerTva: draft.appliquerTva,
  })

  const submitForm = async () => {
    if (!draft.contrepartieBic.trim()) {
      setFormError('Le BIC de la contrepartie est requis.')
      return
    }
    const montant = Number(draft.montant.replace(',', '.'))
    const montantCollateral = Number(draft.valeurCollateral.replace(',', '.')) || 0
    if (!Number.isFinite(montant) || montant <= 0) {
      setFormError('Montant invalide.')
      return
    }
    if (!draft.tradeDate || !draft.valueDate || !draft.terminationDate) {
      setFormError('Trade date, value date et termination date sont requises.')
      return
    }
    if (draft.terminationDate < draft.valueDate) {
      setFormError('La termination date doit être postérieure à la value date.')
      return
    }

    try {
      await upsertOperation({
        id: draft.id,
        sens,
        reference: previewReference,
        contrepartieBic: draft.contrepartieBic.trim().toUpperCase(),
        currency: draft.currency.trim().toUpperCase() || 'XAF',
        tradeDate: draft.tradeDate,
        valueDate: draft.valueDate,
        terminationDate: draft.terminationDate,
        montant,
        tauxPct: Number(draft.tauxPct.replace(',', '.')) || 0,
        baseInteret: Number(draft.baseInteret) || 360,
        tauxTvaPct: draft.appliquerTva && draft.currency.trim().toUpperCase() === 'XAF' ? 19.25 : 0,
        collateral: draft.collateral,
        valeurCollateral: montantCollateral,
        nomCollateral: draft.nomCollateral.trim(),
        statutOps: draft.statutOps,
        nosSsi: draft.nosSsi.trim(),
        ticketTresorerie: draft.ticketTresorerie.trim(),
        appliquerTva: draft.appliquerTva,
        ...(sens === 'eib'
          ? {
              tauxRefinancementPct: draft.tauxRefinancementPct.trim()
                ? Number(draft.tauxRefinancementPct.replace(',', '.'))
                : undefined,
            }
          : {}),
      })
      // Collatéral : une pension livrée est créée en regard de l'opération, pour
      // que l'engagement soit visible dans l'écran Pension livrée.
      //
      // Le sens suit celui de l'opération et non la case cochée : sur un prêt
      // PIB la Banque livre les espèces et REÇOIT le collatéral — prise en
      // pension ; sur un emprunt EIB elle le DONNE — mise en pension.
      //
      // Le portefeuille n'est pas mouvementé. Le collatéral est désigné en
      // texte libre et ne se rattache à aucune ligne : tenter un rapprochement
      // par nom échouerait en silence à la première faute de frappe. C'est donc
      // un suivi d'engagement, pas un mouvement de titres.
      //
      // Aucune date de rétrocession : la pension reste ouverte, sans terme.
      const collateralSaisi = draft.collateral && draft.nomCollateral.trim() && montantCollateral > 0
      if (!draft.id && collateralSaisi) {
        try {
          await upsertOperationTitre({
            sens: isPib ? 'PRISE EN PENSION' : 'MISE EN PENSION',
            codeValeur: draft.nomCollateral.trim(),
            nature: '',
            emetteur: draft.contrepartieBic.trim().toUpperCase(),
            contrepartieVendeur: isPib ? draft.contrepartieBic.trim().toUpperCase() : 'DEMO BANK',
            contrepartieAcheteur: isPib ? 'DEMO BANK' : draft.contrepartieBic.trim().toUpperCase(),
            echeanceTitre: draft.terminationDate,
            montant: montantCollateral,
            taux: Number(draft.tauxPct.replace(',', '.')) || 0,
            prixAcquisitionPct: 100,
            prixOperationPct: Number(draft.tauxPct.replace(',', '.')) || 0,
            dateValeur: draft.valueDate,
            derniereDateAnniversaire: draft.valueDate,
            montantCash: montant,
            commentaire: `Collatéral adossé à ${previewReference}`,
          })
        } catch (err) {
          // L'opération interbancaire est déjà enregistrée : on ne la perd pas
          // pour un échec sur la pension, on le signale.
          console.error('Création de la pension de collatéral échouée', err)
          setFormError(
            "L'opération est enregistrée, mais la pension de collatéral n'a pas pu être créée. Saisissez-la depuis l'écran Pension livrée.",
          )
          return
        }
      }

      toastSuccess(draft.id ? "L'opération a été mise à jour." : "L'opération a été enregistrée.", { title: isPib ? 'Prêt PIB' : 'Emprunt EIB' })
      closeForm()
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "L'enregistrement a échoué.")
    }
  }

  const totauxRecap = useMemo(() => {
    const derived = filteredRows.map((op) => computeOperationDerived(op))
    return {
      totalMontant: filteredRows.reduce((a, op) => a + op.montant, 0),
      totalInterets: derived.reduce((a, d) => a + d.interets, 0),
      totalInteretsEtTva: derived.reduce((a, d) => a + d.interetTva, 0),
      totalMontantGlobal: derived.reduce((a, d) => a + d.montantGlobal, 0),
    }
  }, [filteredRows])

  const isPib = sens === 'pib'
  const interestLabel = isPib ? 'Intérêts à recevoir' : 'Intérêts à payer'
  const tvaLabel = isPib ? 'TVA à collecter' : 'TVA récupérable'

  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      <PageHeader title="EIB - PIB" badge="Trésorerie" onExport={handleExport} />
      <PageTabs
        tabs={TABS}
        activeTab={activeTab}
        onTabChange={(id) => {
          setActiveTab(id as SheetTab)
          closeImport()
          rowSelection.clear()
        }}
      />

      <div className="flex flex-1 flex-col overflow-hidden bg-neutral-50/55 p-4">
        <div className="flex items-center justify-between px-1 pb-3">
          <div>
            <h2 className="text-[12px] font-bold uppercase tracking-wide text-neutral-900">
              {TABS.find((t) => t.id === activeTab)?.label}
            </h2>
            <p className="text-[10.5px] text-neutral-500">
              {isPib ? 'Prêts interbancaires accordés.' : 'Emprunts interbancaires contractés.'}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setImportOpen((v) => !v)}
              className="flex items-center gap-1 rounded border border-neutral-300 bg-white px-3 py-1.5 text-[11px] font-semibold text-neutral-700 hover:bg-neutral-50"
            >
              <UploadIcon className="h-3 w-3" />
              Importer un récapitulatif
            </button>
            <button
              type="button"
              onClick={() => setMt320ImportOpen((v) => !v)}
              className="flex items-center gap-1 rounded border border-neutral-300 bg-white px-3 py-1.5 text-[11px] font-semibold text-neutral-700 hover:bg-neutral-50"
            >
              <UploadIcon className="h-3 w-3" />
              Importer un bordereau MT320
            </button>
            <button
              type="button"
              onClick={openCreateForm}
              className="flex items-center gap-1 rounded bg-brand-red px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-brand-red-dark"
            >
              <PlusIcon className="h-3 w-3" />
              {isPib ? 'Ajouter un prêt' : 'Ajouter un emprunt'}
            </button>
          </div>
        </div>

        {importOpen && (
          <div className="pb-3">
            <ImportPanel
              open={importOpen}
              onClose={closeImport}
              title={`Import Excel — ${TABS.find((t) => t.id === activeTab)?.label ?? ''}`}
              description="Importez un fichier basé sur le modèle Récapitulatif : chaque ligne remplie (Contrepartie, Trade date, Value date, Date Échéance, Devise, Nominal, Taux d'I, Base, Collatéral, Statut Ops, Nos SSI, Référence…) devient une opération. Le taux de refinancement EIB ne fait pas partie du modèle — vous le saisirez après l'import."
              fileInputRef={fileInputRef}
              fileName={importFileName}
              parseError={importParseError}
              onFileSelected={handleImportFileSelected}
              onDownloadTemplate={handleDownloadTemplate}
              columns={IMPORT_COLUMNS}
              rows={importPreviewRows}
              onDownloadErrorReport={handleDownloadErrorReport}
              onConfirm={handleImportConfirm}
              isSubmitting={isImportSubmitting}
              confirmLabel="Importer"
              resultMessage={importResultMessage}
            />
          </div>
        )}

        {mt320ImportOpen && (
          <div className="pb-3">
            <ImportPanel
              open={mt320ImportOpen}
              onClose={closeMt320Import}
              title={`Import MT320 — ${TABS.find((t) => t.id === activeTab)?.label ?? ''}`}
              description="Importez un bordereau MT320 : BIC destinataire, dates (Trade/Value/Termination), montant et taux de base sont lus directement. Une seule opération par fichier."
              fileInputRef={mt320FileInputRef}
              fileName={mt320ImportFileName}
              parseError={mt320ImportParseError}
              onFileSelected={handleMt320FileSelected}
              onDownloadTemplate={handleMt320DownloadTemplate}
              columns={IMPORT_COLUMNS.slice(0, 7)}
              rows={mt320ImportPreviewRows}
              onDownloadErrorReport={handleMt320DownloadErrorReport}
              onConfirm={handleMt320ImportConfirm}
              isSubmitting={false}
              confirmLabel="Importer l'opération"
              resultMessage={mt320ImportResultMessage}
            />
          </div>
        )}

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
            Statut ops
            <select
              value={filterStatutOps}
              onChange={(e) => setFilterStatutOps(e.target.value as typeof filterStatutOps)}
              className="rounded border border-neutral-300 bg-white px-2 py-1 text-[10.5px] outline-none focus:border-brand-red"
            >
              <option value="all">Tous</option>
              <option value="confirme">Confirmé</option>
              <option value="non-confirme">Non confirmé</option>
            </select>
          </label>
          <label className="flex flex-col gap-1 text-[10px] font-medium text-neutral-600">
            Statut dossier
            <select
              value={filterStatutDossier}
              onChange={(e) => setFilterStatutDossier(e.target.value as typeof filterStatutDossier)}
              className="rounded border border-neutral-300 bg-white px-2 py-1 text-[10.5px] outline-none focus:border-brand-red"
            >
              <option value="all">Tous</option>
              <option value="complet">Complet</option>
              <option value="incomplet">Incomplet</option>
            </select>
          </label>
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
          <span className="ml-auto text-[10px] text-neutral-400">{filteredRows.length} opération(s)</span>
        </div>

        <div className="flex flex-1 flex-col overflow-hidden rounded border border-neutral-200 bg-white">
          <BulkDeleteBar
            count={rowSelection.selectedCount}
            onDelete={() => setBulkDeleteOpen(true)}
            onClear={rowSelection.clear}
            itemLabel="opération(s)"
          />
          <div className="flex-1 overflow-auto">
          <table className="w-full text-left text-[10.5px]">
            <thead className="sticky top-0 z-20 bg-neutral-50 text-[9px] uppercase tracking-wide text-neutral-500">
              <tr>
                <th className="w-6 px-2 py-1.5">
                  <input
                    type="checkbox"
                    aria-label="Tout sélectionner sur cette page"
                    checked={rowSelection.isAllSelected(pageItems.filter((op) => !isOperationComplete(op)).map((op) => op.id))}
                    onChange={() => rowSelection.toggleAll(pageItems.filter((op) => !isOperationComplete(op)).map((op) => op.id))}
                  />
                </th>
                <FilterableColumnHeader
                  label="Numéro"
                  values={distinctValues.numero}
                  selected={filters.numero ?? new Set()}
                  onToggle={(v) => toggleValue('numero', v)}
                  onClear={() => clearColumn('numero')}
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
                  label="Value date"
                  values={distinctValues.valueDate}
                  selected={filters.valueDate ?? new Set()}
                  onToggle={(v) => toggleValue('valueDate', v)}
                  onClear={() => clearColumn('valueDate')}
                />
                <FilterableColumnHeader
                  label="Échéance"
                  values={distinctValues.echeance}
                  selected={filters.echeance ?? new Set()}
                  onToggle={(v) => toggleValue('echeance', v)}
                  onClear={() => clearColumn('echeance')}
                />
                <FilterableColumnHeader
                  label="Devise"
                  values={distinctValues.devise}
                  selected={filters.devise ?? new Set()}
                  onToggle={(v) => toggleValue('devise', v)}
                  onClear={() => clearColumn('devise')}
                />
                <FilterableColumnHeader
                  label="Nominal"
                  align="right"
                  className="text-right"
                  values={distinctValues.nominal}
                  selected={filters.nominal ?? new Set()}
                  onToggle={(v) => toggleValue('nominal', v)}
                  onClear={() => clearColumn('nominal')}
                />
                <FilterableColumnHeader
                  label="Taux d'I (%)"
                  align="right"
                  className="text-right"
                  values={distinctValues.taux}
                  selected={filters.taux ?? new Set()}
                  onToggle={(v) => toggleValue('taux', v)}
                  onClear={() => clearColumn('taux')}
                />
                <FilterableColumnHeader
                  label="Base"
                  align="right"
                  className="text-right"
                  values={distinctValues.base}
                  selected={filters.base ?? new Set()}
                  onToggle={(v) => toggleValue('base', v)}
                  onClear={() => clearColumn('base')}
                />
                <FilterableColumnHeader
                  label="Durée"
                  align="right"
                  className="text-right"
                  values={distinctValues.duree}
                  selected={filters.duree ?? new Set()}
                  onToggle={(v) => toggleValue('duree', v)}
                  onClear={() => clearColumn('duree')}
                />
                <FilterableColumnHeader
                  label={interestLabel}
                  align="right"
                  className="text-right"
                  values={distinctValues.interets}
                  selected={filters.interets ?? new Set()}
                  onToggle={(v) => toggleValue('interets', v)}
                  onClear={() => clearColumn('interets')}
                />
                <FilterableColumnHeader
                  label={tvaLabel}
                  align="right"
                  className="text-right"
                  values={distinctValues.tva}
                  selected={filters.tva ?? new Set()}
                  onToggle={(v) => toggleValue('tva', v)}
                  onClear={() => clearColumn('tva')}
                />
                <FilterableColumnHeader
                  label="Int+TVA"
                  align="right"
                  className="text-right"
                  values={distinctValues.interetTva}
                  selected={filters.interetTva ?? new Set()}
                  onToggle={(v) => toggleValue('interetTva', v)}
                  onClear={() => clearColumn('interetTva')}
                />
                <FilterableColumnHeader
                  label="Montant global"
                  align="right"
                  className="text-right"
                  values={distinctValues.montantGlobal}
                  selected={filters.montantGlobal ?? new Set()}
                  onToggle={(v) => toggleValue('montantGlobal', v)}
                  onClear={() => clearColumn('montantGlobal')}
                />
                <FilterableColumnHeader
                  label="Nos SSI"
                  values={distinctValues.nosSsi}
                  selected={filters.nosSsi ?? new Set()}
                  onToggle={(v) => toggleValue('nosSsi', v)}
                  onClear={() => clearColumn('nosSsi')}
                />
                <FilterableColumnHeader
                  label="Reference"
                  values={distinctValues.reference}
                  selected={filters.reference ?? new Set()}
                  onToggle={(v) => toggleValue('reference', v)}
                  onClear={() => clearColumn('reference')}
                />
                <FilterableColumnHeader
                  label="Statut ops"
                  values={distinctValues.statutOps}
                  selected={filters.statutOps ?? new Set()}
                  onToggle={(v) => toggleValue('statutOps', v)}
                  onClear={() => clearColumn('statutOps')}
                />
                <FilterableColumnHeader
                  label="Dossier"
                  values={distinctValues.dossier}
                  selected={filters.dossier ?? new Set()}
                  onToggle={(v) => toggleValue('dossier', v)}
                  onClear={() => clearColumn('dossier')}
                />
                <FilterableColumnHeader
                  label="Collatéral"
                  values={distinctValues.collateral}
                  selected={filters.collateral ?? new Set()}
                  onToggle={(v) => toggleValue('collateral', v)}
                  onClear={() => clearColumn('collateral')}
                />
                <FilterableColumnHeader
                  label="Montant garanti"
                  align="right"
                  className="text-right"
                  values={distinctValues.montantGaranti}
                  selected={filters.montantGaranti ?? new Set()}
                  onToggle={(v) => toggleValue('montantGaranti', v)}
                  onClear={() => clearColumn('montantGaranti')}
                />
                {!isPib && (
                  <FilterableColumnHeader
                    label="Portage"
                    align="right"
                    className="text-right"
                    values={distinctValues.portage}
                    selected={filters.portage ?? new Set()}
                    onToggle={(v) => toggleValue('portage', v)}
                    onClear={() => clearColumn('portage')}
                  />
                )}
                {!isPib && (
                  <FilterableColumnHeader
                    label="Montant"
                    align="right"
                    className="text-right"
                    values={distinctValues.portageMontant}
                    selected={filters.portageMontant ?? new Set()}
                    onToggle={(v) => toggleValue('portageMontant', v)}
                    onClear={() => clearColumn('portageMontant')}
                  />
                )}
                <th className="px-2 py-2 font-semibold">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-100">
              {filteredRows.length === 0 ? (
                <tr>
                  <td colSpan={isPib ? 22 : 24} className="px-3 py-4 text-[11px] text-neutral-400">
                    Aucune opération ne correspond à ces filtres.
                  </td>
                </tr>
              ) : (
                pageItems.map((op, localIndex) => {
                  const index = (page - 1) * pageSize + localIndex
                  const d = computeOperationDerived(op)
                  const complete = isOperationComplete(op)
                  return (
                    <tr key={op.id} className="align-middle">
                      <td className="px-2 py-1.5">
                        {!complete && (
                          <input
                            type="checkbox"
                            aria-label={`Sélectionner l'opération ${op.reference}`}
                            checked={rowSelection.isSelected(op.id)}
                            onChange={() => rowSelection.toggle(op.id)}
                          />
                        )}
                      </td>
                      <td className="px-2 py-1.5 text-neutral-600">{index + 1}</td>
                      <td className="px-2 py-1.5 font-medium text-neutral-800">{op.contrepartieBic}</td>
                      <td className="px-2 py-1.5 text-neutral-600">{formatDateFr(op.tradeDate)}</td>
                      <td className="px-2 py-1.5 text-neutral-600">{formatDateFr(op.valueDate)}</td>
                      <td className="px-2 py-1.5 text-neutral-600">{formatDateFr(op.terminationDate)}</td>
                      <td className="px-2 py-1.5 text-neutral-600">{op.currency}</td>
                      <td className="px-2 py-1.5 text-right tabular-nums text-neutral-800">{formatAmount(op.montant)}</td>
                      <td className="px-2 py-1.5 text-right tabular-nums text-neutral-800">{formatPercent(op.tauxPct)}%</td>
                      <td className="px-2 py-1.5 text-right tabular-nums text-neutral-600">{op.baseInteret}</td>
                      <td className="px-2 py-1.5 text-right tabular-nums text-neutral-600">{d.duree}</td>
                      <td className="px-2 py-1.5 text-right tabular-nums text-neutral-800">{formatAmount(d.interets)}</td>
                      <td className="px-2 py-1.5 text-right tabular-nums text-neutral-600">{formatAmount(d.tva)}</td>
                      <td className="px-2 py-1.5 text-right tabular-nums text-neutral-600">{formatAmount(d.interetTva)}</td>
                      <td className="px-2 py-1.5 text-right tabular-nums font-semibold text-neutral-900">
                        {formatAmount(d.montantGlobal)}
                      </td>
                      <td className="px-2 py-1.5 text-neutral-600">{op.nosSsi || '—'}</td>
                      <td className="px-2 py-1.5 text-neutral-600">{op.reference}</td>
                      <td className="px-2 py-1.5">
                        <span
                          className={`rounded-[3px] border px-1.5 py-0.5 text-[9px] font-semibold ${
                            op.statutOps === 'confirme'
                              ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                              : 'border-amber-200 bg-amber-50 text-amber-700'
                          }`}
                        >
                          {op.statutOps === 'confirme' ? 'Confirmé' : 'Non confirmé'}
                        </span>
                      </td>
                      <td className="px-2 py-1.5">
                        <span
                          className={`rounded-[3px] border px-1.5 py-0.5 text-[9px] font-semibold ${
                            isOperationComplete(op)
                              ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                              : 'border-amber-200 bg-amber-50 text-amber-700'
                          }`}
                        >
                          {isOperationComplete(op) ? 'Complet' : 'Incomplet'}
                        </span>
                      </td>
                      <td className="px-2 py-1.5">
                        <span
                          className={`rounded-[3px] border px-1.5 py-0.5 text-[9px] font-semibold ${
                            op.collateral
                              ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                              : 'border-neutral-200 bg-neutral-50 text-neutral-500'
                          }`}
                        >
                          {op.collateral ? 'OUI' : 'NON'}
                        </span>
                      </td>
                      <td className="px-2 py-1.5 text-right tabular-nums text-neutral-600">
                        {op.collateral ? formatAmount(op.valeurCollateral) : '—'}
                      </td>
                      {!isPib &&
                        (() => {
                          const portage =
                            op.tauxRefinancementPct !== undefined
                              ? computeEibPortage(op.montant, op.tauxPct, op.tauxRefinancementPct, d.duree)
                              : null
                          return (
                            <>
                              <td className="px-2 py-1.5 text-right tabular-nums text-neutral-600">
                                {portage ? formatAmount(portage.margePortage) : '—'}
                              </td>
                              <td className="px-2 py-1.5 text-right tabular-nums text-neutral-600">
                                {portage ? formatAmount(portage.margePortageExtrapolee) : '—'}
                              </td>
                            </>
                          )
                        })()}
                      <td className="px-2 py-1.5">
                        <RowActionsMenu
                          title={`Opération ${op.reference}`}
                          actions={[
                            { key: 'details', label: 'Voir les détails', icon: EyeIcon, onClick: () => setDetailTargetId(op.id) },
                            { key: 'print', label: 'Imprimer', icon: PrinterIcon, onClick: () => printOperation(op) },
                            { key: 'mt320', label: 'Télécharger le bordereau MT320', icon: DownloadIcon, onClick: () => handleDownloadMt320(op) },
                            ...allowedSignatureSlots(op).map((slot) => ({
                              key: `sign-${slot}`,
                              label: `Signer (${SIGNATURE_SLOT_LABELS[slot]})`,
                              icon: PenIcon,
                              onClick: () => handleSign(op, slot),
                            })),
                            ...(isOperationComplete(op)
                              ? []
                              : [
                                  { key: 'edit', label: 'Modifier', icon: PenIcon, onClick: () => openEditForm(op) },
                                  {
                                    key: 'delete',
                                    label: 'Supprimer',
                                    icon: XIcon,
                                    tone: 'danger' as const,
                                    onClick: () => setDeleteTargetId(op.id),
                                  },
                                ]),
                          ]}
                        />
                      </td>
                    </tr>
                  )
                })
              )}
            </tbody>
            {filteredRows.length > 0 && (
              <tfoot className="sticky bottom-0 z-10 bg-neutral-100 text-[10.5px] font-semibold text-neutral-900">
                <tr>
                  <td className="px-2 py-2" colSpan={7}>
                    Sous-total ({filteredRows.length} opération{filteredRows.length > 1 ? 's' : ''})
                  </td>
                  <td className="px-2 py-2 text-right tabular-nums">{formatAmount(totauxRecap.totalMontant)}</td>
                  <td className="px-2 py-2" colSpan={3} />
                  <td className="px-2 py-2 text-right tabular-nums">{formatAmount(totauxRecap.totalInterets)}</td>
                  <td className="px-2 py-2" />
                  <td className="px-2 py-2 text-right tabular-nums">{formatAmount(totauxRecap.totalInteretsEtTva)}</td>
                  <td className="px-2 py-2 text-right tabular-nums">{formatAmount(totauxRecap.totalMontantGlobal)}</td>
                  <td className="px-2 py-2" colSpan={isPib ? 7 : 9} />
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
            itemLabel="opérations"
          />
        </div>
      </div>

      <Modal
        open={formOpen}
        onClose={closeForm}
        title={isPib ? (draft.id ? 'Modifier le prêt (MT320 PIB)' : 'Nouveau prêt — MT320 PIB') : draft.id ? 'Modifier l’emprunt (MT320 EIB)' : 'Nouvel emprunt — MT320 EIB'}
        widthClassName="w-[780px]"
      >
        <div className="flex flex-col gap-3">
          <Mt320Document
            sens={sens}
            reference={previewReference}
            contrepartieBic={draft.contrepartieBic}
            onContrepartieBicChange={(v) =>
              setDraft((d) => ({ ...d, contrepartieBic: v, appliquerTva: !isTvaExemptCounterparty(v) }))
            }
            currency={draft.currency}
            onCurrencyChange={(v) => setDraft((d) => ({ ...d, currency: v }))}
            tradeDate={draft.tradeDate}
            onTradeDateChange={(v) => setDraft((d) => ({ ...d, tradeDate: v }))}
            valueDate={draft.valueDate}
            onValueDateChange={(v) => setDraft((d) => ({ ...d, valueDate: v }))}
            terminationDate={draft.terminationDate}
            onTerminationDateChange={(v) => setDraft((d) => ({ ...d, terminationDate: v }))}
            montant={draft.montant}
            onMontantChange={(v) => setDraft((d) => ({ ...d, montant: v }))}
            tauxPct={draft.tauxPct}
            onTauxPctChange={(v) => setDraft((d) => ({ ...d, tauxPct: v }))}
            collateral={draft.collateral}
            onCollateralChange={(v) => setDraft((d) => ({ ...d, collateral: v }))}
            valeurCollateral={draft.valeurCollateral}
            onValeurCollateralChange={(v) => setDraft((d) => ({ ...d, valeurCollateral: v }))}
            nomCollateral={draft.nomCollateral}
            onNomCollateralChange={(v) => setDraft((d) => ({ ...d, nomCollateral: v }))}
            baseInteret={Number(draft.baseInteret) || 360}
            computed={previewComputed}
            ticketTresorerie={draft.ticketTresorerie}
          />

          <label className="flex flex-col gap-1 text-[10.5px] text-neutral-600">
            Référence Amplitude
            <input
              type="text"
              value={draft.ticketTresorerie}
              onChange={(e) => setDraft((d) => ({ ...d, ticketTresorerie: e.target.value }))}
              className="rounded border border-neutral-300 px-2 py-1.5 text-[11px] outline-none focus:border-brand-red"
            />
          </label>

          <div className="grid grid-cols-3 gap-3 rounded border border-neutral-200 bg-neutral-50 p-2.5">
            <label className="flex flex-col gap-1 text-[10.5px] text-neutral-600">
              Base d'intérêt
              <select
                value={draft.baseInteret}
                onChange={(e) => setDraft((d) => ({ ...d, baseInteret: e.target.value }))}
                className="rounded border border-neutral-300 bg-white px-2 py-1.5 text-[11px] outline-none focus:border-brand-red"
              >
                <option value="360">ACT/360</option>
                <option value="365">ACT/365</option>
              </select>
            </label>
            <div className="flex flex-col gap-1 text-[10.5px] text-neutral-600">
              <span className="flex items-center justify-between gap-2">
                TVA (%) — choix manuel (Cameroon uniquement)
                <label className="flex items-center gap-1.5 font-medium">
                  <input
                    type="checkbox"
                    checked={draft.appliquerTva}
                    onChange={(e) => setDraft((d) => ({ ...d, appliquerTva: e.target.checked }))}
                    className="h-3 w-3"
                  />
                  Appliquer la TVA
                </label>
              </span>
              <div className="rounded border border-neutral-200 bg-neutral-100 px-2 py-1.5 text-right text-[11px] tabular-nums text-neutral-500">
                {draft.appliquerTva && draft.currency.trim().toUpperCase() === 'XAF' ? '19,25' : '0'}
              </div>
            </div>
            <label className="flex flex-col gap-1 text-[10.5px] text-neutral-600">
              Statut Ops
              <select
                value={draft.statutOps}
                onChange={(e) => setDraft((d) => ({ ...d, statutOps: e.target.value as StatutOps }))}
                className="rounded border border-neutral-300 bg-white px-2 py-1.5 text-[11px] outline-none focus:border-brand-red"
              >
                <option value="non-confirme">Non confirmé</option>
                <option value="confirme">Confirmé</option>
              </select>
            </label>
          </div>

          {!isPib && (
            <div className="grid grid-cols-3 gap-3 rounded border border-neutral-200 bg-neutral-50 p-2.5">
              <label className="flex flex-col gap-1 text-[10.5px] text-neutral-600">
                Taux de refinancement (%)
                <input
                  type="text"
                  inputMode="decimal"
                  value={draft.tauxRefinancementPct}
                  onChange={(e) => setDraft((d) => ({ ...d, tauxRefinancementPct: e.target.value }))}
                  className="rounded border border-neutral-300 px-2 py-1.5 text-right text-[11px] tabular-nums outline-none focus:border-brand-red"
                />
              </label>
              <div className="flex flex-col gap-1 text-[10.5px] text-neutral-600">
                Portage (marge)
                <div className="rounded border border-neutral-200 bg-white px-2 py-1.5 text-right text-[11px] tabular-nums text-neutral-800">
                  {draft.tauxRefinancementPct.trim()
                    ? formatAmount(
                        computeEibPortage(
                          Number(draft.montant.replace(',', '.')) || 0,
                          Number(draft.tauxPct.replace(',', '.')) || 0,
                          Number(draft.tauxRefinancementPct.replace(',', '.')) || 0,
                          previewComputed.duree,
                        ).margePortage,
                      )
                    : '—'}
                </div>
              </div>
              <div className="flex flex-col gap-1 text-[10.5px] text-neutral-600">
                Montant (marge extrapolée)
                <div className="rounded border border-neutral-200 bg-white px-2 py-1.5 text-right text-[11px] tabular-nums text-neutral-800">
                  {draft.tauxRefinancementPct.trim()
                    ? formatAmount(
                        computeEibPortage(
                          Number(draft.montant.replace(',', '.')) || 0,
                          Number(draft.tauxPct.replace(',', '.')) || 0,
                          Number(draft.tauxRefinancementPct.replace(',', '.')) || 0,
                          previewComputed.duree,
                        ).margePortageExtrapolee,
                      )
                    : '—'}
                </div>
              </div>
            </div>
          )}

          <label className="flex flex-col gap-1 text-[10.5px] text-neutral-600">
            Nos SSI
            <input
              type="text"
              value={draft.nosSsi}
              onChange={(e) => setDraft((d) => ({ ...d, nosSsi: e.target.value }))}
              className="rounded border border-neutral-300 px-2 py-1.5 text-[11px] outline-none focus:border-brand-red"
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
              {draft.id ? 'Enregistrer' : 'Confirmer'}
            </button>
          </div>
        </div>
      </Modal>

      <ConfirmModal
        open={!!deleteTargetId}
        title="Supprimer l'opération"
        description={
          deleteTarget
            ? `L'opération "${deleteTarget.reference}" avec ${deleteTarget.contrepartieBic} sera définitivement supprimée.`
            : ''
        }
        confirmLabel="Supprimer"
        tone="danger"
        onCancel={() => setDeleteTargetId(null)}
        onConfirm={async () => {
          if (deleteTargetId) await removeOperation(deleteTargetId)
          setDeleteTargetId(null)
          toastSuccess("L'opération a été supprimée.", { title: 'EIB - PIB' })
        }}
      />

      <ConfirmModal
        open={bulkDeleteOpen}
        title="Supprimer les opérations sélectionnées"
        description={`${rowSelection.selectedCount} opération(s) sélectionnée(s) seront définitivement supprimées.`}
        confirmLabel={isBulkDeleting ? 'Suppression…' : 'Supprimer'}
        tone="danger"
        onCancel={() => setBulkDeleteOpen(false)}
        onConfirm={async () => {
          setIsBulkDeleting(true)
          try {
            const ids = [...rowSelection.selectedIds]
            await runWithConcurrency(ids, 6, (id) => removeOperation(id))
            rowSelection.clear()
            setBulkDeleteOpen(false)
            toastSuccess(`${ids.length} opération(s) supprimée(s).`, { title: 'EIB - PIB' })
          } finally {
            setIsBulkDeleting(false)
          }
        }}
      />

      <Modal
        open={!!detailTargetId}
        onClose={() => setDetailTargetId(null)}
        title={detailTarget ? `Détails — ${detailTarget.reference}` : 'Détails'}
        widthClassName="w-[780px]"
      >
        {detailTarget && (
          <div className="flex flex-col gap-3">
            <Mt320SignatureProgress op={detailTarget} />
            <Mt320DocumentView op={detailTarget} />
            {isOperationComplete(detailTarget) ? (
              <p className="self-end text-[10.5px] font-semibold text-emerald-700">
                Dossier complet — toutes les signatures ont été apposées, définitivement.
              </p>
            ) : (
              <div className="flex flex-wrap items-center justify-end gap-1.5">
                {allowedSignatureSlots(detailTarget).length === 0 && pendingSlots(detailTarget).length > 0 && (
                  <p className="text-[10px] italic text-neutral-400">
                    Aucun créneau ne correspond à votre rôle de signature — en attente d'un autre trésorier.
                  </p>
                )}
                {pendingSlots(detailTarget).length < SIGNATURE_SLOTS.length && (
                  <>
                    <button
                      type="button"
                      onClick={() => openReminderEmail(detailTarget)}
                      title="Envoie un e-mail aux trésoriers dont le créneau est encore en attente — la relance automatique toutes les 20 min démarre dès la signature de l'Opérateur"
                      className="flex items-center justify-center gap-1.5 rounded border border-neutral-300 px-3 py-1.5 text-[11px] font-medium text-neutral-600 hover:bg-neutral-50"
                    >
                      <SendIcon className="h-3 w-3" />
                      Relancer par e-mail
                    </button>
                    {isAdministratorRole(session.role) && (
                      <button
                        type="button"
                        onClick={() => void triggerReminderFlow(detailTarget)}
                        title="Déclenche immédiatement le flux de relance automatique des signatures toutes les 20 minutes."
                        className="flex items-center justify-center gap-1.5 rounded bg-brand-red px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-brand-red-dark"
                      >
                        <SendIcon className="h-3 w-3" />
                        Relance 20 min
                      </button>
                    )}
                  </>
                )}
                {allowedSignatureSlots(detailTarget).map((slot) => (
                  <button
                    key={slot}
                    type="button"
                    onClick={() => handleSign(detailTarget, slot)}
                    className="flex items-center justify-center gap-1.5 rounded bg-brand-red px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-brand-red-dark"
                  >
                    <PenIcon className="h-3 w-3" />
                    Signer ({SIGNATURE_SLOT_LABELS[slot]})
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </Modal>

      <PrintArea>{printTarget && <Mt320DocumentView op={printTarget} />}</PrintArea>

      {signModal}
    </div>
  )
}
