/**
 * Long-horizon projection — a variant of runHorizonForecast (horizon.ts) for
 * when the target end date runs past what the source file actually covers.
 *
 * horizon.ts only ever forecasts days that already exist in the input
 * series (its `evaluation` array comes straight from `series`), which is
 * exactly right for backtesting against known data but can't produce a
 * trajectory all the way to a fixed horizon (e.g. 31/12) from a file whose
 * real data stops partway through (e.g. 25/07). This module decouples "days
 * to forecast" from "days present in the file": it walks every calendar day
 * from `cutoffDate` (exclusive) to `endDate` (inclusive) regardless of
 * coverage, and reports `actual: null` for any day the source series
 * doesn't have — so a caller can render "no real value to compare" instead
 * of guessing.
 *
 * Same no-leakage contract as horizon.ts: each model only ever sees history
 * at or before `cutoffDate` plus its own prior forecasts in this walk, never
 * a real value dated after `cutoffDate` — see horizon.ts's header comment
 * for why that matters and how it's verified.
 */
import type { ForecastModel, SeriesPoint } from './models'

export interface ProjectedDay {
  date: string
  /** Real value from the source series for this date, or null if the file has no data for it (e.g. beyond its own coverage). */
  actual: number | null
  /** Predicted value per model id — absent if that model couldn't forecast yet (e.g. no history at all). */
  forecasts: Record<string, number>
}

export interface HorizonProjectionResult {
  cutoffDate: string
  endDate: string
  days: ProjectedDay[]
}

export interface ProjectionModelSummary {
  modelId: string
  daysEvaluated: number
  /** Mean absolute error, in the series' own units. */
  mae: number
  /**
   * Mean Absolute Percentage Error, computed ONLY over days where the actual
   * is non-zero — a zero-actual day is excluded from both the numerator and
   * the denominator, not scored as 0% (see CORRECTION 2: scoring it as 0%
   * silently understated every MAPE figure this app has reported so far,
   * whenever the model predicted something nonzero on a day the real value
   * happened to be exactly 0).
   */
  mape: number
  /** How many of `daysEvaluated` had a non-zero actual and therefore fed `mape`. */
  daysWithNonZeroActual: number
  /**
   * Weighted Absolute Percentage Error — Σ|Ŷ-Y| / Σ|Y| × 100 — the headline
   * metric. Unlike MAPE it naturally handles zero/near-zero actuals (no
   * per-day division by a small or zero denominator), so every evaluated day
   * contributes. A constant-zero forecast scores exactly 100% by
   * construction (Σ|0-Y| / Σ|Y| = Σ|Y| / Σ|Y|) — that's the "worse than
   * doing nothing" benchmark to compare every model against.
   */
  wape: number
  /** % of `daysEvaluated` where the actual was exactly 0. */
  pctZeroActualDays: number
  failRate: number
}

function nextIsoDay(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number)
  const date = new Date(Date.UTC(y, m - 1, d))
  date.setUTCDate(date.getUTCDate() + 1)
  return date.toISOString().slice(0, 10)
}

/**
 * Projects `models` from `cutoffDate` (inclusive, as history) through
 * `endDate` (inclusive), one calendar day at a time. Each model's own prior
 * forecast is fed back in as it goes — never `series`' real future values,
 * which this function only consults to fill `actual` for comparison.
 */
