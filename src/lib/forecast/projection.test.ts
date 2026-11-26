import { describe, expect, it } from 'vitest'
import { createExponentialSmoothingModel, createWeightedByRecencyModel, isWeekendDate, type SeriesPoint } from './models'
import { runHorizonProjection, summarizeProjection } from './projection'

/** Same generator as horizon.test.ts, kept local so this file doesn't depend on test-only exports elsewhere. */
function buildDailySeries(startDate: string, days: number): SeriesPoint[] {
  const series: SeriesPoint[] = []
  const start = new Date(`${startDate}T00:00:00Z`)
  let lastBusinessValue = 100_000

  for (let i = 0; i < days; i++) {
    const d = new Date(start)
    d.setUTCDate(d.getUTCDate() + i)
    const date = d.toISOString().slice(0, 10)

    if (isWeekendDate(date)) {
      series.push({ date, value: lastBusinessValue })
      continue
    }

    const value = 100_000 + ((i * 37) % 23) * 1_000 - ((i * 13) % 17) * 500
    lastBusinessValue = value
    series.push({ date, value })
  }

  return series
}

describe('runHorizonProjection', () => {
  it('walks every calendar day up to endDate, even far past what the series covers', () => {
    const series = buildDailySeries('2026-03-02', 40) // series stops well short of the projection end
    const cutoffDate = '2026-03-16'
    const endDate = '2026-06-30' // ~3.5 months past the series' own last date
    const model = createExponentialSmoothingModel(0.3)

    const result = runHorizonProjection(series, cutoffDate, endDate, [model])

    expect(result.days[0].date).toBe('2026-03-17')
    expect(result.days[result.days.length - 1].date).toBe(endDate)
    // Every day gets a forecast, including ones far beyond the series' own coverage.
    for (const day of result.days) {
      expect(day.forecasts[model.id]).toBeTypeOf('number')
    }
  })

  it('reports actual: null once past the series’ own coverage, and the real value where it exists', () => {
    const series = buildDailySeries('2026-03-02', 40)
    const lastRealDate = series[series.length - 1].date
    const cutoffDate = '2026-03-16'
    const endDate = '2026-05-01' // well past lastRealDate
    const model = createWeightedByRecencyModel()

    const result = runHorizonProjection(series, cutoffDate, endDate, [model])

    const withinCoverage = result.days.filter((d) => d.date <= lastRealDate)
    const beyondCoverage = result.days.filter((d) => d.date > lastRealDate)
    expect(withinCoverage.length).toBeGreaterThan(0)
    expect(beyondCoverage.length).toBeGreaterThan(0)
    for (const d of withinCoverage) expect(d.actual).not.toBeNull()
    for (const d of beyondCoverage) expect(d.actual).toBeNull()
  })

  it('never lets a real value after the cutoff change any forecast (no data leakage)', () => {
    const series = buildDailySeries('2026-03-02', 60)
    const cutoffDate = '2026-03-23'
    const endDate = '2026-08-01' // past the series' own end, exercising both the leakage guard and the pure-walk path
    const models = [createWeightedByRecencyModel(), createExponentialSmoothingModel(0.3)]

    const normal = runHorizonProjection(series, cutoffDate, endDate, models)
    const tampered = series.map((p) => (p.date > cutoffDate ? { date: p.date, value: 999_999_999_999 } : p))
    const withAberrantFuture = runHorizonProjection(tampered, cutoffDate, endDate, models)

    expect(normal.days.length).toBe(withAberrantFuture.days.length)
    for (let i = 0; i < normal.days.length; i++) {
      for (const model of models) {
        const a = normal.days[i].forecasts[model.id]
        const b = withAberrantFuture.days[i].forecasts[model.id]
        // Model 1 can legitimately return null (missing from `forecasts`)
        // early in the horizon, before it has 28 days of real pre-cutoff
        // history for its oldest lag — same reason in both runs, so the
        // no-leakage invariant here is "both absent," not "both equal."
        if (a === undefined || b === undefined) {
          expect(b).toBe(a)
          continue
        }
        expect(b).toBeCloseTo(a, 6)
      }
    }
  })

  it('rejects an end date at or before the cutoff', () => {
    const series = buildDailySeries('2026-03-02', 30)
    const model = createExponentialSmoothingModel(0.3)
    expect(() => runHorizonProjection(series, '2026-03-16', '2026-03-16', [model])).toThrowError(/postérieure/i)
    expect(() => runHorizonProjection(series, '2026-03-16', '2026-03-10', [model])).toThrowError(/postérieure/i)
  })

  it('rejects a cutoff date before the series even starts', () => {
    const series = buildDailySeries('2026-03-02', 30)
    const model = createExponentialSmoothingModel(0.3)
    expect(() => runHorizonProjection(series, '2020-01-01', '2026-05-01', [model])).toThrowError(/aucun historique/i)
  })
})

describe('summarizeProjection', () => {
  // Exponential smoothing always returns a forecast given any history, so
  // this isolates summarizeProjection's OWN "only score known actuals"
  // filtering from model 1's separate (and legitimate) "not enough lag
  // history yet" null behavior, tested on its own in models.test.ts.
  it('only scores days where the real value is known, ignoring the unknown tail', () => {
    const series = buildDailySeries('2026-03-02', 40)
    const lastRealDate = series[series.length - 1].date
    const cutoffDate = '2026-03-16'
    const endDate = '2026-05-01'
    const model = createExponentialSmoothingModel(0.3)

    const result = runHorizonProjection(series, cutoffDate, endDate, [model])
    const [summary] = summarizeProjection(result, [model])

    const expectedScoredCount = result.days.filter((d) => d.date <= lastRealDate).length
    expect(summary.daysEvaluated).toBe(expectedScoredCount)
    expect(Number.isFinite(summary.mae)).toBe(true)
    expect(Number.isFinite(summary.wape)).toBe(true)
  })

  it('excludes zero-actual days from MAPE (numerator and denominator), not scoring them as 0%', () => {
    const series: SeriesPoint[] = buildDailySeries('2026-03-02', 20)
    const cutoffDate = '2026-03-09'
    const endDate = '2026-03-16'
    const model = createExponentialSmoothingModel(0.3)

    // Force every "actual" in the evaluation window to 0, so the OLD
    // (defective) behavior would score every day at exactly 0% MAPE
    // regardless of the (clearly nonzero) forecast — the corrected behavior
    // must exclude all of them instead, leaving mape as NaN (no scorable day).
    const zeroedFuture = series.map((p) => (p.date > cutoffDate ? { ...p, value: 0 } : p))
    const result = runHorizonProjection(zeroedFuture, cutoffDate, endDate, [model])
    const [summary] = summarizeProjection(result, [model])

    expect(summary.daysWithNonZeroActual).toBe(0)
    expect(summary.mape).toBeNaN()
    expect(summary.pctZeroActualDays).toBe(100)
    // WAPE must NOT be NaN here (Σ|actual| = 0 is the one case it can't be
    // computed, but the model's forecasts aren't all zero here — only the
    // actuals are — so the denominator is 0 while the numerator isn't 0,
    // which is a real "infinitely bad" forecast, not an undefined one).
    // A constant-zero actual series with a nonzero forecast is the textbook
    // "worse than doing nothing" case represented by WAPE > 100%... but
    // since Σ|actual| is literally 0 here, WAPE itself is undefined (0/0
    // is avoided, but a positive numerator over a 0 denominator has no
    // meaningful percentage) — assert it's NaN rather than a misleading number.
    expect(summary.wape).toBeNaN()
  })
})
