import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { PageHeader } from '../components/treasury/PageHeader'
import { SidePanel } from '../components/SidePanel'
import { Modal } from '../components/Modal'
import { ConfirmModal } from '../components/ConfirmModal'
import { ImportPanel, type ImportPreviewRow } from '../components/treasury/ImportPanel'
import { RowActionsMenu } from '../components/treasury/RowActionsMenu'
import { BulkDeleteBar } from '../components/treasury/BulkDeleteBar'
import { FilterableColumnHeader } from '../components/treasury/FilterableColumnHeader'
import { Pagination } from '../components/treasury/Pagination'
import { useColumnFilters } from '../lib/useColumnFilters'
import { usePagination } from '../lib/usePagination'
import { useRowSelection } from '../lib/useRowSelection'
import { runWithConcurrency } from '../lib/runWithConcurrency'
import { formatDateFr, formatPercent } from '../components/treasury/format'
import { DownloadIcon, PenIcon, PlusIcon, RotateCcwIcon, UploadIcon, XIcon } from '../components/icons'
import { downloadImportErrorReport } from '../components/treasury/importExport'
import { isRefinancementEligibleNature, upsertTitre, useTitres } from '../lib/titres'
import { CEMAC_COUNTRIES } from '../lib/cemacCountries'
import {
  LIBELLE_FAMILLE,
  SENS_META,
  SENS_SORTANT,
  SENS_PAR_FAMILLE,
  refreshOperationsTitres,
  removeOperationTitre,
  upsertOperationTitre,
  useOperationsTitres,
  type FamilleOperationTitre,
  type OperationTitre,
  type SensOperationTitre,
} from '../lib/operationsTitres'
import { computeOperationTitreDerived } from '../lib/formulas/operationsTitres'
import {
  OPERATIONS_TITRES_COLUMNS,
  downloadBlankOperationsTitresTemplate,
  exportOperationsTitresToXlsx,
  parseOperationsTitresFromFile,
  type OperationTitreImportRow,
} from '../lib/operationsTitresTemplateIO'
import { toastError, toastInfo, toastSuccess } from '../lib/toast'


/**
 * Colonnes des écrans d'opérations.
 *
 * Chaque famille reprend les colonnes de SA feuille du classeur, et non un jeu
 * commun : « EMPRUNTS ET PRETS DE TITRE » porte les quinze colonnes A1:O1,
 * « Swap des Titres » les huit de A2:H2 (à partir de MONTANT DE L'OPERATION),
 * « Achat et Vente » les six de A2:F2 (à partir de PRIX D'ACQUISITION).
 *
 * Deux écarts assumés par rapport aux feuilles, tous deux nécessaires au
 * rattachement au portefeuille :
 *  - CODE VALEUR est ajouté au swap et à l'achat/vente. Les feuilles ne
 *    l'ont pas — elles sont tronquées à gauche — mais sans le code ISIN une
 *    opération ne désigne aucun titre et ne peut pas le rendre indisponible.
 *  - La date de rétrocession n'est dans aucune feuille ; elle n'apparaît que
 *    sur les familles à sens temporaire, où elle détermine la date à laquelle
 *    le titre redevient disponible.
 *
 * La pension livrée n'a pas de feuille dédiée dans le classeur (elle n'y
 * figure qu'en blocs de la feuille « Reporting ») : elle reprend le jeu
 * complet d'« Emprunts et prêts de titre ».
 */
type CleColonne =
  | 'codeValeur'
  | 'contrepartieVendeur'
  | 'contrepartieAcheteur'
  | 'echeanceTitre'
  | 'nature'
  | 'sens'
  | 'emetteur'
  | 'montant'
  | 'taux'
  | 'prixAcquisitionPct'
  | 'prixOperationPct'
  | 'dateValeur'
  | 'derniereDateAnniversaire'
  | 'interetsCourus'
  | 'montantARegler'
  | 'dateRetrocession'

interface DefinitionColonne {
  /** Intitulé repris de la feuille, en casse d'écran. */
  label: string
  aligne?: 'droite'
  /** Renseigné quand la colonne est filtrable — la clé doit exister dans columnAccessors. */
  filtre?: 'codeValeur' | 'sens' | 'nature' | 'emetteur' | 'contrepartieVendeur' | 'contrepartieAcheteur' | 'echeanceTitre' | 'dateValeur' | 'dateRetrocession'
  rendu: (r: OperationRow) => ReactNode
}

const COLONNES: Record<CleColonne, DefinitionColonne> = {
  codeValeur: {
    label: 'Code valeur',
    filtre: 'codeValeur',
    rendu: (r) => <span className="font-medium text-neutral-800">{r.codeValeur}</span>,
  },
  contrepartieVendeur: { label: 'Contrepartie vendeur', filtre: 'contrepartieVendeur', rendu: (r) => r.contrepartieVendeur },
  contrepartieAcheteur: { label: 'Contrepartie acheteur', filtre: 'contrepartieAcheteur', rendu: (r) => r.contrepartieAcheteur },
  echeanceTitre: { label: 'Échéance du titre', filtre: 'echeanceTitre', rendu: (r) => formatDateFr(r.echeanceTitre) },
  nature: { label: 'Nature', filtre: 'nature', rendu: (r) => r.nature },
  sens: {
    label: "Sens de l'opération",
    filtre: 'sens',
    rendu: (r) => (
      <span className="rounded-[3px] border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[9px] font-semibold text-amber-800">
        {r.sens}
      </span>
    ),
  },
  emetteur: { label: 'Émetteur', filtre: 'emetteur', rendu: (r) => r.emetteur },
  montant: { label: "Montant de l'opération", aligne: 'droite', rendu: (r) => formatAmount(r.montant) },
  taux: { label: "Taux d'intérêt", aligne: 'droite', rendu: (r) => `${formatPercent(r.taux)}%` },
  prixAcquisitionPct: { label: "Prix d'acquisition", aligne: 'droite', rendu: (r) => `${formatPercent(r.prixAcquisitionPct)}%` },
  prixOperationPct: { label: "Prix/taux de l'opération", aligne: 'droite', rendu: (r) => `${formatPercent(r.prixOperationPct)}%` },
  dateValeur: { label: 'Date de valeur', filtre: 'dateValeur', rendu: (r) => formatDateFr(r.dateValeur) },
  derniereDateAnniversaire: { label: "Dernière date d'anniversaire", rendu: (r) => formatDateFr(r.derniereDateAnniversaire) },
  interetsCourus: {
    label: 'Intérêts courus',
    aligne: 'droite',
    rendu: (r) => <span className={r.interetsCourus < 0 ? 'text-red-600' : ''}>{formatAmount(r.interetsCourus)}</span>,
  },
  montantARegler: {
    label: "Montant à régler par l'acheteur",
    aligne: 'droite',
    rendu: (r) => <span className="font-semibold text-neutral-900">{formatAmount(r.montantARegler)}</span>,
  },
  dateRetrocession: {
    label: 'Rétrocession',
    filtre: 'dateRetrocession',
    rendu: (r) =>
      r.dateRetrocession ? (
        formatDateFr(r.dateRetrocession)
      ) : SENS_META[r.sens].temporaire ? (
        <span className="text-neutral-400">non fixée</span>
      ) : (
        <span className="text-neutral-300">—</span>
      ),
  },
}

const COLONNES_COMPLETES: CleColonne[] = [
  'codeValeur',
  'contrepartieVendeur',
  'contrepartieAcheteur',
  'echeanceTitre',
  'nature',
  'sens',
  'emetteur',
  'montant',
  'taux',
  'prixAcquisitionPct',
  'prixOperationPct',
  'dateValeur',
  'derniereDateAnniversaire',
  'interetsCourus',
  'montantARegler',
]

/**
 * Les trois familles se lisent en deux sections, partitionnées par le sens :
 * le titre sort du bilan d'un côté, y entre de l'autre. Le libellé change avec
 * la nature de l'opération — donné/reçu pour un échange, vendu/acheté pour une
 * cession, mis/pris pour un financement.
 */
