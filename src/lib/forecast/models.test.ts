import { describe, expect, it, vi } from 'vitest'
import {
  createHoltWintersModel,
  createExponentialSmoothingModel,
  createJoursOuvresModel,
  createWeightedByRecencyModel,
  isWeekendDate,
  type SeriesPoint,
} from './models'
import { runHorizonProjection } from './projection'

/** Reimplements quantième independently of models.ts, so the model-1 tests below cross-check the formula rather than just echoing its own internals. */
function quantiemeForTest(iso: string): number {
  const [y, m, d] = iso.split('-').map(Number)
  const start = Date.UTC(y, 0, 1)
  const cur = Date.UTC(y, m - 1, d)
  return Math.round((cur - start) / 86_400_000) + 1
}

/** Deterministic daily series with a genuine upward trend plus weekly seasonality: weekends carry Friday's value, business days follow a rising base with a repeating day-of-week wobble. Mirrors buildDailySeries in horizon.test.ts / projection.test.ts, with a trend term added. */
function buildTrendingSeries(startDate: string, days: number): SeriesPoint[] {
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

    const trend = i * 500 // steady upward drift
    const dayOfWeekWobble = [0, 1_200, -800, 600, -400, 300][new Date(`${date}T00:00:00Z`).getUTCDay()] ?? 0
    const value = 100_000 + trend + dayOfWeekWobble
    lastBusinessValue = value
    series.push({ date, value })
  }

  return series
}

describe('createHoltWintersModel', () => {
  it('returns null when there is less than two full seasons of history', () => {
    const model = createHoltWintersModel()
    const series = buildTrendingSeries('2026-03-02', 10) // < 14 days = 2 seasons of 7
    expect(model.forecast(series)).toBeNull()
  })

  it('forecasts a value in the general direction of the trend, not the flat last-level guess a trend-less model gives', () => {
    const series = buildTrendingSeries('2026-03-02', 60)
    const cutoffIndex = 45
    const history = series.slice(0, cutoffIndex)
    const nextActual = series[cutoffIndex].value

    const holtWinters = createHoltWintersModel()
    const flatModel = createExponentialSmoothingModel(0.3)

    const hwForecast = holtWinters.forecast(history, series[cutoffIndex].date) as number
    const flatForecast = flatModel.forecast(history) as number

    // The trend is steadily rising, so Holt-Winters' forecast should sit
    // meaningfully above the trend-less model's — and closer to what
    // actually happened next.
    expect(hwForecast).toBeGreaterThan(flatForecast)
    expect(Math.abs(hwForecast - nextActual)).toBeLessThan(Math.abs(flatForecast - nextActual))
  })

  it('keeps trending across a multi-week blind projection instead of flattening out (the failure mode documented for the other trend-less models)', () => {
    const series = buildTrendingSeries('2026-03-02', 60)
    const cutoffDate = '2026-04-06'
    const endDate = '2026-04-27' // 3 weeks past cutoff
    const model = createHoltWintersModel()

    const result = runHorizonProjection(series, cutoffDate, endDate, [model])
    const values = result.days.map((d) => d.forecasts[model.id])

    expect(values.every((v) => v !== undefined)).toBe(true)
    // A flat-line model would have identical (or near-identical) values
    // start to end. Holt-Winters, given a real upward trend, should not.
    const first = values[0] as number
    const last = values[values.length - 1] as number
    expect(last).toBeGreaterThan(first + 1000)
  })

  it('never lets a real value after the cutoff change any forecast (no data leakage)', () => {
    const series = buildTrendingSeries('2026-03-02', 60)
    const cutoffDate = '2026-03-30'
    const endDate = '2026-04-20'
    const model = createHoltWintersModel()

    const normal = runHorizonProjection(series, cutoffDate, endDate, [model])
    const tampered = series.map((p) => (p.date > cutoffDate ? { date: p.date, value: 999_999_999_999 } : p))
    const withAberrantFuture = runHorizonProjection(tampered, cutoffDate, endDate, [model])

    for (let i = 0; i < normal.days.length; i++) {
      const a = normal.days[i].forecasts[model.id]
      const b = withAberrantFuture.days[i].forecasts[model.id]
      expect(b).toBeCloseTo(a as number, 6)
    }
  })
})

