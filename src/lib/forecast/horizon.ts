/**
 * Prévision sur horizon — distincte du backtest walk-forward (backtest.ts).
 *
 * Le backtest walk-forward recale chaque modèle tous les jours : chaque
 * prévision n'est jamais qu'à un jour d'avance, redonnée la vraie valeur
 * aussitôt après. Ce module répond à une question différente : à partir
 * d'une date d'arrêt, chaque modèle ne voit l'historique réel qu'une seule
 * fois, puis produit une trajectoire complète pour toute la période
 * d'évaluation, sans jamais recevoir la moindre valeur réelle postérieure à
 * la date d'arrêt — y compris ses propres prévisions passées, qu'il doit
 * réutiliser comme s'il s'agissait de faits.
 *
 * Le point critique : `evaluation` (les jours après la date d'arrêt) n'est
 * lu ci-dessous que pour comparer une prévision au réel — jamais pour
 * construire l'historique qu'un modèle reçoit. Chaque `workingHistory` est
 * initialisé comme une copie de `history` (strictement antérieur ou égal à
 * la date d'arrêt) et n'est ensuite jamais nourri que des propres
 * prévisions du modèle. Une fuite de données se manifesterait par un
 * changement de prévision si les valeurs réelles futures changeaient — voir
 * le test « aucune fuite de données » dans horizon.test.ts.
 */
import type { ForecastModel, SeriesPoint } from './models'
import { isWeekendDate } from './models'

export interface HorizonPointForecast {
  value: number
  error: number
  errorPct: number
  pass: boolean
}

export interface HorizonDayResult {
  date: string
  actual: number
  isWeekend: boolean
  /** 1-based, jours groupés par tranches de 7 jours calendaires depuis le début de la période d'évaluation — pas nécessairement lundi-dimanche. */
  weekIndex: number
  forecasts: Record<string, HorizonPointForecast>
}

export interface HorizonWeekMetrics {
  weekIndex: number
  label: string
  daysEvaluated: number
  mae: number
  rmse: number
  mape: number
  failRate: number
}

export interface HorizonModelSummary {
  modelId: string
  label: string
  daysEvaluated: number
  mae: number
  rmse: number
  mape: number
  failRate: number
  byWeek: HorizonWeekMetrics[]
}

export interface HorizonResult {
  cutoffDate: string
  /** Un point par jour calendaire de la période d'évaluation, week-ends inclus — nécessaire pour le graphique et pour que chaque modèle ait une trajectoire continue à réinjecter dans son propre historique. */
  days: HorizonDayResult[]
  summaries: HorizonModelSummary[]
  failThresholdPct: number
  excludeWeekends: boolean
  /** Nombre de jours effectivement comptés dans les métriques (après filtre week-ends, identique pour tous les modèles). */
  daysEvaluatedTotal: number
}

export interface HorizonOptions {
  failThresholdPct?: number
  /** Exclut samedi/dimanche des métriques (jamais de la trajectoire elle-même) — activé par défaut : le solde ne bouge pas le week-end, l'inclure gonfle artificiellement les scores de jours triviaux à prévoir. */
  excludeWeekends?: boolean
}

/**
 * Découpe `series` à `cutoffDate` (ISO, incluse dans l'historique), fait
 * consommer l'historique une seule fois à chaque modèle, puis fait produire
 * une trajectoire jour par jour sur toute la période qui suit — chaque jour
 * prévu à partir de l'historique réel et des seules prévisions antérieures
 * du modèle, jamais d'une valeur réelle postérieure à `cutoffDate`.
 */
