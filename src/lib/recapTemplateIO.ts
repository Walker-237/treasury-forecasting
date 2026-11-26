/**
 * Import/export of PIB/EIB operations against the real bank templates
 * (src/assets/templates/Recapitulatif_{EIB,PIB}_template.xlsx, bundled at
 * src/assets/templates). Header row 1 already matches the app's data
 * model column-for-column — the two real files just spell a few headers
 * differently from each other (EIB says "Nominal ", PIB says
 * "Nominal (XAF)"; EIB says "Montant ", PIB says "valeur collateral"),
 * which `readCell`'s multi-alias lookup absorbs.
 *
 * One deliberate departure from the source formulas: every data cell in
 * B:S (EIB: B:U) is `=IF(A2='[1]MT320 EIB'!$A$5, '[1]MT320 EIB'!$L$xx, 0)`
 * — a live link to whichever single MT320 bordereau happens to be open,
 * used as the entry sheet for hundreds of register rows. That workflow
 * has no counterpart here (see recapitulatif.ts's own header comment):
 * each operation in the app is already a standalone, fully-known record,
 * so exporting writes plain computed values into J:N instead of
 * recreating a link to a sheet that doesn't exist in the exported file.
 * Q ("Statut Ops") keeps the app's own confirmed/non-confirmed meaning
 * rather than the source formula's reconciliation witness ("Ok" if this
 * row matches the currently-open bordereau, "No" otherwise) — a concept
 * that only makes sense inside the original single-bordereau workflow.
 */
import * as XLSX from 'xlsx'
import recapEibTemplateUrl from '../assets/templates/Recapitulatif_EIB_template.xlsx?url'
import recapPibTemplateUrl from '../assets/templates/Recapitulatif_PIB_template.xlsx?url'
import { downloadWorkbook, loadTemplateWorkbook } from './excelTemplateIO'
import { parseAmount, parseExcelDate, parseYesNo, readCell, roundPercent } from '../components/treasury/importExport'
import { computeOperationDerived, computeEibPortage } from './interbancaireCalc'
import { nextReference, type OperationInterbancaire, type SensInterbancaire, type StatutOps } from './interbancaire'

const HEADER_ROW = 1
const FIRST_DATA_ROW = 2

const TEMPLATE_BY_SENS: Record<
  SensInterbancaire,
  { url: string; lastRow: number; startNumero: number; nominalAliases: string[]; garantieAliases: string[] }
> = {
  eib: {
    url: recapEibTemplateUrl,
    lastRow: 256,
    /** First "Numéro" in the EIB register (column A) continues from the running count of prior EIB entries. */
    startNumero: 742,
    nominalAliases: ['Nominal', 'Nominal '],
    garantieAliases: ['Montant garanti', 'Valeur collatéral', 'Montant', 'Montant '],
  },
  pib: {
    url: recapPibTemplateUrl,
    lastRow: 129,
    /** First "Numéro" in the PIB register (column A) continues from the running count of prior PIB entries. */
    startNumero: 874,
    nominalAliases: ['Nominal', 'Nominal (XAF)'],
    garantieAliases: ['Montant garanti', 'Valeur collatéral', 'valeur collateral'],
  },
}

export interface OperationImportRow {
  contrepartieBic: string
  currency: string
  tradeDate: string | null
  valueDate: string | null
  terminationDate: string | null
  montant: number
  tauxPct: number
  baseInteret: number
  collateral: boolean
  valeurCollateral: number
  statutOps: StatutOps
  nosSsi: string
  reference: string
  fieldErrors: { row: number; field: string; value: string; message: string }[]
}

