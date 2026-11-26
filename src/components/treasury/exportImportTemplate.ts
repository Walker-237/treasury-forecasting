import * as XLSX from 'xlsx'
import { downloadXlsxBuffer } from '../../lib/downloadBlob'

export interface TemplateRowOption {
  id: string
  label: string
  group: string
}

const HEADERS = ['Groupe', 'Rubrique', 'Date', 'Montant', 'Commentaire']

/**
 * Builds a ready-to-fill import template: one row per (rubrique × date)
 * combination for the given period, with "Rubrique" and "Date" pre-filled
 * and "Montant"/"Commentaire" left blank. Columns match exactly what
 * SaisieAgencesPage's importer reads (readCell looks for 'Rubrique', 'Date',
 * 'Montant', 'Commentaire' — "Groupe" is included for readability only and
 * is ignored on import), so the same file can be filled in and re-imported
 * without any transformation.
 */
export function exportImportTemplateToXlsx(
  rowOptions: TemplateRowOption[],
  periodDates: string[],
  filename: string,
): void {
  const aoa: (string | number)[][] = [HEADERS]

  for (const option of rowOptions) {
    for (const dateKey of periodDates) {
      aoa.push([option.group, option.label, dateKey, '', ''])
    }
  }

  const sheet = XLSX.utils.aoa_to_sheet(aoa)
  sheet['!cols'] = [
    { wch: 26 }, // Groupe
    { wch: 46 }, // Rubrique
    { wch: 14 }, // Date
    { wch: 16 }, // Montant
    { wch: 30 }, // Commentaire
  ]
  sheet['!autofilter'] = { ref: `A1:${XLSX.utils.encode_col(HEADERS.length - 1)}1` }

  const workbook = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(workbook, sheet, 'Modèle import')
  const buffer = XLSX.write(workbook, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer
  downloadXlsxBuffer(buffer, filename)
}