const SECTIONS_PAR_FAMILLE: Record<FamilleOperationTitre, { cle: string; label: string; aide: string }[]> = {
  swap: [
    { cle: 'donnes', label: 'Titres donnés', aide: 'Titres sortis du portefeuille mobilisable — réactivables à la rétrocession.' },
    { cle: 'recus', label: 'Titres reçus', aide: 'Titres reçus en contrepartie — saisis à la main, ajoutés au portefeuille.' },
  ],
  // Plus de section Achats : l'écran ne porte que la vente, qui réduit la ligne
  // du portefeuille du montant vendu — définitivement, sans retour.
  'achat-vente': [
    { cle: 'vente', label: 'Ventes', aide: 'Le titre vendu est choisi au portefeuille ; la ligne est réduite du montant vendu.' },
  ],
  pension: [
    { cle: 'donnee', label: 'Mises en pension', aide: 'Titre livré contre espèces — il reste au bilan et dans l’encours, mais n’est plus mobilisable.' },
    { cle: 'recue', label: 'Prises en pension', aide: 'Collatéral reçu contre espèces prêtées — visible au portefeuille, exclu de l’encours.' },
  ],
}

const COLONNES_PAR_FAMILLE: Record<FamilleOperationTitre, CleColonne[]> = {
  // Feuille « Swap des Titres », A2:H2, précédée du code valeur.
  swap: [
    'codeValeur',
    'montant',
    'taux',
    'prixAcquisitionPct',
    'prixOperationPct',
    'dateValeur',
    'derniereDateAnniversaire',
    'interetsCourus',
    'montantARegler',
    'dateRetrocession',
  ],
  // Feuille « Achat et Vente », A2:F2, précédée du code valeur. Pas de
  // rétrocession : achat et vente fermes sortent définitivement le titre.
  'achat-vente': [
    'codeValeur',
    'prixAcquisitionPct',
    'prixOperationPct',
    'dateValeur',
    'derniereDateAnniversaire',
    'interetsCourus',
    'montantARegler',
  ],
  // Feuille « EMPRUNTS ET PRETS DE TITRE », A1:O1 — le jeu complet.
  // La pension livrée n'a pas de feuille dédiée dans le classeur : elle reprend
  // le jeu complet de colonnes.
  pension: [...COLONNES_COMPLETES, 'dateRetrocession'],
}


const EMETTEUR_OPTIONS = [...CEMAC_COUNTRIES, 'BDEAC']

/** Colonnes visibles dans l'aperçu d'import — un sous-ensemble lisible du modèle complet. */
const IMPORT_PREVIEW_COLUMNS = [
  'CODE VALEUR',
  "SENS DE L'OPERATION",
  'NATURE',
  'EMETTEUR',
  'MONTANT',
  'Date de valeur',
  "Prix de l'opération",
]

function formatAmount(value: number): string {
  return new Intl.NumberFormat('fr-FR').format(Math.round(value))
}

function todayIso(): string {
  const now = new Date()
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
}

interface DraftOperation {
  /** Ligne du portefeuille choisie, ou '' si le titre n'est pas détenu.
   *  On retient l'identifiant et non le code ISIN : le portefeuille peut porter
   *  plusieurs lignes sous le même code, avec des montants différents. */
  titreId: string
  id?: string
  sens: SensOperationTitre | ''
  codeValeur: string
  nature: string
  emetteur: string
  contrepartieVendeur: string
  contrepartieAcheteur: string
  echeanceTitre: string
  montant: string
  taux: string
  prixAcquisitionPct: string
  prixOperationPct: string
  dateValeur: string
  derniereDateAnniversaire: string
  dateRetrocession: string
  decotePct: string
  montantCash: string
  commentaire: string
}

/**
 * `sensParDefaut` force le sens à l'ouverture. Sans lui, le formulaire s'ouvre
 * sur le premier sens de la famille — un sens ENTRANT pour le swap comme pour
 * l'achat/vente — même lorsqu'on l'appelle depuis la section des titres donnés
 * ou des ventes. La déroulante du portefeuille, qui ne s'affiche que pour les
 * sens sortants, restait alors invisible là où elle est justement obligatoire.
 */
function emptyDraft(famille: FamilleOperationTitre, sensParDefaut?: SensOperationTitre): DraftOperation {
  return {
    sens: sensParDefaut ?? SENS_PAR_FAMILLE[famille][0],
    titreId: '',
    codeValeur: '',
    nature: '',
    emetteur: '',
    contrepartieVendeur: '',
    contrepartieAcheteur: '',
    echeanceTitre: '',
    montant: '',
    taux: '',
    prixAcquisitionPct: '100',
    prixOperationPct: '100',
    dateValeur: todayIso(),
    derniereDateAnniversaire: '',
    dateRetrocession: '',
    decotePct: '',
    montantCash: '',
    commentaire: '',
  }
}

/** Une opération et ses deux colonnes calculées, pour que filtres et rendu lisent les mêmes valeurs. */
interface OperationRow extends OperationTitre {
  interetsCourus: number
  montantARegler: number
  joursCourus: number
}

/**
 * Les quatre familles ont chacune leur entrée de navigation — la barre
 * latérale reprend les feuilles du classeur, et elle est le seul point d'entrée :
 * `familleInitiale` détermine la famille affichée, sans onglets internes qui
 * feraient doublon avec la navigation et désynchroniseraient l'entrée surlignée.
 * App.tsx pose une `key` distincte par entrée pour forcer le remontage, sinon
 * passer de « Swap » à « Achat et vente » laisserait l'état précédent en place.
 */
