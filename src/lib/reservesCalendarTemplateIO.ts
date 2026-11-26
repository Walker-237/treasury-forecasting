/**
 * Import/export of the "Calendrier de constitution des réserves
 * obligatoires" — unlike Portefeuille titres / MT320 / Emprunt AIM, there is
 * no real bank .xlsx template bundled for this calendar (see
 * src/assets/templates), so this follows the generic header-row pattern
 * (readWorkbookRows/exportRowsToXlsx) already used by SaisieAgencesPage
 * rather than ExcelJS-loading a fixed template.
 *
 * "Au" is a literal separator column on the printed BEAC calendar ("Début …
 * au … Fin") — read but never validated, and "Nombre de jours" is never read
 * at all: it's always recomputed from Début/Fin (see reservesCalendar.ts's
 * nombreDeJours) so an imported file can never carry a day-count that
 * contradicts its own start/end dates.
 */
import { readWorkbookRows, readCell, parseAmount, parseExcelDate, exportRowsToXlsx, type ImportFieldError } from '../components/treasury/importExport'
import { nombreDeJours, type ReservePeriod } from './reservesCalendar'

export const RESERVES_CALENDAR_COLUMNS = ['Période', "Dates d'arrêtés comptables", 'Début', 'Au', 'Fin', 'Nombre de jours', 'Montant']

export interface ReservePeriodImportRow {
  numero: number | null
  datesArretesComptables: string
  debut: string | null
  fin: string | null
  montant: number
  fieldErrors: ImportFieldError[]
}

/** Pulls the first integer out of a cell that may read "1" or "Période 1". */
function parsePeriodNumber(raw: unknown): number | null {
  if (raw === undefined || raw === null || String(raw).trim() === '') return null
  const match = String(raw).match(/\d+/)
  if (!match) return null
  const n = Number(match[0])
  return Number.isFinite(n) && n > 0 ? n : null
}

export async function parseReservesCalendarFromFile(file: File): Promise<{ rows: ReservePeriodImportRow[]; error: string | null }> {
  let rawRows: Record<string, unknown>[]
  try {
    rawRows = await readWorkbookRows(file)
  } catch (err) {
    return { rows: [], error: err instanceof Error ? err.message : 'Impossible de lire ce fichier.' }
  }

  const rows: ReservePeriodImportRow[] = []
  rawRows.forEach((raw, i) => {
    const rowNumber = i + 2 // header on row 1

    const periodeRaw = readCell(raw, 'Période', 'Periode')
    const numero = parsePeriodNumber(periodeRaw)
    const debut = parseExcelDate(readCell(raw, 'Début', 'Debut'))
    const fin = parseExcelDate(readCell(raw, 'Fin'))
    const montantRaw = readCell(raw, 'Montant')
    const montant = parseAmount(montantRaw)

    // Fully blank spacer row — skip silently rather than reporting it as an error.
    if (numero === null && !debut && !fin && (montant === null || montant === 0)) return

    const fieldErrors: ImportFieldError[] = []
    if (numero === null) fieldErrors.push({ row: rowNumber, field: 'Période', value: String(periodeRaw ?? ''), message: 'Période manquante ou invalide' })
    if (!debut) fieldErrors.push({ row: rowNumber, field: 'Début', value: String(readCell(raw, 'Début', 'Debut') ?? ''), message: 'Date de début invalide ou manquante' })
    if (!fin) fieldErrors.push({ row: rowNumber, field: 'Fin', value: String(readCell(raw, 'Fin') ?? ''), message: 'Date de fin invalide ou manquante' })
    if (debut && fin && fin < debut) fieldErrors.push({ row: rowNumber, field: 'Fin', value: fin, message: 'La date de fin doit être postérieure ou égale à la date de début' })
    if (montant === null || montant <= 0) fieldErrors.push({ row: rowNumber, field: 'Montant', value: String(montantRaw ?? ''), message: 'Montant invalide ou manquant' })

    rows.push({
      numero,
      datesArretesComptables: String(readCell(raw, "Dates d'arrêtés comptables", "Dates d'arretes comptables", 'Dates') ?? '').trim(),
      debut,
      fin,
      montant: montant ?? 0,
      fieldErrors,
    })
  })

  return { rows, error: null }
}

/** Downloads the current calendar as a filled .xlsx — "Nombre de jours" is written for reference only, always recomputed from Début/Fin on re-import. */
export function exportReservesCalendarToXlsx(periodsList: readonly ReservePeriod[], filename = `Calendrier_Reserves_Obligatoires_${new Date().toISOString().slice(0, 10)}.xlsx`): void {
  const rows = [...periodsList]
    .sort((a, b) => (a.debut < b.debut ? -1 : 1))
    .map((p) => [p.numero, p.datesArretesComptables, p.debut, 'au', p.fin, nombreDeJours(p), p.montant])
  exportRowsToXlsx(RESERVES_CALENDAR_COLUMNS, rows, filename, 'Calendrier réserves', [10, 42, 14, 6, 14, 16, 20])
}

/** Downloads a blank, correctly-headered file — the fastest way to know exactly what columns to fill in. */
export function downloadBlankReservesCalendarTemplate(): void {
  exportRowsToXlsx(RESERVES_CALENDAR_COLUMNS, [], 'Modele_Calendrier_Reserves_Obligatoires.xlsx', 'Calendrier réserves', [10, 42, 14, 6, 14, 16, 20])
}
