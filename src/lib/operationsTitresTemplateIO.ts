/**
 * Import/export des opérations sur titres.
 *
 * Comme obligationsTemplateIO.ts / reservesCalendarTemplateIO.ts, il n'existe
 * pas de modèle .xlsx émis par la banque pour ces feuilles : le classeur de
 * référence les tient en saisie libre. On reste donc sur le format générique
 * ligne d'en-têtes + lignes de données (readWorkbookRows / exportRowsToXlsx)
 * plutôt que sur un chargement ExcelJS d'un gabarit figé.
 *
 * Les en-têtes reprennent mot pour mot ceux de la feuille « EMPRUNTS ET
 * PRETS DE TITRE », qui porte le jeu de colonnes complet : un fichier
 * exporté depuis l'application se recolle donc directement dans le classeur,
 * et une plage copiée du classeur s'importe sans renommage de colonnes.
 *
 * Convention de pourcentage : comme titresTemplateIO.ts, le fichier porte
 * des fractions (0,0575 / 0,95) et l'application des points de pourcentage
 * (5,75 / 95). La conversion se fait ici, aux deux bornes.
 *
 * Mapping SharePoint visé le jour où la liste Tresorerie_Operations_Titres
 * est créée (cf. en-tête de operationsTitres.ts) :
 *   Title = codeValeur, field_1 = sens, field_2 = nature, field_3 = emetteur,
 *   field_4 = contrepartieVendeur, field_5 = contrepartieAcheteur,
 *   field_6 = echeanceTitre, field_7 = montant, field_8 = taux,
 *   field_9 = prixAcquisitionPct, field_10 = prixOperationPct,
 *   field_11 = dateValeur, field_12 = derniereDateAnniversaire,
 *   field_13 = dateRetrocession, field_14 = commentaire.
 */

import {
  readWorkbookRows,
  readCell,
  parseAmount,
  parseExcelDate,
  exportRowsToXlsx,
  roundPercent,
  type ImportFieldError,
} from '../components/treasury/importExport'
import { SENS_META, type OperationTitre, type SensOperationTitre } from './operationsTitres'
import { computeOperationTitreDerived } from './formulas/operationsTitres'

export const OPERATIONS_TITRES_COLUMNS = [
  'CODE VALEUR',
  'CONTREPARTIE VENDEUR',
  'CONTREPARTIE ACHETEUR',
  "Date d'échéance du titre",
  'NATURE',
  "SENS DE L'OPERATION",
  'EMETTEUR',
  "MONTANT DE L'OPERATION",
  "TAUX D'INTERET",
  "PRIX D'ACQUISITION",
  "PRIX/TAUX DE L'OPERATION",
  "Date de valeur de l'opération",
  "DERNIERE DATE D'ANNIVERSAIRE DU TITRE",
  'Date de rétrocession',
]

/** Colonnes ajoutées à l'export seulement — calculées, jamais relues à l'import. */
const COLONNES_CALCULEES = ['INTERETS courus', "Montant à régler par l'acheteur"]

const COL_WIDTHS = [16, 20, 20, 14, 10, 20, 16, 20, 12, 14, 16, 14, 16, 14, 18, 20]

export interface OperationTitreImportRow {
  /** Numéro de ligne dans le fichier source (en-têtes en ligne 1), pour que
   *  les contrôles effectués après l'analyse puissent situer leurs rejets. */
  row: number
  sens: SensOperationTitre | null
  codeValeur: string
  nature: string
  emetteur: string
  contrepartieVendeur: string
  contrepartieAcheteur: string
  echeanceTitre: string | null
  montant: number | null
  taux: number
  prixAcquisitionPct: number
  prixOperationPct: number | null
  dateValeur: string | null
  derniereDateAnniversaire: string | null
  dateRetrocession?: string
  fieldErrors: ImportFieldError[]
}

const SENS_CONNUS = Object.keys(SENS_META) as SensOperationTitre[]

