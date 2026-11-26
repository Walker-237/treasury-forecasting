import { Fragment, useMemo, useRef, useState } from 'react'
import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { PageHeader } from '../components/treasury/PageHeader'
import { UploadIcon } from '../components/icons'
import { runWalkForwardBacktest, type BacktestResult } from '../lib/forecast/backtest'
import { exportForecastToXlsx, exportHorizonForecastToXlsx } from '../lib/forecast/exportForecast'
import { extractMondaySeries, fetchDailyFxSeries } from '../lib/forecast/fetchFxHistory'
import { meanAbsBusinessDayChangePct, runHorizonForecast, type HorizonResult } from '../lib/forecast/horizon'
import {
  createExponentialSmoothingModel,
  createHoltWintersModel,
  createJoursOuvresModel,
  createWeightedByRecencyModel,
  isWeekendDate,
  type ForecastModel,
  type SeriesPoint,
} from '../lib/forecast/models'
import { parseTresorerieWorkbook, seriesFromRow, type ParsedTresorerieWorkbook } from '../lib/forecast/parseTresorerieXlsx'
import { usePagination, SHOW_ALL } from '../lib/usePagination'
import { Pagination } from '../components/treasury/Pagination'

type DataSource = 'fx' | 'local'
type TestMode = 'backtest' | 'horizon'

const WEEKS_TO_BACKTEST = 52
const HISTORY_LOOKBACK_DAYS = 550 // ~18 months, enough for 52 backtest weeks + warmup even with ECB holiday gaps
const SOURCE_LABEL = 'Frankfurter (api.frankfurter.dev) — taux de référence BCE'
const MIN_USEFUL_HORIZON_DAYS = 10
const HORIZON_LOOKAHEAD_DAYS = 21 // ~3 weeks — the default cutoff tries to leave at least this much evaluation

function isoDate(date: Date): string {
  return date.toISOString().slice(0, 10)
}

/** Default cutoff for the FX (weekly, live-fetched) source: today minus ~3 weeks, so a first run has something to evaluate immediately. */
function defaultFxCutoff(): string {
  const d = new Date()
  d.setUTCDate(d.getUTCDate() - HORIZON_LOOKAHEAD_DAYS)
  return isoDate(d)
}

/** Picks a date ~`HORIZON_LOOKAHEAD_DAYS` calendar days before the last available date, clamped to the series itself. */
function defaultCutoffFromDates(dates: string[]): string {
  if (dates.length === 0) return ''
  const idx = Math.max(0, dates.length - 1 - HORIZON_LOOKAHEAD_DAYS)
  return dates[idx]
}

const RATE_FORMATTER = new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 4, maximumFractionDigits: 4 })
const INTEGER_FORMATTER = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 })
const PCT_FORMATTER = new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

const MONTHS_FR = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.']
function fmtDateShort(iso: string): string {
  const [, m, d] = iso.split('-')
  return `${Number(d)} ${MONTHS_FR[Number(m) - 1]}`
}

// Categorical hues for the horizon chart — historique in a muted neutral (it's
// context, not part of the comparison), réel in the app's ink color, then one
// distinct hue per model, in a fixed order so a model never changes color
// between runs.
const CHART_COLOR_HISTORIQUE = '#c3c2b7'
const CHART_COLOR_REEL = '#2d2926'
const CHART_MODEL_COLORS = ['#dd3333', '#2a78d6', '#1baf7a', '#eda100']

