/**
 * Import/export of Obligations échéance rows — like reservesCalendarTemplateIO.ts,
 * there is no real bank .xlsx template for this (manually-entered échéancier,
 * not a bank-issued form), so this follows the same generic header-row
 * pattern (readWorkbookRows/exportRowsToXlsx) rather than ExcelJS-loading a
 * fixed template.
 */
import { readWorkbookRows, readCell, parseAmount, parseExcelDate, exportRowsToXlsx, type ImportFieldError } from '../components/treasury/importExport'
import type { ObligationRow } from './obligations'

export const OBLIGATIONS_COLUMNS = ['Émetteur', 'Libellé', 'Montant', 'Échéances', 'Encours début', 'Principal amorti', 'Intérêts', 'Annuités', 'Encours restant']

export interface ObligationImportRow {
  emetteurPays: string
  libelle: string
  montant: number | null
  date: string | null
  encoursDebut: number | null
  principalAmorti: number | null
  interets: number | null
  annuite: number | null
  encoursRestant: number | null
  fieldErrors: ImportFieldError[]
  warnings: ImportFieldError[]
}

export interface ObligationIdentity {
  emetteurPays: string
  libelle: string
  montant: number
}

export async function parseObligationsFromFile(
  file: File,
  obligation?: ObligationIdentity,
): Promise<{ rows: ObligationImportRow[]; error: string | null }> {
  let rawRows: Record<string, unknown>[]
  try {
    rawRows = await readWorkbookRows(file)
  } catch (err) {
    return { rows: [], error: err instanceof Error ? err.message : 'Impossible de lire ce fichier.' }
  }

  const rows: ObligationImportRow[] = []
  rawRows.forEach((raw, i) => {
    const rowNumber = i + 2 // header on row 1

    const emetteurRaw = readCell(raw, 'Émetteur', 'Emetteur')
    const emetteurPays = String(emetteurRaw ?? '').trim()
    const libelleRaw = readCell(raw, 'Libellé', 'Libelle')
    const libelle = String(libelleRaw ?? '').trim()
    const montantRaw = readCell(raw, 'Montant')
    const montant = parseAmount(montantRaw)
    const dateRaw = readCell(raw, 'Échéances', 'Echeances', 'Échéance', 'Echeance', 'Date')
    const date = parseExcelDate(dateRaw)
    const encoursDebutRaw = readCell(raw, 'Encours début', 'Encours debut')
    const encoursDebut = parseAmount(encoursDebutRaw)
    const principalAmortiRaw = readCell(raw, 'Principal amorti')
    const principalAmorti = parseAmount(principalAmortiRaw)
    const interetsRaw = readCell(raw, 'Intérêts', 'Interets')
    const interets = parseAmount(interetsRaw)
    const annuiteRaw = readCell(raw, 'Annuités', 'Annuites', 'Annuité', 'Annuite')
    const annuite = parseAmount(annuiteRaw)
    const encoursRestantRaw = readCell(raw, 'Encours restant')
    const encoursRestant = parseAmount(encoursRestantRaw)

    // A contextual template repeats identity on blank lines; only the schedule
    // columns determine whether a row is an actual échéance.
    const scheduleIsBlank = !date && [encoursDebut, principalAmorti, interets, annuite, encoursRestant].every((value) => value === null)
    if (scheduleIsBlank) return

    const fieldErrors: ImportFieldError[] = []
    const warnings: ImportFieldError[] = []
    if (obligation) {
      if (emetteurPays && emetteurPays !== obligation.emetteurPays) warnings.push({ row: rowNumber, field: 'Émetteur', value: emetteurPays, message: `Émetteur ignoré : obligation « ${obligation.emetteurPays} » imposée` })
      if (libelle && libelle !== obligation.libelle) warnings.push({ row: rowNumber, field: 'Libellé', value: libelle, message: `Libellé ignoré : obligation « ${obligation.libelle} » imposée` })
      if (montant !== null && montant !== obligation.montant) warnings.push({ row: rowNumber, field: 'Montant', value: String(montant), message: `Montant ignoré : ${obligation.montant} imposé` })
    } else {
      if (!emetteurPays) fieldErrors.push({ row: rowNumber, field: 'Émetteur', value: String(emetteurRaw ?? ''), message: 'Émetteur manquant' })
      if (!libelle) fieldErrors.push({ row: rowNumber, field: 'Libellé', value: String(libelleRaw ?? ''), message: 'Libellé manquant' })
      if (montant === null || montant <= 0) fieldErrors.push({ row: rowNumber, field: 'Montant', value: String(montantRaw ?? ''), message: 'Montant invalide ou manquant' })
    }
    if (!date) fieldErrors.push({ row: rowNumber, field: 'Échéances', value: String(dateRaw ?? ''), message: "Date d'échéance invalide ou manquante" })
    if (encoursDebut === null) fieldErrors.push({ row: rowNumber, field: 'Encours début', value: String(encoursDebutRaw ?? ''), message: 'Encours début invalide ou manquant' })
    if (principalAmorti === null) fieldErrors.push({ row: rowNumber, field: 'Principal amorti', value: String(principalAmortiRaw ?? ''), message: 'Principal amorti invalide ou manquant' })
    if (interets === null) fieldErrors.push({ row: rowNumber, field: 'Intérêts', value: String(interetsRaw ?? ''), message: 'Intérêts invalide ou manquant' })
    if (annuite === null) fieldErrors.push({ row: rowNumber, field: 'Annuités', value: String(annuiteRaw ?? ''), message: 'Annuités invalide ou manquant' })
    if (encoursRestant === null) fieldErrors.push({ row: rowNumber, field: 'Encours restant', value: String(encoursRestantRaw ?? ''), message: 'Encours restant invalide ou manquant' })

    rows.push({
      emetteurPays: obligation?.emetteurPays ?? emetteurPays,
      libelle: obligation?.libelle ?? libelle,
      montant: obligation?.montant ?? montant,
      date,
      encoursDebut,
      principalAmorti,
      interets,
      annuite,
      encoursRestant,
      fieldErrors,
      warnings,
    })
  })

  return { rows, error: null }
}

/** Downloads the current échéancier as a filled .xlsx. */
export function exportObligationsToXlsx(rows: readonly ObligationRow[], filename = `Obligations_${new Date().toISOString().slice(0, 10)}.xlsx`): void {
  const data = [...rows]
    .sort((a, b) => a.emetteurPays.localeCompare(b.emetteurPays) || a.libelle.localeCompare(b.libelle) || a.date.localeCompare(b.date))
    .map((r) => [r.emetteurPays, r.libelle, r.montant, r.date, r.encoursDebut, r.principalAmorti, r.interets, r.annuite, r.encoursRestant])
  exportRowsToXlsx(OBLIGATIONS_COLUMNS, data, filename, 'Obligations', [14, 26, 16, 12, 14, 14, 14, 14, 14])
}

/** Downloads a blank, correctly-headered file — the fastest way to know exactly what columns to fill in. */
export function downloadBlankObligationsTemplate(obligation?: ObligationIdentity): void {
  const rows = obligation
    ? Array.from({ length: 30 }, () => [obligation.emetteurPays, obligation.libelle, obligation.montant, '', '', '', '', '', ''] as (string | number)[])
    : []
  exportRowsToXlsx(OBLIGATIONS_COLUMNS, rows, 'Modele_Obligations.xlsx', 'Obligations', [14, 26, 16, 12, 14, 14, 14, 14, 14])
}