/**
 * Le classeur n'orthographie pas toujours le sens de la même façon (« ACHAT
 * DEFINTIF » ligne 3 de EMPRUNTS ET PRETS, accents variables) : on compare
 * sur une forme normalisée plutôt qu'à l'identique, et on accepte quelques
 * synonymes rencontrés en saisie.
 */
function normaliseTexte(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[^A-Z]/g, '')
}

const SYNONYMES_SENS: Record<string, SensOperationTitre> = {
  ACHATDEFINTIF: 'ACHAT DEFINITIF',
  ACHATFERME: 'ACHAT DEFINITIF',
  VENTEFERME: 'VENTE DEFINITIVE',
  VENTEDEFINITIF: 'VENTE DEFINITIVE',
  PENSIONLIVREE: 'MISE EN PENSION',
  MISEENPENSIONLIVREE: 'MISE EN PENSION',
}

export function parseSens(value: unknown): SensOperationTitre | null {
  const normalised = normaliseTexte(String(value ?? ''))
  if (!normalised) return null
  const direct = SENS_CONNUS.find((s) => normaliseTexte(s) === normalised)
  if (direct) return direct
  return SYNONYMES_SENS[normalised] ?? null
}

export async function parseOperationsTitresFromFile(
  file: File,
): Promise<{ rows: OperationTitreImportRow[]; error: string | null }> {
  let rawRows: Record<string, unknown>[]
  try {
    rawRows = await readWorkbookRows(file)
  } catch (err) {
    return { rows: [], error: err instanceof Error ? err.message : 'Impossible de lire ce fichier.' }
  }

  const rows: OperationTitreImportRow[] = []
  rawRows.forEach((raw, i) => {
    const rowNumber = i + 2 // en-têtes en ligne 1

    const codeValeurRaw = readCell(raw, 'CODE VALEUR', 'CODE ISIN', 'Code ISIN')
    const codeValeur = String(codeValeurRaw ?? '').trim()
    const sensRaw = readCell(raw, "SENS DE L'OPERATION", 'SENS', "Sens de l'opération")
    const sens = parseSens(sensRaw)
    const nature = String(readCell(raw, 'NATURE', 'Nature') ?? '').trim()
    const emetteur = String(readCell(raw, 'EMETTEUR', 'Émetteur', 'Emetteur') ?? '').trim()
    const contrepartieVendeur = String(readCell(raw, 'CONTREPARTIE VENDEUR') ?? '').trim()
    const contrepartieAcheteur = String(readCell(raw, 'CONTREPARTIE ACHETEUR') ?? '').trim()
    const echeanceRaw = readCell(raw, "Date d'échéance du titre", "date d'échéance du titres", "Date d'échéance")
    const echeanceTitre = parseExcelDate(echeanceRaw)
    const montantRaw = readCell(raw, "MONTANT DE L'OPERATION", 'MONTANT', 'Montant')
    const montant = parseAmount(montantRaw)
    const tauxRaw = readCell(raw, "TAUX D'INTERET", 'TAUX', 'Taux')
    const prixAcqRaw = readCell(raw, "PRIX D'ACQUSITION", "PRIX D'ACQUISITION", "Prix d'acquisition")
    const prixOpRaw = readCell(raw, "PRIX/TAUX DE L'OPERATION", "PRIX DE L'OPERATION")
    const prixOperationFraction = parseAmount(prixOpRaw)
    const dateValeurRaw = readCell(raw, "Date de valeur de l'opération", 'Date de valeur')
    const dateValeur = parseExcelDate(dateValeurRaw)
    const anniversaireRaw = readCell(
      raw,
      "DERNIERE DATE D'ANNIVERSAIRE DU TITRE",
      "DERNIERE DATE D'ANNIVERSAIRE DU TITRE ",
      "Dernière date d'anniversaire",
    )
    const derniereDateAnniversaire = parseExcelDate(anniversaireRaw)
    const retrocessionRaw = readCell(raw, 'Date de rétrocession', 'Date de retrocession', 'Date de dénouement')
    const dateRetrocession = parseExcelDate(retrocessionRaw)

    // Ligne entièrement vide (les feuilles du classeur en portent beaucoup,
    // remplies d'espaces) — on l'ignore au lieu de la signaler en erreur.
    if (!codeValeur && !sens && !emetteur && (montant === null || montant === 0)) return

    const fieldErrors: ImportFieldError[] = []
    if (!codeValeur)
      fieldErrors.push({ row: rowNumber, field: 'CODE VALEUR', value: String(codeValeurRaw ?? ''), message: 'Code valeur manquant' })
    if (!sens)
      fieldErrors.push({
        row: rowNumber,
        field: "SENS DE L'OPERATION",
        value: String(sensRaw ?? ''),
        message: `Sens inconnu — attendu : ${SENS_CONNUS.join(', ')}`,
      })
    if (montant === null || montant <= 0)
      fieldErrors.push({ row: rowNumber, field: "MONTANT DE L'OPERATION", value: String(montantRaw ?? ''), message: 'Montant invalide ou manquant' })
    if (!dateValeur)
      fieldErrors.push({ row: rowNumber, field: "Date de valeur de l'opération", value: String(dateValeurRaw ?? ''), message: 'Date de valeur invalide ou manquante' })
    if (prixOperationFraction === null || prixOperationFraction <= 0)
      fieldErrors.push({ row: rowNumber, field: "PRIX/TAUX DE L'OPERATION", value: String(prixOpRaw ?? ''), message: "Prix de l'opération invalide ou manquant" })

    rows.push({
      row: rowNumber,
      sens,
      codeValeur,
      nature,
      emetteur,
      contrepartieVendeur,
      contrepartieAcheteur,
      echeanceTitre,
      montant,
      taux: roundPercent((parseAmount(tauxRaw) ?? 0) * 100),
      prixAcquisitionPct: roundPercent((parseAmount(prixAcqRaw) ?? 1) * 100),
      prixOperationPct: prixOperationFraction === null ? null : roundPercent(prixOperationFraction * 100),
      dateValeur,
      derniereDateAnniversaire,
      dateRetrocession: dateRetrocession ?? undefined,
      fieldErrors,
    })
  })

  return { rows, error: null }
}