export function runHorizonForecast(
  series: SeriesPoint[],
  cutoffDate: string,
  models: ForecastModel[],
  options: HorizonOptions = {},
): HorizonResult {
  const { failThresholdPct = 10, excludeWeekends = true } = options

  const sorted = [...series].sort((a, b) => a.date.localeCompare(b.date))
  const history = sorted.filter((p) => p.date <= cutoffDate)
  const evaluation = sorted.filter((p) => p.date > cutoffDate)

  if (sorted.length === 0) {
    throw new Error('Série vide.')
  }
  if (history.length === 0) {
    throw new Error(`Aucun historique avant la date d'arrêt (${cutoffDate}) — la série commence le ${sorted[0].date}.`)
  }
  if (evaluation.length === 0) {
    throw new Error(
      `La date d'arrêt (${cutoffDate}) ne laisse aucun jour à évaluer : la série s'arrête le ${sorted[sorted.length - 1].date}. Choisis une date d'arrêt antérieure.`,
    )
  }

  const days: HorizonDayResult[] = evaluation.map((point, index) => ({
    date: point.date,
    actual: point.value,
    isWeekend: isWeekendDate(point.date),
    weekIndex: Math.floor(index / 7) + 1,
    forecasts: {},
  }))

  for (const model of models) {
    // Copie indépendante par modèle, seedée UNIQUEMENT depuis `history` — ni
    // `evaluation`, ni `series` complète, ne sont jamais passées ici.
    const workingHistory: SeriesPoint[] = [...history]

    for (const day of days) {
      const predicted = model.forecast(workingHistory, day.date)
      if (predicted === null) continue

      const error = predicted - day.actual
      const errorPct = day.actual !== 0 ? (Math.abs(error) / Math.abs(day.actual)) * 100 : 0
      const pass = errorPct <= failThresholdPct
      day.forecasts[model.id] = { value: predicted, error, errorPct, pass }

      // Réinjecte la PROPRE prévision du modèle, jamais `day.actual`.
      workingHistory.push({ date: day.date, value: predicted })
    }
  }

  function metricsFor(forecasts: HorizonPointForecast[]) {
    const n = forecasts.length
    const abs = forecasts.map((f) => Math.abs(f.error))
    const signed = forecasts.map((f) => f.error)
    const pct = forecasts.map((f) => f.errorPct)
    const fails = forecasts.filter((f) => !f.pass).length
    return {
      daysEvaluated: n,
      mae: n ? abs.reduce((a, b) => a + b, 0) / n : NaN,
      rmse: n ? Math.sqrt(signed.reduce((a, b) => a + b * b, 0) / n) : NaN,
      mape: n ? pct.reduce((a, b) => a + b, 0) / n : NaN,
      failRate: n ? (fails / n) * 100 : NaN,
    }
  }

  const scorableDays = days.filter((d) => !excludeWeekends || !d.isWeekend)
  const weekIndices = [...new Set(days.map((d) => d.weekIndex))].sort((a, b) => a - b)

  const summaries: HorizonModelSummary[] = models.map((model) => {
    const modelDays = scorableDays.filter((d) => d.forecasts[model.id])
    const overall = metricsFor(modelDays.map((d) => d.forecasts[model.id]))

    const byWeek: HorizonWeekMetrics[] = weekIndices.map((weekIndex) => {
      const weekDays = modelDays.filter((d) => d.weekIndex === weekIndex)
      const m = metricsFor(weekDays.map((d) => d.forecasts[model.id]))
      return { weekIndex, label: `Semaine ${weekIndex}`, ...m }
    })

    return { modelId: model.id, label: model.label, ...overall, byWeek }
  })

  return {
    cutoffDate,
    days,
    summaries,
    failThresholdPct,
    excludeWeekends,
    daysEvaluatedTotal: scorableDays.length,
  }
}

/**
 * Seuil d'échec dérivé des données : variation absolue moyenne d'un jour
 * ouvré au suivant (week-ends ignorés — un vendredi->lundi compte comme un
 * pas, pas trois), calculée sur `series` (à restreindre à la période
 * d'historique par l'appelant). De l'ordre de 45-50 % sur le solde de
 * clôture BEAC — très supérieur au 10 % en dur ailleurs dans ce module, qui
 * classe en « échec » la volatilité normale de cette série plutôt que la
 * qualité des modèles.
 */
export function meanAbsBusinessDayChangePct(series: SeriesPoint[]): number {
  const businessDays = [...series].filter((p) => !isWeekendDate(p.date)).sort((a, b) => a.date.localeCompare(b.date))
  const changes: number[] = []
  for (let i = 1; i < businessDays.length; i++) {
    const prev = businessDays[i - 1].value
    const curr = businessDays[i].value
    if (prev !== 0) changes.push((Math.abs(curr - prev) / Math.abs(prev)) * 100)
  }
  return changes.length ? changes.reduce((a, b) => a + b, 0) / changes.length : NaN
}