/** Reads rows 2..lastRow of the real Recapitulatif template into operation rows. */
export async function parseOperationsFromFile(
  file: File,
  sens: SensInterbancaire,
): Promise<{ rows: OperationImportRow[]; error: string | null }> {
  const config = TEMPLATE_BY_SENS[sens]
  const buffer = await file.arrayBuffer()
  const workbook = XLSX.read(buffer, { type: 'array' })
  const sheet = workbook.Sheets[workbook.SheetNames[0]]
  if (!sheet) return { rows: [], error: 'Le fichier ne contient aucune feuille.' }

  const header = String(sheet[`A${HEADER_ROW}`]?.v ?? '').trim().toUpperCase()
  if (header !== 'NUMÉRO') {
    return { rows: [], error: `Ce fichier ne correspond pas au modèle Recapitulatif ${sens.toUpperCase()} (en-tête "Numéro" attendu en A1).` }
  }

  const range = XLSX.utils.decode_range(sheet['!ref'] ?? `A1:U${config.lastRow}`)
  const lastRow = Math.min(range.e.r + 1, config.lastRow)

  const rows: OperationImportRow[] = []
  for (let row = FIRST_DATA_ROW; row <= lastRow; row++) {
    const asRecord: Record<string, unknown> = {}
    for (let c = range.s.c; c <= range.e.c; c++) {
      const headerCell = sheet[XLSX.utils.encode_cell({ r: HEADER_ROW - 1, c })]
      const cell = sheet[XLSX.utils.encode_cell({ r: row - 1, c })]
      if (headerCell?.v !== undefined) asRecord[String(headerCell.v)] = cell?.v
    }

    const contrepartieBic = String(readCell(asRecord, 'Contrepartie') ?? '').trim().toUpperCase()
    const montant = parseAmount(readCell(asRecord, ...config.nominalAliases))
    if (!contrepartieBic && (montant === null || montant === 0)) continue // blank row

    const fieldErrors: OperationImportRow['fieldErrors'] = []
    if (!contrepartieBic) fieldErrors.push({ row, field: 'Contrepartie', value: '', message: 'BIC de la contrepartie manquant' })
    if (montant === null || montant <= 0) {
      fieldErrors.push({ row, field: 'Nominal', value: String(readCell(asRecord, ...config.nominalAliases) ?? ''), message: 'Nominal invalide ou manquant' })
    }

    const tradeDate = parseExcelDate(readCell(asRecord, 'Trade date', 'Trade Date'))
    const valueDate = parseExcelDate(readCell(asRecord, 'Value date', 'Value Date'))
    const terminationDate = parseExcelDate(readCell(asRecord, 'Date Échéance', 'Échéance', 'Termination Date'))
    if (!tradeDate) fieldErrors.push({ row, field: 'Trade date', value: String(readCell(asRecord, 'Trade date', 'Trade Date') ?? ''), message: 'Trade date invalide ou manquante' })
    if (!valueDate) fieldErrors.push({ row, field: 'Value date', value: String(readCell(asRecord, 'Value date', 'Value Date') ?? ''), message: 'Value date invalide ou manquante' })
    if (!terminationDate) fieldErrors.push({ row, field: 'Date Échéance', value: String(readCell(asRecord, 'Date Échéance', 'Échéance', 'Termination Date') ?? ''), message: 'Date échéance invalide ou manquante' })

    const currency = String(readCell(asRecord, 'Devise Placée', 'Devise', 'Currency') ?? 'XAF').trim().toUpperCase() || 'XAF'
    const tauxPct = roundPercent((parseAmount(readCell(asRecord, "Taux d'I en %", "Taux d'I (%)")) ?? 0) * 100)
    const baseInteret = parseAmount(readCell(asRecord, "Base d'intérêt", 'Base')) ?? 360
    const collateral = parseYesNo(readCell(asRecord, 'Collatéral', 'Collateral')) ?? false
    const valeurCollateral = parseAmount(readCell(asRecord, ...config.garantieAliases)) ?? 0
    const statutRaw = String(readCell(asRecord, 'Statut Ops', 'Statut ops') ?? '').trim().toLowerCase()
    const statutOps: StatutOps = ['confirme', 'confirmé', 'confirmed', 'ok'].includes(statutRaw) ? 'confirme' : 'non-confirme'
    const nosSsi = String(readCell(asRecord, 'Nos SSI') ?? '').trim()
    const reference = String(readCell(asRecord, 'Reference', 'Référence') ?? '').trim()

    rows.push({
      contrepartieBic,
      currency,
      tradeDate,
      valueDate,
      terminationDate,
      montant: montant ?? 0,
      tauxPct,
      baseInteret,
      collateral,
      valeurCollateral,
      statutOps,
      nosSsi,
      reference,
      fieldErrors,
    })
  }

  return { rows, error: null }
}

/**
 * Fills the real template with the operations register: one row per
 * operation from row 2, J:N as plain computed values (see module doc),
 * T/U (EIB only) as the portage margin when a refinancing rate is set.
 * Rows beyond the register, up to the template's last row, are cleared.
 */
