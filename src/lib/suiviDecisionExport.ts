import * as XLSX from 'xlsx'
import jsPDF from 'jspdf'
import { downloadBlob, downloadXlsxBuffer } from './downloadBlob'
import { formatDateFr } from '../components/treasury/format'
import { groupByContrepartie } from '../components/treasury/ContrepartieHistogram'
import type { SuiviDecisionData } from '../components/treasury/SuiviDecisionDocument'

function formatAmount(value: number): string {
  return new Intl.NumberFormat('fr-FR').format(Math.round(value))
}

interface ReportSheet {
  title: string
  headers: string[]
  rows: (string | number)[][]
}

/**
 * Single source of truth for the report's tabular content — both the Excel
 * and the PDF export are built from these plain rows, so a column can never
 * drift between the two formats (or from SuiviDecisionDocument's on-screen
 * annexes, which read the same `data` object).
 */
function buildSheets(data: SuiviDecisionData): ReportSheet[] {
  const sheets: ReportSheet[] = []

  const placementsRow = (r: (typeof data.placements.countryRows)[number]) => [
    r.label,
    r.bta,
    r.ota,
    r.obligations,
    r.actions,
    r.total,
    r.poidsPct !== null ? `${r.poidsPct.toFixed(1)}%` : '—',
  ]
  sheets.push({
    title: 'Placements et investissements',
    headers: ['Encours', 'BTA', 'OTA', 'Obligations', 'Actions', 'Total', 'Poids (%)'],
    rows: [
      ...data.placements.countryRows.map(placementsRow),
      placementsRow(data.placements.sousTotal),
      placementsRow(data.placements.autresInstitutions),
      placementsRow(data.placements.total),
    ],
  })

  sheets.push({
    title: 'A. Titres propre',
    headers: ['Indicateur', 'Valeur'],
    rows: [
      ['Montant total', formatAmount(data.titresPropre.montantTotal)],
      ['Nombre de titres', data.titresPropre.count],
    ],
  })

  sheets.push({
    title: 'B. Titres client',
    headers: ['Indicateur', 'Valeur'],
    rows: [
      ['Montant total', formatAmount(data.titresClients.montantTotal)],
      ['Nombre de titres', data.titresClients.count],
    ],
  })

  sheets.push({
    title: 'C. Interbancaire par contrepartie',
    headers: ['Contrepartie', 'Prêts (PIB)', 'Emprunts (EIB)', 'Total'],
    rows: groupByContrepartie(data.interbancaire.rows).map((r) => [
      r.contrepartie,
      formatAmount(r.pib),
      formatAmount(r.eib),
      formatAmount(r.pib + r.eib),
    ]),
  })

  sheets.push({
    title: 'D. Emprunt BEAC AIM',
    headers: ['Date', 'N° échéance', 'Capital', 'Intérêt', 'Restant dû'],
    rows: data.aim.schedule.map((r) => [
      formatDateFr(r.date),
      r.numeroEcheance ?? '—',
      r.capital !== null ? formatAmount(r.capital) : '—',
      r.interet !== null ? formatAmount(r.interet) : '—',
      formatAmount(r.restantDu),
    ]),
  })

  sheets.push({
    title: 'E. Autres institutions',
    headers: ['Date', 'N° échéance', 'Capital', 'Intérêt', 'Restant dû'],
    rows: data.otherInstitution.schedule.map((r) => [
      formatDateFr(r.date),
      r.numeroEcheance ?? '—',
      r.capital !== null ? formatAmount(r.capital) : '—',
      r.interet !== null ? formatAmount(r.interet) : '—',
      formatAmount(r.restantDu),
    ]),
  })

  sheets.push({
    title: 'F. Validations en attente',
    headers: ['Indicateur', 'Valeur'],
    rows: [['Demandes en attente de validation', data.validations.pendingCount]],
  })

  sheets.push({
    title: 'G. Contrôle MT320',
    headers: ['Indicateur', 'Valeur'],
    rows: [
      ['Dossiers MT320 validés', data.controle.validatedCount],
      ['Dossiers MT320 complets (total)', data.interbancaire.completeCount],
    ],
  })

  return sheets
}

/** SharePoint/Excel sheet names cap at 31 chars and reject `: \ / ? * [ ]`. */
function sanitizeSheetName(title: string): string {
  return title.replace(/[:\\/?*[\]]/g, '-').slice(0, 31)
}

