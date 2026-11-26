/**
 * Import/export of the securities portfolio against the real bank template
 * (src/assets/templates/Portefeuille_titres_template.xlsx, bundled at
 * src/assets/templates). Headers sit on row 9 (rows 1-8 are a title block),
 * data runs rows 10-138 (see lib/formulas/portefeuilleTitres.ts), and the
 * derived columns (G, J, K, L, M, N) are formulas already present in the
 * template — only the raw input columns are written or read back.
 *
 * Two deliberate departures from the template's literal text, both
 * documented at the point they're written:
 *   - D1 ("ETAT DES TITRES AU") is written as a literal date (the report
 *     date the app's user picked) instead of `=TODAY()`, so the exported
 *     snapshot doesn't silently drift when reopened later.
 *   - K's formula hard-codes `DATE(2026,12,31)` in the source workbook —
 *     correct only for a report run in 2026. It's rewritten to
 *     `DATE(YEAR($D$1),12,31)` so year-end "jours courus" stays correct
 *     whatever year the report is for.
 */
import * as XLSX from 'xlsx'
import titresTemplateUrl from '../assets/templates/Portefeuille_titres_template.xlsx?url'
import { downloadWorkbook, loadTemplateWorkbook } from './excelTemplateIO'
import { parseAmount, parseExcelDate, parseYesNo, roundPercent } from '../components/treasury/importExport'
import { isRefinancementEligibleNature, type Eligibilite, type Titre } from './titres'

const SHEET_NAME = 'Sheet1'
const HEADER_ROW = 9
const FIRST_DATA_ROW = 10
const EXPECTED_HEADER = 'NATURE DU TITRE'

function lastUsedRow(sheet: XLSX.WorkSheet): number {
  const ref = sheet['!ref']
  if (!ref) return FIRST_DATA_ROW

  const match = ref.match(/:(?:[A-Z]+)?(\d+)$/)
  if (!match) return FIRST_DATA_ROW

  return Math.max(FIRST_DATA_ROW, Number(match[1]))
}

export interface TitreImportResult {
  titres: Array<Omit<Titre, 'id'>>
  /** Row-level problems (1-based source row) that didn't stop the rest of the import. */
  warnings: string[]
  error: string | null
}

function rowIsEmpty(sheet: XLSX.WorkSheet, row: number): boolean {
  const nature = sheet[`A${row}`]?.v
  const montant = sheet[`D${row}`]?.v
  return (nature === undefined || String(nature).trim() === '') && (montant === undefined || montant === '' || montant === 0)
}

/**
 * Reads rows 10-138 of the real template. T (contrepartie décote) is a
 * formula (`=IFERROR(+S/U,0)`, garantie ÷ cash) rather than a stored input
 * in the source sheet, so it's read from its cached result the same way —
 * `contrepartieDecotePct` becomes 100 × (montantGarantie ÷ montantCash),
 * matching what the template itself computes rather than a separately
 * entered rate.
 */
export async function parseTitresFromFile(file: File): Promise<TitreImportResult> {
  const buffer = await file.arrayBuffer()
  const workbook = XLSX.read(buffer, { type: 'array' })
  const sheet = workbook.Sheets[workbook.SheetNames[0]]
  if (!sheet) return { titres: [], warnings: [], error: 'Le fichier ne contient aucune feuille.' }

  const header = String(sheet[`A${HEADER_ROW}`]?.v ?? '').trim().toUpperCase()
  if (header !== EXPECTED_HEADER) {
    return {
      titres: [],
      warnings: [],
      error: `Ce fichier ne correspond pas au modèle Portefeuille titres (en-tête "Nature du titre" attendu en A${HEADER_ROW}).`,
    }
  }

  const titres: Array<Omit<Titre, 'id'>> = []
  const warnings: string[] = []

  const lastRow = lastUsedRow(sheet)

  for (let row = FIRST_DATA_ROW; row <= lastRow; row++) {
    if (rowIsEmpty(sheet, row)) continue

    const natureDuTitre = String(sheet[`A${row}`]?.v ?? '').trim()
    if (!natureDuTitre) {
      warnings.push(`Ligne ${row} ignorée : nature du titre manquante.`)
      continue
    }

    const montant = parseAmount(sheet[`D${row}`]?.v)
    if (montant === null || montant <= 0) {
      warnings.push(`Ligne ${row} ignorée : montant invalide ou manquant.`)
      continue
    }

    const dateDeValeur = parseExcelDate(sheet[`E${row}`]?.v)
    const echeance = parseExcelDate(sheet[`F${row}`]?.v)
    if (!dateDeValeur || !echeance) {
      warnings.push(`Ligne ${row} ignorée : date de valeur ou échéance invalide.`)
      continue
    }

    const tauxFraction = parseAmount(sheet[`H${row}`]?.v) ?? 0
    const prixFraction = parseAmount(sheet[`I${row}`]?.v)
    const eligRaw = sheet[`P${row}`]?.v
    const montantGarantie = parseAmount(sheet[`S${row}`]?.v) ?? 0
    const montantCash = parseAmount(sheet[`U${row}`]?.v) ?? 0
    const decoteCache = parseAmount(sheet[`T${row}`]?.v)

    titres.push({
      natureDuTitre,
      emetteur: String(sheet[`B${row}`]?.v ?? '').trim(),
      codeIsin: String(sheet[`C${row}`]?.v ?? '').trim().toUpperCase(),
      montant,
      dateDeValeur,
      echeance,
      taux: roundPercent(tauxFraction * 100),
      prixAcquisitionPct: roundPercent((prixFraction ?? 1) * 100),
      // BTA/OTA are always refinancement-eligible regardless of what the
      // source file's own column says — see titres.ts's
      // isRefinancementEligibleNature doc for why this overrides the file.
      eligibiliteRefinancement: (isRefinancementEligibleNature(natureDuTitre) || parseYesNo(eligRaw) ? 'OUI' : 'NON') as Eligibilite,
      natureRefinancement: String(sheet[`Q${row}`]?.v ?? '').trim(),
      montantEffetCommerce: parseAmount(sheet[`R${row}`]?.v) ?? 0,
      montantGarantie,
      contrepartieDecotePct: roundPercent((decoteCache ?? (montantCash !== 0 ? montantGarantie / montantCash : 0)) * 100),
      montantCash,
      contrepartie: String(sheet[`V${row}`]?.v ?? '').trim(),
    })
  }

  return { titres, warnings, error: null }
}