export function ForecastTestPage() {
  const [mode, setMode] = useState<TestMode>('backtest')
  const [dataSource, setDataSource] = useState<DataSource>('fx')

  const [base, setBase] = useState('EUR')
  const [quote, setQuote] = useState('USD')
  const [windowSize, setWindowSize] = useState(8)
  const [alpha, setAlpha] = useState(0.3)
  const [failThresholdPct, setFailThresholdPct] = useState(10)

  const localFileInputRef = useRef<HTMLInputElement>(null)
  const [localFileName, setLocalFileName] = useState<string | null>(null)
  const [localParsed, setLocalParsed] = useState<ParsedTresorerieWorkbook | null>(null)
  const [localParseError, setLocalParseError] = useState<string | null>(null)
  const [localRowIndex, setLocalRowIndex] = useState(0)
  const [localStart, setLocalStart] = useState('')
  const [localEnd, setLocalEnd] = useState('')

  // --- Horizon-mode-only parameters ---
  const [cutoffDate, setCutoffDate] = useState(defaultFxCutoff)
  const [excludeWeekends, setExcludeWeekends] = useState(true)
  const [thresholdMode, setThresholdMode] = useState<'fixed' | 'derived'>('derived')

  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<BacktestResult | null>(null)
  const [rawSeries, setRawSeries] = useState<SeriesPoint[]>([])
  const weeksPagination = usePagination(result?.weeks ?? [], SHOW_ALL, 'test-prevision-semaines')

  const [horizonResult, setHorizonResult] = useState<HorizonResult | null>(null)
  const [horizonFullSeries, setHorizonFullSeries] = useState<SeriesPoint[]>([])
  const horizonDaysPagination = usePagination(horizonResult?.days ?? [], SHOW_ALL, 'test-prevision-jours')

  // windowSize no longer parameterizes models 1/3 (Phase 2 rebuild — model 1
  // is now a fixed 4-lag same-weekday formula, model 3 is its display alias)
  // — it still sets minHistory (warm-up) for the walk-forward backtest below.
  const buildModels = (): ForecastModel[] => [
    createWeightedByRecencyModel(),
    createExponentialSmoothingModel(alpha),
    createJoursOuvresModel(),
    createHoltWintersModel({ alpha }),
  ]

  const setModeAndSource = (nextMode: TestMode) => {
    setMode(nextMode)
    // Horizon mode groups metrics by calendar week (7 daily points) and its
    // weekend-exclusion option assumes a daily series — the FX source is
    // weekly (one Monday per point), so neither would mean anything there.
    if (nextMode === 'horizon' && dataSource === 'fx') setDataSource('local')
  }

  const handleLocalFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    setLocalParseError(null)
    setResult(null)
    setHorizonResult(null)
    setError(null)
    setLocalFileName(file.name)
    try {
      const parsed = await parseTresorerieWorkbook(file)
      setLocalParsed(parsed)
      const defaultIndex = parsed.rows.findIndex((r) => /SOLDE DE CLOTURE/i.test(r.label))
      setLocalRowIndex(defaultIndex >= 0 ? defaultIndex : 0)
      setLocalStart(parsed.dates[0])
      setLocalEnd(parsed.dates[parsed.dates.length - 1])
      setCutoffDate(defaultCutoffFromDates(parsed.dates))
    } catch (err) {
      console.error('Failed to parse trésorerie file', err)
      setLocalParsed(null)
      setLocalParseError(err instanceof Error ? err.message : 'Impossible de lire ce fichier.')
    }
  }

  // Live preview for horizon mode on the local source — the only source
  // whose full series is already known synchronously, so the "combien de
  // jours seront évalués" / seuil dérivé can be shown before running.
  const localHorizonPreview = useMemo(() => {
    if (dataSource !== 'local' || mode !== 'horizon' || !localParsed || !cutoffDate) return null
    try {
      const series = seriesFromRow(localParsed, localRowIndex, localStart, localEnd)
      const evalDays = series.filter((p) => p.date > cutoffDate)
      const businessDays = evalDays.filter((p) => !isWeekendDate(p.date))
      const historyDays = series.filter((p) => p.date <= cutoffDate)
      const derivedThreshold = meanAbsBusinessDayChangePct(historyDays)
      return {
        totalDays: evalDays.length,
        businessDays: businessDays.length,
        derivedThreshold: Number.isFinite(derivedThreshold) ? derivedThreshold : null,
      }
    } catch {
      return null
    }
  }, [dataSource, mode, localParsed, cutoffDate, localRowIndex, localStart, localEnd])

  const runLocalSimulation = () => {
    if (!localParsed) return
    setError(null)
    try {
      const series = seriesFromRow(localParsed, localRowIndex, localStart, localEnd)
      const backtest = runWalkForwardBacktest(series, buildModels(), {
        weeks: series.length,
        minHistory: windowSize,
        failThresholdPct,
      })
      setResult(backtest)
      setRawSeries(series)
    } catch (err) {
      setResult(null)
      setError(err instanceof Error ? err.message : 'Échec de la simulation.')
    }
  }

  const runLocalHorizonSimulation = () => {
    if (!localParsed) return
    setError(null)
    try {
      const series = seriesFromRow(localParsed, localRowIndex, localStart, localEnd)
      const historyOnly = series.filter((p) => p.date <= cutoffDate)
      const derived = meanAbsBusinessDayChangePct(historyOnly)
      const threshold = thresholdMode === 'fixed' ? 10 : Number.isFinite(derived) ? derived : 10
      const horizon = runHorizonForecast(series, cutoffDate, buildModels(), {
        failThresholdPct: threshold,
        excludeWeekends,
      })
      setHorizonResult(horizon)
      setHorizonFullSeries(series)
    } catch (err) {
      setHorizonResult(null)
      setError(err instanceof Error ? err.message : 'Échec de la simulation.')
    }
  }

  const runSimulation = async () => {
    setLoading(true)
    setError(null)
    try {
      const end = new Date()
      const start = new Date(end)
      start.setUTCDate(start.getUTCDate() - HISTORY_LOOKBACK_DAYS)

      const daily = await fetchDailyFxSeries({
        base: base.trim().toUpperCase(),
        quote: quote.trim().toUpperCase(),
        start: isoDate(start),
        end: isoDate(end),
      })
      const mondaySeries = extractMondaySeries(daily)

      const backtest = runWalkForwardBacktest(mondaySeries, buildModels(), {
        weeks: WEEKS_TO_BACKTEST,
        minHistory: windowSize,
        failThresholdPct,
      })

      setResult(backtest)
      setRawSeries(mondaySeries)
    } catch (err) {
      setResult(null)
      setError(err instanceof Error ? err.message : 'Échec de la simulation.')
    } finally {
      setLoading(false)
    }
  }

  const handleRun = () => {
    if (mode === 'horizon') {
      runLocalHorizonSimulation()
      return
    }
    if (dataSource === 'fx') {
      void runSimulation()
      return
    }
    runLocalSimulation()
  }

  const handleExport = () => {
    if (mode === 'horizon') {
      if (!horizonResult) return
      const label = localParsed?.rows[localRowIndex]?.label ?? 'Série locale'
      exportHorizonForecastToXlsx(
        horizonResult,
        horizonFullSeries.filter((p) => p.date <= horizonResult.cutoffDate),
        { rowLabel: label, sourceLabel: localFileName ?? 'fichier local' },
        `Simulation_Horizon_${label.replace(/\s+/g, '_')}_${horizonResult.cutoffDate}.xlsx`,
      )
      return
    }
    if (!result) return
    if (dataSource === 'local') {
      const label = localParsed?.rows[localRowIndex]?.label ?? 'Série locale'
      exportForecastToXlsx(
        result,
        rawSeries,
        { pairLabel: label, sourceLabel: localFileName ?? 'fichier local', failThresholdPct },
        `Simulation_Previsions_${label.replace(/\s+/g, '_')}.xlsx`,
      )
      return
    }
    const pairLabel = `${base.trim().toUpperCase()}/${quote.trim().toUpperCase()}`
    exportForecastToXlsx(
      result,
      rawSeries,
      { pairLabel, sourceLabel: SOURCE_LABEL, failThresholdPct },
      `Simulation_Previsions_52_lundis_${pairLabel.replace('/', '-')}.xlsx`,
    )
  }

  // The FX test uses exchange rates (small, 4-decimal, no currency unit — it's
  // a ratio); a local trésorerie row is an XAF amount (CEMAC zone) — sharing
  // one formatter would either drown a rate in trailing zeros or round a
  // treasury balance to nothing, and the treasury figure needs its unit.
  const formatValue = (v: number) =>
    dataSource === 'local' ? `${INTEGER_FORMATTER.format(Math.round(v))} XAF` : RATE_FORMATTER.format(v)

  const bestModel =
    result && result.summaries.length > 0
      ? [...result.summaries].sort((a, b) => a.failRate - b.failRate)[0]
      : null
  const bestHorizonModel =
    horizonResult && horizonResult.summaries.length > 0
      ? [...horizonResult.summaries].sort((a, b) => a.failRate - b.failRate)[0]
      : null

  const chartData = useMemo(() => {
    if (!horizonResult) return []
    const history = horizonFullSeries.filter((p) => p.date <= horizonResult.cutoffDate)
    const historyRows = history.map((p) => ({ date: p.date, historique: p.value }))
    const evalRows = horizonResult.days.map((d) => {
      const row: Record<string, number | string> = { date: d.date, reel: d.actual }
      for (const s of horizonResult.summaries) {
        const f = d.forecasts[s.modelId]
        if (f) row[s.modelId] = f.value
      }
      return row
    })
    return [...historyRows, ...evalRows]
  }, [horizonResult, horizonFullSeries])

  const weekLabels = horizonResult?.summaries[0]?.byWeek.map((w) => w.label) ?? []

  const paramsDescription = () => {
    if (mode === 'horizon') {
      return "Chaque modèle ne voit l'historique qu'une seule fois, jusqu'à la date d'arrêt, puis produit une trajectoire complète pour toute la période qui suit — sans jamais recevoir une valeur réelle postérieure à cette date, y compris ses propres prévisions passées qu'il doit réutiliser comme si c'était des faits."
    }
    if (dataSource === 'fx') {
      return `Backtest en walk-forward sur ${WEEKS_TO_BACKTEST} lundis consécutifs : chaque modèle ne voit que les données antérieures au lundi prévu, jamais la valeur réelle à venir. Données réelles récupérées en direct depuis ${SOURCE_LABEL}.`
    }
    return "Backtest en walk-forward : chaque modèle ne voit que les jours antérieurs à celui prévu, puis est recalé avec la vraie valeur avant de prévoir le jour suivant. La simulation tourne entièrement dans ton navigateur — rien n'est envoyé où que ce soit."
  }

  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      <PageHeader
        title={
          mode === 'horizon'
            ? 'Test — Prévision sur horizon'
            : dataSource === 'fx'
              ? `Test — Simulation de prévision (${WEEKS_TO_BACKTEST} lundis)`
              : 'Test — Simulation de prévision (plan de trésorerie local)'
        }
        badge="Phase test"
        onExport={(mode === 'horizon' ? horizonResult : result) ? handleExport : undefined}
      />

      <div className="flex flex-1 flex-col overflow-auto bg-neutral-50/55 p-4">
        <div className="mb-3 rounded border border-neutral-200 bg-white p-3">
          <h2 className="mb-2 text-[12px] font-bold uppercase tracking-wide text-neutral-900">Paramètres</h2>

          <div className="mb-2 flex gap-1.5">
            <button
              type="button"
              onClick={() => setModeAndSource('backtest')}
              className={`rounded px-2.5 py-1 text-[10.5px] font-semibold ${
                mode === 'backtest' ? 'bg-neutral-800 text-white' : 'border border-neutral-300 text-neutral-600 hover:bg-neutral-50'
              }`}
            >
              Backtest glissant
            </button>
            <button
              type="button"
              onClick={() => setModeAndSource('horizon')}
              className={`rounded px-2.5 py-1 text-[10.5px] font-semibold ${
                mode === 'horizon' ? 'bg-neutral-800 text-white' : 'border border-neutral-300 text-neutral-600 hover:bg-neutral-50'
              }`}
            >
              Prévision sur horizon
            </button>
          </div>

          <div className="mb-3 flex gap-1.5">
            <button
              type="button"
              onClick={() => setDataSource('fx')}
              disabled={mode === 'horizon'}
              className={`rounded px-2.5 py-1 text-[10.5px] font-semibold disabled:cursor-not-allowed disabled:opacity-40 ${
                dataSource === 'fx' ? 'bg-brand-red text-white' : 'border border-neutral-300 text-neutral-600 hover:bg-neutral-50'
              }`}
            >
              Cours de change (test public)
            </button>
            <button
              type="button"
              onClick={() => setDataSource('local')}
              className={`rounded px-2.5 py-1 text-[10.5px] font-semibold ${
                dataSource === 'local' ? 'bg-brand-red text-white' : 'border border-neutral-300 text-neutral-600 hover:bg-neutral-50'
              }`}
            >
              Plan de trésorerie (fichier local)
            </button>
          </div>
          {mode === 'horizon' && (
            <p className="mb-3 text-[10px] text-neutral-400">
              La prévision sur horizon regroupe les métriques par semaine calendaire et exclut les week-ends par
              défaut — les deux supposent une série journalière, donc seul le plan de trésorerie local convient
              (le test devises est hebdomadaire, un point par lundi).
            </p>
          )}

          <p className="mb-3 text-[10.5px] text-neutral-500">{paramsDescription()}</p>

          {dataSource === 'fx' ? (
            <div className="mb-3 flex flex-wrap items-end gap-3">
              <label className="flex flex-col gap-1 text-[10.5px] text-neutral-600">
                Devise de base
                <input
                  type="text"
                  value={base}
                  onChange={(e) => setBase(e.target.value.toUpperCase())}
                  maxLength={3}
                  className="w-20 rounded border border-neutral-300 px-2 py-1.5 text-[11px] uppercase outline-none focus:border-brand-red"
                />
              </label>
              <label className="flex flex-col gap-1 text-[10.5px] text-neutral-600">
                Devise cible
                <input
                  type="text"
                  value={quote}
                  onChange={(e) => setQuote(e.target.value.toUpperCase())}
                  maxLength={3}
                  className="w-20 rounded border border-neutral-300 px-2 py-1.5 text-[11px] uppercase outline-none focus:border-brand-red"
                />
              </label>
            </div>
          ) : (
            <div className="mb-3 flex flex-col gap-3">
              <div className="flex flex-wrap items-end gap-3">
                <input ref={localFileInputRef} type="file" accept=".xlsx,.xls" onChange={handleLocalFileSelected} className="hidden" />
                <button
                  type="button"
                  onClick={() => localFileInputRef.current?.click()}
                  className="flex items-center gap-1.5 rounded border border-neutral-300 bg-white px-3 py-1.5 text-[11px] font-semibold text-neutral-700 hover:bg-neutral-50"
                >
                  <UploadIcon className="h-3 w-3" />
                  {localFileName ? 'Choisir un autre fichier' : 'Choisir un fichier Excel'}
                </button>
                {localFileName && <span className="text-[10.5px] text-neutral-500">{localFileName}</span>}
              </div>

              {localParseError && (
                <p className="text-[10.5px] text-red-600">{localParseError}</p>
              )}

              {localParsed && (
                <div className="flex flex-wrap items-end gap-3">
                  <label className="flex min-w-[220px] flex-col gap-1 text-[10.5px] text-neutral-600">
                    Ligne (rubrique)
                    <select
                      value={localRowIndex}
                      onChange={(e) => setLocalRowIndex(Number(e.target.value))}
                      className="rounded border border-neutral-300 bg-white px-2 py-1.5 text-[11px] outline-none focus:border-brand-red"
                    >
                      {localParsed.rows.map((r, i) => (
                        <option key={i} value={i}>
                          {r.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="flex flex-col gap-1 text-[10.5px] text-neutral-600">
                    Du
                    <input
                      type="date"
                      value={localStart}
                      min={localParsed.dates[0]}
                      max={localParsed.dates[localParsed.dates.length - 1]}
                      onChange={(e) => setLocalStart(e.target.value)}
                      className="rounded border border-neutral-300 px-2 py-1.5 text-[11px] outline-none focus:border-brand-red"
                    />
                  </label>
                  <label className="flex flex-col gap-1 text-[10.5px] text-neutral-600">
                    au
                    <input
                      type="date"
                      value={localEnd}
                      min={localParsed.dates[0]}
                      max={localParsed.dates[localParsed.dates.length - 1]}
                      onChange={(e) => setLocalEnd(e.target.value)}
                      className="rounded border border-neutral-300 px-2 py-1.5 text-[11px] outline-none focus:border-brand-red"
                    />
                  </label>

                  {mode === 'horizon' && (
                    <label className="flex flex-col gap-1 text-[10.5px] text-neutral-600">
                      Date d'arrêt
                      <input
                        type="date"
                        value={cutoffDate}
                        min={localStart}
                        max={localEnd}
                        onChange={(e) => setCutoffDate(e.target.value)}
                        className="rounded border border-neutral-300 px-2 py-1.5 text-[11px] outline-none focus:border-brand-red"
                      />
                    </label>
                  )}
                </div>
              )}
            </div>
          )}

          {mode === 'horizon' && (
            <div className="mb-3 flex flex-wrap items-end gap-4 rounded border border-neutral-200 bg-neutral-50 p-2.5">
              <label className="flex items-center gap-1.5 text-[10.5px] text-neutral-700">
                <input type="checkbox" checked={excludeWeekends} onChange={(e) => setExcludeWeekends(e.target.checked)} className="h-3 w-3" />
                Exclure les week-ends des métriques
              </label>

              <div className="flex flex-col gap-1 text-[10.5px] text-neutral-600">
                Seuil d'échec
                <div className="flex gap-3">
                  <label className="flex items-center gap-1.5">
                    <input type="radio" checked={thresholdMode === 'fixed'} onChange={() => setThresholdMode('fixed')} />
                    10 % (référence)
                  </label>
                  <label className="flex items-center gap-1.5">
                    <input type="radio" checked={thresholdMode === 'derived'} onChange={() => setThresholdMode('derived')} />
                    Dérivé des données
                    {localHorizonPreview?.derivedThreshold != null && ` (~${PCT_FORMATTER.format(localHorizonPreview.derivedThreshold)} %)`}
                  </label>
                </div>
              </div>

              {localHorizonPreview && (
                <div className="text-[10.5px] text-neutral-600">
                  <span className="font-semibold text-neutral-800">{localHorizonPreview.businessDays} jour(s) ouvré(s)</span>
                  {' '}seront évalués ({localHorizonPreview.totalDays} jour(s) calendaires au total)
                  {localHorizonPreview.businessDays < MIN_USEFUL_HORIZON_DAYS && (
                    <span className="ml-1 font-semibold text-amber-700">
                      — trop peu pour un résultat significatif, recule la date d'arrêt ou avance la fin de période.
                    </span>
                  )}
                </div>
              )}
            </div>
          )}

          <div className="flex flex-wrap items-end gap-3">
            <label className="flex flex-col gap-1 text-[10.5px] text-neutral-600">
              Fenêtre (moy. pondérée)
              <input
                type="number"
                min={2}
                max={26}
                value={windowSize}
                onChange={(e) => setWindowSize(Math.max(2, Number(e.target.value) || 2))}
                className="w-24 rounded border border-neutral-300 px-2 py-1.5 text-right text-[11px] tabular-nums outline-none focus:border-brand-red"
              />
            </label>
            <label className="flex flex-col gap-1 text-[10.5px] text-neutral-600">
              Alpha (lissage exp.)
              <input
                type="number"
                min={0.05}
                max={0.95}
                step={0.05}
                value={alpha}
                onChange={(e) => setAlpha(Math.min(0.95, Math.max(0.05, Number(e.target.value) || 0.3)))}
                className="w-24 rounded border border-neutral-300 px-2 py-1.5 text-right text-[11px] tabular-nums outline-none focus:border-brand-red"
              />
            </label>
            {mode === 'backtest' && (
              <label className="flex flex-col gap-1 text-[10.5px] text-neutral-600">
                Seuil d'échec (%)
                <input
                  type="number"
                  min={1}
                  max={50}
                  value={failThresholdPct}
                  onChange={(e) => setFailThresholdPct(Math.min(50, Math.max(1, Number(e.target.value) || 10)))}
                  className="w-24 rounded border border-neutral-300 px-2 py-1.5 text-right text-[11px] tabular-nums outline-none focus:border-brand-red"
                />
              </label>
            )}
            <button
              type="button"
              onClick={handleRun}
              disabled={loading || ((mode === 'horizon' || dataSource === 'local') && !localParsed)}
              className="flex items-center gap-1 rounded bg-brand-red px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-brand-red-dark disabled:opacity-50"
            >
              {loading ? 'Simulation en cours…' : 'Lancer la simulation'}
            </button>
          </div>
        </div>

        {error && (
          <div className="mb-3 rounded border border-red-200 bg-red-50 px-3 py-2 text-[11px] text-red-700">{error}</div>
        )}

        {mode === 'backtest' && result && (
          <>
            <div className="mb-3 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {result.summaries.map((summary) => (
                <div key={summary.modelId} className="rounded border border-neutral-200 bg-white p-3">
                  <div className="mb-1 flex items-center justify-between">
                    <h3 className="text-[11px] font-semibold text-neutral-900">{summary.label}</h3>
                    {bestModel?.modelId === summary.modelId && (
                      <span className="rounded-[3px] border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-[9px] font-semibold text-emerald-700">
                        Plus fiable
                      </span>
                    )}
                  </div>
                  <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-[10.5px] text-neutral-600">
                    <dt>{dataSource === 'fx' ? 'Semaines évaluées' : 'Jours évalués'}</dt>
                    <dd className="text-right tabular-nums text-neutral-900">{summary.weeksEvaluated}</dd>
                    <dt>MAE</dt>
                    <dd className="text-right tabular-nums text-neutral-900">{formatValue(summary.mae)}</dd>
                    <dt>RMSE</dt>
                    <dd className="text-right tabular-nums text-neutral-900">{formatValue(summary.rmse)}</dd>
                    <dt>MAPE</dt>
                    <dd className="text-right tabular-nums text-neutral-900">{PCT_FORMATTER.format(summary.mape)}%</dd>
                    <dt className="font-semibold">Taux d'échec</dt>
                    <dd className="text-right font-semibold tabular-nums text-neutral-900">
                      {PCT_FORMATTER.format(summary.failRate)}%
                    </dd>
                  </dl>
                </div>
              ))}
            </div>

            <div className="rounded border border-neutral-200 bg-white">
              <div className="overflow-auto">
              <table className="w-full text-left text-[11px]">
                <thead className="sticky top-0 z-20 bg-neutral-50 text-[9.5px] uppercase tracking-wide text-neutral-500">
                  <tr>
                    <th className="px-3 py-2 font-semibold">{dataSource === 'fx' ? 'Lundi' : 'Date'}</th>
                    <th className="px-3 py-2 text-right font-semibold">Valeur réelle</th>
                    {result.summaries.map((s) => (
                      <th key={s.modelId} colSpan={3} className="px-3 py-2 text-center font-semibold">
                        {s.label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-100">
                  {weeksPagination.pageItems.map((week) => (
                    <tr key={week.date}>
                      <td className="px-3 py-1.5 text-neutral-600">{week.date}</td>
                      <td className="px-3 py-1.5 text-right tabular-nums text-neutral-900">
                        {formatValue(week.actual)}
                      </td>
                      {result.summaries.map((s) => {
                        const f = week.forecasts[s.modelId]
                        return (
                          <Fragment key={s.modelId}>
                            <td className="px-2 py-1.5 text-right tabular-nums text-neutral-700">
                              {f?.value != null ? formatValue(f.value) : '—'}
                            </td>
                            <td className="px-2 py-1.5 text-right tabular-nums text-neutral-500">
                              {f?.errorPct != null ? `${PCT_FORMATTER.format(f.errorPct)}%` : '—'}
                            </td>
                            <td className="px-2 py-1.5 text-center">
                              {f?.pass == null ? (
                                <span className="text-neutral-400">s.o.</span>
                              ) : f.pass ? (
                                <span className="rounded-[3px] border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-[9.5px] font-semibold text-emerald-700">
                                  OK
                                </span>
                              ) : (
                                <span className="rounded-[3px] border border-red-200 bg-red-50 px-1.5 py-0.5 text-[9.5px] font-semibold text-red-700">
                                  ÉCHEC
                                </span>
                              )}
                            </td>
                          </Fragment>
                        )
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
              </div>
              <Pagination
                page={weeksPagination.page}
                pageCount={weeksPagination.pageCount}
                pageSize={weeksPagination.pageSize}
                totalCount={weeksPagination.totalCount}
                rangeStart={weeksPagination.rangeStart}
                rangeEnd={weeksPagination.rangeEnd}
                onPageChange={weeksPagination.setPage}
                onPageSizeChange={weeksPagination.setPageSize}
                itemLabel={dataSource === 'fx' ? 'semaines' : 'jours'}
              />
            </div>
          </>
        )}

        {mode === 'horizon' && horizonResult && (
          <>
            <div className="mb-3 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {horizonResult.summaries.map((summary) => (
                <div key={summary.modelId} className="rounded border border-neutral-200 bg-white p-3">
                  <div className="mb-1 flex items-center justify-between">
                    <h3 className="text-[11px] font-semibold text-neutral-900">{summary.label}</h3>
                    {bestHorizonModel?.modelId === summary.modelId && (
                      <span className="rounded-[3px] border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-[9px] font-semibold text-emerald-700">
                        Plus fiable
                      </span>
                    )}
                  </div>
                  <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-[10.5px] text-neutral-600">
                    <dt>Jours évalués</dt>
                    <dd className="text-right tabular-nums text-neutral-900">{summary.daysEvaluated}</dd>
                    <dt>MAE</dt>
                    <dd className="text-right tabular-nums text-neutral-900">{formatValue(summary.mae)}</dd>
                    <dt>RMSE</dt>
                    <dd className="text-right tabular-nums text-neutral-900">{formatValue(summary.rmse)}</dd>
                    <dt>MAPE</dt>
                    <dd className="text-right tabular-nums text-neutral-900">{PCT_FORMATTER.format(summary.mape)}%</dd>
                    <dt className="font-semibold">Taux d'échec</dt>
                    <dd className="text-right font-semibold tabular-nums text-neutral-900">
                      {PCT_FORMATTER.format(summary.failRate)}%
                    </dd>
                  </dl>
                </div>
              ))}
            </div>

            <div className="mb-3 rounded border border-neutral-200 bg-white p-3">
              <h2 className="mb-2 text-[12px] font-bold uppercase tracking-wide text-neutral-900">
                Trajectoire — historique, réel et prévisions
              </h2>
              <p className="mb-2 text-[10px] text-neutral-500">
                Le trait vertical marque la date d'arrêt ({horizonResult.cutoffDate}) : à sa gauche, l'historique
                réellement vu par les modèles ; à sa droite, le réel et chaque trajectoire prévue, jamais recalées.
              </p>
              <ResponsiveContainer width="100%" height={300}>
                <LineChart data={chartData} margin={{ top: 8, right: 16, left: 0, bottom: 4 }}>
                  <CartesianGrid strokeDasharray="1 0" stroke="#e1e0d9" vertical={false} />
                  <XAxis
                    dataKey="date"
                    tickFormatter={fmtDateShort}
                    tick={{ fontSize: 9.5, fill: '#898781' }}
                    axisLine={false}
                    tickLine={false}
                    interval={Math.max(0, Math.ceil(chartData.length / 12) - 1)}
                  />
                  <YAxis
                    tickFormatter={(v: number) => `${(v / 1e9).toFixed(0)} Md`}
                    tick={{ fontSize: 9.5, fill: '#898781' }}
                    axisLine={false}
                    tickLine={false}
                    width={48}
                  />
                  <Tooltip
                    formatter={(value, name) => [typeof value === 'number' ? formatValue(value) : '—', name]}
                    contentStyle={{ fontSize: 11 }}
                  />
                  <Legend wrapperStyle={{ fontSize: 10.5 }} />
                  <ReferenceLine
                    x={horizonResult.cutoffDate}
                    stroke="#898781"
                    strokeDasharray="4 3"
                    label={{ value: "Date d'arrêt", position: 'insideTopLeft', fontSize: 9.5, fill: '#898781' }}
                  />
                  <Line type="monotone" dataKey="historique" name="Historique" stroke={CHART_COLOR_HISTORIQUE} dot={false} strokeWidth={1.5} />
                  <Line type="monotone" dataKey="reel" name="Réel" stroke={CHART_COLOR_REEL} dot={false} strokeWidth={2.25} />
                  {horizonResult.summaries.map((s, i) => (
                    <Line
                      key={s.modelId}
                      type="monotone"
                      dataKey={s.modelId}
                      name={s.label}
                      stroke={CHART_MODEL_COLORS[i % CHART_MODEL_COLORS.length]}
                      dot={false}
                      strokeWidth={1.75}
                    />
                  ))}
                </LineChart>
              </ResponsiveContainer>
            </div>

            <div className="mb-3 rounded border border-neutral-200 bg-white">
              <h2 className="px-3 pt-3 text-[12px] font-bold uppercase tracking-wide text-neutral-900">
                Métriques par semaine d'horizon
              </h2>
              <p className="px-3 pb-2 text-[10px] text-neutral-500">
                À partir de quand chaque modèle décroche — plus utile que le classement global seul.
              </p>
              <div className="overflow-auto">
                <table className="w-full text-left text-[11px]">
                  <thead className="bg-neutral-50 text-[9.5px] uppercase tracking-wide text-neutral-500">
                    <tr>
                      <th className="px-3 py-2 font-semibold">Modèle / Métrique</th>
                      {weekLabels.map((label) => (
                        <th key={label} className="px-2 py-2 text-right font-semibold">{label}</th>
                      ))}
                      <th className="px-2 py-2 text-right font-semibold">Global</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-100">
                    {horizonResult.summaries.map((s) => (
                      <Fragment key={s.modelId}>
                        <tr className="bg-neutral-50">
                          <td colSpan={weekLabels.length + 2} className="px-3 py-1.5 text-[10.5px] font-semibold text-neutral-800">
                            {s.label}
                          </td>
                        </tr>
                        <tr>
                          <td className="px-3 py-1 pl-6 text-neutral-500">Jours évalués</td>
                          {s.byWeek.map((w) => (
                            <td key={w.weekIndex} className="px-2 py-1 text-right tabular-nums text-neutral-700">{w.daysEvaluated}</td>
                          ))}
                          <td className="px-2 py-1 text-right tabular-nums font-semibold text-neutral-900">{s.daysEvaluated}</td>
                        </tr>
                        <tr>
                          <td className="px-3 py-1 pl-6 text-neutral-500">MAE</td>
                          {s.byWeek.map((w) => (
                            <td key={w.weekIndex} className="px-2 py-1 text-right tabular-nums text-neutral-700">
                              {w.daysEvaluated ? formatValue(w.mae) : '—'}
                            </td>
                          ))}
                          <td className="px-2 py-1 text-right tabular-nums font-semibold text-neutral-900">{formatValue(s.mae)}</td>
                        </tr>
                        <tr>
                          <td className="px-3 py-1 pl-6 text-neutral-500">RMSE</td>
                          {s.byWeek.map((w) => (
                            <td key={w.weekIndex} className="px-2 py-1 text-right tabular-nums text-neutral-700">
                              {w.daysEvaluated ? formatValue(w.rmse) : '—'}
                            </td>
                          ))}
                          <td className="px-2 py-1 text-right tabular-nums font-semibold text-neutral-900">{formatValue(s.rmse)}</td>
                        </tr>
                        <tr>
                          <td className="px-3 py-1 pl-6 text-neutral-500">MAPE</td>
                          {s.byWeek.map((w) => (
                            <td key={w.weekIndex} className="px-2 py-1 text-right tabular-nums text-neutral-700">
                              {w.daysEvaluated ? `${PCT_FORMATTER.format(w.mape)}%` : '—'}
                            </td>
                          ))}
                          <td className="px-2 py-1 text-right tabular-nums font-semibold text-neutral-900">{PCT_FORMATTER.format(s.mape)}%</td>
                        </tr>
                        <tr>
                          <td className="px-3 py-1 pl-6 font-semibold text-neutral-700">Taux d'échec</td>
                          {s.byWeek.map((w) => (
                            <td key={w.weekIndex} className="px-2 py-1 text-right tabular-nums font-semibold text-neutral-800">
                              {w.daysEvaluated ? `${PCT_FORMATTER.format(w.failRate)}%` : '—'}
                            </td>
                          ))}
                          <td className="px-2 py-1 text-right tabular-nums font-semibold text-neutral-900">{PCT_FORMATTER.format(s.failRate)}%</td>
                        </tr>
                      </Fragment>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="rounded border border-neutral-200 bg-white">
              <div className="overflow-auto">
                <table className="w-full text-left text-[11px]">
                  <thead className="sticky top-0 z-20 bg-neutral-50 text-[9.5px] uppercase tracking-wide text-neutral-500">
                    <tr>
                      <th className="px-3 py-2 font-semibold">Date</th>
                      <th className="px-2 py-2 font-semibold">Semaine</th>
                      <th className="px-3 py-2 text-right font-semibold">Valeur réelle</th>
                      {horizonResult.summaries.map((s) => (
                        <th key={s.modelId} colSpan={3} className="px-3 py-2 text-center font-semibold">
                          {s.label}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-100">
                    {horizonDaysPagination.pageItems.map((day) => (
                      <tr key={day.date} className={day.isWeekend ? 'bg-neutral-50/70' : undefined}>
                        <td className="px-3 py-1.5 text-neutral-600">
                          {day.date}
                          {day.isWeekend && <span className="ml-1.5 text-[9px] uppercase text-neutral-400">week-end</span>}
                        </td>
                        <td className="px-2 py-1.5 text-neutral-500">S{day.weekIndex}</td>
                        <td className="px-3 py-1.5 text-right tabular-nums text-neutral-900">{formatValue(day.actual)}</td>
                        {horizonResult.summaries.map((s) => {
                          const f = day.forecasts[s.modelId]
                          const excluded = excludeWeekends && day.isWeekend
                          return (
                            <Fragment key={s.modelId}>
                              <td className="px-2 py-1.5 text-right tabular-nums text-neutral-700">
                                {f?.value != null ? formatValue(f.value) : '—'}
                              </td>
                              <td className="px-2 py-1.5 text-right tabular-nums text-neutral-500">
                                {f?.errorPct != null ? `${PCT_FORMATTER.format(f.errorPct)}%` : '—'}
                              </td>
                              <td className="px-2 py-1.5 text-center">
                                {excluded ? (
                                  <span className="text-[9px] text-neutral-400">exclu</span>
                                ) : f?.pass == null ? (
                                  <span className="text-neutral-400">s.o.</span>
                                ) : f.pass ? (
                                  <span className="rounded-[3px] border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-[9.5px] font-semibold text-emerald-700">
                                    OK
                                  </span>
                                ) : (
                                  <span className="rounded-[3px] border border-red-200 bg-red-50 px-1.5 py-0.5 text-[9.5px] font-semibold text-red-700">
                                    ÉCHEC
                                  </span>
                                )}
                              </td>
                            </Fragment>
                          )
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <Pagination
                page={horizonDaysPagination.page}
                pageCount={horizonDaysPagination.pageCount}
                pageSize={horizonDaysPagination.pageSize}
                totalCount={horizonDaysPagination.totalCount}
                rangeStart={horizonDaysPagination.rangeStart}
                rangeEnd={horizonDaysPagination.rangeEnd}
                onPageChange={horizonDaysPagination.setPage}
                onPageSizeChange={horizonDaysPagination.setPageSize}
                itemLabel="jours"
              />
            </div>
          </>
        )}

        {mode === 'backtest' && !result && !error && !loading && (
          <p className="px-1 pt-2 text-[10.5px] text-neutral-400">
            {dataSource === 'fx'
              ? "Renseigne une paire de devises et lance la simulation pour voir les quatre modèles s'affronter sur des données réelles."
              : localParsed
                ? 'Choisis la ligne et la période, puis lance la simulation.'
                : 'Choisis un fichier « PLAN DE TRESORERIE » pour lancer la simulation sur tes propres données.'}
          </p>
        )}

        {mode === 'horizon' && !horizonResult && !error && (
          <p className="px-1 pt-2 text-[10.5px] text-neutral-400">
            {localParsed ? "Choisis la ligne, la période et la date d'arrêt, puis lance la simulation." : 'Choisis un fichier « PLAN DE TRESORERIE » pour lancer la prévision sur horizon.'}
          </p>
        )}

        <p className="px-1 pt-3 text-[9.5px] text-neutral-400">
          Phase test : cette page valide la mécanique des quatre modèles de prévision, en walk-forward (recalé
          chaque jour) ou sur horizon (une seule trajectoire depuis une date d'arrêt) — rien n'est encore branché
          en direct sur Tresorerie_Historique / Tresorerie_Mouvements.
        </p>
      </div>
    </div>
  )
}
