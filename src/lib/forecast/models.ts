export interface SeriesPoint {
  date: string
  value: number
}

export interface ForecastModel {
  id: string
  label: string
  /**
   * Forecasts the next point from history strictly before it. Null if there
   * isn't enough history yet. `targetDate` (ISO) is the date being forecast —
   * optional because most models don't need it, but the same-weekday models
   * (see `createWeightedByRecencyModel`) and Holt-Winters need it to know
   * exactly which day they're forecasting.
   */
  forecast(history: SeriesPoint[], targetDate?: string): number | null
}

function isoDaysBefore(iso: string, days: number): string {
  const [y, m, d] = iso.split('-').map(Number)
  const date = new Date(Date.UTC(y, m - 1, d))
  date.setUTCDate(date.getUTCDate() - days)
  return date.toISOString().slice(0, 10)
}

/** Quantième — the ordinal position of `iso` within its own calendar year (1 Jan = 1). */
function quantieme(iso: string): number {
  const [y, m, d] = iso.split('-').map(Number)
  const start = Date.UTC(y, 0, 1)
  const cur = Date.UTC(y, m - 1, d)
  return Math.round((cur - start) / 86_400_000) + 1
}

const SAME_WEEKDAY_LAGS_DAYS = [7, 14, 21, 28]

/**
 * Modèle 1 — moyenne pondérée par récence, spécification corrigée (voir
 * rapport d'investigation Phase 1) :
 *
 *   Ŷ(t) = Σ q(t-7k)·Y(t-7k) / Σ q(t-7k),   k = 1..4
 *
 * QUATRE décalages du MÊME JOUR DE SEMAINE (t-7, t-14, t-21, t-28) — pas une
 * fenêtre de 8 positions calendaires consécutives (c'était l'ancienne
 * implémentation, mathématiquement différente et incorrecte au regard de la
 * spécification voulue). q(d) est le quantième de la date source d — son
 * rang dans l'année (1-366) — donc l'observation la plus tardive dans
 * l'année pèse le plus, dans l'esprit « récence » recherché.
 *
 * Les sources sont recherchées PAR DATE (Map indexée sur `history`), jamais
 * par position dans le tableau : un trou dans l'historique ne doit jamais
 * décaler silencieusement le lag d'un jour. Si l'une des 4 dates sources est
 * absente de l'historique, retourne null plutôt que de deviner.
 *
 * Défaut connu du quantième, reproduit TEL QUEL — pas corrigé, un
 * avertissement est émis à la place : q repart à 1 le 1er janvier, donc une
 * fenêtre à cheval sur le 31/12 fait exploser le poids de l'observation la
 * plus ancienne de l'année précédente (jusqu'à ~91% sur un cas réel — voir
 * le warning ci-dessous). Sans incidence sur la période 30/06→31/12/2026 de
 * cette application (pas de changement d'année), mais deviendrait faux pour
 * toute prévision qui franchit le 1er janvier.
 */
export function createWeightedByRecencyModel(): ForecastModel {
  return {
    id: 'weighted-recency',
    label: 'Moyenne pondérée par quantième (4 décalages hebdomadaires)',
    forecast(history, targetDate) {
      if (history.length === 0 && !targetDate) return null
      const target = targetDate ?? nextDay(history[history.length - 1].date)

      const byDate = new Map(history.map((p) => [p.date, p.value]))
      const lagDates = SAME_WEEKDAY_LAGS_DAYS.map((days) => isoDaysBefore(target, days))
      const sources = lagDates.map((d) => byDate.get(d))
      if (sources.some((v) => v === undefined)) return null

      const yearsInvolved = new Set([target.slice(0, 4), ...lagDates.map((d) => d.slice(0, 4))])
      if (yearsInvolved.size > 1) {
        console.warn(
          `[weighted-recency] Fenêtre à cheval sur un changement d'année pour la cible ${target} (sources : ${lagDates.join(', ')}). ` +
            `Le quantième repart à 1 au 1er janvier — le poids de l'observation la plus ancienne est artificiellement gonflé.`,
        )
      }

      let weightedSum = 0
      let weightTotal = 0
      lagDates.forEach((sourceDate, i) => {
        const weight = quantieme(sourceDate)
        weightedSum += (sources[i] as number) * weight
        weightTotal += weight
      })
      return weightedSum / weightTotal
    },
  }
}

