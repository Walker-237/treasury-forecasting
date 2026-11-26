/**
 * Shared Excel import/export helpers used by every page that lets a user
 * export its data model to .xlsx and re-import it (Portefeuille titres,
 * Emprunts PIB/EIB, Emprunt BEAC AIM, Saisie agences).
 *
 * Centralizing this keeps one behavior everywhere: when an import has
 * errors, the page can show them inline (row-by-row, first error visible,
 * full list on hover) AND offer a one-click download of a report that
 * spells out, for every rejected cell, which row and column it came from
 * and why it was rejected — so the user can fix the source file without
 * guessing.
 */

import * as XLSX from 'xlsx'
import { downloadXlsxBuffer } from '../../lib/downloadBlob'

/** Looks up a cell by trying several possible header spellings, case/space-insensitive. */
export function readCell(row: Record<string, unknown>, ...keys: string[]): unknown {
  for (const key of keys) {
    for (const rowKey of Object.keys(row)) {
      if (rowKey.trim().toLowerCase() === key.toLowerCase()) return row[rowKey]
    }
  }
  return undefined
}

/** Excel dates can arrive as a serial number, a JS Date, or a string.
 * Normalizes all three to an ISO "yyyy-mm-dd" key. Serials are read through
 * SSF (see readWorkbookRows: `cellDates` is deliberately not set) rather than
 * via a Date object, since that conversion has a timezone rounding quirk
 * that can shift a date by a full day. */
export function parseExcelDate(value: unknown): string | null {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}-${String(value.getDate()).padStart(2, '0')}`
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value <= 0) return null
    const parsed = XLSX.SSF.parse_date_code(value)
    if (!parsed || parsed.m < 1 || parsed.d < 1) return null
    return `${parsed.y}-${String(parsed.m).padStart(2, '0')}-${String(parsed.d).padStart(2, '0')}`
  }
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
      const [year, month, day] = trimmed.split('-').map(Number)
      const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate()
      return month >= 1 && month <= 12 && day >= 1 && day <= lastDay ? trimmed : null
    }
    const match = trimmed.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/)
    if (match) {
      const [, d, m, y] = match
      const month = Number(m)
      const day = Number(d)
      const year = Number(y)
      const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate()
      return month >= 1 && month <= 12 && day >= 1 && day <= lastDay
        ? `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`
        : null
    }
    const asDate = new Date(trimmed)
    if (!Number.isNaN(asDate.getTime())) {
      return `${asDate.getFullYear()}-${String(asDate.getMonth() + 1).padStart(2, '0')}-${String(asDate.getDate()).padStart(2, '0')}`
    }
  }
  return null
}

/**
 * Rounds a percentage-points value (7.6, 6.85, 7.667, …) to at most 3
 * decimal places — the ceiling this app displays every rate at. Meant to be
 * applied exactly where a fraction (0.076, how Excel itself stores a cell
 * formatted as "7.6%", or a repeating-decimal division like 23/3) gets
 * converted to points via `* 100` — that's where floating-point noise
 * creeps in (0.076 * 100 === 7.6000000000000005 in JS, and a repeating
 * fraction has infinitely many digits to begin with), and it then persists
 * as-is unless rounded right there.
 */
export function roundPercent(value: number): number {
  return Math.round(value * 1000) / 1000
}

export function parseAmount(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string') {
    const cleaned = value.replace(/\s/g, '').replace(',', '.')
    if (cleaned === '') return null
    const parsed = Number(cleaned)
    if (Number.isFinite(parsed)) return parsed
  }
  return null
}

/** Reads an optional numeric column: blank stays 0, a non-empty unparsable value becomes a field error. */
export function optionalAmount(
  raw: unknown,
  rowNumber: number,
  field: string,
  fieldErrors: ImportFieldError[],
): number {
  if (raw === undefined || raw === null || String(raw).trim() === '') return 0
  const parsed = parseAmount(raw)
  if (parsed === null) {
    fieldErrors.push({ row: rowNumber, field, value: String(raw), message: `${field} invalide` })
    return 0
  }
  return parsed
}

/** Reads a OUI/NON (or true/false, yes/no) cell into a strict boolean; null if unrecognized. */
export function parseYesNo(value: unknown): boolean | null {
  if (typeof value === 'boolean') return value
  const text = String(value ?? '').trim().toLowerCase()
  if (['oui', 'yes', 'true', '1'].includes(text)) return true
  if (['non', 'no', 'false', '0'].includes(text)) return false
  return null
}

/** Parses the first sheet of an uploaded workbook into plain row objects keyed by header. */
export async function readWorkbookRows(file: File): Promise<Record<string, unknown>[]> {
  const buffer = await file.arrayBuffer()
  // No `cellDates`: date cells stay as raw serial numbers, read below through
  // parseExcelDate's SSF branch — see excelTemplateIO.ts's comment on why
  // `cellDates`'s Date-object conversion is avoided (timezone rounding quirk
  // that can shift a date by a full day).
  const workbook = XLSX.read(buffer, { type: 'array' })
  const firstSheetName = workbook.SheetNames[0]
  if (!firstSheetName) {
    throw new Error('Le fichier ne contient aucune feuille.')
  }
  const sheet = workbook.Sheets[firstSheetName]
  return XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: '' })
}

/** Exports a flat header + rows table as a downloadable .xlsx file. */
export function exportRowsToXlsx(
  headers: string[],
  rows: (string | number)[][],
  filename: string,
  sheetName = 'Export',
  colWidths?: number[],
): void {
  const aoa: (string | number)[][] = [headers, ...rows]
  const sheet = XLSX.utils.aoa_to_sheet(aoa)
  if (colWidths) {
    sheet['!cols'] = colWidths.map((wch) => ({ wch }))
  }
  sheet['!autofilter'] = { ref: `A1:${XLSX.utils.encode_col(headers.length - 1)}1` }

  const workbook = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(workbook, sheet, sheetName)
  const buffer = XLSX.write(workbook, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer
  downloadXlsxBuffer(buffer, filename)
}

/** One rejected cell: which source row/column it came from, what was typed, and why it failed. */
export interface ImportFieldError {
  /** 1-based row number as it appears in the source file (row 1 = header). */
  row: number
  field: string
  value: string
  message: string
}

/**
 * Builds and downloads a .xlsx report listing every import error with its
 * exact row and column, so a user who gets "3 lignes rejetées" can open one
 * file and see precisely what to fix rather than re-reading the source
 * spreadsheet cell by cell.
 */
export function downloadImportErrorReport(errors: ImportFieldError[], filename: string): void {
  const aoa: (string | number)[][] = [
    ['Ligne', 'Colonne', 'Valeur saisie', 'Erreur'],
    ...errors.map((e) => [e.row, e.field, e.value, e.message]),
  ]
  const sheet = XLSX.utils.aoa_to_sheet(aoa)
  sheet['!cols'] = [{ wch: 8 }, { wch: 28 }, { wch: 30 }, { wch: 55 }]
  sheet['!autofilter'] = { ref: 'A1:D1' }

  const workbook = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(workbook, sheet, "Erreurs d'import")
  const buffer = XLSX.write(workbook, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer
  downloadXlsxBuffer(buffer, filename)
}