function toExportRow(op: OperationTitre): (string | number)[] {
  const derived = computeOperationTitreDerived({
    montant: op.montant,
    taux: op.taux / 100,
    prixOperation: op.prixOperationPct / 100,
    dateValeur: op.dateValeur,
    derniereDateAnniversaire: op.derniereDateAnniversaire,
  })
  return [
    op.codeValeur,
    op.contrepartieVendeur,
    op.contrepartieAcheteur,
    op.echeanceTitre,
    op.nature,
    op.sens,
    op.emetteur,
    op.montant,
    op.taux / 100,
    op.prixAcquisitionPct / 100,
    op.prixOperationPct / 100,
    op.dateValeur,
    op.derniereDateAnniversaire,
    op.dateRetrocession ?? '',
    derived.interetsCourus,
    derived.montantARegler,
  ]
}

/** Exporte les opérations affichées (déjà filtrées par l'onglet appelant) en .xlsx. */
export function exportOperationsTitresToXlsx(
  operations: readonly OperationTitre[],
  filename = `Operations_titres_${new Date().toISOString().slice(0, 10)}.xlsx`,
  sheetName = 'Opérations titres',
): void {
  const data = [...operations]
    .sort((a, b) => a.dateValeur.localeCompare(b.dateValeur) || a.codeValeur.localeCompare(b.codeValeur))
    .map(toExportRow)
  exportRowsToXlsx([...OPERATIONS_TITRES_COLUMNS, ...COLONNES_CALCULEES], data, filename, sheetName, COL_WIDTHS)
}

/** Modèle vierge correctement en-têté — le moyen le plus court de savoir quoi remplir. */
export function downloadBlankOperationsTitresTemplate(sheetName = 'Opérations titres'): void {
  exportRowsToXlsx(
    OPERATIONS_TITRES_COLUMNS,
    [],
    `Modele_${sheetName.replace(/[^\w]+/g, '_')}.xlsx`,
    sheetName,
    COL_WIDTHS.slice(0, OPERATIONS_TITRES_COLUMNS.length),
  )
}
