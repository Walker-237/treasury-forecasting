import * as XLSX from 'xlsx'
import { downloadXlsxBuffer } from '../downloadBlob'
import type { BacktestResult } from './backtest'
import type { HorizonResult } from './horizon'
import type { SeriesPoint } from './models'

const RATE_FORMAT = '0.0000'
const PCT_FORMAT = '0.00'

interface ExportForecastMeta {
  pairLabel: string
  sourceLabel: string
  failThresholdPct: number
}

function round2(value: number): number {
  return Math.round(value * 100) / 100
}

export function exportForecastToXlsx(
  result: BacktestResult,
  rawSeries: SeriesPoint[],
  meta: ExportForecastMeta,
  filename: string,
): void {
  const workbook = XLSX.utils.book_new()

  // Sheet 1 — raw data
  const rawAoa: (string | number)[][] = [
    [`Données brutes — ${meta.pairLabel} (source : ${meta.sourceLabel})`],
    ['Date', 'Valeur'],
    ...rawSeries.map((p) => [p.date, p.value]),
  ]
  const rawSheet = XLSX.utils.aoa_to_sheet(rawAoa)
  rawSheet['!cols'] = [{ wch: 14 }, { wch: 14 }]
  for (let r = 2; r < rawAoa.length; r++) {
    const cell = rawSheet[XLSX.utils.encode_cell({ r, c: 1 })]
    if (cell) cell.z = RATE_FORMAT
  }
  XLSX.utils.book_append_sheet(workbook, rawSheet, 'Données brutes')

  // Sheet 2 — 52-week simulation
  const modelIds = result.summaries.map((s) => s.modelId)
  const header = ['Date (lundi)', 'Valeur réelle']
  for (const summary of result.summaries) {
    header.push(`${summary.label} — prévision`, 'Erreur (%)', 'Statut')
  }
  const simAoa: (string | number)[][] = [header]
  const rateRefs: string[] = []
  const pctRefs: string[] = []
  result.weeks.forEach((week, rowIndex) => {
    const row: (string | number)[] = [week.date, week.actual]
    rateRefs.push(XLSX.utils.encode_cell({ r: rowIndex + 1, c: 1 }))
    modelIds.forEach((modelId, modelIndex) => {
      const f = week.forecasts[modelId]
      const baseCol = 2 + modelIndex * 3
      row.push(f?.value ?? '', f?.errorPct ?? '', f?.pass === null || f?.pass === undefined ? 's.o.' : f.pass ? 'OK' : 'ÉCHEC')
      if (f?.value !== null && f?.value !== undefined) rateRefs.push(XLSX.utils.encode_cell({ r: rowIndex + 1, c: baseCol }))
      if (f?.errorPct !== null && f?.errorPct !== undefined) pctRefs.push(XLSX.utils.encode_cell({ r: rowIndex + 1, c: baseCol + 1 }))
    })
    simAoa.push(row)
  })
  const simSheet = XLSX.utils.aoa_to_sheet(simAoa)
  simSheet['!cols'] = [{ wch: 12 }, { wch: 12 }, ...modelIds.flatMap(() => [{ wch: 22 }, { wch: 10 }, { wch: 9 }])]
  for (const ref of rateRefs) {
    const cell = simSheet[ref]
    if (cell) cell.z = RATE_FORMAT
  }
  for (const ref of pctRefs) {
    const cell = simSheet[ref]
    if (cell) cell.z = PCT_FORMAT
  }
  XLSX.utils.book_append_sheet(workbook, simSheet, 'Simulation 52 lundis')

  // Sheet 3 — summary
  const summaryAoa: (string | number)[][] = [
    [`Seuil d'échec : erreur > ${meta.failThresholdPct}% de la valeur réelle`],
    [],
    ['Modèle', 'Semaines évaluées', 'MAE', 'RMSE', 'MAPE (%)', "Taux d'échec (%)"],
    ...result.summaries.map((s) => [s.label, s.weeksEvaluated, round2(s.mae), round2(s.rmse), round2(s.mape), round2(s.failRate)]),
  ]
  const summarySheet = XLSX.utils.aoa_to_sheet(summaryAoa)
  summarySheet['!cols'] = [{ wch: 44 }, { wch: 16 }, { wch: 12 }, { wch: 12 }, { wch: 12 }, { wch: 16 }]
  XLSX.utils.book_append_sheet(workbook, summarySheet, 'Synthèse')

  const buffer = XLSX.write(workbook, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer
  downloadXlsxBuffer(buffer, filename)
}

interface ExportHorizonMeta {
  rowLabel: string
  sourceLabel: string
}

/**
 * Export du mode « prévision sur horizon » : mêmes principes que
 * `exportForecastToXlsx` (feuille de données brutes, feuille de trajectoire
 * détaillée, feuille de synthèse) plus une feuille supplémentaire pour les
 * métriques par semaine d'horizon — l'apport principal de ce mode (voir
 * horizon.ts) : à partir de quand la prévision de chaque modèle décroche.
 */
export function exportHorizonForecastToXlsx(
  result: HorizonResult,
  historySeries: SeriesPoint[],
  meta: ExportHorizonMeta,
  filename: string,
): void {
  const workbook = XLSX.utils.book_new()

  // Sheet 1 — historique (ce que les modèles ont réellement vu)
  const historyAoa: (string | number)[][] = [
    [`Historique — ${meta.rowLabel} (source : ${meta.sourceLabel})`],
    [`Date d'arrêt : ${result.cutoffDate}`],
    ['Date', 'Valeur'],
    ...historySeries.map((p) => [p.date, p.value]),
  ]
  const historySheet = XLSX.utils.aoa_to_sheet(historyAoa)
  historySheet['!cols'] = [{ wch: 14 }, { wch: 18 }]
  XLSX.utils.book_append_sheet(workbook, historySheet, 'Historique')

  // Sheet 2 — trajectoire jour par jour sur la période d'évaluation
  const modelIds = result.summaries.map((s) => s.modelId)
  const trajHeader = ['Date', 'Week-end', 'Semaine horizon', 'Valeur réelle']
  for (const summary of result.summaries) {
    trajHeader.push(`${summary.label} — prévision`, 'Erreur (%)', 'Statut')
  }
  const trajAoa: (string | number)[][] = [trajHeader]
  result.days.forEach((day) => {
    const row: (string | number)[] = [day.date, day.isWeekend ? 'Oui' : 'Non', day.weekIndex, day.actual]
    modelIds.forEach((modelId) => {
      const f = day.forecasts[modelId]
      row.push(f?.value ?? '', f?.errorPct ?? '', f ? (f.pass ? 'OK' : 'ÉCHEC') : 's.o.')
    })
    trajAoa.push(row)
  })
  const trajSheet = XLSX.utils.aoa_to_sheet(trajAoa)
  trajSheet['!cols'] = [{ wch: 12 }, { wch: 9 }, { wch: 14 }, { wch: 14 }, ...modelIds.flatMap(() => [{ wch: 22 }, { wch: 10 }, { wch: 9 }])]
  XLSX.utils.book_append_sheet(workbook, trajSheet, 'Trajectoire')

  // Sheet 3 — synthèse globale
  const summaryAoa: (string | number)[][] = [
    [`Date d'arrêt : ${result.cutoffDate}`],
    [`Seuil d'échec : erreur > ${round2(result.failThresholdPct)}% de la valeur réelle`],
    [`Week-ends exclus des métriques : ${result.excludeWeekends ? 'Oui' : 'Non'}`],
    [`Jours évalués (après filtre) : ${result.daysEvaluatedTotal}`],
    [],
    ['Modèle', 'Jours évalués', 'MAE', 'RMSE', 'MAPE (%)', "Taux d'échec (%)"],
    ...result.summaries.map((s) => [s.label, s.daysEvaluated, round2(s.mae), round2(s.rmse), round2(s.mape), round2(s.failRate)]),
  ]
  const summarySheet = XLSX.utils.aoa_to_sheet(summaryAoa)
  summarySheet['!cols'] = [{ wch: 44 }, { wch: 16 }, { wch: 14 }, { wch: 14 }, { wch: 12 }, { wch: 16 }]
  XLSX.utils.book_append_sheet(workbook, summarySheet, 'Synthèse')

  // Sheet 4 — métriques par semaine d'horizon : l'apport principal de ce mode.
  const weeklyAoa: (string | number)[][] = [
    ['Modèle', 'Semaine', 'Jours évalués', 'MAE', 'RMSE', 'MAPE (%)', "Taux d'échec (%)"],
  ]
  for (const s of result.summaries) {
    for (const w of s.byWeek) {
      weeklyAoa.push([s.label, w.label, w.daysEvaluated, round2(w.mae), round2(w.rmse), round2(w.mape), round2(w.failRate)])
    }
    weeklyAoa.push([s.label, 'Global', s.daysEvaluated, round2(s.mae), round2(s.rmse), round2(s.mape), round2(s.failRate)])
  }
  const weeklySheet = XLSX.utils.aoa_to_sheet(weeklyAoa)
  weeklySheet['!cols'] = [{ wch: 44 }, { wch: 12 }, { wch: 14 }, { wch: 14 }, { wch: 14 }, { wch: 12 }, { wch: 16 }]
  XLSX.utils.book_append_sheet(workbook, weeklySheet, 'Métriques par semaine')

  const buffer = XLSX.write(workbook, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer
  downloadXlsxBuffer(buffer, filename)
}
