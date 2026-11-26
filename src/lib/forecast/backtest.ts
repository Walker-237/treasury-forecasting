import type { ForecastModel, SeriesPoint } from './models'

export interface WeeklyForecast {
  value: number | null
  error: number | null
  errorPct: number | null
  pass: boolean | null
}

export interface WeeklyResult {
  date: string
  actual: number
  forecasts: Record<string, WeeklyForecast>
}

export interface ModelSummary {
  modelId: string
  label: string
  weeksEvaluated: number
  mae: number
  rmse: number
  mape: number
  failRate: number
}

export interface BacktestResult {
  weeks: WeeklyResult[]
  summaries: ModelSummary[]
  failThresholdPct: number
}

export interface BacktestOptions {
  /** Number of most recent points to backtest (walk-forward), e.g. 52 Mondays. */
  weeks?: number
  /** Minimum history required before a model is allowed to produce a forecast. */
  minHistory?: number
  /** A week counts as a "fail" when the forecast error exceeds this % of the actual value. */
  failThresholdPct?: number
}

/**
 * Walk-forward backtest: for each of the last `weeks` points in `series`,
 * each model forecasts using only the points strictly before it (no
 * lookahead), then the forecast is compared to what actually happened.
 */
export function runWalkForwardBacktest(
  series: SeriesPoint[],
  models: ForecastModel[],
  options: BacktestOptions = {},
): BacktestResult {
  const { weeks = 52, minHistory = 8, failThresholdPct = 10 } = options

  if (series.length < minHistory + 1) {
    throw new Error(
      `Historique insuffisant : ${series.length} points disponibles, ${minHistory + 1} requis au minimum.`,
    )
  }

  const evalCount = Math.min(weeks, series.length - minHistory)
  const startIndex = series.length - evalCount

  const weeklyResults: WeeklyResult[] = []
  const signedErrors: Record<string, number[]> = {}
  const absErrors: Record<string, number[]> = {}
  const pctErrors: Record<string, number[]> = {}
  const fails: Record<string, number> = {}

  for (const model of models) {
    signedErrors[model.id] = []
    absErrors[model.id] = []
    pctErrors[model.id] = []
    fails[model.id] = 0
  }

  for (let i = startIndex; i < series.length; i++) {
    const history = series.slice(0, i)
    const actualPoint = series[i]
    const forecasts: Record<string, WeeklyForecast> = {}

    for (const model of models) {
      const predicted = model.forecast(history, actualPoint.date)
      if (predicted === null) {
        forecasts[model.id] = { value: null, error: null, errorPct: null, pass: null }
        continue
      }

      const error = predicted - actualPoint.value
      const errorPct = actualPoint.value !== 0 ? (Math.abs(error) / Math.abs(actualPoint.value)) * 100 : 0
      const pass = errorPct <= failThresholdPct

      signedErrors[model.id].push(error)
      absErrors[model.id].push(Math.abs(error))
      pctErrors[model.id].push(errorPct)
      if (!pass) fails[model.id] += 1

      forecasts[model.id] = { value: predicted, error, errorPct, pass }
    }

    weeklyResults.push({ date: actualPoint.date, actual: actualPoint.value, forecasts })
  }

  const summaries: ModelSummary[] = models.map((model) => {
    const n = absErrors[model.id].length
    const mae = n ? absErrors[model.id].reduce((s, v) => s + v, 0) / n : NaN
    const rmse = n ? Math.sqrt(signedErrors[model.id].reduce((s, v) => s + v * v, 0) / n) : NaN
    const mape = n ? pctErrors[model.id].reduce((s, v) => s + v, 0) / n : NaN
    const failRate = n ? (fails[model.id] / n) * 100 : NaN
    return { modelId: model.id, label: model.label, weeksEvaluated: n, mae, rmse, mape, failRate }
  })

  return { weeks: weeklyResults, summaries, failThresholdPct }
}