export async function exportOperationsToTemplate(
  operations: readonly OperationInterbancaire[],
  sens: SensInterbancaire,
): Promise<{ truncated: boolean }> {
  const config = TEMPLATE_BY_SENS[sens]
  const workbook = await loadTemplateWorkbook(config.url)
  const sheet = workbook.getWorksheet('Sheet1') ?? workbook.worksheets[0]

  const capacity = config.lastRow - FIRST_DATA_ROW + 1
  const truncated = operations.length > capacity
  const rowsToWrite = operations.slice(0, capacity)

  rowsToWrite.forEach((op, i) => {
    const row = FIRST_DATA_ROW + i
    const d = computeOperationDerived(op)
    sheet.getCell(`A${row}`).value = config.startNumero + i
    sheet.getCell(`B${row}`).value = op.contrepartieBic
    sheet.getCell(`C${row}`).value = new Date(op.tradeDate)
    sheet.getCell(`D${row}`).value = new Date(op.valueDate)
    sheet.getCell(`E${row}`).value = new Date(op.terminationDate)
    sheet.getCell(`F${row}`).value = op.currency
    sheet.getCell(`G${row}`).value = op.montant
    sheet.getCell(`H${row}`).value = op.tauxPct / 100
    sheet.getCell(`I${row}`).value = op.baseInteret
    sheet.getCell(`J${row}`).value = d.duree
    sheet.getCell(`K${row}`).value = Math.round(d.interets)
    sheet.getCell(`L${row}`).value = Math.round(d.tva)
    sheet.getCell(`M${row}`).value = Math.round(d.interetTva)
    sheet.getCell(`N${row}`).value = Math.round(d.montantGlobal)
    sheet.getCell(`O${row}`).value = op.nosSsi
    sheet.getCell(`P${row}`).value = op.reference
    sheet.getCell(`Q${row}`).value = op.statutOps === 'confirme' ? 'Confirmé' : 'Non confirmé'
    sheet.getCell(`R${row}`).value = op.collateral ? 'OUI' : 'NON'
    sheet.getCell(`S${row}`).value = op.collateral ? op.valeurCollateral : 0
    if (sens === 'eib') {
      if (op.tauxRefinancementPct !== undefined) {
        const portage = computeEibPortage(op.montant, op.tauxPct, op.tauxRefinancementPct, d.duree)
        sheet.getCell(`T${row}`).value = Math.round(portage.margePortage)
        sheet.getCell(`U${row}`).value = Math.round(portage.margePortageExtrapolee)
      } else {
        sheet.getCell(`T${row}`).value = null
        sheet.getCell(`U${row}`).value = null
      }
    }
  })

  const columns = sens === 'eib' ? 'ABCDEFGHIJKLMNOPQRSTU'.split('') : 'ABCDEFGHIJKLMNOPQRS'.split('')
  for (let row = FIRST_DATA_ROW + rowsToWrite.length; row <= config.lastRow; row++) {
    for (const col of columns) sheet.getCell(`${col}${row}`).value = null
  }

  await downloadWorkbook(workbook, `Recapitulatif_${sens.toUpperCase()}_${new Date().toISOString().slice(0, 10)}.xlsx`)
  return { truncated }
}

/**
 * Downloads a blank fillable version of the real template: header row 1
 * and formatting kept, but the pre-built `IF('[1]MT320 ...')` link
 * formulas cleared from every data row — those formulas all read as
 * "No"/0 outside the original multi-sheet workbook, which would be
 * confusing to hand someone as a fill-in template.
 */
export async function downloadBlankRecapTemplate(sens: SensInterbancaire): Promise<void> {
  const config = TEMPLATE_BY_SENS[sens]
  const workbook = await loadTemplateWorkbook(config.url)
  const sheet = workbook.getWorksheet('Sheet1') ?? workbook.worksheets[0]
  const columns = sens === 'eib' ? 'BCDEFGHJKLMNOPQRSTU'.split('') : 'BCDEFGHJKLMNOPQRS'.split('')
  for (let row = FIRST_DATA_ROW; row <= config.lastRow; row++) {
    for (const col of columns) sheet.getCell(`${col}${row}`).value = null
  }
  await downloadWorkbook(workbook, `Modele_Recapitulatif_${sens.toUpperCase()}.xlsx`)
}

/** Auto-assigns a register reference when the source file didn't carry one. See nextReference's doc for `existingCountOverride`. */
export function referenceOrNext(row: OperationImportRow, sens: SensInterbancaire, existingCountOverride?: number): string {
  return row.reference || nextReference(sens, row.contrepartieBic, row.tradeDate ?? '', existingCountOverride)
}
