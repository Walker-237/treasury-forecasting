import * as XLSX from 'xlsx'
import jsPDF from 'jspdf'
import autoTable from 'jspdf-autotable'
import { downloadBlob, downloadXlsxBuffer } from './downloadBlob'
import { formatDateFr, formatPercent } from '../components/treasury/format'
import type { RapportGeneralData } from '../components/treasury/RapportGeneralDocument'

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
 * drift between the two formats (or from RapportGeneralDocument's on-screen
 * annexes, which read the same `data` object).
 */
function buildSheets(data: RapportGeneralData): ReportSheet[] {
  const sheets: ReportSheet[] = []

  sheets.push({
    title: 'Synthèse',
    headers: ['Indicateur', 'Valeur'],
    rows: [
      ['Solde de clôture BEAC', `${formatAmount(data.tresorerie.soldeClotureBeac)} XAF`],
      [
        'Réserve obligatoire',
        data.tresorerie.reserveObligatoire !== null ? `${formatAmount(data.tresorerie.reserveObligatoire)} XAF` : '—',
      ],
      ['Moyenne de solde BEAC', `${formatAmount(data.tresorerie.moyenneSoldeBeac)} XAF`],
      ['Écart sur réserve obligatoire', `${formatAmount(data.tresorerie.ecartReserve)} XAF`],
      ['Portefeuille titres (propre)', `${formatAmount(data.titresPropre.totaux.montantTotal)} XAF`],
      ['Portefeuille titres (client)', `${formatAmount(data.titresClients.totaux.montantTotal)} XAF`],
      ['Prêts PIB', `${formatAmount(data.interbancaire.pibTotal)} XAF`],
      ['Emprunts EIB', `${formatAmount(data.interbancaire.eibTotal)} XAF`],
      [
        'Emprunt BEAC AIM — restant dû',
        data.aim.loan ? `${formatAmount(data.aim.totals?.soldeFinal ?? 0)} XAF` : 'Aucun',
      ],
      [
        'Emprunts autres institutions — restant dû',
        data.otherInstitution.loan ? `${formatAmount(data.otherInstitution.totals?.soldeFinal ?? 0)} XAF` : 'Aucun',
      ],
      ['Dossiers MT320 complets', `${data.interbancaire.completeCount} / ${data.interbancaire.totalCount}`],
      ['Validations en attente', String(data.validations.pendingCount)],
    ],
  })

  sheets.push({
    title: 'A. Titres propre',
    headers: ['Nature', 'Émetteur', 'ISIN', 'Montant', 'Échéance', 'Taux', 'Rendement'],
    rows: data.titresPropre.rows.map((r) => [
      r.titre.natureDuTitre || '—',
      r.titre.emetteur || '—',
      r.titre.codeIsin || '—',
      formatAmount(r.titre.montant),
      formatDateFr(r.titre.echeance),
      `${formatPercent(r.titre.taux)}%`,
      `${formatPercent(r.rendement)}%`,
    ]),
  })

  sheets.push({
    title: 'B. Titres client',
    headers: ['Nature', 'Émetteur', 'ISIN', 'Montant', 'Échéance', 'Taux', 'Rendement'],
    rows: data.titresClients.rows.map((r) => [
      r.titre.natureDuTitre || '—',
      r.titre.emetteur || '—',
      r.titre.codeIsin || '—',
      formatAmount(r.titre.montant),
      formatDateFr(r.titre.echeance),
      `${formatPercent(r.titre.taux)}%`,
      `${formatPercent(r.rendement)}%`,
    ]),
  })

  sheets.push({
    title: 'C. Interbancaire EIB-PIB',
    headers: ['Sens', 'Référence', 'Contrepartie', 'Montant', 'Taux', 'Date de valeur', 'Échéance', 'Statut'],
    rows: data.interbancaire.rows.map((r) => [
      r.sens.toUpperCase(),
      r.reference,
      r.contrepartieBic,
      formatAmount(r.montant),
      `${formatPercent(r.tauxPct)}%`,
      formatDateFr(r.valueDate),
      formatDateFr(r.terminationDate),
      r.statutOps === 'confirme' ? 'Confirmé' : 'Non confirmé',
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
    title: 'F. Réserves obligatoires',
    headers: ['Année', 'Période', 'Dates arrêtés comptables', 'Début', 'Fin', 'Montant'],
    rows: data.reservePeriods.map((r) => [
      r.annee,
      `N° ${r.numero}`,
      r.datesArretesComptables,
      formatDateFr(r.debut),
      formatDateFr(r.fin),
      formatAmount(r.montant),
    ]),
  })

  sheets.push({
    title: 'G. Validations en attente',
    headers: ['Agence', 'Rubrique', 'Date', 'Montant proposé', 'Saisi par', 'Date de saisie'],
    rows: data.validations.rows.map((r) => [
      r.agenceUnite,
      r.rowLabel,
      r.columnLabel,
      formatAmount(r.montantPropose),
      r.saisiePar,
      r.dateSaisie,
    ]),
  })

  sheets.push({
    title: 'H. Contrôle MT320',
    headers: ['Référence', 'Sens', 'Contrepartie', 'Montant', 'Envoyé en contrôle'],
    rows: data.controle.rows.map((r) => [
      r.op.reference,
      r.op.sens.toUpperCase(),
      r.op.contrepartieBic,
      formatAmount(r.op.montant),
      r.sentToControl ? 'Oui' : 'Non',
    ]),
  })

  sheets.push({
    title: "I. Journal d'activité",
    headers: ['Date', 'Rubrique', 'Colonne', 'Ancienne valeur', 'Nouvelle valeur', 'Modifié par'],
    rows: data.activityLog.rows.map((r) => [
      r.modifiedAt,
      r.rowLabel,
      r.columnLabel,
      r.previousValue !== null ? formatAmount(r.previousValue) : '—',
      formatAmount(r.newValue),
      r.modifiedBy,
    ]),
  })

  return sheets
}

/** SharePoint/Excel sheet names cap at 31 chars and reject `: \ / ? * [ ]`. */
function sanitizeSheetName(title: string): string {
  return title.replace(/[:\\/?*[\]]/g, '-').slice(0, 31)
}

export function exportRapportGeneralToXlsx(data: RapportGeneralData, filename: string): void {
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

export function exportRapportGeneralToPdf(data: RapportGeneralData, filename: string): void {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4' })
  const pageWidth = doc.internal.pageSize.getWidth()
  const margin = 32

  doc.setFontSize(14)
  doc.setFont('helvetica', 'bold')
  doc.text('Rapport général de trésorerie', margin, 40)
  doc.setFontSize(9)
  doc.setFont('helvetica', 'normal')
  doc.text(`État au ${data.reportDateLabel} · Période ${data.periodLabel} · Généré par ${data.generatedBy}`, margin, 56)

  let cursorY = 72
  const sheets = buildSheets(data)

  sheets.forEach((sheet, index) => {
    if (index > 0) doc.addPage()
    doc.setFontSize(11)
    doc.setFont('helvetica', 'bold')
    doc.text(sheet.title, margin, cursorY)

    autoTable(doc, {
      head: [sheet.headers],
      body: sheet.rows.length > 0 ? sheet.rows : [[{ content: 'Aucune donnée pour cette section.', colSpan: sheet.headers.length }]],
      startY: cursorY + 10,
      margin: { left: margin, right: margin },
      styles: { fontSize: 8, cellPadding: 4 },
      headStyles: { fillColor: [45, 41, 38], textColor: 255 },
      theme: 'grid',
      tableWidth: pageWidth - margin * 2,
    })

    const finalY = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY
    cursorY = (finalY ?? cursorY) + 24
  })

  const blob = doc.output('blob')
  downloadBlob(blob, filename)
}
