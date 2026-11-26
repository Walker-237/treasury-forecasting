import { useEffect, useMemo, useRef, useState } from 'react'
import { PageHeader } from '../components/treasury/PageHeader'
import { regulariserRetrocessions } from '../lib/retrocessionsSwap'
import { PageTabs } from '../components/treasury/PageTabs'
import { SidePanel } from '../components/SidePanel'
import { ConfirmModal } from '../components/ConfirmModal'
import { ImportPanel, type ImportPreviewRow } from '../components/treasury/ImportPanel'
import { RowActionsMenu } from '../components/treasury/RowActionsMenu'
import { BulkDeleteBar } from '../components/treasury/BulkDeleteBar'
import { useRowSelection } from '../lib/useRowSelection'
import { runWithConcurrency } from '../lib/runWithConcurrency'
import { PrintArea } from '../components/treasury/PrintArea'
import { usePrint } from '../components/treasury/usePrint'
import { TitreDetailView } from '../components/treasury/TitreDetailView'
import { formatDateFr, formatPercent } from '../components/treasury/format'
import { EyeIcon, PenIcon, PlusIcon, PrinterIcon, UploadIcon, XIcon } from '../components/icons'
import { computeTitreDerived, computeTotauxPortefeuille, type TitreComputed } from '../lib/titresCalc'
import {
  removeTitre,
  upsertTitre,
  useTitres,
  refreshTitres,
  isRefinancementEligibleNature,
  type Eligibilite,
  type Titre,
} from '../lib/titres'
import { removeTitreClient, upsertTitreClient, useTitresClients, refreshTitresClients } from '../lib/titresClients'
import { usePagination, SHOW_ALL } from '../lib/usePagination'
import { Pagination } from '../components/treasury/Pagination'
import { FilterableColumnHeader } from '../components/treasury/FilterableColumnHeader'
import { useColumnFilters } from '../lib/useColumnFilters'
import { toastError, toastInfo, toastSuccess } from '../lib/toast'
import { downloadImportErrorReport, type ImportFieldError } from '../components/treasury/importExport'
import { downloadBlankTitresTemplate, exportTitresToTemplate, parseTitresFromFile } from '../lib/titresTemplateIO'
import {
  SENS_META,
  indisponibiliteParCodeIsin,
  useOperationsTitres,
  type Indisponibilite,
} from '../lib/operationsTitres'
import { CEMAC_COUNTRIES } from '../lib/cemacCountries'

/** A titre with its report-date-dependent derived columns precomputed once, so both the
 * column-filter accessors and the row rendering read the same values instead of recomputing. */
interface TitreRow extends Titre {
  derived: TitreComputed
  /**
   * Indisponibilité DÉRIVÉE des opérations sur titres à la date d'arrêté —
   * jamais stockée sur le titre. Un flag persisté supposerait quelqu'un pour
   * l'écrire le jour de la mise en pension et le lever le jour de la
   * rétrocession ; Power Apps n'a pas d'ordonnanceur pour ça, alors que la
   * dérivation est exacte à chaque ouverture de l'écran. Undefined = titre
   * disponible. Toujours undefined sur le compte client (la règle ne vise
   * que le compte propre).
   */
  indispo?: Indisponibilite
}

const IMPORT_COLUMNS = ['Nature du titre', 'Émetteur', 'Code ISIN', 'Montant', 'Date de valeur', 'Échéance', 'Taux', 'Éligibilité', 'Contrepartie']

interface TitreImportRow {
  natureDuTitre: string
  emetteur: string
  codeIsin: string
  montant: number
  dateDeValeur: string | null
  echeance: string | null
  taux: number
  prixAcquisitionPct: number
  eligibiliteRefinancement: Eligibilite
  natureRefinancement: string
  montantEffetCommerce: number
  montantGarantie: number
  contrepartieDecotePct: number
  montantCash: number
  contrepartie: string
  fieldErrors: ImportFieldError[]
}

/** Wraps a parsed template row (already validated by parseTitresFromFile) in the preview-table shape. */
function toImportRow(t: Omit<Titre, 'id'>): TitreImportRow {
  return { ...t, fieldErrors: [] }
}

interface DraftTitre {
  id?: string
  natureDuTitre: string
  emetteur: string
  codeIsin: string
  montant: string
  dateDeValeur: string
  nouvelleDateValeur: string
  echeance: string
  taux: string
  prixAcquisitionPct: string
  natureRefinancement: string
  montantEffetCommerce: string
  montantGarantie: string
  contrepartieDecotePct: string
  montantCash: string
  contrepartie: string
}

const EMPTY_DRAFT: DraftTitre = {
  natureDuTitre: '',
  emetteur: '',
  codeIsin: '',
  montant: '',
  dateDeValeur: '',
  nouvelleDateValeur: '',
  echeance: '',
  taux: '',
  prixAcquisitionPct: '100',
  natureRefinancement: '',
  montantEffetCommerce: '',
  montantGarantie: '',
  contrepartieDecotePct: '',
  montantCash: '',
  contrepartie: '',
}

function todayIso(): string {
  const now = new Date()
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
}

function formatAmount(value: number): string {
  return new Intl.NumberFormat('fr-FR').format(Math.round(value))
}

export type CompteTitres = 'propre' | 'client'

const LIBELLE_COMPTE: Record<CompteTitres, string> = {
  propre: 'Compte propre',
  client: 'Compte client',
}

const COMPTES: CompteTitres[] = ['propre', 'client']

interface PortefeuilleTitresPageProps {
  /** Onglet ouvert à l'arrivée — voir lib/titres.ts (propre) et
   * lib/titresClients.ts (client) : deux stores et deux clés localStorage
   * entièrement séparés, jamais fusionnés. Les deux comptes sont désormais
   * deux onglets d'un même écran, et non deux entrées de navigation. */
  compteInitial?: CompteTitres
}

