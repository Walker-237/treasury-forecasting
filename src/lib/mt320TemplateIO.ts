/**
 * Import/export of a single PIB/EIB operation against the real MT320
 * bank templates (src/assets/templates/MT320_{EIB,PIB}_template.xlsx, bundled at
 * src/assets/templates). No app feature reads or writes these files today
 * — Mt320Document.tsx only renders the SWIFT-style *view*, it never
 * touches the actual spreadsheet.
 *
 * A live MT320 sheet is two things fused together: a human-readable
 * labeled block (K/L columns: File Reference, Currency, dates, Amount,
 * Rate, Interest, VAT, Total) and the raw SWIFT wire message it composes
 * from those values plus several more helper cells (columns B, N-R, T, U,
 * a reference cell Y4 that isn't part of this sheet). This module only
 * targets the K/L block — that's everything that maps onto
 * `OperationInterbancaire` — and deliberately leaves the message
 * composition untouched: the app already has its own SWIFT-style
 * rendering (Mt320Document.tsx) and doesn't send raw MT320 wire messages,
 * so replicating that half of the sheet would need inputs the app has no
 * model for.
 *
 * Two cells' own formulas are bypassed rather than reused, for reasons
 * specific to each:
 *   - L9 (Currency) is a formula reading back a substring of the SWIFT
 *     message text this module doesn't compose, so it's written as a
 *     plain literal instead.
 *   - L17 (VAT) is `=L16*19.25%*0` in the source sheet — permanently
 *     zeroed by that `*0`, a known no-op left over from the sheet's
 *     example block (see formulas/mt320.ts). It's written as the
 *     correctly computed value instead; L18/L19 stay as the template's
 *     own formulas and pick it up automatically (`=L17+L16`, `=L18+L14`).
 *
 * L15 (rate) is written in whichever convention (PIB: fraction, e.g.
 * 0.07; EIB: percentage points, e.g. 5.75) matches L16's own divisor in
 * that template (360 vs 36000) — see Mt320Input.tauxEnPourcentage.
 */
import * as XLSX from 'xlsx'
import mt320EibTemplateUrl from '../assets/templates/MT320_EIB_template.xlsx?url'
import mt320PibTemplateUrl from '../assets/templates/MT320_PIB_template.xlsx?url'
import { downloadWorkbook, loadTemplateWorkbook } from './excelTemplateIO'
import { parseAmount, parseExcelDate, roundPercent } from '../components/treasury/importExport'
import { computeOperationDerived } from './interbancaireCalc'
import type { OperationInterbancaire, SensInterbancaire } from './interbancaire'

const TEMPLATE_URL: Record<SensInterbancaire, string> = { eib: mt320EibTemplateUrl, pib: mt320PibTemplateUrl }
/** EIB's L16 divides by 36000 (rate already ×100), PIB's by 360 (rate as a fraction). */
const RATE_IS_PERCENTAGE: Record<SensInterbancaire, boolean> = { eib: true, pib: false }

export interface Mt320ParseResult {
  operation: Pick<
    OperationInterbancaire,
    'contrepartieBic' | 'currency' | 'tradeDate' | 'valueDate' | 'terminationDate' | 'montant' | 'tauxPct' | 'collateral' | 'valeurCollateral'
  > | null
  error: string | null
}

/** Reads E5, L9, L10, L11, L12, L14, L15, L20, L21 from a real MT320 bordereau. */
export async function parseMt320FromFile(file: File, sens: SensInterbancaire): Promise<Mt320ParseResult> {
  const buffer = await file.arrayBuffer()
  const workbook = XLSX.read(buffer, { type: 'array' })
  const sheet = workbook.Sheets[workbook.SheetNames[0]]
  if (!sheet) return { operation: null, error: 'Le fichier ne contient aucune feuille.' }

  const header = String(sheet['H5']?.v ?? '').trim().toUpperCase()
  if (header !== 'DATE') {
    return { operation: null, error: `Ce fichier ne correspond pas au modèle MT320 ${sens.toUpperCase()} (libellé "Date" attendu en H5).` }
  }

  const contrepartieBic = String(sheet['E5']?.v ?? '').trim().toUpperCase()
  if (!contrepartieBic) return { operation: null, error: 'BIC de la contrepartie (cellule E5) manquant.' }

  const tradeDate = parseExcelDate(sheet['L10']?.v)
  const terminationDate = parseExcelDate(sheet['L12']?.v)
  if (!tradeDate || !terminationDate) {
    return { operation: null, error: 'Trade Date (L10) ou Termination Date (L12) manquante ou invalide.' }
  }
  // L11 is `=L10` in the template (value date defaults to trade date).
  const valueDate = parseExcelDate(sheet['L11']?.v) ?? tradeDate

  const montant = parseAmount(sheet['L14']?.v)
  if (montant === null || montant <= 0) {
    return { operation: null, error: 'Amount (cellule L14) manquant ou invalide — ce bordereau ne peut pas être importé.' }
  }

  const rateRaw = parseAmount(sheet['L15']?.v)
  if (rateRaw === null) return { operation: null, error: 'Basic Rate (cellule L15) manquant ou invalide.' }
  // Normalize to percentage points regardless of which convention the file used.
  const tauxPct = roundPercent(rateRaw > 1 ? rateRaw : rateRaw * 100)

  const currencyFromL9 = String(sheet['L9']?.v ?? '').trim().toUpperCase()
  const valeurCollateral = parseAmount(sheet['L21']?.v) ?? 0

  return {
    operation: {
      contrepartieBic,
      currency: currencyFromL9 || 'XAF',
      tradeDate,
      valueDate,
      terminationDate,
      montant,
      tauxPct,
      collateral: valeurCollateral > 0,
      valeurCollateral,
    },
    error: null,
  }
}

/**
 * Fills the real MT320 template with one operation and triggers a
 * download — see module doc for exactly which cells are written vs left
 * as the template's own formulas.
 */
export async function exportOperationToMt320Template(op: OperationInterbancaire): Promise<void> {
  const workbook = await loadTemplateWorkbook(TEMPLATE_URL[op.sens])
  const sheet = workbook.getWorksheet('Sheet1') ?? workbook.worksheets[0]
  const d = computeOperationDerived(op)

  sheet.getCell('E5').value = op.contrepartieBic
  sheet.getCell('L8').value = op.reference
  sheet.getCell('L9').value = op.currency
  sheet.getCell('L10').value = new Date(op.tradeDate)
  sheet.getCell('L11').value = new Date(op.valueDate)
  sheet.getCell('L12').value = new Date(op.terminationDate)
  sheet.getCell('L14').value = op.montant
  sheet.getCell('L15').value = RATE_IS_PERCENTAGE[op.sens] ? op.tauxPct : op.tauxPct / 100
  sheet.getCell('L17').value = Math.round(d.tva)
  sheet.getCell('L20').value = op.collateral ? 'OUI' : 'NON'
  sheet.getCell('L21').value = op.collateral ? op.valeurCollateral : 0

  await downloadWorkbook(workbook, `MT320_${op.sens.toUpperCase()}_${op.reference.replace(/[/\\]/g, '-')}.xlsx`)
}

/** Downloads the blank real MT320 template, unfilled — used by "Télécharger le modèle". */
export async function downloadBlankMt320Template(sens: SensInterbancaire): Promise<void> {
  const workbook = await loadTemplateWorkbook(TEMPLATE_URL[sens])
  await downloadWorkbook(workbook, `Modele_MT320_${sens.toUpperCase()}.xlsx`)
}