/**
 * Fills the real template with the portfolio as of `reportDate`: D1, then
 * one row per titre from row 10, leaving the template's own G/J/K/L/M/N
 * formulas in place (K rewritten to reference the report year instead of
 * the hard-coded 2026 — see module doc). Rows beyond the portfolio, up to
 * row 138, are cleared. The app no longer enforces a hard row cap when
 * exporting: if more titles exist than the source template originally had,
 * the workbook is simply extended instead of silently truncating.
 */
export async function exportTitresToTemplate(
  titres: readonly Titre[],
  reportDate: string,
  filenameSuffix: 'propre' | 'clients' = 'propre',
): Promise<{ truncated: boolean }> {
  const workbook = await loadTemplateWorkbook(titresTemplateUrl)
  const sheet = workbook.getWorksheet(SHEET_NAME) ?? workbook.worksheets[0]

  sheet.getCell('D1').value = new Date(reportDate)

  const rowsToWrite = titres

  rowsToWrite.forEach((t, i) => {
    const row = FIRST_DATA_ROW + i
    sheet.getCell(`A${row}`).value = t.natureDuTitre
    sheet.getCell(`B${row}`).value = t.emetteur
    sheet.getCell(`C${row}`).value = t.codeIsin
    sheet.getCell(`D${row}`).value = t.montant
    sheet.getCell(`E${row}`).value = new Date(t.dateDeValeur)
    sheet.getCell(`F${row}`).value = new Date(t.echeance)
    sheet.getCell(`H${row}`).value = t.taux / 100
    sheet.getCell(`I${row}`).value = t.prixAcquisitionPct / 100
    sheet.getCell(`K${row}`).value = { formula: `DATE(YEAR($D$1),12,31)-E${row}` }
    sheet.getCell(`P${row}`).value = t.eligibiliteRefinancement
    sheet.getCell(`Q${row}`).value = t.natureRefinancement
    sheet.getCell(`R${row}`).value = t.montantEffetCommerce
    sheet.getCell(`S${row}`).value = t.montantGarantie
    sheet.getCell(`T${row}`).value = { formula: `IFERROR(+S${row}/U${row},0)` }
    sheet.getCell(`U${row}`).value = t.montantCash
    sheet.getCell(`V${row}`).value = t.contrepartie
  })

  const lastClearedRow = Math.max(FIRST_DATA_ROW + rowsToWrite.length, FIRST_DATA_ROW)
  for (let row = lastClearedRow; row <= Math.max(lastClearedRow, 138); row++) {
    for (const col of ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L', 'M', 'N', 'P', 'Q', 'R', 'S', 'T', 'U', 'V']) {
      sheet.getCell(`${col}${row}`).value = null
    }
  }

  await downloadWorkbook(workbook, `Portefeuille_titres_${filenameSuffix}_${reportDate}.xlsx`)
  return { truncated: false }
}

/** Downloads the blank real template, unfilled — used by "Télécharger le modèle". */
export async function downloadBlankTitresTemplate(): Promise<void> {
  const workbook = await loadTemplateWorkbook(titresTemplateUrl)
  await downloadWorkbook(workbook, 'Modele_Portefeuille_titres.xlsx')
}
