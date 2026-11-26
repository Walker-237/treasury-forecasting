import { describe, expect, it } from 'vitest'
import { createExponentialSmoothingModel, createWeightedByRecencyModel, isWeekendDate, type SeriesPoint } from './models'
import { meanAbsBusinessDayChangePct, runHorizonForecast } from './horizon'

/**
 * Builds a daily series over `days` calendar days starting `startDate`
 * (ISO), mimicking the real BEAC pattern: weekends carry forward Friday's
 * value unchanged, weekdays follow a deterministic (but non-trivial)
 * formula — a base level plus a day-index-dependent wobble, so the series
 * isn't a straight line and models actually have something to react to.
 */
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

    // Deterministic wobble so the series has real day-to-day movement.
    const value = 100_000 + ((i * 37) % 23) * 1_000 - ((i * 13) % 17) * 500
    lastBusinessValue = value
    series.push({ date, value })
  }

  return series
}

describe('runHorizonForecast', () => {
  it('never lets a future actual value change any forecast (no data leakage)', () => {
    const series = buildDailySeries('2026-03-02', 60)
    const cutoffDate = '2026-03-23' // leaves ~5 weeks of evaluation
    const models = [createWeightedByRecencyModel(), createExponentialSmoothingModel(0.3)]

    const normal = runHorizonForecast(series, cutoffDate, models, { failThresholdPct: 10, excludeWeekends: false })

    // Same dates, but every value strictly after the cutoff is an aberrant constant.
    const tampered = series.map((p) => (p.date > cutoffDate ? { date: p.date, value: 999_999_999_999 } : p))
    const withAberrantFuture = runHorizonForecast(tampered, cutoffDate, models, { failThresholdPct: 10, excludeWeekends: false })

    expect(normal.days.length).toBe(withAberrantFuture.days.length)
    for (let i = 0; i < normal.days.length; i++) {
      for (const model of models) {
        const a = normal.days[i].forecasts[model.id]?.value
        const b = withAberrantFuture.days[i].forecasts[model.id]?.value
        // Model 1 can legitimately produce no forecast at all this early
        // (not yet 28 days of real pre-cutoff history for its oldest lag) —
        // same reason in both runs, so "both absent" is the no-leak outcome.
        if (a === undefined || b === undefined) {
          expect(b).toBe(a)
          continue
        }
        expect(b).toBeCloseTo(a, 6)
      }
    }
  })

  it('produces an exactly constant trajectory for exponential smoothing over the whole horizon', () => {
    const series = buildDailySeries('2026-03-02', 50)
    const cutoffDate = '2026-03-23'
    const model = createExponentialSmoothingModel(0.3)

    const result = runHorizonForecast(series, cutoffDate, [model], { failThresholdPct: 10, excludeWeekends: false })
    const values = result.days.map((d) => d.forecasts[model.id]?.value)

    expect(values.length).toBeGreaterThan(1)
    const first = values[0]
    for (const v of values) {
      expect(v).toBeCloseTo(first as number, 9)
    }
  })

  it('excludes weekends from the scored day count when excludeWeekends is true, includes them when false', () => {
    const series = buildDailySeries('2026-03-02', 40) // cutoff leaves exactly 3 full weeks (21 days) to evaluate
    const cutoffDate = '2026-03-16'
    // Exponential smoothing here, not model 1: this test is about the
    // engine's weekend day-counting, not any particular model's own null
    // behavior (model 1 can legitimately return null this early — see
    // models.test.ts — which would make its own day count model-dependent).
    const model = createExponentialSmoothingModel(0.3)

    const withoutWeekends = runHorizonForecast(series, cutoffDate, [model], { failThresholdPct: 1000, excludeWeekends: true })
    const withWeekends = runHorizonForecast(series, cutoffDate, [model], { failThresholdPct: 1000, excludeWeekends: false })

    const totalEvaluationDays = withWeekends.days.length
    const weekendDayCount = withWeekends.days.filter((d) => d.isWeekend).length
    expect(weekendDayCount).toBeGreaterThan(0)

    expect(withWeekends.daysEvaluatedTotal).toBe(totalEvaluationDays)
    expect(withoutWeekends.daysEvaluatedTotal).toBe(totalEvaluationDays - weekendDayCount)
    expect(withoutWeekends.summaries[0].daysEvaluated).toBe(totalEvaluationDays - weekendDayCount)
    expect(withWeekends.summaries[0].daysEvaluated).toBe(totalEvaluationDays)
  })

  it('groups per-week metrics onto the right days (weekly counts sum to the overall count)', () => {
    const series = buildDailySeries('2026-03-02', 40)
    const cutoffDate = '2026-03-16'
    const model = createExponentialSmoothingModel(0.3)

    const result = runHorizonForecast(series, cutoffDate, [model], { failThresholdPct: 10, excludeWeekends: true })
    const summary = result.summaries[0]

    const summedFromWeeks = summary.byWeek.reduce((total, w) => total + w.daysEvaluated, 0)
    expect(summedFromWeeks).toBe(summary.daysEvaluated)

    // Spot-check: week 1 is exactly the first 7 calendar days of the evaluation period (weekends included in the
    // grouping itself — only the *metrics* filter them out, per excludeWeekends).
    const week1Dates = result.days.filter((d) => d.weekIndex === 1).map((d) => d.date)
    const firstSevenDates = result.days.slice(0, 7).map((d) => d.date)
    expect(week1Dates).toEqual(firstSevenDates)

    // And the week-1 metrics themselves only counted the non-weekend dates among those 7.
    const week1BusinessDates = firstSevenDates.filter((d) => !isWeekendDate(d))
    expect(summary.byWeek[0].daysEvaluated).toBe(week1BusinessDates.length)
  })

  it('rejects a cutoff date at or after the end of the series with a clear message', () => {
    const series = buildDailySeries('2026-03-02', 30)
    const lastDate = series[series.length - 1].date
    const model = createExponentialSmoothingModel(0.3)

    expect(() => runHorizonForecast(series, lastDate, [model])).toThrowError(/aucun jour à évaluer/i)

    const wayAfter = '2099-01-01'
    expect(() => runHorizonForecast(series, wayAfter, [model])).toThrowError(/aucun jour à évaluer/i)
  })

  it('rejects a cutoff date before the series even starts', () => {
    const series = buildDailySeries('2026-03-02', 30)
    const model = createExponentialSmoothingModel(0.3)
    expect(() => runHorizonForecast(series, '2020-01-01', [model])).toThrowError(/aucun historique/i)
  })
})

describe('meanAbsBusinessDayChangePct', () => {
  it('ignores weekend-to-weekend transitions (which are always ~0%) and only compares business day to business day', () => {
    const series = buildDailySeries('2026-03-02', 40)
    const pct = meanAbsBusinessDayChangePct(series)
    expect(pct).toBeGreaterThan(0)
    expect(Number.isFinite(pct)).toBe(true)

    // A series that's dead flat on business days too should read ~0%.
    const flat: SeriesPoint[] = series.map((p) => ({ date: p.date, value: 100_000 }))
    expect(meanAbsBusinessDayChangePct(flat)).toBeCloseTo(0, 6)
  })
})