export function runHorizonProjection(
  series: SeriesPoint[],
  cutoffDate: string,
  endDate: string,
  models: ForecastModel[],
): HorizonProjectionResult {
  const sorted = [...series].sort((a, b) => a.date.localeCompare(b.date))
  const history = sorted.filter((p) => p.date <= cutoffDate)

  if (sorted.length === 0) {
    throw new Error('Série vide.')
  }
  if (history.length === 0) {
    throw new Error(`Aucun historique avant la date d'arrêt (${cutoffDate}) — la série commence le ${sorted[0].date}.`)
  }
  if (endDate <= cutoffDate) {
    throw new Error(`La date de fin (${endDate}) doit être postérieure à la date d'arrêt (${cutoffDate}).`)
  }

  const actualByDate = new Map(sorted.map((p) => [p.date, p.value] as const))

  const dates: string[] = []
  for (let cursor = nextIsoDay(cutoffDate); cursor <= endDate; cursor = nextIsoDay(cursor)) {
    dates.push(cursor)
  }

  const days: ProjectedDay[] = dates.map((date) => ({
    date,
    actual: actualByDate.has(date) ? actualByDate.get(date)! : null,
    forecasts: {},
  }))

  for (const model of models) {
    // Independent copy per model, seeded ONLY from `history` — never fed a
    // real value dated after `cutoffDate`, only its own prior forecasts.
    const workingHistory: SeriesPoint[] = [...history]
    for (const day of days) {
      const predicted = model.forecast(workingHistory, day.date)
      if (predicted === null) continue
      day.forecasts[model.id] = predicted
      workingHistory.push({ date: day.date, value: predicted })
    }
  }

  return { cutoffDate, endDate, days }
}

/**
 * Accuracy per model, restricted to days where `actual` is known (i.e.
 * within the source file's real coverage past the cutoff) — the only days
 * where "how close was the model" is actually answerable.
 *
 * `dayFilter` narrows which days count at all (e.g. excluding weekends for a
 * "WAPE hors week-ends" figure) — applied before everything else below.
 */
export function summarizeProjection(
  result: HorizonProjectionResult,
  models: ForecastModel[],
  failThresholdPct = 10,
  dayFilter: (day: ProjectedDay) => boolean = () => true,
): ProjectionModelSummary[] {
  return models.map((model) => {
    const scored = result.days.filter((d) => dayFilter(d) && d.actual !== null && d.forecasts[model.id] !== undefined)
    const n = scored.length
    if (n === 0) {
      return {
        modelId: model.id,
        daysEvaluated: 0,
        mae: NaN,
        mape: NaN,
        daysWithNonZeroActual: 0,
        wape: NaN,
        pctZeroActualDays: NaN,
        failRate: NaN,
      }
    }

    let maeSum = 0
    let mapeSum = 0
    let mapeDayCount = 0
    let zeroActualDays = 0
    let absErrorSum = 0
    let absActualSum = 0
    let fails = 0
    for (const day of scored) {
      const actual = day.actual as number
      const predicted = day.forecasts[model.id]
      const absError = Math.abs(predicted - actual)
      maeSum += absError
      absErrorSum += absError
      absActualSum += Math.abs(actual)

      if (actual === 0) {
        zeroActualDays++
        // CORRECTION 2: a zero-actual day is excluded from MAPE entirely —
        // NOT scored as 0% error regardless of what was predicted. Scoring
        // it as 0% (the previous behavior) silently understated every MAPE
        // figure this app reported, since 28-64% of days are zero on these
        // rows. `failRate` (>failThresholdPct) also only ever applies to
        // days MAPE itself scores, for the same reason.
        continue
      }
      const pct = (absError / Math.abs(actual)) * 100
      mapeSum += pct
      mapeDayCount++
      if (pct > failThresholdPct) fails++
    }

    // WAPE = Σ|Ŷ-Y| / Σ|Y| × 100 — the headline metric (see field doc on
    // ProjectionModelSummary). Every evaluated day contributes, zero-actual
    // days included, since it's a ratio of sums rather than a mean of
    // per-day ratios.
    const wape = absActualSum > 0 ? (absErrorSum / absActualSum) * 100 : NaN

    return {
      modelId: model.id,
      daysEvaluated: n,
      mae: maeSum / n,
      mape: mapeDayCount > 0 ? mapeSum / mapeDayCount : NaN,
      daysWithNonZeroActual: mapeDayCount,
      wape,
      pctZeroActualDays: (zeroActualDays / n) * 100,
      failRate: mapeDayCount > 0 ? (fails / mapeDayCount) * 100 : NaN,
    }
  })
}
