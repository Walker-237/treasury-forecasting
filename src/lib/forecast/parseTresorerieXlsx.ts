/**
 * Reads a "PLAN DE TRESORERIE" workbook (the internal daily cash-flow plan,
 * one rubrique per row / one day per column — e.g. "SOLDE DE CLOTURE BEAC")
 * so its rows can be fed to the walk-forward backtest in backtest.ts, the
 * same way fetchFxHistory.ts feeds it public FX rates. Kept separate from
 * importExport.ts's parseAmount/parseExcelDate: this sheet's header row is
 * long-form English dates ("Monday, March 02, 2026") and its amounts use
 * comma thousands-grouping ("170,414,529,360"), not the French
 * comma-decimal convention the rest of the app's imports assume.
 */
import * as XLSX from 'xlsx'
import type { SeriesPoint } from './models'

export interface ParsedTresorerieRow {
  label: string
  /** One value per date in `dates`, same index, null where the cell was blank/unreadable. */
  values: (number | null)[]
}

export interface ParsedTresorerieWorkbook {
  dates: string[]
  rows: ParsedTresorerieRow[]
}

const MONTHS: Record<string, number> = {
  january: 1,
  february: 2,
  march: 3,
  april: 4,
  may: 5,
  june: 6,
  july: 7,
  august: 8,
  september: 9,
  october: 10,
  november: 11,
  december: 12,
}

/** "Monday, March 02, 2026" -> "2026-03-02". Ignores the weekday name entirely, so it's immune to locale/format quirks in it. */
function parseLongHeaderDate(cell: unknown): string | null {
  if (typeof cell !== 'string') return null
  const match = cell.match(/([A-Za-z]+)\s+(\d{1,2}),\s*(\d{4})/)
  if (!match) return null
  const month = MONTHS[match[1].toLowerCase()]
  if (!month) return null
  const day = match[2].padStart(2, '0')
  return `${match[3]}-${String(month).padStart(2, '0')}-${day}`
}

/** "170,414,529,360" -> 170414529360. Comma is a thousands separator here, not a decimal mark. A lone "-" means zero. */
function parseGroupedAmount(cell: unknown): number | null {
  if (typeof cell === 'number' && Number.isFinite(cell)) return cell
  if (typeof cell !== 'string') return null
  const trimmed = cell.trim()
  if (trimmed === '') return null
  if (/^-+$/.test(trimmed)) return 0
  const cleaned = trimmed.replace(/,/g, '').replace(/\s/g, '')
  const n = Number(cleaned)
  return Number.isFinite(n) ? n : null
}

/**
 * Parses the first sheet: row 2 (index 1) holds the date header from column
 * C (index 2) onward, column B (index 1) holds each rubrique's label. Rows
 * with no label are skipped (spacer rows, section headers in column A).
 */
export async function parseTresorerieWorkbook(file: File): Promise<ParsedTresorerieWorkbook> {
  const buffer = await file.arrayBuffer()
  const workbook = XLSX.read(buffer, { type: 'array' })
  const firstSheetName = workbook.SheetNames[0]
  if (!firstSheetName) throw new Error('Le fichier ne contient aucune feuille.')
  const sheet = workbook.Sheets[firstSheetName]
  // Two reads of the same sheet, on purpose:
  //  - `data` (raw: false) gives the DISPLAYED text — needed for the long-form
  //    date header ("Monday, March 02, 2026") and the rubrique labels.
  //  - `rawData` (raw: true) gives the STORED cell values — needed for the
  //    amounts. The workbook stores full-precision numbers (21362216845.666664)
  //    behind an integer number format (#,##0), so reading the displayed text
  //    would hand us "21,362,216,846": Excel ROUNDS when it hides decimals,
  //    whereas this app only ever truncates for display (see format.ts). Both
  //    reads use header:1 + defval:'' so rows and columns line up index for index.
  const data: unknown[][] = XLSX.utils.sheet_to_json(sheet, { header: 1, raw: false, defval: '' })
  const rawData: unknown[][] = XLSX.utils.sheet_to_json(sheet, { header: 1, raw: true, defval: '' })
  const header = data[1] ?? []

  const dates: string[] = []
  const dateCols: number[] = []
  for (let c = 2; c < header.length; c++) {
    const iso = parseLongHeaderDate(header[c])
    if (iso) {
      dates.push(iso)
      dateCols.push(c)
    }
  }
  if (dates.length === 0) {
    throw new Error("Aucune date reconnue en ligne 2 — le fichier ne correspond pas au format attendu (« PLAN DE TRESORERIE »).")
  }

  const rows: ParsedTresorerieRow[] = []
  for (let r = 0; r < data.length; r++) {
    const line = data[r]
    const rawLine = rawData[r]
    const label = (line?.[1] ?? '').toString().trim()
    if (!label) continue
    rows.push({ label, values: dateCols.map((c) => parseGroupedAmount(rawLine?.[c])) })
  }
  if (rows.length === 0) {
    throw new Error('Aucune ligne (rubrique) reconnue en colonne B.')
  }

  return { dates, rows }
}

/**
 * Builds a dense SeriesPoint[] for one row, restricted to [startDate,
 * endDate] (both ISO, inclusive), dropping any blank day rather than
 * guessing a value. Takes a row *index*, not its label — several rubriques
 * share the same label across different sections of the sheet (e.g.
 * "AUTRES VALEURS ENTRANTES" appears under both "Flux d'exploitation" and
 * "Flux investissements et placements"), so a label lookup would silently
 * pick whichever occurrence comes first.
 */
export function seriesFromRow(parsed: ParsedTresorerieWorkbook, rowIndex: number, startDate: string, endDate: string): SeriesPoint[] {
  const row = parsed.rows[rowIndex]
  if (!row) throw new Error('Ligne introuvable.')
  const series: SeriesPoint[] = []
  for (let i = 0; i < parsed.dates.length; i++) {
    const date = parsed.dates[i]
    if (date < startDate || date > endDate) continue
    const value = row.values[i]
    if (value === null) continue
    series.push({ date, value })
  }
  return series
}