export function PortefeuilleTitresPage({ compteInitial = 'propre' }: PortefeuilleTitresPageProps) {
  const [account, setAccount] = useState<CompteTitres>(compteInitial)

  // Les deux stores sont toujours souscrits (règles des hooks) ; un seul est
  // utilisé à la fois, selon l'onglet actif.
  const titresPropre = useTitres()
  const titresClients = useTitresClients()
  const titres = account === 'client' ? titresClients : titresPropre
  const upsertTitreForAccount = account === 'client' ? upsertTitreClient : upsertTitre
  const removeTitreForAccount = account === 'client' ? removeTitreClient : removeTitre
  const refreshTitresForAccount = account === 'client' ? refreshTitresClients : refreshTitres
  const pageTitle = 'Portefeuille titres'
  const [reportDate, setReportDate] = useState(todayIso())
  const operations = useOperationsTitres()

  // Retours de swap échus, appliqués à l'ouverture de l'écran — Power Apps n'a
  // pas d'ordonnanceur, voir retrocessionsSwap.ts. Une seule fois par montage.
  const regularisationFaite = useRef(false)
  useEffect(() => {
    if (regularisationFaite.current) return
    if (operations.length === 0 || titres.length === 0) return
    regularisationFaite.current = true
    void regulariserRetrocessions(operations, titres).then(({ appliquees }) => {
      if (appliquees > 0) {
        toastSuccess(`${appliquees} titre(s) revenu(s) au portefeuille après rétrocession.`, {
          title: 'Rétrocession',
        })
      }
    })
  }, [operations, titres])
  const [afficherEngages, setAfficherEngages] = useState(false)
  const [draft, setDraft] = useState<DraftTitre>(EMPTY_DRAFT)
  const [formOpen, setFormOpen] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)
  const [deleteTargetId, setDeleteTargetId] = useState<string | null>(null)
  const rowSelection = useRowSelection()
  const [bulkDeleteOpen, setBulkDeleteOpen] = useState(false)
  const [isBulkDeleting, setIsBulkDeleting] = useState(false)
  // PortefeuilleTitresPage is reused for both accounts (propre/client) via a
  // prop, not a remount — propre and client titres can share numeric-string
  // ids, so a selection made on one account must not silently carry over
  // and appear "selected" for an unrelated record on the other.
  //
  // Changer d'onglet ne remonte pas le composant : la sélection et les filtres
  // de colonne doivent donc être remis à zéro à la main. Les titres propres et
  // clients peuvent partager des identifiants numériques, donc une sélection
  // faite sur un compte désignerait sinon un enregistrement sans rapport sur
  // l'autre ; et une valeur filtrée sur un compte n'existe en général pas sur
  // le second, ce qui donnerait un tableau vide sans raison apparente.
  useEffect(() => {
    rowSelection.clear()
    resetFilters()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [account])

  const sorted = useMemo(() => [...titres].sort((a, b) => (a.echeance < b.echeance ? -1 : 1)), [titres])


  // Index « code ISIN -> indisponibilité » à la date d'arrêté.
  //
  // Limité à la PENSION LIVRÉE. Le swap et la vente réduisent désormais
  // réellement le montant de la ligne : le solde restant est libre, et le
  // marquer indisponible en plus le masquait à tort — engager 500 millions
  // faisait disparaître toute la ligne. La pension, elle, ne réduit rien :
  // le titre reste au bilan pour son montant plein, et c'est ce marquage qui
  // signale qu'il n'est plus mobilisable.
  const indispoIndex = useMemo(
    () =>
      account === 'propre'
        ? indisponibiliteParCodeIsin(
            operations.filter((op) => SENS_META[op.sens].famille === 'pension'),
            reportDate,
          )
        : new Map<string, Indisponibilite>(),
    [operations, reportDate, account],
  )

  // --- Filters ---
  const [search, setSearch] = useState('')
  const [filterNature, setFilterNature] = useState<'all' | string>('all')
  const [filterEmetteur, setFilterEmetteur] = useState<'all' | string>('all')
  const [filterEligibilite, setFilterEligibilite] = useState<'all' | Eligibilite>('all')
  const [periodStart, setPeriodStart] = useState('')
  const [periodEnd, setPeriodEnd] = useState('')

  const natureOptions = useMemo(() => Array.from(new Set(titres.map((t) => t.natureDuTitre).filter(Boolean))), [titres])
  // Derived from the data itself (like natureOptions), not hardcoded to CEMAC_COUNTRIES —
  // a titre saved before this dropdown existed, or imported from a file with free text,
  // can carry an émetteur outside the 6-country list, and that value must stay filterable.
  const emetteurOptions = useMemo(() => Array.from(new Set(titres.map((t) => t.emetteur).filter(Boolean))), [titres])

  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase()
    return sorted
      .filter(
        (t) =>
          !term ||
          t.natureDuTitre.toLowerCase().includes(term) ||
          t.emetteur.toLowerCase().includes(term) ||
          t.codeIsin.toLowerCase().includes(term) ||
          t.contrepartie.toLowerCase().includes(term),
      )
      .filter((t) => filterNature === 'all' || t.natureDuTitre === filterNature)
      .filter((t) => filterEmetteur === 'all' || t.emetteur === filterEmetteur)
      .filter((t) => filterEligibilite === 'all' || t.eligibiliteRefinancement === filterEligibilite)
      .filter((t) => {
        if (!periodStart && !periodEnd) return true
        if (periodStart && t.echeance < periodStart) return false
        if (periodEnd && t.echeance > periodEnd) return false
        return true
      })
  }, [sorted, search, filterNature, filterEmetteur, filterEligibilite, periodStart, periodEnd])

  // Report-date-dependent derived columns computed once per (already search/dropdown-narrowed)
  // row, so both the per-column filter accessors below and the table body reuse the same values.
  const rowsWithDerived = useMemo<TitreRow[]>(
    () =>
      filtered
        .map((t) => ({
          ...t,
          derived: computeTitreDerived(t, reportDate),
          indispo: indispoIndex.get(t.codeIsin.trim().toUpperCase()),
        }))
        // Un titre engagé sort du tableau au lieu d'y rester grisé : il n'est
        // plus mobilisable, et le laisser visible inviterait à l'engager deux
        // fois. Il réapparaît dès que l'opération est rétrocédée, ou tout de
        // suite si l'on demande à voir les engagés.
        .filter((r) => afficherEngages || !r.indispo),
    [filtered, reportDate, indispoIndex, afficherEngages],
  )

  const columnAccessors = useMemo(
    () => ({
      natureDuTitre: (r: TitreRow) => r.natureDuTitre,
      emetteur: (r: TitreRow) => r.emetteur,
      codeIsin: (r: TitreRow) => r.codeIsin,
      montant: (r: TitreRow) => formatAmount(r.montant),
      dateDeValeur: (r: TitreRow) => r.dateDeValeur,
      echeance: (r: TitreRow) => r.echeance,
      annee: (r: TitreRow) => String(r.derived.annee),
      taux: (r: TitreRow) => `${formatPercent(r.taux)}%`,
      prixAcquisitionPct: (r: TitreRow) => `${formatPercent(r.prixAcquisitionPct)}%`,
      joursCourus: (r: TitreRow) => String(r.derived.joursCourus),
      joursCourusFinAnnee: (r: TitreRow) => String(r.derived.joursCourusFinAnnee),
      dureeResiduelle: (r: TitreRow) => String(r.derived.dureeResiduelle),
      rendement: (r: TitreRow) => `${formatPercent(r.derived.rendement)}%`,
      duration: (r: TitreRow) => String(r.derived.duration),
      eligibiliteRefinancement: (r: TitreRow) => r.eligibiliteRefinancement,
      natureRefinancement: (r: TitreRow) => r.natureRefinancement,
      montantEffetCommerce: (r: TitreRow) => formatAmount(r.montantEffetCommerce),
      montantGarantie: (r: TitreRow) => formatAmount(r.montantGarantie),
      contrepartieDecotePct: (r: TitreRow) => `${formatPercent(r.contrepartieDecotePct)}%`,
      montantCash: (r: TitreRow) => formatAmount(r.montantCash),
      contrepartie: (r: TitreRow) => r.contrepartie,
      disponibilite: (r: TitreRow) => (r.indispo ? 'Indisponible' : 'Disponible'),
      nouvelleDateValeur: (r: TitreRow) => r.nouvelleDateValeur ?? '',
    }),
    [],
  )

  const {
    filteredRows: filteredTitres,
    distinctValues,
    filters: columnFilters,
    toggleValue,
    clearColumn,
    resetAll,
    hasActiveFilters: hasColumnFilters,
  } = useColumnFilters(rowsWithDerived, columnAccessors)

  const hasActiveFilters =
    !!search ||
    filterNature !== 'all' ||
    filterEmetteur !== 'all' ||
    filterEligibilite !== 'all' ||
    !!periodStart ||
    !!periodEnd ||
    hasColumnFilters
  const resetFilters = () => {
    setSearch('')
    setFilterNature('all')
    setFilterEmetteur('all')
    setFilterEligibilite('all')
    setPeriodStart('')
    setPeriodEnd('')
    resetAll()
  }

  const { pageItems, page, pageCount, pageSize, setPage, setPageSize, totalCount, rangeStart, rangeEnd } = usePagination(filteredTitres, SHOW_ALL, 'portefeuille-titres')
  const deleteTarget = deleteTargetId ? titres.find((t) => t.id === deleteTargetId) : undefined

  const [detailTargetId, setDetailTargetId] = useState<string | null>(null)
  const detailTarget = detailTargetId ? titres.find((t) => t.id === detailTargetId) : undefined
  const { target: printTarget, print: printTitre } = usePrint<Titre>()

  // --- Excel export / import ---
  const [importOpen, setImportOpen] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [importRows, setImportRows] = useState<TitreImportRow[]>([])
  const [importFileName, setImportFileName] = useState<string | null>(null)
  const [importParseError, setImportParseError] = useState<string | null>(null)
  const [isImportSubmitting, setIsImportSubmitting] = useState(false)
  const [importResultMessage, setImportResultMessage] = useState<string | null>(null)

  const handleExport = async () => {
    try {
      await exportTitresToTemplate(sorted, reportDate, account === 'client' ? 'clients' : 'propre')
      toastSuccess('Le portefeuille a été exporté selon le modèle Portefeuille titres.', { title: 'Export' })
    } catch (err) {
      console.error('Failed to export titres', err)
      toastError("Échec de l'export Excel.", { title: 'Export' })
    }
  }

  const handleDownloadTemplate = async () => {
    try {
      await downloadBlankTitresTemplate()
      toastSuccess('Le modèle a été téléchargé.', { title: 'Export' })
    } catch (err) {
      console.error('Failed to download titres template', err)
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
      const { titres: parsedTitres, warnings, error } = await parseTitresFromFile(file)
      if (error) {
        setImportParseError(error)
        setImportRows([])
        return
      }
      if (parsedTitres.length === 0) {
        setImportParseError('Aucun titre trouvé dans le fichier (colonnes A à V, lignes 10 à 138).')
        setImportRows([])
        return
      }
      if (warnings.length > 0) {
        toastInfo(`${warnings.length} ligne(s) ignorée(s) — voir la console pour le détail.`, { title: 'Import' })
        warnings.forEach((w) => console.warn(w))
      }
      setImportRows(parsedTitres.map(toImportRow))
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
    downloadImportErrorReport(errors, `Erreurs_import_portefeuille_titres_${importFileName ?? 'fichier'}.xlsx`)
    toastInfo('Le rapport d\'erreurs a été téléchargé.', { title: 'Import' })
  }

  const handleImportConfirm = async () => {
    setIsImportSubmitting(true)
    const validRows = importRows.filter((r) => r.fieldErrors.length === 0)
    for (const r of validRows) {
      try {
        // skipReload: writing N rows one at a time already takes a while —
        // refetching the whole list after EVERY row on top of that turned a
        // 30-row import into 30 creates + 30 full-list-refetches. Batch
        // callers refresh once at the end instead (see refreshTitres).
        await upsertTitreForAccount(
          {
            natureDuTitre: r.natureDuTitre,
            emetteur: r.emetteur,
            codeIsin: r.codeIsin,
            montant: r.montant,
            dateDeValeur: r.dateDeValeur as string,
            echeance: r.echeance as string,
            taux: r.taux,
            prixAcquisitionPct: r.prixAcquisitionPct,
            eligibiliteRefinancement: r.eligibiliteRefinancement,
            natureRefinancement: r.natureRefinancement,
            montantEffetCommerce: r.montantEffetCommerce,
            montantGarantie: r.montantGarantie,
            contrepartieDecotePct: r.contrepartieDecotePct,
            montantCash: r.montantCash,
            contrepartie: r.contrepartie,
          },
          { skipReload: true },
        )
      } catch (err) {
        console.error('Failed to import titre', r, err)
      }
    }
    await refreshTitresForAccount()
    setIsImportSubmitting(false)
    setImportResultMessage(`${validRows.length} titre(s) importé(s).`)
    const remaining = importRows.filter((r) => r.fieldErrors.length > 0)
    setImportRows(remaining)
    if (remaining.length > 0) {
      toastError(`${validRows.length} titre(s) importé(s), ${remaining.length} en erreur — voir le rapport.`, { title: 'Import partiel' })
    } else {
      toastSuccess(`${validRows.length} titre(s) importé(s) avec succès.`, { title: 'Import' })
    }
  }

  const importPreviewRows: ImportPreviewRow[] = importRows.map((r) => ({
    cells: [
      r.natureDuTitre,
      r.emetteur,
      r.codeIsin,
      r.montant ? String(r.montant) : '',
      r.dateDeValeur ?? '',
      r.echeance ?? '',
      r.taux ? `${formatPercent(r.taux)}%` : '',
      r.eligibiliteRefinancement,
      r.contrepartie,
    ],
    errors: r.fieldErrors.map((e) => e.message),
  }))

  const openCreateForm = () => {
    setDraft(EMPTY_DRAFT)
    setFormError(null)
    setFormOpen(true)
  }

  const openEditForm = (t: Titre) => {
    setDraft({
      id: t.id,
      natureDuTitre: t.natureDuTitre,
      emetteur: t.emetteur,
      codeIsin: t.codeIsin,
      montant: String(t.montant),
      dateDeValeur: t.dateDeValeur,
      nouvelleDateValeur: t.nouvelleDateValeur ?? '',
      echeance: t.echeance,
      taux: String(t.taux),
      prixAcquisitionPct: String(t.prixAcquisitionPct),
      natureRefinancement: t.natureRefinancement,
      montantEffetCommerce: String(t.montantEffetCommerce),
      montantGarantie: String(t.montantGarantie),
      contrepartieDecotePct: String(t.contrepartieDecotePct),
      montantCash: String(t.montantCash),
      contrepartie: t.contrepartie,
    })
    setFormError(null)
    setFormOpen(true)
  }

  const closeForm = () => {
    setFormOpen(false)
    setFormError(null)
  }

  const submitForm = async () => {
    if (!draft.natureDuTitre.trim()) {
      setFormError('La nature du titre est requise.')
      return
    }
    const montant = Number(draft.montant.replace(',', '.'))
    if (!Number.isFinite(montant) || montant <= 0) {
      setFormError('Montant invalide.')
      return
    }
    if (!draft.dateDeValeur || !draft.echeance) {
      setFormError('Date de valeur et échéance requises.')
      return
    }
    if (draft.echeance < draft.dateDeValeur) {
      setFormError("L'échéance doit être postérieure à la date de valeur.")
      return
    }
    const taux = Number(draft.taux.replace(',', '.')) || 0
    const prixAcquisitionPct = Number(draft.prixAcquisitionPct.replace(',', '.')) || 100

    try {
      await upsertTitreForAccount({
        id: draft.id,
        natureDuTitre: draft.natureDuTitre.trim(),
        emetteur: draft.emetteur.trim(),
        codeIsin: draft.codeIsin.trim(),
        montant,
        dateDeValeur: draft.dateDeValeur,
        nouvelleDateValeur: draft.nouvelleDateValeur || undefined,
        echeance: draft.echeance,
        taux,
        prixAcquisitionPct,
        eligibiliteRefinancement: isRefinancementEligibleNature(draft.natureDuTitre) ? 'OUI' : 'NON',
        natureRefinancement: draft.natureRefinancement.trim(),
        montantEffetCommerce: Number(draft.montantEffetCommerce.replace(',', '.')) || 0,
        montantGarantie: Number(draft.montantGarantie.replace(',', '.')) || 0,
        contrepartieDecotePct: Number(draft.contrepartieDecotePct.replace(',', '.')) || 0,
        montantCash: Number(draft.montantCash.replace(',', '.')) || 0,
        contrepartie: draft.contrepartie.trim(),
      })
      toastSuccess(draft.id ? 'Le titre a été mis à jour.' : 'Le titre a été créé.', { title: pageTitle })
      closeForm()
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "L'enregistrement a échoué.")
    }
  }

  const totaux = useMemo(() => computeTotauxPortefeuille(sorted, reportDate), [sorted, reportDate])

  // Nombre de lignes retirées du tableau parce qu'engagées, pour que leur
  // disparition soit annoncée plutôt que subie.
  const nbEngages = useMemo(
    () => (account === 'propre' ? filtered.filter((t) => indispoIndex.has(t.codeIsin.trim().toUpperCase())).length : 0),
    [filtered, indispoIndex, account],
  )
  const finAnneeLabel = `Jours courus au 31/12/${new Date(reportDate).getFullYear()}`

  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      <PageHeader title={pageTitle} badge="Trésorerie" onExport={handleExport} />

      <PageTabs
        tabs={COMPTES.map((c) => ({ id: c, label: LIBELLE_COMPTE[c] }))}
        activeTab={account}
        onTabChange={(id) => setAccount(id as CompteTitres)}
      />

      {account === 'propre' && nbEngages > 0 ? (
        <div className="flex items-center gap-2 border-b border-amber-200 bg-amber-50 px-4 py-1.5 text-[10.5px] text-amber-900">
          <span>
            {nbEngages} titre(s) engagé(s) — swap, prêt, pension ou cession — {afficherEngages ? 'affichés' : 'retirés'} du
            portefeuille mobilisable.
          </span>
          <label className="ml-auto flex cursor-pointer items-center gap-1.5 font-medium">
            <input
              type="checkbox"
              checked={afficherEngages}
              onChange={(e) => setAfficherEngages(e.target.checked)}
              className="h-3 w-3 accent-amber-700"
            />
            Afficher les titres engagés
          </label>
        </div>
      ) : null}

      <div className="flex flex-1 flex-col overflow-y-auto bg-neutral-50/55 p-4">
        <div className="flex items-center justify-between px-1 pb-3">
          <div>
            <h2 className="text-[12px] font-bold uppercase tracking-wide text-neutral-900">
              État des titres au :
            </h2>
            <input
              type="date"
              value={reportDate}
              onChange={(e) => setReportDate(e.target.value)}
              className="mt-1 rounded border border-neutral-300 px-2 py-1 text-[11px] outline-none focus:border-brand-red"
            />
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setImportOpen((v) => !v)}
              className="flex items-center gap-1 rounded border border-neutral-300 bg-white px-3 py-1.5 text-[11px] font-semibold text-neutral-700 hover:bg-neutral-50"
            >
              <UploadIcon className="h-3 w-3" />
              Importer un fichier Excel
            </button>
            <button
              type="button"
              onClick={openCreateForm}
              className="flex items-center gap-1 rounded bg-brand-red px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-brand-red-dark"
            >
              <PlusIcon className="h-3 w-3" />
              Ajouter un titre
            </button>
          </div>
        </div>

        {importOpen && (
          <div className="pb-3">
            <ImportPanel
              open={importOpen}
              onClose={closeImport}
              title={`Import Excel — ${pageTitle}`}
              description="Importez un fichier basé sur le modèle Portefeuille titres : chaque ligne remplie (Nature du titre, Émetteur, Code ISIN, Montant, Date de valeur, Échéance, Taux, Prix d'acquisition, Éligibilité au refinancement, Nature du refinancement, Montant effet de commerce, Montant affecté en garantie, Montant du cash, Contrepartie) devient un titre."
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

        <div className="mb-3 flex flex-wrap items-end gap-2 rounded border border-neutral-200 bg-white p-2.5">
          <label className="flex min-w-[160px] flex-1 flex-col gap-1 text-[10px] font-medium text-neutral-600">
            Rechercher
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Émetteur, ISIN, contrepartie…"
              className="rounded border border-neutral-300 px-2 py-1 text-[10.5px] outline-none focus:border-brand-red"
            />
          </label>
          <label className="flex flex-col gap-1 text-[10px] font-medium text-neutral-600">
            Nature
            <select
              value={filterNature}
              onChange={(e) => setFilterNature(e.target.value)}
              className="rounded border border-neutral-300 bg-white px-2 py-1 text-[10.5px] outline-none focus:border-brand-red"
            >
              <option value="all">Toutes</option>
              {natureOptions.map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-[10px] font-medium text-neutral-600">
            Émetteur
            <select
              value={filterEmetteur}
              onChange={(e) => setFilterEmetteur(e.target.value)}
              className="rounded border border-neutral-300 bg-white px-2 py-1 text-[10.5px] outline-none focus:border-brand-red"
            >
              <option value="all">Tous</option>
              {emetteurOptions.map((e) => (
                <option key={e} value={e}>
                  {e}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-[10px] font-medium text-neutral-600">
            Éligibilité
            <select
              value={filterEligibilite}
              onChange={(e) => setFilterEligibilite(e.target.value as typeof filterEligibilite)}
              className="rounded border border-neutral-300 bg-white px-2 py-1 text-[10.5px] outline-none focus:border-brand-red"
            >
              <option value="all">Toutes</option>
              <option value="OUI">OUI</option>
              <option value="NON">NON</option>
            </select>
          </label>
          <label className="flex flex-col gap-1 text-[10px] font-medium text-neutral-600">
            Échéance du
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
          <span className="ml-auto text-[10px] text-neutral-400">{filteredTitres.length} titre(s)</span>
        </div>

        <div className="rounded border border-neutral-200 bg-white">
          <BulkDeleteBar
            count={rowSelection.selectedCount}
            onDelete={() => setBulkDeleteOpen(true)}
            onClear={rowSelection.clear}
            itemLabel="titre(s)"
          />
          <div className="overflow-auto">
            <table className="w-full text-left text-[10.5px]">
            <thead className="sticky top-0 z-20 bg-neutral-50 text-[9px] uppercase tracking-wide text-neutral-500">
              <tr>
                <th className="w-6 px-2 py-1.5">
                  <input
                    type="checkbox"
                    aria-label="Tout sélectionner sur cette page"
                    checked={rowSelection.isAllSelected(pageItems.map((t) => t.id))}
                    onChange={() => rowSelection.toggleAll(pageItems.map((t) => t.id))}
                  />
                </th>
                <FilterableColumnHeader
                  label="Nature du titre"
                  values={distinctValues.natureDuTitre}
                  selected={columnFilters.natureDuTitre ?? new Set()}
                  onToggle={(v) => toggleValue('natureDuTitre', v)}
                  onClear={() => clearColumn('natureDuTitre')}
                />
                <FilterableColumnHeader
                  label="Émetteur"
                  values={distinctValues.emetteur}
                  selected={columnFilters.emetteur ?? new Set()}
                  onToggle={(v) => toggleValue('emetteur', v)}
                  onClear={() => clearColumn('emetteur')}
                />
                <FilterableColumnHeader
                  label="Code ISIN"
                  values={distinctValues.codeIsin}
                  selected={columnFilters.codeIsin ?? new Set()}
                  onToggle={(v) => toggleValue('codeIsin', v)}
                  onClear={() => clearColumn('codeIsin')}
                />
                <FilterableColumnHeader
                  label="Montant"
                  align="right"
                  className="text-right"
                  values={distinctValues.montant}
                  selected={columnFilters.montant ?? new Set()}
                  onToggle={(v) => toggleValue('montant', v)}
                  onClear={() => clearColumn('montant')}
                />
                <FilterableColumnHeader
                  label="Date de valeur"
                  values={distinctValues.dateDeValeur}
                  selected={columnFilters.dateDeValeur ?? new Set()}
                  onToggle={(v) => toggleValue('dateDeValeur', v)}
                  onClear={() => clearColumn('dateDeValeur')}
                />
                <FilterableColumnHeader
                  label="Nouvelle date de valeur"
                  values={distinctValues.nouvelleDateValeur}
                  selected={columnFilters.nouvelleDateValeur ?? new Set()}
                  onToggle={(v) => toggleValue('nouvelleDateValeur', v)}
                  onClear={() => clearColumn('nouvelleDateValeur')}
                />
                <FilterableColumnHeader
                  label="Échéance"
                  values={distinctValues.echeance}
                  selected={columnFilters.echeance ?? new Set()}
                  onToggle={(v) => toggleValue('echeance', v)}
                  onClear={() => clearColumn('echeance')}
                />
                <FilterableColumnHeader
                  label="Année"
                  align="right"
                  className="text-right"
                  values={distinctValues.annee}
                  selected={columnFilters.annee ?? new Set()}
                  onToggle={(v) => toggleValue('annee', v)}
                  onClear={() => clearColumn('annee')}
                />
                <FilterableColumnHeader
                  label="Taux"
                  align="right"
                  className="text-right"
                  values={distinctValues.taux}
                  selected={columnFilters.taux ?? new Set()}
                  onToggle={(v) => toggleValue('taux', v)}
                  onClear={() => clearColumn('taux')}
                />
                <FilterableColumnHeader
                  label="Prix d'acquisition (%)"
                  align="right"
                  className="text-right"
                  values={distinctValues.prixAcquisitionPct}
                  selected={columnFilters.prixAcquisitionPct ?? new Set()}
                  onToggle={(v) => toggleValue('prixAcquisitionPct', v)}
                  onClear={() => clearColumn('prixAcquisitionPct')}
                />
                <FilterableColumnHeader
                  label="Jours courus"
                  align="right"
                  className="text-right"
                  values={distinctValues.joursCourus}
                  selected={columnFilters.joursCourus ?? new Set()}
                  onToggle={(v) => toggleValue('joursCourus', v)}
                  onClear={() => clearColumn('joursCourus')}
                />
                <FilterableColumnHeader
                  label={finAnneeLabel}
                  align="right"
                  className="text-right"
                  values={distinctValues.joursCourusFinAnnee}
                  selected={columnFilters.joursCourusFinAnnee ?? new Set()}
                  onToggle={(v) => toggleValue('joursCourusFinAnnee', v)}
                  onClear={() => clearColumn('joursCourusFinAnnee')}
                />
                <FilterableColumnHeader
                  label="Durée résiduelle (jours)"
                  align="right"
                  className="text-right"
                  values={distinctValues.dureeResiduelle}
                  selected={columnFilters.dureeResiduelle ?? new Set()}
                  onToggle={(v) => toggleValue('dureeResiduelle', v)}
                  onClear={() => clearColumn('dureeResiduelle')}
                />
                <FilterableColumnHeader
                  label="Rendement"
                  align="right"
                  className="text-right"
                  values={distinctValues.rendement}
                  selected={columnFilters.rendement ?? new Set()}
                  onToggle={(v) => toggleValue('rendement', v)}
                  onClear={() => clearColumn('rendement')}
                />
                <FilterableColumnHeader
                  label="Duration (en jours)"
                  align="right"
                  className="text-right"
                  values={distinctValues.duration}
                  selected={columnFilters.duration ?? new Set()}
                  onToggle={(v) => toggleValue('duration', v)}
                  onClear={() => clearColumn('duration')}
                />
                <th className="px-2 py-2" aria-hidden="true" />
                <FilterableColumnHeader
                  label="Éligibilité au refinancement"
                  values={distinctValues.eligibiliteRefinancement}
                  selected={columnFilters.eligibiliteRefinancement ?? new Set()}
                  onToggle={(v) => toggleValue('eligibiliteRefinancement', v)}
                  onClear={() => clearColumn('eligibiliteRefinancement')}
                />
                <FilterableColumnHeader
                  label="Nature du refinancement"
                  values={distinctValues.natureRefinancement}
                  selected={columnFilters.natureRefinancement ?? new Set()}
                  onToggle={(v) => toggleValue('natureRefinancement', v)}
                  onClear={() => clearColumn('natureRefinancement')}
                />
                <FilterableColumnHeader
                  label="Montant effet de commerce"
                  align="right"
                  className="text-right"
                  values={distinctValues.montantEffetCommerce}
                  selected={columnFilters.montantEffetCommerce ?? new Set()}
                  onToggle={(v) => toggleValue('montantEffetCommerce', v)}
                  onClear={() => clearColumn('montantEffetCommerce')}
                />
                <FilterableColumnHeader
                  label="Montant affecté en garantie"
                  align="right"
                  className="text-right"
                  values={distinctValues.montantGarantie}
                  selected={columnFilters.montantGarantie ?? new Set()}
                  onToggle={(v) => toggleValue('montantGarantie', v)}
                  onClear={() => clearColumn('montantGarantie')}
                />
                <FilterableColumnHeader
                  label="Contrepartie décote"
                  align="right"
                  className="text-right"
                  values={distinctValues.contrepartieDecotePct}
                  selected={columnFilters.contrepartieDecotePct ?? new Set()}
                  onToggle={(v) => toggleValue('contrepartieDecotePct', v)}
                  onClear={() => clearColumn('contrepartieDecotePct')}
                />
                <FilterableColumnHeader
                  label="Montant du cash"
                  align="right"
                  className="text-right"
                  values={distinctValues.montantCash}
                  selected={columnFilters.montantCash ?? new Set()}
                  onToggle={(v) => toggleValue('montantCash', v)}
                  onClear={() => clearColumn('montantCash')}
                />
                <FilterableColumnHeader
                  label="Contrepartie"
                  values={distinctValues.contrepartie}
                  selected={columnFilters.contrepartie ?? new Set()}
                  onToggle={(v) => toggleValue('contrepartie', v)}
                  onClear={() => clearColumn('contrepartie')}
                />
                {account === 'propre' ? (
                  <FilterableColumnHeader
                    label="Disponibilité"
                    values={distinctValues.disponibilite}
                    selected={columnFilters.disponibilite ?? new Set()}
                    onToggle={(v) => toggleValue('disponibilite', v)}
                    onClear={() => clearColumn('disponibilite')}
                  />
                ) : null}
                <th className="px-2 py-2 font-semibold">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-100">
              {filteredTitres.length === 0 ? (
                <tr>
                  <td colSpan={account === 'propre' ? 26 : 25} className="px-3 py-4 text-[11px] text-neutral-400">
                    {sorted.length === 0 ? 'Aucun titre en portefeuille.' : 'Aucun titre ne correspond à ces filtres.'}
                  </td>
                </tr>
              ) : (
                pageItems.map((t) => {
                  const d = t.derived
                  return (
                    <tr key={t.id} className="align-middle">
                      <td className="px-2 py-1.5">
                        <input
                          type="checkbox"
                          aria-label={`Sélectionner le titre ${t.natureDuTitre}`}
                          checked={rowSelection.isSelected(t.id)}
                          onChange={() => rowSelection.toggle(t.id)}
                        />
                      </td>
                      <td className="px-2 py-1.5 text-neutral-800">{t.natureDuTitre}</td>
                      <td className="px-2 py-1.5 text-neutral-800">{t.emetteur}</td>
                      <td className="px-2 py-1.5 text-neutral-600">{t.codeIsin}</td>
                      <td className="px-2 py-1.5 text-right tabular-nums text-neutral-800">{formatAmount(t.montant)}</td>
                      <td className="px-2 py-1.5 text-neutral-600">{formatDateFr(t.dateDeValeur)}</td>
                      <td className="px-2 py-1.5 text-neutral-600">
                        {t.nouvelleDateValeur ? (
                          formatDateFr(t.nouvelleDateValeur)
                        ) : (
                          <span className="text-neutral-300">—</span>
                        )}
                      </td>
                      <td className="px-2 py-1.5 text-neutral-600">{formatDateFr(t.echeance)}</td>
                      <td className="px-2 py-1.5 text-right tabular-nums text-neutral-600">{d.annee}</td>
                      <td className="px-2 py-1.5 text-right tabular-nums text-neutral-800">{formatPercent(t.taux)}%</td>
                      <td className="px-2 py-1.5 text-right tabular-nums text-neutral-600">{formatPercent(t.prixAcquisitionPct)}%</td>
                      <td className="px-2 py-1.5 text-right tabular-nums text-neutral-600">{d.joursCourus}</td>
                      <td className="px-2 py-1.5 text-right tabular-nums text-neutral-600">{d.joursCourusFinAnnee}</td>
                      <td className="px-2 py-1.5 text-right tabular-nums text-neutral-600">{d.dureeResiduelle}</td>
                      <td className="px-2 py-1.5 text-right tabular-nums text-neutral-800">{formatPercent(d.rendement)}%</td>
                      <td className="px-2 py-1.5 text-right tabular-nums text-neutral-600">{d.duration}</td>
                      <td className="px-2 py-1.5" aria-hidden="true" />
                      <td className="px-2 py-1.5">
                        <span
                          className={`rounded-[3px] border px-1.5 py-0.5 text-[9px] font-semibold ${
                            t.eligibiliteRefinancement === 'OUI'
                              ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                              : 'border-neutral-200 bg-neutral-50 text-neutral-500'
                          }`}
                        >
                          {t.eligibiliteRefinancement}
                        </span>
                      </td>
                      <td className="px-2 py-1.5 text-neutral-600">{t.natureRefinancement}</td>
                      <td className="px-2 py-1.5 text-right tabular-nums text-neutral-600">{formatAmount(t.montantEffetCommerce)}</td>
                      <td className="px-2 py-1.5 text-right tabular-nums text-neutral-600">{formatAmount(t.montantGarantie)}</td>
                      <td className="px-2 py-1.5 text-right tabular-nums text-neutral-600">{formatPercent(t.contrepartieDecotePct)}%</td>
                      <td className="px-2 py-1.5 text-right tabular-nums text-neutral-600">{formatAmount(t.montantCash)}</td>
                      <td className="px-2 py-1.5 text-neutral-600">{t.contrepartie}</td>
                      {account === 'propre' ? (
                        <td className="px-2 py-1.5">
                          {t.indispo ? (
                            <span
                              className="rounded-[3px] border border-amber-300 bg-amber-50 px-1.5 py-0.5 text-[9px] font-semibold text-amber-800"
                              title={
                                t.indispo.temporaire
                                  ? `${t.indispo.motif}${t.indispo.dateRetour ? ` — retour le ${formatDateFr(t.indispo.dateRetour)}` : ' — sans terme'}`
                                  : `${t.indispo.motif} — sortie définitive`
                              }
                            >
                              {t.indispo.motif}
                            </span>
                          ) : (
                            <span className="rounded-[3px] border border-neutral-200 bg-neutral-50 px-1.5 py-0.5 text-[9px] font-semibold text-neutral-500">
                              Disponible
                            </span>
                          )}
                        </td>
                      ) : null}
                      <td className="px-2 py-1.5">
                        <RowActionsMenu
                          title={t.natureDuTitre || 'Titre'}
                          actions={[
                            { key: 'details', label: 'Voir les détails', icon: EyeIcon, onClick: () => setDetailTargetId(t.id) },
                            { key: 'print', label: 'Imprimer', icon: PrinterIcon, onClick: () => printTitre(t) },
                            { key: 'edit', label: 'Modifier', icon: PenIcon, onClick: () => openEditForm(t) },
                            {
                              key: 'delete',
                              label: 'Supprimer',
                              icon: XIcon,
                              tone: 'danger',
                              onClick: () => setDeleteTargetId(t.id),
                            },
                          ]}
                        />
                      </td>
                    </tr>
                  )
                })
              )}
            </tbody>
            {sorted.length > 0 && (
              <tfoot className="sticky bottom-0 z-10 bg-neutral-100 text-[10.5px] font-semibold text-neutral-900">
                <tr>
                  <td className="px-2 py-2" colSpan={4}>
                    Total portefeuille titres
                  </td>
                  <td className="px-2 py-2 text-right tabular-nums">{formatAmount(totaux.montantTotal)}</td>
                  <td className="px-2 py-2" colSpan={3} />
                  <td className="px-2 py-2 text-right tabular-nums">{formatPercent(totaux.tauxMoyenPondere)}%</td>
                  <td className="px-2 py-2" colSpan={4} />
                  <td className="px-2 py-2 text-right tabular-nums">{formatPercent(totaux.rendementMoyenPondere)}%</td>
                  <td className="px-2 py-2" colSpan={9} />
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
            itemLabel="titres"
          />
        </div>
      </div>

      <SidePanel open={formOpen} onClose={closeForm} title={draft.id ? 'Modifier le titre' : 'Nouveau titre'} widthClassName="w-[560px]">
        <div className="flex flex-col gap-3">
          <div className="grid grid-cols-2 gap-3">
            <label className="flex flex-col gap-1 text-[10.5px] text-neutral-600">
              Nature du titre
              <select
                value={draft.natureDuTitre}
                onChange={(e) => setDraft((d) => ({ ...d, natureDuTitre: e.target.value }))}
                autoFocus
                className="rounded border border-neutral-300 bg-white px-2 py-1.5 text-[11px] outline-none focus:border-brand-red"
              >
                <option value="">Sélectionner…</option>
                <option value="OTA">OTA — Obligation du Trésor Assimilable</option>
                <option value="BTA">BTA — Bon du Trésor Assimilable</option>
              </select>
            </label>
            <label className="flex flex-col gap-1 text-[10.5px] text-neutral-600">
              Émetteur
              <select
                value={draft.emetteur}
                onChange={(e) => setDraft((d) => ({ ...d, emetteur: e.target.value }))}
                className="rounded border border-neutral-300 bg-white px-2 py-1.5 text-[11px] outline-none focus:border-brand-red"
              >
                <option value="">Sélectionner…</option>
                {/* Un titre existant (modifié, ou importé d'un fichier) peut porter un émetteur
                    hors des 6 pays CEMAC — gardé en tête de liste plutôt que perdu au premier
                    changement de valeur du select. */}
                {draft.emetteur && !CEMAC_COUNTRIES.includes(draft.emetteur) && (
                  <option value={draft.emetteur}>{draft.emetteur}</option>
                )}
                {CEMAC_COUNTRIES.map((country) => (
                  <option key={country} value={country}>
                    {country}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <label className="flex flex-col gap-1 text-[10.5px] text-neutral-600">
            Code ISIN
            <input
              type="text"
              value={draft.codeIsin}
              onChange={(e) => setDraft((d) => ({ ...d, codeIsin: e.target.value.toUpperCase() }))}
              className="rounded border border-neutral-300 px-2 py-1.5 text-[11px] uppercase outline-none focus:border-brand-red"
            />
          </label>

          <div className="grid grid-cols-2 gap-3">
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
            <label className="flex flex-col gap-1 text-[10.5px] text-neutral-600">
              Taux (%)
              <input
                type="text"
                inputMode="decimal"
                value={draft.taux}
                onChange={(e) => setDraft((d) => ({ ...d, taux: e.target.value }))}
                className="rounded border border-neutral-300 px-2 py-1.5 text-right text-[11px] tabular-nums outline-none focus:border-brand-red"
              />
            </label>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <label className="flex flex-col gap-1 text-[10.5px] text-neutral-600">
              Date de valeur
              <input
                type="date"
                value={draft.dateDeValeur}
                onChange={(e) => setDraft((d) => ({ ...d, dateDeValeur: e.target.value }))}
                className="rounded border border-neutral-300 px-2 py-1.5 text-[11px] outline-none focus:border-brand-red"
              />
            </label>
            <label className="flex flex-col gap-1 text-[10.5px] text-neutral-600">
              Nouvelle date de valeur
              <input
                type="date"
                value={draft.nouvelleDateValeur}
                onChange={(e) => setDraft((d) => ({ ...d, nouvelleDateValeur: e.target.value }))}
                className="rounded border border-neutral-300 px-2 py-1.5 text-[11px] outline-none focus:border-brand-red"
              />
              <span className="text-[9.5px] text-neutral-400">
                Renseignée automatiquement au retour d’un swap ; saisissable à la main.
              </span>
            </label>
            <label className="flex flex-col gap-1 text-[10.5px] text-neutral-600">
              Échéance
              <input
                type="date"
                value={draft.echeance}
                onChange={(e) => setDraft((d) => ({ ...d, echeance: e.target.value }))}
                className="rounded border border-neutral-300 px-2 py-1.5 text-[11px] outline-none focus:border-brand-red"
              />
            </label>
          </div>

          <label className="flex flex-col gap-1 text-[10.5px] text-neutral-600">
            Prix d'acquisition (%)
            <input
              type="text"
              inputMode="decimal"
              value={draft.prixAcquisitionPct}
              onChange={(e) => setDraft((d) => ({ ...d, prixAcquisitionPct: e.target.value }))}
              className="w-32 rounded border border-neutral-300 px-2 py-1.5 text-right text-[11px] tabular-nums outline-none focus:border-brand-red"
            />
          </label>

          <div className="grid grid-cols-2 gap-3">
            <label className="flex flex-col gap-1 text-[10.5px] text-neutral-600">
              Éligibilité au refinancement
              {/* Not a manual choice: BTA/OTA (the only two natures this
                  form offers) are always refinancement-eligible — see
                  titres.ts's isRefinancementEligibleNature. */}
              <div className="flex items-center rounded border border-neutral-200 bg-neutral-50 px-2 py-1.5 text-[11px] font-medium text-neutral-700">
                {isRefinancementEligibleNature(draft.natureDuTitre) ? 'OUI' : 'NON'}
              </div>
            </label>
            <label className="flex flex-col gap-1 text-[10.5px] text-neutral-600">
              Nature du refinancement
              <input
                type="text"
                value={draft.natureRefinancement}
                onChange={(e) => setDraft((d) => ({ ...d, natureRefinancement: e.target.value }))}
                className="rounded border border-neutral-300 px-2 py-1.5 text-[11px] outline-none focus:border-brand-red"
              />
            </label>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <label className="flex flex-col gap-1 text-[10.5px] text-neutral-600">
              Montant effet de commerce
              <input
                type="text"
                inputMode="decimal"
                value={draft.montantEffetCommerce}
                onChange={(e) => setDraft((d) => ({ ...d, montantEffetCommerce: e.target.value }))}
                className="rounded border border-neutral-300 px-2 py-1.5 text-right text-[11px] tabular-nums outline-none focus:border-brand-red"
              />
            </label>
            <label className="flex flex-col gap-1 text-[10.5px] text-neutral-600">
              Montant affecté en garantie
              <input
                type="text"
                inputMode="decimal"
                value={draft.montantGarantie}
                onChange={(e) => setDraft((d) => ({ ...d, montantGarantie: e.target.value }))}
                className="rounded border border-neutral-300 px-2 py-1.5 text-right text-[11px] tabular-nums outline-none focus:border-brand-red"
              />
            </label>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <label className="flex flex-col gap-1 text-[10.5px] text-neutral-600">
              Contrepartie décote (%)
              <input
                type="text"
                inputMode="decimal"
                value={draft.contrepartieDecotePct}
                onChange={(e) => setDraft((d) => ({ ...d, contrepartieDecotePct: e.target.value }))}
                className="rounded border border-neutral-300 px-2 py-1.5 text-right text-[11px] tabular-nums outline-none focus:border-brand-red"
              />
            </label>
            <label className="flex flex-col gap-1 text-[10.5px] text-neutral-600">
              Montant du cash
              <input
                type="text"
                inputMode="decimal"
                value={draft.montantCash}
                onChange={(e) => setDraft((d) => ({ ...d, montantCash: e.target.value }))}
                className="rounded border border-neutral-300 px-2 py-1.5 text-right text-[11px] tabular-nums outline-none focus:border-brand-red"
              />
            </label>
          </div>

          <label className="flex flex-col gap-1 text-[10.5px] text-neutral-600">
            Contrepartie
            <input
              type="text"
              value={draft.contrepartie}
              onChange={(e) => setDraft((d) => ({ ...d, contrepartie: e.target.value }))}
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
              {draft.id ? 'Enregistrer' : 'Créer le titre'}
            </button>
          </div>
        </div>
      </SidePanel>

      <ConfirmModal
        open={!!deleteTargetId}
        title="Supprimer le titre"
        description={deleteTarget ? `Le titre "${deleteTarget.natureDuTitre}" (${formatAmount(deleteTarget.montant)}) sera définitivement supprimé.` : ''}
        confirmLabel="Supprimer"
        tone="danger"
        onCancel={() => setDeleteTargetId(null)}
        onConfirm={async () => {
          if (deleteTargetId) await removeTitreForAccount(deleteTargetId)
          setDeleteTargetId(null)
          toastSuccess('Le titre a été supprimé.', { title: pageTitle })
        }}
      />

      <ConfirmModal
        open={bulkDeleteOpen}
        title="Supprimer les titres sélectionnés"
        description={`${rowSelection.selectedCount} titre(s) sélectionné(s) seront définitivement supprimés.`}
        confirmLabel={isBulkDeleting ? 'Suppression…' : 'Supprimer'}
        tone="danger"
        onCancel={() => setBulkDeleteOpen(false)}
        onConfirm={async () => {
          setIsBulkDeleting(true)
          try {
            const ids = [...rowSelection.selectedIds]
            await runWithConcurrency(ids, 6, (id) => removeTitreForAccount(id))
            rowSelection.clear()
            setBulkDeleteOpen(false)
            toastSuccess(`${ids.length} titre(s) supprimé(s).`, { title: pageTitle })
          } finally {
            setIsBulkDeleting(false)
          }
        }}
      />

      <SidePanel
        open={!!detailTargetId}
        onClose={() => setDetailTargetId(null)}
        title={detailTarget ? detailTarget.natureDuTitre || 'Détails du titre' : 'Détails'}
        widthClassName="w-[560px]"
      >
        {detailTarget && <TitreDetailView titre={detailTarget} reportDate={reportDate} />}
      </SidePanel>

      <PrintArea>{printTarget && <TitreDetailView titre={printTarget} reportDate={reportDate} />}</PrintArea>
    </div>
  )
}