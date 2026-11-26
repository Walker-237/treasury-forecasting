import * as XLSX from 'xlsx'
import { downloadXlsxBuffer } from '../../lib/downloadBlob'
import type { CashFlowGroup, DayColumn } from './types'

const AMOUNT_FORMAT = '#,##0;-#,##0;"-"'
const LABEL_COL_WIDTH = 46
const DATE_COL_WIDTH = 16

interface ExportMatrixInput {
  /** Groups already filtered by the active category filter (only what's on screen gets exported). */
  groups: CashFlowGroup[]
  columns: DayColumn[]
  values: Record<string, number[]>
  sectionSummaries: Record<string, number[]>
  groupTotals: Record<string, number[]>
  /** "Solde d'ouverture BEAC" — one value per column (see useClosingBalanceSeries), not a single constant repeated. */
  openingBalance: number[]
  closingBalance: number[]
  /** Per column — the resolved calendar-période/manual-override value for that date, 0 where none is defined. */
  reserveRequirement: number[]
  averageBalance: number[]
  gap: number[]
  /** Free-form context shown in the title row, e.g. "Semaine 2 — juillet 2026". */
  periodLabel: string
}

type Row = (string | number | { value: number; amount: true })[]

function amountCell(value: number): { value: number; amount: true } {
  return { value, amount: true }
}

function rowToAoaAndFormats(rows: Row[]) {
  const aoa: (string | number)[][] = []
  const amountRefs: string[] = []
  rows.forEach((row, r) => {
    const line: (string | number)[] = []
    row.forEach((cell, c) => {
      if (typeof cell === 'object' && 'amount' in cell) {
        line.push(cell.value)
        amountRefs.push(XLSX.utils.encode_cell({ r, c }))
      } else {
        line.push(cell)
      }
    })
    aoa.push(line)
  })
  return { aoa, amountRefs }
}

/**
 * Builds one worksheet mirroring the on-screen matrix: opening balance,
 * each flow group (with its "entrées"/"sorties" sections, nested detail
 * subtotals, and group total), and the closing-balance / réserve
 * obligatoire block — in the same order and grouping as CashFlowTable.
 */
function buildMatrixSheet(input: ExportMatrixInput): XLSX.WorkSheet {
  const { groups, columns, values, sectionSummaries, groupTotals } = input
  const rows: Row[] = []
  const merges: XLSX.Range[] = []

  // Title
  rows.push([`PLAN DE TRÉSORERIE — ${input.periodLabel}`])
  merges.push({ s: { r: 0, c: 0 }, e: { r: 0, c: columns.length } })
  rows.push([])

  // Header row
  rows.push(['RUBRIQUES', ...columns.map((c) => `${c.weekday.toLowerCase()} ${c.date}`)])

  // Opening balance
  rows.push(["SOLDE D'OUVERTURE BEAC", ...input.openingBalance.map((v) => amountCell(v))])
  rows.push([])

  for (const group of groups) {
    const groupRowStart = rows.length
    rows.push([group.label.toUpperCase()])

    for (const section of group.sections) {
      rows.push([
        section.summaryLabel,
        ...columns.map((_, i) => amountCell(sectionSummaries[section.id]?.[i] ?? 0)),
      ])
      for (const dataRow of section.rows) {
        rows.push([`    ${dataRow.label}`, ...columns.map((_, i) => amountCell(values[dataRow.id]?.[i] ?? 0))])
      }
      if (section.nested) {
        rows.push([
          `  ${section.nested.summaryLabel}`,
          ...columns.map((_, i) => amountCell(sectionSummaries[section.nested!.id]?.[i] ?? 0)),
        ])
        for (const dataRow of section.nested.rows) {
          rows.push([`      ${dataRow.label}`, ...columns.map((_, i) => amountCell(values[dataRow.id]?.[i] ?? 0))])
        }
      }
    }

    rows.push([group.totalLabel, ...columns.map((_, i) => amountCell(groupTotals[group.id]?.[i] ?? 0))])
    merges.push({ s: { r: groupRowStart, c: 0 }, e: { r: groupRowStart, c: columns.length } })
    rows.push([])
  }

  // Closing balance / réserve obligatoire block
  const closingRowStart = rows.length
  rows.push(['SOLDE BEAC ET RÉSERVE OBLIGATOIRE'])
  merges.push({ s: { r: closingRowStart, c: 0 }, e: { r: closingRowStart, c: columns.length } })
  rows.push(['Solde de clôture BEAC', ...input.closingBalance.map((v) => amountCell(v))])
  rows.push(['Réserve obligatoire', ...input.reserveRequirement.map((v) => amountCell(v))])
  rows.push(['Moyenne de solde BEAC', ...input.averageBalance.map((v) => amountCell(Math.round(v)))])
  rows.push(['Écart sur réserve obligatoire', ...input.gap.map((v) => amountCell(v))])

  const { aoa, amountRefs } = rowToAoaAndFormats(rows)
  const sheet = XLSX.utils.aoa_to_sheet(aoa)

  for (const ref of amountRefs) {
    const cell = sheet[ref]
    if (cell) cell.z = AMOUNT_FORMAT
  }

  sheet['!merges'] = merges
  sheet['!cols'] = [{ wch: LABEL_COL_WIDTH }, ...columns.map(() => ({ wch: DATE_COL_WIDTH }))]

  return sheet
}

/**
 * Exports the currently displayed treasury matrix (respecting the active
 * category filter and selected week) as an .xlsx file matching the
 * reference model's layout, and triggers a browser download.
 */
export function exportMatrixToXlsx(input: ExportMatrixInput, filename: string): void {
  const workbook = XLSX.utils.book_new()
  const sheet = buildMatrixSheet(input)
  XLSX.utils.book_append_sheet(workbook, sheet, 'Plan de trésorerie')
  const buffer = XLSX.write(workbook, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer
  downloadXlsxBuffer(buffer, filename)
}