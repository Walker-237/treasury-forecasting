/**
 * Dashboard trend chart data (Phase 1, illustrative).
 *
 * No SharePoint list currently tracks monthly snapshots of portfolio/loan
 * totals — `Tresorerie_Historique` (src/generated/models/Tresorerie_HistoriqueModel.ts)
 * logs edits to individual plan-de-trésorerie lines (LigneId/AncienneValeur/
 * NouvelleValeur), not aggregate KPI totals over time. Building a real trend
 * would mean introducing a new monthly-snapshot list and a job to populate
 * it, which is out of scope here.
 *
 * Until that exists, this ramps synthetically from the current real totals
 * (last point below is 1:1 the actual value shown in the KPI cards) so nothing
 * displayed is invented outright, but the earlier months are illustrative
 * shape, not a real history. The dashboard labels the chart accordingly —
 * don't remove that label if you touch this file.
 *
 * TODO (Phase 1 -> real history): once a monthly-snapshot list exists,
 * replace `buildIllustrativeTrend` with a real query, keeping the same
 * `TrendPoint[]` shape so DashboardPage doesn't need to change.
 */

export interface TrendPoint {
  mois: string
  portefeuille: number
  prets: number
}

const MONTH_LABELS = ['Mar', 'Avr', 'Mai', 'Jun', 'Jul', 'Aoû']
/** Fixed ramp ending at 1 (today) — deterministic, not random, so the chart doesn't jitter on every render. */
const RAMP = [0.78, 0.84, 0.89, 0.93, 0.97, 1]

export function buildIllustrativeTrend(currentPortefeuilleMd: number, currentPretsMd: number): TrendPoint[] {
  return MONTH_LABELS.map((mois, i) => ({
    mois,
    portefeuille: Number((currentPortefeuilleMd * RAMP[i]).toFixed(1)),
    prets: Number((currentPretsMd * RAMP[i]).toFixed(1)),
  }))
}