describe('createWeightedByRecencyModel (model 1 — corrected spec)', () => {
  it('computes Ŷ(t) = Σ q(t-7k)·Y(t-7k) / Σ q(t-7k) over exactly the 4 same-weekday lags, by date not by array position', () => {
    const model = createWeightedByRecencyModel()

    // A sparse, deliberately out-of-order, gap-filled history — the point
    // is that "history[history.length - 8]" or any position-based indexing
    // would grab the wrong thing here. Only 5 dates matter for the target
    // below (2026-03-30, a Monday): t-7=03-23, t-14=03-16, t-21=03-09,
    // t-28=03-02, all Mondays. A handful of unrelated dates are mixed in to
    // prove they're ignored.
    const history: SeriesPoint[] = [
      { date: '2026-03-02', value: 100_000 }, // t-28
      { date: '2026-03-05', value: 999_999 }, // unrelated Thursday — must be ignored
      { date: '2026-03-09', value: 102_000 }, // t-21
      { date: '2026-03-16', value: 104_000 }, // t-14
      { date: '2026-03-20', value: 888_888 }, // unrelated Friday — must be ignored
      { date: '2026-03-23', value: 106_000 }, // t-7
    ]
    const target = '2026-03-30'

    const lagDates = ['2026-03-23', '2026-03-16', '2026-03-09', '2026-03-02']
    const lagValues = [106_000, 104_000, 102_000, 100_000]
    const weights = lagDates.map(quantiemeForTest)
    const expected =
      lagValues.reduce((sum, v, i) => sum + v * weights[i], 0) / weights.reduce((sum, w) => sum + w, 0)

    expect(model.forecast(history, target)).toBeCloseTo(expected, 6)
  })

  it('returns null if even one of the 4 same-weekday lag dates is missing from history (never guesses)', () => {
    const model = createWeightedByRecencyModel()
    // Same as above but the t-21 date (2026-03-09) is missing.
    const history: SeriesPoint[] = [
      { date: '2026-03-02', value: 100_000 },
      { date: '2026-03-16', value: 104_000 },
      { date: '2026-03-23', value: 106_000 },
    ]
    expect(model.forecast(history, '2026-03-30')).toBeNull()
  })

  it('a gap in history shifts nothing silently — removing an UNRELATED date never changes the forecast, removing a LAG date always nulls it', () => {
    const full: SeriesPoint[] = [
      { date: '2026-03-02', value: 100_000 },
      { date: '2026-03-05', value: 999_999 },
      { date: '2026-03-09', value: 102_000 },
      { date: '2026-03-16', value: 104_000 },
      { date: '2026-03-23', value: 106_000 },
    ]
    const model = createWeightedByRecencyModel()
    const target = '2026-03-30'
    const baseline = model.forecast(full, target)

    const withoutUnrelatedDate = full.filter((p) => p.date !== '2026-03-05')
    expect(model.forecast(withoutUnrelatedDate, target)).toBeCloseTo(baseline as number, 9)

    const withoutALagDate = full.filter((p) => p.date !== '2026-03-09')
    expect(model.forecast(withoutALagDate, target)).toBeNull()
  })

  it('CONTROL 3 — outputs exactly 0 on a weekend target when the 4 previous same-weekday sources are all 0 (exploitation flow rows have no weekend activity)', () => {
    const model = createWeightedByRecencyModel()
    // 2026-03-07 is a Saturday. Its 4 same-Saturday lags: 02-28, 02-21, 02-14, 02-07.
    const history: SeriesPoint[] = [
      { date: '2026-02-07', value: 0 },
      { date: '2026-02-14', value: 0 },
      { date: '2026-02-21', value: 0 },
      { date: '2026-02-28', value: 0 },
    ]
    expect(model.forecast(history, '2026-03-07')).toBe(0)
  })

  it('warns when a lag window straddles a calendar-year boundary, and only then', () => {
    const model = createWeightedByRecencyModel()
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})

    // Target 2026-01-26: lags land 2026-01-19, 2026-01-12, 2026-01-05, and
    // 2025-12-29 — the last one crosses into the previous year.
    const crossingHistory: SeriesPoint[] = [
      { date: '2025-12-29', value: 100_000 },
      { date: '2026-01-05', value: 101_000 },
      { date: '2026-01-12', value: 102_000 },
      { date: '2026-01-19', value: 103_000 },
    ]
    model.forecast(crossingHistory, '2026-01-26')
    expect(warnSpy).toHaveBeenCalledTimes(1)
    expect(warnSpy.mock.calls[0][0]).toMatch(/année|quantième/i)

    warnSpy.mockClear()

    // Same shape, one calendar month later — no year boundary involved.
    const nonCrossingHistory: SeriesPoint[] = [
      { date: '2026-01-26', value: 100_000 },
      { date: '2026-02-02', value: 101_000 },
      { date: '2026-02-09', value: 102_000 },
      { date: '2026-02-16', value: 103_000 },
    ]
    model.forecast(nonCrossingHistory, '2026-02-23')
    expect(warnSpy).not.toHaveBeenCalled()

    warnSpy.mockRestore()
  })
})

describe('createJoursOuvresModel (alias of model 1)', () => {
  it('produces numerically identical forecasts to createWeightedByRecencyModel for the same input, on both weekdays and weekends', () => {
    const alias = createJoursOuvresModel()
    const base = createWeightedByRecencyModel()

    const weekdayHistory: SeriesPoint[] = [
      { date: '2026-03-02', value: 100_000 },
      { date: '2026-03-09', value: 102_000 },
      { date: '2026-03-16', value: 104_000 },
      { date: '2026-03-23', value: 106_000 },
    ]
    expect(alias.forecast(weekdayHistory, '2026-03-30')).toBeCloseTo(base.forecast(weekdayHistory, '2026-03-30') as number, 9)

    // CONTROL 3 for the alias too — must also read exactly 0 on a weekend
    // target with all-zero same-weekday sources, per the "one implementation" instruction.
    const weekendHistory: SeriesPoint[] = [
      { date: '2026-02-07', value: 0 },
      { date: '2026-02-14', value: 0 },
      { date: '2026-02-21', value: 0 },
      { date: '2026-02-28', value: 0 },
    ]
    expect(alias.forecast(weekendHistory, '2026-03-07')).toBe(0)
  })

  it('has a distinct model id from model 1 (needed so both can coexist as dictionary keys in a multi-model comparison)', () => {
    const alias = createJoursOuvresModel()
    const base = createWeightedByRecencyModel()
    expect(alias.id).not.toBe(base.id)
  })
})