/**
 * Modèle 2 — lissage exponentiel simple : le niveau lissé après le dernier
 * point observé sert de prévision pour le point suivant.
 */
export function createExponentialSmoothingModel(alpha = 0.3): ForecastModel {
  return {
    id: 'exponential-smoothing',
    label: `Lissage exponentiel (α=${alpha})`,
    forecast(history) {
      if (history.length === 0) return null
      let level = history[0].value
      for (let i = 1; i < history.length; i++) {
        level = alpha * history[i].value + (1 - alpha) * level
      }
      return level
    },
  }
}

export function dayOfWeek(iso: string): number {
  return new Date(`${iso}T00:00:00Z`).getUTCDay()
}

/** Exported for reuse by horizon.ts, which needs the same weekend rule to exclude weekends from scoring. */
export function isWeekendDate(iso: string): boolean {
  const d = dayOfWeek(iso)
  return d === 0 || d === 6
}

function nextDay(iso: string): string {
  const d = new Date(`${iso}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + 1)
  return d.toISOString().slice(0, 10)
}

function daysBetweenIso(a: string, b: string): number {
  const da = new Date(`${a}T00:00:00Z`).getTime()
  const db = new Date(`${b}T00:00:00Z`).getTime()
  return Math.round((db - da) / 86_400_000)
}

/**
 * "Jours ouvrés" — désormais un ALIAS D'AFFICHAGE du modèle 1, pas une
 * implémentation distincte (voir CORRECTION 1 de l'investigation Phase 1).
 *
 * L'ancien modèle 3 avait un court-circuit spécial pour le week-end (répéter
 * la valeur du dernier jour ouvré) — correct pour un NIVEAU comme le solde
 * de clôture (qui ne bouge pas le week-end), mais faux pour les rubriques de
 * FLUX d'exploitation modélisées ici : leur valeur réelle un samedi/dimanche
 * est 0 (aucun mouvement bancaire), pas la valeur du vendredi. Le modèle 1
 * corrigé (4 décalages du même jour de semaine) produit déjà exactement ce
 * 0 sur une cible week-end : ses 4 sources sont les 4 samedis/dimanches
 * précédents, eux-mêmes à 0. L'ancien modèle 3 aurait donc réintroduit une
 * erreur systématique le samedi/dimanche — supprimé plutôt que corrigé, pour
 * n'avoir qu'une seule implémentation à maintenir.
 */
export function createJoursOuvresModel(): ForecastModel {
  const base = createWeightedByRecencyModel()
  const fallback = createExponentialSmoothingModel()
  return {
    id: 'calendar-aware',
    label: 'Jours ouvrés (alias du modèle 1 — voir Moyenne pondérée par quantième)',
    forecast(history, targetDate) {
      return base.forecast(history, targetDate) ?? fallback.forecast(history, targetDate)
    },
  }
}

export interface HoltWintersOptions {
  /** Level smoothing (0-1). Higher reacts faster to recent values. */
  alpha?: number
  /** Trend smoothing (0-1). */
  beta?: number
  /** Seasonal smoothing (0-1). */
  gamma?: number
  /** Days per season — 7 (calendar week) captures the weekend-carry pattern natively, no hard-coded rule needed. */
  seasonLength?: number
}

/**
 * Modèle 4 — Holt-Winters (lissage exponentiel triple) : les deux autres
 * modèles (1/3-alias, 2) n'ont aucune notion de TENDANCE — une fois lancés en
 * trajectoire (leurs propres prévisions réinjectées comme si c'étaient des
 * faits), ils convergent vers une ligne plate ou un profil hebdomadaire
 * répété à l'identique au-delà de quelques semaines (voir
 * docs/prediction-backtest-implementation.md §7.3 — c'était le résultat qui
 * motivait cette piste, §8.1 de ce même document). Holt-Winters maintient
 * trois composantes mises à jour à chaque nouveau point — niveau, tendance,
 * et un indice saisonnier par jour de la semaine (période 7) — puis projette
 * LINÉAIREMENT la tendance sur l'horizon demandé au lieu de répéter le
 * dernier profil lissé.
 *
 * Implémentation additive standard, sans dépendance externe : initialisation
 * par moyenne des deux premières saisons pour le niveau/la tendance, indices
 * saisonniers moyennés sur toutes les saisons complètes disponibles, puis
 * mise à jour récursive point par point. Comme les trois autres modèles,
 * `forecast` est sans état entre deux appels — il retraite tout l'historique
 * reçu à chaque appel plutôt que de garder un état interne, pour rester
 * compatible avec la garantie « aucune fuite de données » de horizon.ts /
 * projection.ts (chaque appel ne reçoit que l'historique réel jusqu'à la
 * date d'arrêt, augmenté des propres prévisions précédentes du modèle).
 */
export function createHoltWintersModel(options: HoltWintersOptions = {}): ForecastModel {
  const { alpha = 0.3, beta = 0.1, gamma = 0.3, seasonLength = 7 } = options
  const m = seasonLength

  return {
    id: 'holt-winters',
    label: `Holt-Winters (tendance + saisonnalité, α=${alpha}, β=${beta}, γ=${gamma})`,
    forecast(history, targetDate) {
      // Needs at least two full seasons to seed level/trend/seasonal indices.
      if (history.length < 2 * m) return null

      const firstSeason = history.slice(0, m)
      const secondSeason = history.slice(m, 2 * m)
      const firstSeasonMean = firstSeason.reduce((a, p) => a + p.value, 0) / m
      const secondSeasonMean = secondSeason.reduce((a, p) => a + p.value, 0) / m

      let level = firstSeasonMean
      let trend = (secondSeasonMean - firstSeasonMean) / m

      // Seasonal indices seeded from every complete season available (not
      // just the first two): the deviation from each season's OWN mean is
      // averaged across seasons, so a slow trend across seasons doesn't bias
      // the seasonal shape itself.
      const seasonal = new Array(m).fill(0)
      const fullSeasonCount = Math.floor(history.length / m)
      for (let i = 0; i < m; i++) {
        let sum = 0
        let count = 0
        for (let k = 0; k < fullSeasonCount; k++) {
          const point = history[k * m + i]
          if (!point) break
          const seasonMean = history.slice(k * m, (k + 1) * m).reduce((a, p) => a + p.value, 0) / m
          sum += point.value - seasonMean
          count++
        }
        seasonal[i] = count ? sum / count : 0
      }

      // Recursive update over the WHOLE history — the points used above for
      // initialization are replayed too (standard practice): the seeded
      // level/trend/seasonal values converge onto the actual recent
      // behaviour by the time the loop reaches the end of `history`.
      for (let t = 0; t < history.length; t++) {
        const y = history[t].value
        const seasonIndex = t % m
        const newLevel = alpha * (y - seasonal[seasonIndex]) + (1 - alpha) * (level + trend)
        const newTrend = beta * (newLevel - level) + (1 - beta) * trend
        seasonal[seasonIndex] = gamma * (y - newLevel) + (1 - gamma) * seasonal[seasonIndex]
        level = newLevel
        trend = newTrend
      }

      const lastDate = history[history.length - 1].date
      const target = targetDate ?? nextDay(lastDate)
      const h = Math.max(1, daysBetweenIso(lastDate, target))
      const seasonIndex = (history.length - 1 + h) % m
      return level + h * trend + seasonal[seasonIndex]
    },
  }
}
