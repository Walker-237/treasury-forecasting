import * as XLSX from 'xlsx'
import { downloadXlsxBuffer } from '../../lib/downloadBlob'
import type { EditRecord } from './types'

function formatDateTime(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  return date.toLocaleString('fr-FR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

const HEADERS = ['Rubrique', 'Date du mouvement', 'Ancienne valeur', 'Nouvelle valeur', 'Modifié par', 'Modifié le']

/**
 * Exports a (already filtered) list of matrix edit-history entries as a flat
 * .xlsx table, mirroring exportSubmissionsToXlsx's shape/conventions.
 */
export function exportHistoryToXlsx(entries: EditRecord[], filename: string): void {
  const aoa: (string | number)[][] = [HEADERS]
  const amountCols = [2, 3]

  entries.forEach((entry) => {
    aoa.push([
      entry.rowLabel,
      entry.columnLabel,
      entry.previousValue === null ? '' : entry.previousValue,
      entry.newValue,
      entry.modifiedBy,
      formatDateTime(entry.modifiedAt),
    ])
  })

  const sheet = XLSX.utils.aoa_to_sheet(aoa)

  const AMOUNT_FORMAT = '#,##0;-#,##0;"-"'
  entries.forEach((_, index) => {
    for (const c of amountCols) {
      const ref = XLSX.utils.encode_cell({ r: index + 1, c })
      const cell = sheet[ref]
      if (cell) cell.z = AMOUNT_FORMAT
    }
  })

  sheet['!cols'] = [{ wch: 42 }, { wch: 22 }, { wch: 18 }, { wch: 18 }, { wch: 20 }, { wch: 18 }]
  sheet['!autofilter'] = { ref: `A1:${XLSX.utils.encode_col(HEADERS.length - 1)}1` }

  const workbook = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(workbook, sheet, 'Modifications')
  const buffer = XLSX.write(workbook, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer
  downloadXlsxBuffer(buffer, filename)
}