export function exportSuiviDecisionToXlsx(data: SuiviDecisionData, filename: string): void {
  const workbook = XLSX.utils.book_new()
  for (const sheet of buildSheets(data)) {
    const worksheet = XLSX.utils.aoa_to_sheet([sheet.headers, ...sheet.rows])
    worksheet['!cols'] = sheet.headers.map((h, i) => ({
      wch: Math.max(h.length + 2, ...sheet.rows.map((r) => String(r[i] ?? '').length + 2), 10),
    }))
    XLSX.utils.book_append_sheet(workbook, worksheet, sanitizeSheetName(sheet.title))
  }
  const buffer = XLSX.write(workbook, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer
  downloadXlsxBuffer(buffer, filename)
}

/**
 * Y-offsets (in rendered-canvas px, i.e. already ×`scale`) that a page break
 * must not fall inside — one per `.report-card`/`.report-row` in `element`,
 * mirroring the "avoid a card or table row being sliced in half" rule
 * index.css already applies for browser printing (`break-inside: avoid`).
 * `scale` converts from `getBoundingClientRect()`'s CSS px to canvas px.
 */
function findNoBreakRanges(element: HTMLElement, scale: number): { top: number; bottom: number }[] {
  const rootTop = element.getBoundingClientRect().top
  return Array.from(element.querySelectorAll<HTMLElement>('.report-card, .report-row')).map((el) => {
    const rect = el.getBoundingClientRect()
    return { top: (rect.top - rootTop) * scale, bottom: (rect.bottom - rootTop) * scale }
  })
}

/** Nudges a candidate page-break offset up to just above any no-break element it would otherwise cut through. */
function snapToSafeBreak(candidateY: number, ranges: { top: number; bottom: number }[]): number {
  for (const range of ranges) {
    if (candidateY > range.top && candidateY < range.bottom) return range.top
  }
  return candidateY
}

/**
 * Snapshots the actual on-screen `.suivi-decision-document` node (same DOM
 * SuiviDecisionPage renders in its preview pane) onto A4 pages — so the PDF
 * is what the user sees, not a second, independently-coded reconstruction of
 * the same data (the old autoTable-based version drifted out of sync with
 * the on-screen layout every time the document was redesigned).
 *
 * Rasterizes with html2canvas-pro (not jsPDF's own bundled `.html()`
 * renderer, nor plain html2canvas): both of those choke on Tailwind v4's
 * oklch() colors ("Attempting to parse an unsupported color function
 * 'oklch'"), which this app's whole design system is built on — html2canvas-
 * pro is a maintained fork with modern CSS color-function support. The
 * resulting canvas is then sliced into A4 pages by hand (jsPDF has no
 * built-in multi-page image support), snapping each break above/below a
 * card or table row rather than through one.
 */
export async function exportDocumentElementToPdf(element: HTMLElement, filename: string): Promise<void> {
  // Dynamic import: keeps this fairly heavy rasterizer out of the main bundle for everyone who never clicks "Exporter PDF".
  const html2canvas = (await import('html2canvas-pro')).default
  const scale = 2
  const canvas = await html2canvas(element, { scale, useCORS: true, backgroundColor: '#ffffff' })
  const noBreakRanges = findNoBreakRanges(element, scale)

  const doc = new jsPDF({ orientation: 'portrait', unit: 'pt', format: 'a4' })
  const margin = 24
  const usableWidthPt = doc.internal.pageSize.getWidth() - margin * 2
  const usableHeightPt = doc.internal.pageSize.getHeight() - margin * 2
  const ptPerCanvasPx = usableWidthPt / canvas.width
  const pageHeightPx = usableHeightPt / ptPerCanvasPx

  const sliceCanvas = document.createElement('canvas')
  sliceCanvas.width = canvas.width
  const sliceCtx = sliceCanvas.getContext('2d')
  if (!sliceCtx) throw new Error('Impossible de préparer le rendu PDF (contexte canvas indisponible).')

  let cursorPx = 0
  let isFirstPage = true
  while (cursorPx < canvas.height) {
    const rawBreak = Math.min(cursorPx + pageHeightPx, canvas.height)
    const safeBreak = rawBreak >= canvas.height ? rawBreak : Math.max(snapToSafeBreak(rawBreak, noBreakRanges), cursorPx + 1)
    const sliceHeightPx = safeBreak - cursorPx

    sliceCanvas.height = sliceHeightPx
    sliceCtx.clearRect(0, 0, sliceCanvas.width, sliceHeightPx)
    sliceCtx.drawImage(canvas, 0, cursorPx, canvas.width, sliceHeightPx, 0, 0, canvas.width, sliceHeightPx)

    if (!isFirstPage) doc.addPage()
    isFirstPage = false
    doc.addImage(sliceCanvas.toDataURL('image/png'), 'PNG', margin, margin, usableWidthPt, sliceHeightPx * ptPerCanvasPx)

    cursorPx = safeBreak
  }

  const blob = doc.output('blob')
  await downloadBlob(blob, filename)
}
