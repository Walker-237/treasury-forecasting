import * as XLSX from 'xlsx'
import { downloadXlsxBuffer } from '../../lib/downloadBlob'
import type { AgencySubmission } from './useAgencySubmissions'

const AMOUNT_FORMAT = '#,##0;-#,##0;"-"'

const STATUS_LABEL: Record<AgencySubmission['statut'], string> = {
  'En Attente': 'En attente',
  Valide: 'Validé',
  Rejete: 'Rejeté',
}

function formatDateTime(iso: string | null): string {
  if (!iso) return ''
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

const HEADERS = [
  'Agence / Unité',
  'Rubrique',
  'Date du mouvement',
  'Montant proposé',
  'Statut',
  'Saisi par',
  'Date de saisie',
  'Validé / rejeté par',
  'Date de décision',
  'Motif du rejet',
  'Commentaire',
]

/**
 * Exports a (already filtered) list of agency submissions as a flat .xlsx
 * table — one row per submission, matching the columns shown in
 * AgencySubmissionHistoryPanel — and triggers a browser download.
 */
export function exportSubmissionsToXlsx(submissions: AgencySubmission[], filename: string): void {
  const aoa: (string | number)[][] = [HEADERS]
  const amountRows: number[] = []

  submissions.forEach((s, index) => {
    aoa.push([
      s.agenceUnite,
      s.rowLabel,
      s.columnLabel,
      s.montantPropose,
      STATUS_LABEL[s.statut],
      s.saisiePar,
      formatDateTime(s.dateSaisie),
      s.validePar ?? '',
      formatDateTime(s.dateValidation),
      s.rejectReason ?? '',
      s.commentaire ?? '',
    ])
    amountRows.push(index + 1) // +1 for header row
  })

  const sheet = XLSX.utils.aoa_to_sheet(aoa)

  for (const r of amountRows) {
    const ref = XLSX.utils.encode_cell({ r, c: 3 })
    const cell = sheet[ref]
    if (cell) cell.z = AMOUNT_FORMAT
  }

  sheet['!cols'] = [
    { wch: 16 }, // Agence / unité
    { wch: 42 }, // Rubrique
    { wch: 22 }, // Date du mouvement
    { wch: 18 }, // Montant
    { wch: 12 }, // Statut
    { wch: 20 }, // Saisi par
    { wch: 18 }, // Date de saisie
    { wch: 20 }, // Validé / rejeté par
    { wch: 18 }, // Date de décision
    { wch: 30 }, // Motif du rejet
    { wch: 30 }, // Commentaire
  ]
  sheet['!autofilter'] = { ref: `A1:${XLSX.utils.encode_col(HEADERS.length - 1)}1` }

  const workbook = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(workbook, sheet, 'Soumissions')
  const buffer = XLSX.write(workbook, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer
  downloadXlsxBuffer(buffer, filename)
}