export function OperationsTitresPage({
  familleInitiale = 'swap',
}: {
  familleInitiale?: FamilleOperationTitre
} = {}) {
  const operations = useOperationsTitres()
  const titres = useTitres()
  const famille = familleInitiale

  /**
   * L'écran Swap se lit en deux sections, comme la feuille : les titres reçus
   * (ACHAT TEMPORAIRE) et les titres donnés (VENTE TEMPORAIRE). Les autres
   * familles n'ont pas cette lecture et ignorent l'état.
   */
  const [sectionSwap, setSectionSwap] = useState<'recus' | 'donnes'>('donnes')

  /**
   * Même lecture en deux sections pour l'achat/vente : la vente porte sur un
   * titre détenu, choisi au portefeuille, qui en sort ; l'achat porte sur un
   * titre qui n'y est pas encore et l'y fait entrer.
   */
  const [sectionAchatVente, setSectionAchatVente] = useState<'vente' | 'achat'>('vente')

  /**
   * Pension livrée, même partition. Différence de fond avec le swap : la
   * pension ne transfère pas la propriété économique. Le titre MIS en pension
   * reste au bilan et dans l'encours ; le titre PRIS en pension est du
   * collatéral reçu, inscrit au portefeuille pour être visible mais retiré de
   * l'encours du reporting.
   */
  const [sectionPension, setSectionPension] = useState<'donnee' | 'recue'>('donnee')

  const sectionCourante =
    famille === 'swap' ? sectionSwap : famille === 'achat-vente' ? sectionAchatVente : sectionPension

  const changerSection = (cle: string) => {
    if (famille === 'swap') setSectionSwap(cle as 'recus' | 'donnes')
    else if (famille === 'achat-vente') setSectionAchatVente(cle as 'vente' | 'achat')
    else setSectionPension(cle as 'donnee' | 'recue')
  }

  /**
   * Index du portefeuille compte propre par code ISIN normalisé. Sert au
   * préremplissage du formulaire et au contrôle des imports — deux usages qui
   * doivent s'appuyer sur exactement la même clé que
   * indisponibiliteParCodeIsin(), sans quoi une opération pourrait être
   * acceptée sans jamais rendre son titre indisponible.
   */
  const titresParId = useMemo(() => {
    const index = new Map<string, (typeof titres)[number]>()
    for (const t of titres) index.set(t.id, t)
    return index
  }, [titres])

  /**
   * Index par code, pour les contrôles qui ne disposent que du code — l'import,
   * essentiellement. Le portefeuille pouvant porter plusieurs lignes sous un
   * même code, cet index ne sert qu'à répondre « ce code est-il détenu ? » et
   * jamais à préremplir un montant : il retient donc arbitrairement la première
   * ligne rencontrée, ce qui suffit à cet usage.
   */
  const titresParCode = useMemo(() => {
    const index = new Map<string, (typeof titres)[number]>()
    for (const t of titres) {
      const cle = t.codeIsin.trim().toUpperCase()
      if (!index.has(cle)) index.set(cle, t)
    }
    return index
  }, [titres])

  const colonnes = COLONNES_PAR_FAMILLE[famille]

  const [draft, setDraft] = useState<DraftOperation>(emptyDraft(familleInitiale))
  const [formOpen, setFormOpen] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)
  const [deleteTargetId, setDeleteTargetId] = useState<string | null>(null)
  const rowSelection = useRowSelection()
  const [bulkDeleteOpen, setBulkDeleteOpen] = useState(false)
  const [isBulkDeleting, setIsBulkDeleting] = useState(false)
  const [search, setSearch] = useState('')

  // Une sélection faite dans un onglet ne doit pas rester active dans un
  // autre : les lignes n'y sont plus visibles, et « Supprimer la sélection »
  // porterait alors sur des opérations que l'utilisateur ne voit plus.
  useEffect(() => {
    rowSelection.clear()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [famille])

  const rows = useMemo<OperationRow[]>(() => {
    const term = search.trim().toLowerCase()
    return operations
      .filter((op) => SENS_META[op.sens].famille === famille)
      .filter((op) => {
        // Dans les deux familles à sections, la partition suit le sens :
        // sortant d'un côté, entrant de l'autre.
        if (famille === 'swap') return sectionSwap === 'donnes' ? SENS_SORTANT[op.sens] : !SENS_SORTANT[op.sens]
        if (famille === 'achat-vente') return sectionAchatVente === 'vente' ? SENS_SORTANT[op.sens] : !SENS_SORTANT[op.sens]
        if (famille === 'pension') return sectionPension === 'donnee' ? SENS_SORTANT[op.sens] : !SENS_SORTANT[op.sens]
        return true
      })
      .filter(
        (op) =>
          !term ||
          op.codeValeur.toLowerCase().includes(term) ||
          op.emetteur.toLowerCase().includes(term) ||
          op.contrepartieAcheteur.toLowerCase().includes(term) ||
          op.contrepartieVendeur.toLowerCase().includes(term),
      )
      .sort((a, b) => b.dateValeur.localeCompare(a.dateValeur))
      .map((op) => {
        const d = computeOperationTitreDerived({
          montant: op.montant,
          taux: op.taux / 100,
          prixOperation: op.prixOperationPct / 100,
          dateValeur: op.dateValeur,
          derniereDateAnniversaire: op.derniereDateAnniversaire,
        })
        return { ...op, interetsCourus: d.interetsCourus, montantARegler: d.montantARegler, joursCourus: d.joursCourus }
      })
  }, [operations, famille, search, sectionSwap, sectionAchatVente, sectionPension])

  const columnAccessors = useMemo(
    () => ({
      codeValeur: (r: OperationRow) => r.codeValeur,
      sens: (r: OperationRow) => r.sens,
      nature: (r: OperationRow) => r.nature,
      emetteur: (r: OperationRow) => r.emetteur,
      contrepartieVendeur: (r: OperationRow) => r.contrepartieVendeur,
      contrepartieAcheteur: (r: OperationRow) => r.contrepartieAcheteur,
      echeanceTitre: (r: OperationRow) => r.echeanceTitre,
      dateValeur: (r: OperationRow) => r.dateValeur,
      dateRetrocession: (r: OperationRow) => r.dateRetrocession ?? '',
    }),
    [],
  )

  const {
    filteredRows,
    distinctValues,
    filters: columnFilters,
    toggleValue,
    clearColumn,
    resetAll,
    hasActiveFilters: hasColumnFilters,
  } = useColumnFilters(rows, columnAccessors)

  const { pageItems, page, pageCount, pageSize, setPage, setPageSize, totalCount, rangeStart, rangeEnd } =
    usePagination(filteredRows, 25, `operations-titres-${familleInitiale}`)

  const deleteTarget = deleteTargetId ? operations.find((o) => o.id === deleteTargetId) : undefined

  // --- Réactivation d'un titre donné ---

  const [reactivationCible, setReactivationCible] = useState<OperationTitre | null>(null)
  const [reactivationDate, setReactivationDate] = useState('')
  const [reactivationPrix, setReactivationPrix] = useState('')
  const [reactivationErreur, setReactivationErreur] = useState<string | null>(null)
  const [reactivationEnCours, setReactivationEnCours] = useState(false)

  const ouvrirReactivation = (op: OperationTitre) => {
    setReactivationCible(op)
    setReactivationDate(todayIso())
    setReactivationPrix(String(op.prixOperationPct))
    setReactivationErreur(null)
  }

  /**
   * Rétrocession : le titre revient au portefeuille.
   *
   * Deux écritures, dans cet ordre. D'abord la ligne du portefeuille, dont la
   * date de valeur et le prix d'acquisition prennent les valeurs de retour —
   * c'est ce que l'utilisateur vient saisir. Ensuite l'opération, close par sa
   * date de rétrocession, ce qui lève l'indisponibilité dérivée et fait
   * réapparaître la ligne dans le portefeuille mobilisable.
   *
   * Si la seconde écriture échoue, le titre est mis à jour mais reste masqué :
   * c'est le sens le moins dommageable des deux, un titre absent du
   * portefeuille mobilisable ne pouvant pas être engagé deux fois.
   */
  const confirmerReactivation = async () => {
    const op = reactivationCible
    if (!op) return
    const prix = Number(reactivationPrix.replace(',', '.'))
    if (!reactivationDate) return setReactivationErreur('La date de retour est obligatoire.')
    if (!Number.isFinite(prix) || prix <= 0) return setReactivationErreur('Le prix de retour est invalide.')

    const titre = titresParCode.get(op.codeValeur.trim().toUpperCase())
    if (!titre) {
      return setReactivationErreur(
        `Aucune ligne du portefeuille ne porte le code ${op.codeValeur}. Le titre a pu être supprimé depuis l'opération.`,
      )
    }

    setReactivationEnCours(true)
    try {
      await upsertTitre({ ...titre, dateDeValeur: reactivationDate, prixAcquisitionPct: prix })
      await upsertOperationTitre({ ...op, dateRetrocession: reactivationDate, prixOperationPct: prix })
      toastSuccess(`${op.codeValeur} est de nouveau disponible au portefeuille.`, { title: 'Réactivation' })
      setReactivationCible(null)
    } catch (err) {
      setReactivationErreur(err instanceof Error ? err.message : 'La réactivation a échoué.')
    } finally {
      setReactivationEnCours(false)
    }
  }

  // --- Import / export ---
  const [importOpen, setImportOpen] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [importRows, setImportRows] = useState<OperationTitreImportRow[]>([])
  const [importFileName, setImportFileName] = useState<string | null>(null)
  const [importParseError, setImportParseError] = useState<string | null>(null)
  const [isImportSubmitting, setIsImportSubmitting] = useState(false)
  const [importResultMessage, setImportResultMessage] = useState<string | null>(null)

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
      const { rows: parsed, error } = await parseOperationsTitresFromFile(file)
      if (error) {
        setImportParseError(error)
        setImportRows([])
        return
      }
      if (parsed.length === 0) {
        setImportParseError('Aucune opération trouvée dans le fichier.')
        setImportRows([])
        return
      }
      setImportRows(parsed)
    } catch (err) {
      console.error('Failed to parse opérations titres file', err)
      const message = "Impossible de lire ce fichier. Vérifiez qu'il s'agit bien d'un fichier Excel (.xlsx)."
      setImportParseError(message)
      setImportRows([])
      toastError(message, { title: 'Import' })
    }
  }

  /**
   * Contrôle de rattachement appliqué à l'import.
   *
   * Un rejet en bloc serait trop dur : un titre peut être acquis et mis en
   * pension le même jour, et le portefeuille n'a pas forcément encore été
   * importé. Le rejet est donc ligne à ligne, et limité aux sens sortants —
   * les seuls qui supposent un titre déjà détenu. Les sens entrants passent
   * sans contrôle ; le portefeuille n'y sert qu'à compléter les colonnes que
   * le fichier a laissées vides.
   */
  const rattacherLigneImport = (r: (typeof importRows)[number]) => {
    const code = (r.codeValeur ?? '').trim().toUpperCase()
    const titre = titresParCode.get(code)
    const sortant = !!r.sens && SENS_SORTANT[r.sens as SensOperationTitre]
    if (sortant && !titre) {
      return {
        rejet: {
          row: r.row,
          field: 'CODE VALEUR',
          value: code,
          message:
            `Absent du portefeuille compte propre. Un sens « ${r.sens} » porte sur un titre détenu ; ` +
            `importez d'abord le portefeuille, puis relancez.`,
        },
        titre: undefined,
      }
    }
    return { rejet: null, titre }
  }

  const handleImportConfirm = async () => {
    setIsImportSubmitting(true)
    const candidates = importRows.filter((r) => r.fieldErrors.length === 0)
    const rejetees: typeof importRows = []
    const validRows: typeof importRows = []
    for (const r of candidates) {
      const { rejet } = rattacherLigneImport(r)
      if (rejet) rejetees.push({ ...r, fieldErrors: [...r.fieldErrors, rejet] })
      else validRows.push(r)
    }
    for (const r of validRows) {
      try {
        const { titre } = rattacherLigneImport(r)
        await upsertOperationTitre(
          {
            sens: r.sens as SensOperationTitre,
            codeValeur: r.codeValeur,
            // Le portefeuille ne complète que ce qui manque : une valeur
            // présente dans le fichier fait foi, l'utilisateur ayant pu vouloir
            // la corriger.
            nature: r.nature || titre?.natureDuTitre || '',
            emetteur: r.emetteur || titre?.emetteur || '',
            contrepartieVendeur: r.contrepartieVendeur,
            contrepartieAcheteur: r.contrepartieAcheteur,
            echeanceTitre: r.echeanceTitre ?? titre?.echeance ?? '',
            montant: r.montant as number,
            taux: r.taux,
            prixAcquisitionPct: r.prixAcquisitionPct,
            prixOperationPct: r.prixOperationPct as number,
            dateValeur: r.dateValeur as string,
            derniereDateAnniversaire: r.derniereDateAnniversaire ?? '',
            dateRetrocession: r.dateRetrocession,
          },
          { skipReload: true },
        )
      } catch (err) {
        console.error('Failed to import opération titre', r, err)
      }
    }
    await refreshOperationsTitres()
    setIsImportSubmitting(false)
    setImportResultMessage(`${validRows.length} opération(s) importée(s).`)
    const remaining = [...importRows.filter((r) => r.fieldErrors.length > 0), ...rejetees]
    setImportRows(remaining)
    if (remaining.length > 0) {
      toastError(`${validRows.length} opération(s) importée(s), ${remaining.length} en erreur — voir le rapport.`, {
        title: 'Import partiel',
      })
    } else {
      toastSuccess(`${validRows.length} opération(s) importée(s) avec succès.`, { title: 'Import' })
    }
  }

  const handleDownloadErrorReport = () => {
    downloadImportErrorReport(
      importRows.flatMap((r) => r.fieldErrors),
      `Erreurs_import_operations_titres_${importFileName ?? 'fichier'}.xlsx`,
    )
    toastInfo("Le rapport d'erreurs a été téléchargé.", { title: 'Import' })
  }

  const importPreviewRows: ImportPreviewRow[] = importRows.map((r) => ({
    cells: [
      r.codeValeur,
      r.sens ?? '',
      r.nature,
      r.emetteur,
      r.montant !== null ? formatAmount(r.montant) : '',
      r.dateValeur ?? '',
      r.prixOperationPct !== null ? `${formatPercent(r.prixOperationPct)}%` : '',
    ],
    errors: r.fieldErrors.map((e) => e.message),
  }))

  const handleExport = () => {
    exportOperationsTitresToXlsx(
      filteredRows,
      `${LIBELLE_FAMILLE[famille].replace(/[^\w]+/g, '_')}_${todayIso()}.xlsx`,
      LIBELLE_FAMILLE[famille],
    )
    toastSuccess(`${filteredRows.length} opération(s) exportée(s).`, { title: 'Export' })
  }

  const handleDownloadTemplate = () => {
    downloadBlankOperationsTitresTemplate(LIBELLE_FAMILLE[famille])
    toastSuccess('Le modèle a été téléchargé.', { title: 'Export' })
  }

  // --- Formulaire ---

  /** Sens de la section affichée — c'est lui qui préside à l'ouverture du formulaire. */
  // Le sens est fixé par la section, le formulaire n'ayant plus de sélecteur.
  // Chaque famille à sections doit donc figurer ici : une famille absente
  // retomberait sur le premier sens de sa liste, quelle que soit la section.
  const sensDeLaSection: SensOperationTitre | undefined =
    famille === 'swap'
      ? sectionSwap === 'donnes'
        ? 'VENTE TEMPORAIRE'
        : 'ACHAT TEMPORAIRE'
      : famille === 'achat-vente'
        ? 'VENTE DEFINITIVE'
        : famille === 'pension'
          ? sectionPension === 'donnee'
            ? 'MISE EN PENSION'
            : 'PRISE EN PENSION'
          : undefined

  const openCreateForm = () => {
    setDraft(emptyDraft(famille, sensDeLaSection))
    setFormError(null)
    setFormOpen(true)
  }

  const openEditForm = (op: OperationTitre) => {
    // L'opération ne mémorise que le code valeur, pas la ligne du portefeuille
    // dont elle provient. À la réouverture, on retrouve donc une ligne par le
    // code — la première si le code en porte plusieurs. L'utilisateur peut
    // rectifier avec la liste ; rien n'est réécrit tant qu'il ne le fait pas.
    const ligne = titresParCode.get(op.codeValeur.trim().toUpperCase())
    setDraft({
      id: op.id,
      titreId: ligne?.id ?? '',
      sens: op.sens,
      codeValeur: op.codeValeur,
      nature: op.nature,
      emetteur: op.emetteur,
      contrepartieVendeur: op.contrepartieVendeur,
      contrepartieAcheteur: op.contrepartieAcheteur,
      echeanceTitre: op.echeanceTitre,
      montant: String(op.montant),
      taux: String(op.taux),
      prixAcquisitionPct: String(op.prixAcquisitionPct),
      prixOperationPct: String(op.prixOperationPct),
      dateValeur: op.dateValeur,
      derniereDateAnniversaire: op.derniereDateAnniversaire,
      dateRetrocession: op.dateRetrocession ?? '',
      decotePct: op.decotePct != null ? String(op.decotePct) : '',
      montantCash: op.montantCash != null ? String(op.montantCash) : '',
      commentaire: op.commentaire ?? '',
    })
    setFormError(null)
    setFormOpen(true)
  }

  /**
   * Le code valeur agit comme un champ de rapprochement : dès qu'il désigne un
   * titre du portefeuille, tout ce que la fiche porte déjà (nature, émetteur,
   * échéance, montant, taux, prix d'acquisition) est prérempli ; sinon les
   * champs restent vides et l'utilisateur les saisit. C'est le rattachement par
   * code ISIN qui rendra ensuite le titre indisponible, autant ne pas le
   * laisser ressaisir — un code mal recopié casserait le lien en silence.
   */
  const titreRattache = draft.titreId ? titresParId.get(draft.titreId) : undefined

  // Tri par code puis par montant décroissant : plusieurs lignes partageant un
  // code se suivent alors dans la liste, et se distinguent par leur montant.
  const titresTries = useMemo(
    () => [...titres].sort((a, b) => a.codeIsin.localeCompare(b.codeIsin) || b.montant - a.montant),
    [titres],
  )

  /**
   * Une mise en pension suppose un collatéral éligible au refinancement : la
   * déroulante s'y restreint. Les autres sens sortants voient tout le
   * portefeuille.
   */
  const titresProposes = useMemo(
    () =>
      draft.sens === 'MISE EN PENSION'
        ? titresTries.filter((t) => isRefinancementEligibleNature(t.natureDuTitre))
        : titresTries,
    [titresTries, draft.sens],
  )
  const sensExigeUnTitreDetenu = !!draft.sens && SENS_SORTANT[draft.sens as SensOperationTitre]

  const appliquerTitre = (titreId: string) => {
    const titre = titresParId.get(titreId)
    if (!titre) {
      // « Titre hors portefeuille » : on libère le code valeur sans rien effacer
      // de ce qui a déjà été saisi.
      setDraft((d) => ({ ...d, titreId: '' }))
      return
    }
    setDraft((d) => ({
      ...d,
      titreId: titre.id,
      codeValeur: titre.codeIsin,
      nature: titre.natureDuTitre,
      emetteur: titre.emetteur,
      echeanceTitre: titre.echeance,
      montant: String(titre.montant),
      taux: String(titre.taux),
      prixAcquisitionPct: String(titre.prixAcquisitionPct),
      derniereDateAnniversaire: d.derniereDateAnniversaire || titre.echeance,
    }))
  }

  const submitForm = async () => {
    if (!draft.sens) return setFormError("Le sens de l'opération est obligatoire.")
    if (!draft.codeValeur.trim()) return setFormError('Le code valeur est obligatoire.')
    if (sensExigeUnTitreDetenu && !titreRattache) {
      return setFormError(
        `Un sens « ${draft.sens} » porte sur un titre détenu : sélectionnez la ligne engagée dans le portefeuille compte propre.`,
      )
    }
    const montant = Number(draft.montant.replace(',', '.'))
    if (!Number.isFinite(montant) || montant <= 0) return setFormError('Montant invalide.')
    if (!draft.dateValeur) return setFormError('La date de valeur est obligatoire.')
    const prixOperationPct = Number(draft.prixOperationPct.replace(',', '.'))
    if (!Number.isFinite(prixOperationPct) || prixOperationPct <= 0) return setFormError("Prix de l'opération invalide.")
    if (draft.dateRetrocession && draft.dateRetrocession < draft.dateValeur) {
      return setFormError('La date de rétrocession doit être postérieure à la date de valeur.')
    }

    const entrant = !SENS_SORTANT[draft.sens as SensOperationTitre]

    // Un titre qui entre au bilan crée une ligne au portefeuille, et
    // recordToTitre (titres.ts) écarte à la relecture toute ligne sans nature
    // ni échéance. Sans ce contrôle, la ligne était écrite dans SharePoint puis
    // jetée à chaque chargement : invisible au tableau comme au total, sans le
    // moindre message.
    if (!draft.id && entrant && !draft.nature.trim()) {
      return setFormError('La nature du titre est obligatoire : elle est reprise sur la ligne créée au portefeuille.')
    }
    if (!draft.id && entrant && !draft.echeanceTitre) {
      return setFormError("L'échéance du titre est obligatoire : elle est reprise sur la ligne créée au portefeuille.")
    }

    // Le solde se contrôle AVANT toute écriture. Contrôlé après, comme
    // auparavant, un dépassement laissait l'opération enregistrée sans que la
    // ligne soit réduite.
    if (!draft.id && !entrant && titreRattache && montant > titreRattache.montant) {
      return setFormError(
        `Le montant engagé (${formatAmount(montant)}) dépasse le solde de la ligne (${formatAmount(titreRattache.montant)}).`,
      )
    }

    try {
      await upsertOperationTitre({
        id: draft.id,
        sens: draft.sens,
        codeValeur: draft.codeValeur.trim().toUpperCase(),
        nature: draft.nature.trim(),
        emetteur: draft.emetteur.trim(),
        contrepartieVendeur: draft.contrepartieVendeur.trim(),
        contrepartieAcheteur: draft.contrepartieAcheteur.trim(),
        echeanceTitre: draft.echeanceTitre,
        montant,
        taux: Number(draft.taux.replace(',', '.')) || 0,
        prixAcquisitionPct: Number(draft.prixAcquisitionPct.replace(',', '.')) || 100,
        prixOperationPct,
        dateValeur: draft.dateValeur,
        derniereDateAnniversaire: draft.derniereDateAnniversaire,
        dateRetrocession: draft.dateRetrocession || undefined,
        decotePct: famille === 'pension' ? Number(draft.decotePct.replace(',', '.')) || 0 : undefined,
        montantCash: famille === 'pension' ? Number(draft.montantCash.replace(',', '.')) || 0 : undefined,
        commentaire: draft.commentaire.trim() || undefined,
      })
      // Sens ENTRANT : le titre arrive au bilan, la ligne est créée.
      // Sens SORTANT : la ligne existe et son montant est réduit de ce qui est
      // engagé — c'est le modèle de montants partiels. Un swap de 1 Md sur une
      // ligne de 1,4 Md y laisse 0,4 Md, et le retour recrédite à la date de
      // rétrocession (voir retrocessionsSwap.ts). Une vente définitive réduit
      // sans jamais revenir.
      const codeNormalise = draft.codeValeur.trim().toUpperCase()
      const creeUneLigneDePortefeuille = !draft.id && entrant && !titresParCode.get(codeNormalise)

      console.log('[TITRES] enregistrement d\'une opération', {
        sens: draft.sens,
        entrant,
        codeValeur: codeNormalise,
        nouvelleOperation: !draft.id,
        codeDejaAuPortefeuille: !!titresParCode.get(codeNormalise),
        creeUneLigneDePortefeuille,
        nature: draft.nature,
        echeanceTitre: draft.echeanceTitre,
        dateValeur: draft.dateValeur,
        montant,
      })

      // Création de la ligne pour un titre qui entre au bilan. Ce bloc avait
      // disparu lors de la réécriture pour la vente partielle : le calcul
      // restait, mais ne servait plus qu'au message de confirmation, qui
      // annonçait donc un ajout jamais effectué.
      if (creeUneLigneDePortefeuille) {
        await upsertTitre({
          natureDuTitre: draft.nature.trim(),
          emetteur: draft.emetteur.trim(),
          codeIsin: codeNormalise,
          montant,
          dateDeValeur: draft.dateValeur,
          echeance: draft.echeanceTitre,
          taux: Number(draft.taux.replace(',', '.')) || 0,
          prixAcquisitionPct: Number(draft.prixAcquisitionPct.replace(',', '.')) || 100,
          // Champs propres au portefeuille, sans équivalent sur l'opération :
          // valeur neutre, à compléter depuis l'écran Portefeuille titres.
          eligibiliteRefinancement: 'NON',
          natureRefinancement: '',
          montantEffetCommerce: 0,
          montantGarantie: 0,
          contrepartieDecotePct: 0,
          montantCash: 0,
          contrepartie: draft.contrepartieVendeur.trim(),
        })
      }

      // Réduction de la ligne engagée, à la création seulement : rejouer sur
      // une modification retrancherait le montant une seconde fois. Le solde
      // a déjà été contrôlé avant l'écriture de l'opération.
      if (!draft.id && !entrant && titreRattache) {
        await upsertTitre({ ...titreRattache, montant: titreRattache.montant - montant })
      }

      toastSuccess(
        draft.id
          ? "L'opération a été modifiée."
          : creeUneLigneDePortefeuille
            ? `L'opération a été enregistrée et le titre ajouté au portefeuille compte propre — statut « ${SENS_META[draft.sens as SensOperationTitre].motif} ».`
            : SENS_SORTANT[draft.sens as SensOperationTitre]
              ? `L'opération a été enregistrée — la ligne du portefeuille est réduite de ${formatAmount(montant)}.`
              : "L'opération a été enregistrée.",
        { title: LIBELLE_FAMILLE[famille] },
      )
      setFormOpen(false)
      setFormError(null)
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "L'enregistrement a échoué.")
    }
  }

  const handleBulkDelete = async () => {
    setIsBulkDeleting(true)
    try {
      const ids = [...rowSelection.selectedIds]
      await runWithConcurrency(ids, 6, (id) => removeOperationTitre(id))
      rowSelection.clear()
      setBulkDeleteOpen(false)
      toastSuccess(`${ids.length} opération(s) supprimée(s).`, { title: LIBELLE_FAMILLE[famille] })
    } catch (err) {
      toastError(err instanceof Error ? err.message : 'La suppression a échoué.', { title: LIBELLE_FAMILLE[famille] })
    } finally {
      setIsBulkDeleting(false)
    }
  }

  const totalMontant = filteredRows.reduce((acc, r) => acc + r.montant, 0)
  const totalARegler = filteredRows.reduce((acc, r) => acc + r.montantARegler, 0)

  return (
    <div className="flex flex-1 flex-col overflow-hidden bg-white/60">
      <PageHeader title={LIBELLE_FAMILLE[famille]} badge="Titres" onExport={handleExport} />

      {SECTIONS_PAR_FAMILLE[famille] ? (
        <div className="flex items-center gap-1 border-b border-neutral-200 bg-white px-4 py-2">
          {SECTIONS_PAR_FAMILLE[famille]!.map(({ cle, label }) => {
            const actif = sectionCourante === cle
            return (
              <button
                key={cle}
                type="button"
                onClick={() => changerSection(cle)}
                className={`rounded px-3 py-1 text-[11px] font-semibold ${
                  actif
                    ? 'bg-brand-red text-white'
                    : 'border border-neutral-300 bg-white text-neutral-600 hover:bg-neutral-50'
                }`}
              >
                {label}
              </button>
            )
          })}
          <span className="ml-2 text-[10px] text-neutral-400">
            {SECTIONS_PAR_FAMILLE[famille]!.find((x) => x.cle === sectionCourante)?.aide}
          </span>
        </div>
      ) : null}

      <div className="flex flex-wrap items-center gap-3 border-b border-neutral-200 bg-neutral-50 px-4 py-1.5">
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Code valeur, émetteur, contrepartie…"
          className="w-64 rounded border border-neutral-300 px-2 py-1 text-[10.5px] outline-none focus:border-brand-red"
        />
        <span className="text-[10px] text-neutral-400">{filteredRows.length} opération(s)</span>
        {(hasColumnFilters || !!search) && (
          <button
            type="button"
            onClick={() => {
              setSearch('')
              resetAll()
            }}
            className="text-[10px] font-medium text-neutral-400 hover:text-brand-red"
          >
            Réinitialiser
          </button>
        )}
        <button
          type="button"
          onClick={() => setImportOpen((v) => !v)}
          className="ml-auto flex items-center gap-1.5 rounded border border-neutral-300 bg-white px-2.5 py-1 text-[10.5px] font-semibold text-neutral-700 hover:bg-neutral-50"
        >
          <UploadIcon className="h-3 w-3" />
          Importer un fichier Excel
        </button>
        <button
          type="button"
          onClick={handleDownloadTemplate}
          className="flex items-center gap-1.5 rounded border border-neutral-300 bg-white px-2.5 py-1 text-[10.5px] font-semibold text-neutral-700 hover:bg-neutral-50"
        >
          <DownloadIcon className="h-3 w-3" />
          Télécharger le modèle
        </button>
        <button
          type="button"
          onClick={openCreateForm}
          className="flex items-center gap-1.5 rounded bg-brand-red px-2.5 py-1 text-[10.5px] font-semibold text-white hover:bg-brand-red-dark"
        >
          <PlusIcon className="h-3 w-3" />
          Nouvelle opération
        </button>
      </div>

      {importOpen && (
        <div className="border-b border-neutral-200 bg-neutral-50 px-4 py-3">
          <ImportPanel
            open={importOpen}
            onClose={closeImport}
            title={`Import Excel — ${LIBELLE_FAMILLE[famille]}`}
            description={`Une ligne par opération, aux en-têtes de la feuille « EMPRUNTS ET PRETS DE TITRE » : ${OPERATIONS_TITRES_COLUMNS.join(', ')}. Les taux et les prix sont attendus en fractions (0,0575 et 0,95), comme dans le classeur. Le sens détermine l'onglet d'arrivée — un fichier peut donc mélanger swaps, achats/ventes, prêts et pensions.`}
            fileInputRef={fileInputRef}
            fileName={importFileName}
            parseError={importParseError}
            onFileSelected={handleImportFileSelected}
            onDownloadTemplate={handleDownloadTemplate}
            columns={IMPORT_PREVIEW_COLUMNS}
            rows={importPreviewRows}
            onDownloadErrorReport={handleDownloadErrorReport}
            onConfirm={() => void handleImportConfirm()}
            isSubmitting={isImportSubmitting}
            confirmLabel="Importer"
            resultMessage={importResultMessage}
          />
        </div>
      )}

      <div className="flex flex-1 flex-col overflow-y-auto bg-neutral-50/55 p-4">
        <div className="rounded border border-neutral-200 bg-white">
          <BulkDeleteBar
            count={rowSelection.selectedCount}
            onDelete={() => setBulkDeleteOpen(true)}
            onClear={rowSelection.clear}
            itemLabel="opération(s)"
          />
          <div className="overflow-auto">
            <table className="w-full text-left text-[10.5px]">
              <thead className="sticky top-0 z-20 bg-neutral-50 text-[9px] uppercase tracking-wide text-neutral-500">
                <tr>
                  <th className="w-6 px-2 py-1.5">
                    <input
                      type="checkbox"
                      aria-label="Tout sélectionner sur cette page"
                      checked={rowSelection.isAllSelected(pageItems.map((r) => r.id))}
                      onChange={() => rowSelection.toggleAll(pageItems.map((r) => r.id))}
                    />
                  </th>
                  {colonnes.map((cle) => {
                    const col = COLONNES[cle]
                    return col.filtre ? (
                      <FilterableColumnHeader
                        key={cle}
                        label={col.label}
                        align={col.aligne === 'droite' ? 'right' : 'left'}
                        values={distinctValues[col.filtre]}
                        selected={columnFilters[col.filtre] ?? new Set()}
                        onToggle={(v) => toggleValue(col.filtre!, v)}
                        onClear={() => clearColumn(col.filtre!)}
                      />
                    ) : (
                      <th
                        key={cle}
                        className={`px-2 py-2 font-semibold ${col.aligne === 'droite' ? 'text-right' : ''}`}
                      >
                        {col.label}
                      </th>
                    )
                  })}
                  <th className="px-2 py-2 font-semibold">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-100">
                {filteredRows.length === 0 ? (
                  <tr>
                    <td colSpan={colonnes.length + 2} className="px-3 py-4 text-[11px] text-neutral-400">
                      Aucune opération enregistrée dans « {LIBELLE_FAMILLE[famille]} ».
                    </td>
                  </tr>
                ) : (
                  pageItems.map((r) => (
                    <tr key={r.id} className="align-middle">
                      <td className="px-2 py-1.5">
                        <input
                          type="checkbox"
                          aria-label={`Sélectionner l'opération ${r.codeValeur}`}
                          checked={rowSelection.isSelected(r.id)}
                          onChange={() => rowSelection.toggle(r.id)}
                        />
                      </td>
                      {colonnes.map((cle) => {
                        const col = COLONNES[cle]
                        return (
                          <td
                            key={cle}
                            className={`px-2 py-1.5 text-neutral-600 ${col.aligne === 'droite' ? 'text-right tabular-nums' : ''}`}
                          >
                            {col.rendu(r)}
                          </td>
                        )
                      })}
                      <td className="px-2 py-1.5">
                        <RowActionsMenu
                          title={r.codeValeur || 'Opération'}
                          actions={[
                            { key: 'edit', label: 'Modifier', icon: PenIcon, onClick: () => openEditForm(r) },
                            ...(SENS_SORTANT[r.sens] && SENS_META[r.sens].temporaire && !r.dateRetrocession
                              ? [
                                  {
                                    key: 'reactiver',
                                    label: 'Réactiver le titre',
                                    icon: RotateCcwIcon,
                                    onClick: () => ouvrirReactivation(r),
                                  },
                                ]
                              : []),
                            { key: 'delete', label: 'Supprimer', icon: XIcon, tone: 'danger', onClick: () => setDeleteTargetId(r.id) },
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
                    <td className="px-2 py-2" />
                    {colonnes.map((cle, i) => (
                      <td
                        key={cle}
                        className={`px-2 py-2 ${COLONNES[cle].aligne === 'droite' ? 'text-right tabular-nums' : ''}`}
                      >
                        {i === 0
                          ? `Total ${LIBELLE_FAMILLE[famille].toLowerCase()}`
                          : cle === 'montant'
                            ? formatAmount(totalMontant)
                            : cle === 'montantARegler'
                              ? formatAmount(totalARegler)
                              : null}
                      </td>
                    ))}
                    <td className="px-2 py-2" />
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

      <SidePanel
        open={formOpen}
        onClose={() => setFormOpen(false)}
        title={draft.id ? "Modifier l'opération" : `Nouvelle opération — ${LIBELLE_FAMILLE[famille]}`}
        widthClassName="w-[560px]"
      >
        <div className="flex flex-col gap-3">
          <div className="grid grid-cols-2 gap-3">
            {/* Plus de sélecteur de sens : c'est la section d'où l'on ouvre le
                formulaire qui le fixe (titres donnés, titres reçus, ventes,
                mises ou prises en pension). Le laisser modifiable permettait
                d'enregistrer une opération qui aurait ensuite disparu dans
                l'autre section. */}
            {/* La déroulante du portefeuille ne concerne que les sens sortants :
                le titre engagé y existe déjà. Un sens entrant porte sur un titre
                que la Banque ne détient pas encore — tout y est saisi, et c'est
                l'enregistrement qui crée la ligne au portefeuille. */}
            {sensExigeUnTitreDetenu ? (
              <label className="flex flex-col gap-1 text-[10.5px] text-neutral-600">
                Titre du portefeuille (obligatoire)
                <select
                  value={draft.titreId}
                  onChange={(e) => appliquerTitre(e.target.value)}
                  className={`rounded border bg-white px-2 py-1.5 text-[11px] outline-none focus:border-brand-red ${
                    draft.titreId ? 'border-neutral-300' : 'border-red-400'
                  }`}
                >
                  <option value="">— Sélectionner un titre —</option>
                  {titresProposes.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.codeIsin} — {t.natureDuTitre} — {t.emetteur} — {formatAmount(t.montant)} — échéance{' '}
                      {formatDateFr(t.echeance)}
                    </option>
                  ))}
                </select>
                {titreRattache ? (
                  <span className="text-[9.5px] text-emerald-700">
                    Nature, émetteur, échéance, montant, taux et prix d’acquisition repris de cette ligne.
                  </span>
                ) : (
                  <span className="text-[9.5px] font-medium text-red-600">
                    Ce sens porte sur un titre détenu : la ligne engagée doit être choisie dans le portefeuille.
                  </span>
                )}
              </label>
            ) : null}

            <label className="flex flex-col gap-1 text-[10.5px] text-neutral-600">
              Code valeur
              <input
                type="text"
                value={draft.codeValeur}
                readOnly={!!draft.titreId}
                onChange={(e) => setDraft((d) => ({ ...d, codeValeur: e.target.value }))}
                placeholder="GA2K00000025"
                className={`rounded border border-neutral-300 px-2 py-1.5 text-[11px] outline-none focus:border-brand-red ${
                  draft.titreId ? 'bg-neutral-100 text-neutral-500' : ''
                }`}
              />
              {draft.titreId ? (
                <span className="text-[9.5px] text-neutral-400">Repris de la ligne sélectionnée.</span>
              ) : (
                <span className="text-[9.5px] text-neutral-400">
                  Le titre sera ajouté au portefeuille compte propre à l’enregistrement.
                </span>
              )}
            </label>
          </div>

          {sensExigeUnTitreDetenu ? (
            <p className="rounded border border-amber-200 bg-amber-50 px-2 py-1.5 text-[10px] text-amber-800">
              Le titre rattaché à ce code valeur passera en <strong>indisponible</strong> dans le portefeuille à partir
              de la date de valeur
              {draft.sens && SENS_META[draft.sens as SensOperationTitre]?.temporaire
                ? ', et le redeviendra disponible après la date de rétrocession.'
                : '.'}
            </p>
          ) : (
            <p className="rounded border border-neutral-200 bg-neutral-50 px-2 py-1.5 text-[10px] text-neutral-600">
              Ce sens fait <strong>entrer</strong> un titre : il n'a pas à figurer au portefeuille compte propre, et
              aucune indisponibilité n'en découle.
            </p>
          )}

          <div className="grid grid-cols-2 gap-3">
            <label className="flex flex-col gap-1 text-[10.5px] text-neutral-600">
              Nature
              <select
                value={draft.nature}
                onChange={(e) => setDraft((d) => ({ ...d, nature: e.target.value }))}
                className="rounded border border-neutral-300 bg-white px-2 py-1.5 text-[11px] outline-none focus:border-brand-red"
              >
                <option value="">Sélectionner…</option>
                <option value="OTA">OTA</option>
                <option value="BTA">BTA</option>
                <option value="OBLIGATIONS">OBLIGATIONS</option>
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
                {EMETTEUR_OPTIONS.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <label className="flex flex-col gap-1 text-[10.5px] text-neutral-600">
              Contrepartie vendeur
              <input
                type="text"
                value={draft.contrepartieVendeur}
                onChange={(e) => setDraft((d) => ({ ...d, contrepartieVendeur: e.target.value }))}
                className="rounded border border-neutral-300 px-2 py-1.5 text-[11px] outline-none focus:border-brand-red"
              />
            </label>
            <label className="flex flex-col gap-1 text-[10.5px] text-neutral-600">
              Contrepartie acheteur
              <input
                type="text"
                value={draft.contrepartieAcheteur}
                onChange={(e) => setDraft((d) => ({ ...d, contrepartieAcheteur: e.target.value }))}
                className="rounded border border-neutral-300 px-2 py-1.5 text-[11px] outline-none focus:border-brand-red"
              />
            </label>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <label className="flex flex-col gap-1 text-[10.5px] text-neutral-600">
              Montant de l'opération
              <input
                type="text"
                inputMode="decimal"
                value={draft.montant}
                onChange={(e) => setDraft((d) => ({ ...d, montant: e.target.value }))}
                className="rounded border border-neutral-300 px-2 py-1.5 text-right text-[11px] tabular-nums outline-none focus:border-brand-red"
              />
            </label>
            <label className="flex flex-col gap-1 text-[10.5px] text-neutral-600">
              Taux d'intérêt (%)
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
              Prix d'acquisition (%)
              <input
                type="text"
                inputMode="decimal"
                value={draft.prixAcquisitionPct}
                onChange={(e) => setDraft((d) => ({ ...d, prixAcquisitionPct: e.target.value }))}
                className="rounded border border-neutral-300 px-2 py-1.5 text-right text-[11px] tabular-nums outline-none focus:border-brand-red"
              />
            </label>
            <label className="flex flex-col gap-1 text-[10.5px] text-neutral-600">
              {/* En pension livrée, ce champ n'est pas un prix en pourcentage du
                  nominal mais la rémunération des espèces échangées. */}
              {famille === 'pension' ? 'Taux de pension (%)' : "Prix / taux de l'opération (%)"}
              <input
                type="text"
                inputMode="decimal"
                value={draft.prixOperationPct}
                onChange={(e) => setDraft((d) => ({ ...d, prixOperationPct: e.target.value }))}
                className="rounded border border-neutral-300 px-2 py-1.5 text-right text-[11px] tabular-nums outline-none focus:border-brand-red"
              />
            </label>
          </div>

          {famille === 'pension' ? (
            <div className="grid grid-cols-2 gap-3">
              <label className="flex flex-col gap-1 text-[10.5px] text-neutral-600">
                Décote (%)
                <input
                  type="text"
                  inputMode="decimal"
                  value={draft.decotePct}
                  onChange={(e) => {
                    // Le cash suit la décote tant que l'utilisateur ne l'a pas
                    // saisi lui-même : la décote est la donnée négociée, le cash
                    // n'en est que la conséquence.
                    const decote = e.target.value
                    const montant = Number(draft.montant.replace(',', '.'))
                    const pct = Number(decote.replace(',', '.'))
                    const cash =
                      Number.isFinite(montant) && Number.isFinite(pct) ? Math.round(montant * (1 - pct / 100)) : null
                    setDraft((d) => ({ ...d, decotePct: decote, montantCash: cash != null ? String(cash) : d.montantCash }))
                  }}
                  className="rounded border border-neutral-300 px-2 py-1.5 text-right text-[11px] tabular-nums outline-none focus:border-brand-red"
                />
              </label>
              <label className="flex flex-col gap-1 text-[10.5px] text-neutral-600">
                Montant cash échangé
                <input
                  type="text"
                  inputMode="decimal"
                  value={draft.montantCash}
                  onChange={(e) => setDraft((d) => ({ ...d, montantCash: e.target.value }))}
                  className="rounded border border-neutral-300 px-2 py-1.5 text-right text-[11px] tabular-nums outline-none focus:border-brand-red"
                />
                <span className="text-[9.5px] text-neutral-400">
                  {draft.sens === 'MISE EN PENSION' ? 'Espèces reçues par la Banque.' : 'Espèces prêtées par la Banque.'}
                </span>
              </label>
            </div>
          ) : null}

          <div className="grid grid-cols-2 gap-3">
            <label className="flex flex-col gap-1 text-[10.5px] text-neutral-600">
              Date de valeur de l'opération
              <input
                type="date"
                value={draft.dateValeur}
                onChange={(e) => setDraft((d) => ({ ...d, dateValeur: e.target.value }))}
                className="rounded border border-neutral-300 px-2 py-1.5 text-[11px] outline-none focus:border-brand-red"
              />
            </label>
            <label className="flex flex-col gap-1 text-[10.5px] text-neutral-600">
              Dernière date d'anniversaire du titre
              <input
                type="date"
                value={draft.derniereDateAnniversaire}
                onChange={(e) => setDraft((d) => ({ ...d, derniereDateAnniversaire: e.target.value }))}
                className="rounded border border-neutral-300 px-2 py-1.5 text-[11px] outline-none focus:border-brand-red"
              />
            </label>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <label className="flex flex-col gap-1 text-[10.5px] text-neutral-600">
              Échéance du titre
              <input
                type="date"
                value={draft.echeanceTitre}
                onChange={(e) => setDraft((d) => ({ ...d, echeanceTitre: e.target.value }))}
                className="rounded border border-neutral-300 px-2 py-1.5 text-[11px] outline-none focus:border-brand-red"
              />
            </label>
            {draft.sens && SENS_META[draft.sens as SensOperationTitre]?.temporaire && (
              <label className="flex flex-col gap-1 text-[10.5px] text-neutral-600">
                Date de rétrocession
                <input
                  type="date"
                  value={draft.dateRetrocession}
                  onChange={(e) => setDraft((d) => ({ ...d, dateRetrocession: e.target.value }))}
                  className="rounded border border-neutral-300 px-2 py-1.5 text-[11px] outline-none focus:border-brand-red"
                />
              </label>
            )}
          </div>

          <label className="flex flex-col gap-1 text-[10.5px] text-neutral-600">
            Commentaire
            <input
              type="text"
              value={draft.commentaire}
              onChange={(e) => setDraft((d) => ({ ...d, commentaire: e.target.value }))}
              className="rounded border border-neutral-300 px-2 py-1.5 text-[11px] outline-none focus:border-brand-red"
            />
          </label>

          {/* Aperçu des deux colonnes calculées, avant enregistrement : la
              même formule que le classeur, pour pouvoir confronter les deux
              sans avoir à valider la ligne d'abord. */}
          {(() => {
            const montant = Number(draft.montant.replace(',', '.')) || 0
            const d = computeOperationTitreDerived({
              montant,
              taux: (Number(draft.taux.replace(',', '.')) || 0) / 100,
              prixOperation: (Number(draft.prixOperationPct.replace(',', '.')) || 0) / 100,
              dateValeur: draft.dateValeur,
              derniereDateAnniversaire: draft.derniereDateAnniversaire,
            })
            if (montant <= 0) return null
            return (
              <div className="rounded border border-neutral-200 bg-neutral-50 p-2 text-[10.5px]">
                <div className="flex justify-between">
                  <span className="text-neutral-600">Jours courus</span>
                  <span className="tabular-nums text-neutral-900">{d.joursCourus}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-neutral-600">Intérêts courus</span>
                  <span className={`tabular-nums ${d.interetsCourus < 0 ? 'text-red-600' : 'text-neutral-900'}`}>
                    {formatAmount(d.interetsCourus)}
                  </span>
                </div>
                <div className="mt-1 flex justify-between border-t border-neutral-200 pt-1 font-semibold">
                  <span className="text-neutral-700">Montant à régler par l'acheteur</span>
                  <span className="tabular-nums text-neutral-900">{formatAmount(d.montantARegler)}</span>
                </div>
              </div>
            )
          })()}

          {formError && <p className="text-[10.5px] text-red-600">{formError}</p>}

          <div className="mt-1 flex justify-end gap-1.5">
            <button
              type="button"
              onClick={() => setFormOpen(false)}
              className="rounded border border-neutral-300 px-3 py-1.5 text-[11px] font-medium text-neutral-600 hover:bg-neutral-50"
            >
              Annuler
            </button>
            <button
              type="button"
              onClick={() => void submitForm()}
              className="rounded bg-brand-red px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-brand-red-dark"
            >
              {draft.id ? 'Enregistrer' : "Enregistrer l'opération"}
            </button>
          </div>
        </div>
      </SidePanel>

      <ConfirmModal
        open={!!deleteTargetId}
        title="Supprimer l'opération"
        description={
          deleteTarget
            ? `L'opération ${deleteTarget.sens} sur ${deleteTarget.codeValeur} sera définitivement supprimée. Si aucune autre opération n'engage ce titre, il redeviendra disponible dans le portefeuille.`
            : ''
        }
        confirmLabel="Supprimer"
        tone="danger"
        onCancel={() => setDeleteTargetId(null)}
        onConfirm={async () => {
          try {
            if (deleteTargetId) await removeOperationTitre(deleteTargetId)
            toastSuccess("L'opération a été supprimée.", { title: LIBELLE_FAMILLE[famille] })
          } catch (err) {
            // Sans ce bloc, un refus de SharePoint affichait « supprimée »
            // alors que l'opération restait en place.
            toastError(err instanceof Error ? err.message : 'La suppression a échoué.', {
              title: LIBELLE_FAMILLE[famille],
            })
          } finally {
            setDeleteTargetId(null)
          }
        }}
      />

      <ConfirmModal
        open={bulkDeleteOpen}
        title="Supprimer les opérations sélectionnées"
        description={`${rowSelection.selectedCount} opération(s) sélectionnée(s) seront définitivement supprimées. Les titres qu'elles étaient seules à engager redeviendront disponibles.`}
        confirmLabel={isBulkDeleting ? 'Suppression…' : 'Supprimer'}
        tone="danger"
        onCancel={() => setBulkDeleteOpen(false)}
        onConfirm={handleBulkDelete}
      />

      <Modal
        open={!!reactivationCible}
        onClose={() => setReactivationCible(null)}
        title="Réactiver le titre"
      >
        {reactivationCible ? (
          <div className="flex flex-col gap-3 text-[11px]">
            <p className="rounded border border-neutral-200 bg-neutral-50 px-2 py-1.5 text-[10.5px] text-neutral-600">
              <strong>{reactivationCible.codeValeur}</strong> — {reactivationCible.nature} ·{' '}
              {reactivationCible.emetteur}. La date et le prix saisis ci-dessous remplacent la date de valeur et le prix
              d’acquisition de la ligne au portefeuille, qui redevient mobilisable.
            </p>

            <label className="flex flex-col gap-1 text-[10.5px] text-neutral-600">
              Date de retour
              <input
                type="date"
                value={reactivationDate}
                onChange={(e) => setReactivationDate(e.target.value)}
                className="rounded border border-neutral-300 px-2 py-1.5 text-[11px] outline-none focus:border-brand-red"
              />
            </label>

            <label className="flex flex-col gap-1 text-[10.5px] text-neutral-600">
              Prix de retour (%)
              <input
                type="number"
                step="0.0001"
                value={reactivationPrix}
                onChange={(e) => setReactivationPrix(e.target.value)}
                className="rounded border border-neutral-300 px-2 py-1.5 text-right text-[11px] outline-none focus:border-brand-red"
              />
            </label>

            {reactivationErreur ? (
              <p className="rounded border border-red-200 bg-red-50 px-2 py-1.5 text-[10.5px] text-red-700">
                {reactivationErreur}
              </p>
            ) : null}

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setReactivationCible(null)}
                className="rounded border border-neutral-300 bg-white px-3 py-1.5 text-[10.5px] font-semibold text-neutral-700 hover:bg-neutral-50"
              >
                Annuler
              </button>
              <button
                type="button"
                disabled={reactivationEnCours}
                onClick={confirmerReactivation}
                className="rounded bg-brand-red px-3 py-1.5 text-[10.5px] font-semibold text-white disabled:opacity-60"
              >
                {reactivationEnCours ? 'Réactivation…' : 'Réactiver'}
              </button>
            </div>
          </div>
        ) : null}
      </Modal>
    </div>
  )
}