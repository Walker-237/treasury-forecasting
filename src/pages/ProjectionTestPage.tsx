import { useEffect, useMemo, useRef, useState } from 'react'
import { CashFlowTable } from '../components/treasury/CashFlowTable'
import { ClosingBalanceSection } from '../components/treasury/ClosingBalanceSection'
import { FiltersPanel } from '../components/treasury/FiltersPanel'
import { FiltersToolbar } from '../components/treasury/FiltersToolbar'
import { PageHeader } from '../components/treasury/PageHeader'
import { PageTabs } from '../components/treasury/PageTabs'
import { StatusBar } from '../components/treasury/StatusBar'
import { RotateCcwIcon, UploadIcon } from '../components/icons'
import { CASH_FLOW_GROUPS, getWeekColumns, ROW_CATEGORY_BY_ID, ROW_LABEL_BY_ID, weeksInMonth } from '../components/treasury/mockData'
import { computeCashFlowSummaries } from '../components/treasury/cashFlowSummaries'
import { exportMatrixToXlsx } from '../components/treasury/exportMatrix'
import type { DayColumn, FlowCategory } from '../components/treasury/types'
import { runHorizonProjection, summarizeProjection, type HorizonProjectionResult, type ProjectedDay } from '../lib/forecast/projection'
import {
  createExponentialSmoothingModel,
  createHoltWintersModel,
  createJoursOuvresModel,
  createWeightedByRecencyModel,
  type ForecastModel,
  type SeriesPoint,
} from '../lib/forecast/models'
import { parseTresorerieWorkbook, type ParsedTresorerieWorkbook } from '../lib/forecast/parseTresorerieXlsx'
import { usePredictionSource, savePredictionSource, clearPredictionSource } from '../lib/predictionSourceStore'
import { computePeriodAverageBalance, useReservePeriods } from '../lib/reservesCalendar'
import { computeBalanceSeries, DEFAULT_OPENING_BALANCE } from '../components/treasury/useClosingBalanceSeries'

const TABS = [
  { id: 'detail', label: 'Vue détaillée' },
  { id: 'mensuel', label: 'Mensuel' },
  { id: 'annuel', label: 'Annuel' },
  { id: 'comparatif', label: 'Comparatif' },
]

const DEFAULT_RESERVE_REQUIREMENT = 40_000_000_000

// Fixed by the business rule this page implements, not user-editable: the
// uploaded "PLAN DE TRESORERIE" export covers 02/03/2026 → 25/07/2026 (real
// data), and the treasury wants a full-year view where everything up to
// 30/06 is shown as-is (real) and everything from 01/07 to 31/12 is the
// selected model's blind projection — see runHorizonProjection's header for
// why it can keep forecasting past the file's own last date.
const HISTORY_START = '2026-03-02'
const CUTOFF_DATE = '2026-06-30'
const HORIZON_END = '2026-12-31'

const MODEL_ALPHA = 0.3
const FAIL_THRESHOLD_PCT = 10

type ModelId = 'calendar-aware' | 'weighted-recency' | 'exponential-smoothing' | 'holt-winters'

// "Jours ouvrés" (calendar-aware) is a display alias for model 1
// (weighted-recency) as of the Phase 2 rebuild — see createJoursOuvresModel's
// doc comment. Both entries stay in the dropdown for continuity, but they now
// compute identically; kept as two MODELS_TO_COMPARE entries (distinct ids)
// so the scorecards/model-comparison dictionary keying still works.
const MODELS_TO_COMPARE: { id: ModelId; label: string; build: () => ForecastModel }[] = [
  { id: 'holt-winters', label: 'Holt-Winters (tendance + saisonnalité)', build: () => createHoltWintersModel() },
  { id: 'calendar-aware', label: 'Jours ouvrés', build: () => createJoursOuvresModel() },
  { id: 'weighted-recency', label: 'Moyenne pondérée par quantième', build: () => createWeightedByRecencyModel() },
  { id: 'exponential-smoothing', label: 'Lissage exponentiel', build: () => createExponentialSmoothingModel(MODEL_ALPHA) },
]

function isoToLocalDate(iso: string): Date {
  const [y, m, d] = iso.split('-').map(Number)
  return new Date(y, m - 1, d)
}

function addDaysIso(iso: string, days: number): string {
  const d = isoToLocalDate(iso)
  d.setDate(d.getDate() + days)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

const WEEKDAY_NAMES_BY_GETDAY = ['Dimanche', 'Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi']

/** One column per calendar day from `startIso` to `endIso` (inclusive). */
function buildDayRangeColumns(startIso: string, endIso: string): DayColumn[] {
  const columns: DayColumn[] = []
  let cursor = startIso
  while (cursor <= endIso) {
    const d = isoToLocalDate(cursor)
    columns.push({
      key: cursor,
      weekday: WEEKDAY_NAMES_BY_GETDAY[d.getDay()],
      date: d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' }),
    })
    cursor = addDaysIso(cursor, 1)
  }
  return columns
}

// The full displayed range never changes (fixed by the business rule above),
// so it's computed once at module load rather than recomputed per render.
const WIDE_COLUMNS = buildDayRangeColumns(HISTORY_START, HORIZON_END)

// Whether a given date is in the forecast horizon at all — used for the
// aggregate closing balance, which is still a genuine forecast even though
// only exploitation rows are individually modeled (see
// PREDICTED_FLAGS_WIDE_BY_GROUP below): its value differs from a flat
// carry-forward because the exploitation rows feeding it really are
// projected.
const HORIZON_FLAGS_WIDE = WIDE_COLUMNS.map((c) => c.key > CUTOFF_DATE)

// Only "Flux d'Exploitation" rows are forecast — the source file's
// investissement/financement rubriques are 60-100% blank (see the blank-cell
// audit), so running a model on them produces noise, not a prediction. Those
// rows stay real/0-filled for the whole range instead (see
// displayWideValuesByRow), and render as real (black), never predicted
// (purple), past the cutoff.
const PREDICTED_FLAGS_WIDE_BY_GROUP: Record<string, boolean[]> = Object.fromEntries(
  CASH_FLOW_GROUPS.map((group) => [group.id, group.category === 'exploitation' ? HORIZON_FLAGS_WIDE : WIDE_COLUMNS.map(() => false)]),
)

// Within "Flux d'Exploitation" itself, these 6 rubriques are neutralised —
// forecast is a hard zero, the model is never called for them. Rationale:
// they're populated on fewer than 40% of business days in the source file
// (see the blank-cell audit) and are event-driven — a one-off exceptional
// entry or a manual saisie field — not a recurring flow with a real pattern
// to extrapolate. Modeling them the same way as e.g. RETROCESSION would just
// fit noise. Single named constant so this policy lives in exactly one place
// rather than scattered literal rowId checks.
const NEUTRALIZED_ROW_IDS = [
  'retours-fonds-beac', // row 8  — RETOURS DE FONDS ET REGULS BEAC SUR PREFINANCEMENT
  'previsions-entree-exceptionnelle', // row 12 — Prévisions d'entrée exceptionelle
  'autres-entrees', // row 13 — Autres (in)
  'retrait-agence-1', // row 23 — Retrait agence
  'prevision-sortie-exceptionnelle', // row 24 — Prévisions de sortie exceptionnelle
  'autres-sorties', // row 25 — Autres (out)
] as const

// A neutralised row is never "predicted" in the purple/hover sense — it's
// shown as real (black), hard-zero, for the whole forecast horizon. Used as
// a per-row override on top of PREDICTED_FLAGS_WIDE_BY_GROUP (which still
// says "exploitation = predicted" at the group/section level, correctly,
// since those sums do mix genuinely-modeled rows with these hard zeros).
const NEVER_PREDICTED_FLAGS_WIDE = WIDE_COLUMNS.map(() => false)
const PREDICTED_FLAG_OVERRIDES_BY_ROW: Record<string, boolean[]> = Object.fromEntries(
  NEUTRALIZED_ROW_IDS.map((rowId) => [rowId, NEVER_PREDICTED_FLAGS_WIDE]),
)

/** Re-indexes a values array computed against `fullColumns` down to just `targetColumns` (by matching ISO date keys). */
function sliceForColumns<T>(fullColumns: DayColumn[], fullValues: T[], targetColumns: DayColumn[], fallback: T): T[] {
  const indexByKey = new Map(fullColumns.map((c, i) => [c.key, i]))
  return targetColumns.map((c) => {
    const idx = indexByKey.get(c.key)
    return idx !== undefined ? (fullValues[idx] ?? fallback) : fallback
  })
}

/** Masks a fully-computed numeric array to null past `lastKnownDate` — used to turn a 0-filled internal sum into an honest "no real data here" for display/hover. */
function maskBeyond(values: number[], columns: DayColumn[], lastKnownDate: string): (number | null)[] {
  return values.map((v, i) => (columns[i].key <= lastKnownDate ? v : null))
}

function mapValues<T, U>(record: Record<string, T>, fn: (value: T) => U): Record<string, U> {
  return Object.fromEntries(Object.entries(record).map(([k, v]) => [k, fn(v)]))
}

const DIACRITIC_MARKS = new RegExp('[̀-ͯ]', 'g')

function normalizeLabel(label: string): string {
  return label
    .normalize('NFD')
    .replace(DIACRITIC_MARKS, '')
    .replace(/[^A-Z0-9]/gi, '')
    .toUpperCase()
}

// The app disambiguates in/out rows that share a base name with a "(entrant)"
// / "(sortant)" suffix (e.g. "Rétrocession (entrant)") — the source file
// never does, it relies on which section the row sits in instead. Stripped
// before matching so this systematic difference doesn't block a real match.
function stripDirectionSuffix(label: string): string {
  return label.replace(/\s*\((entrant|sortant)\)\s*$/i, '')
}

// A handful of rows are worded differently enough in the source file that
// stripping the direction suffix still isn't enough. Kept as an explicit,
// auditable list rather than fuzzy matching, which risks silently attaching
// the wrong row's numbers.
const APP_LABEL_ALIASES: Partial<Record<string, string>> = {
  'frais-retrocession': 'FRAIS / RETROCESSION',
  // The rest are spelling/pluralization quirks specific to the bank's own
  // "PLAN DE TRESORERIE" template (verified against DONNEES PROJECTION
  // 1.xlsx) — worth aliasing since the same template repeats on every
  // export, unlike a one-off typo.
  'previsions-entree-exceptionnelle': "Prévisions d'entrée exceptionelle", // sic — template omits the second "n"
  'credocs-echoir': 'Crédocs à écheoir dans 1 mois non débités à la BEAC', // sic — template says "écheoir"
  'prevision-sortie-exceptionnelle': 'Prévisions de sortie exceptionnelle', // sic — template uses the plural
  'remboursement-refinancement-autre-institutions':
    "Rembourssement sur Refinancement obtenu d'autre institutions financières", // sic — template double-s's "Rembourssement"
}

// "Autres" appears twice in the source template with the exact same literal
// label — once under the entrées section (row 13), once under sorties (row
// 25) — so normalizing collapses them to the same key. Verified against
// DONNEES PROJECTION 1.xlsx that both occurrences carry real, different,
// nonzero data (not a case where dropping the match was harmless): the
// entrées one always appears first in the sheet (occurrence 0), the sorties
// one second (occurrence 1) — a stable structural fact of this template
// (entrées section before sorties section), not a guess.
const DUPLICATE_LABEL_OCCURRENCE_INDEX: Partial<Record<string, number>> = {
  'autres-entrees': 0,
  'autres-sorties': 1,
}

const ROW_IDS = Object.keys(ROW_LABEL_BY_ID)

/**
 * Production prediction dashboard (formerly a "Phase test" harness — see git
 * history for the old comparison-only version). One job: given an uploaded
 * "PLAN DE TRESORERIE" export, show the real cash-flow matrix from
 * HISTORY_START to CUTOFF_DATE, then the selected model's blind projection
 * from CUTOFF_DATE to HORIZON_END — every rubrique predicted individually
 * (never a real value from inside or after the cutoff — same no-leakage
 * guarantee as runHorizonProjection), with subtotals/totals/closing balance
 * computed as pure arithmetic on top, exactly like the real Projection page.
 *
 * Predicted cells render on a white background with purple text and are
 * locked (a prediction isn't hand-edited); hovering one reveals the real
 * value alongside the prediction — when the file actually has one (it
 * covers up to its own last date, e.g. 25/07), otherwise the tooltip says so
 * explicitly rather than showing a misleading 0.
 */
export function ProjectionTestPage() {
  const source = usePredictionSource()
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [parseError, setParseError] = useState<string | null>(null)

  const handleFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    setParseError(null)
    try {
      const workbook = await parseTresorerieWorkbook(file)
      savePredictionSource(file.name, workbook)
    } catch (err) {
      console.error('Failed to parse trésorerie file', err)
      setParseError(err instanceof Error ? err.message : 'Impossible de lire ce fichier.')
    }
  }

  const uploadInput = (
    <input ref={fileInputRef} type="file" accept=".xlsx,.xls" onChange={handleFileSelected} className="hidden" />
  )

  if (!source) {
    return (
      <div className="flex flex-1 flex-col overflow-hidden bg-white/60">
        <PageHeader title="Prévision de trésorerie" badge="Prévision" />
        {uploadInput}
        <div className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center">
          <span className="flex h-12 w-12 items-center justify-center rounded-full bg-purple-100 text-purple-600">
            <UploadIcon className="h-5 w-5" />
          </span>
          <h2 className="text-[13px] font-bold text-neutral-900">Importer le plan de trésorerie</h2>
          <p className="max-w-md text-[11px] leading-relaxed text-neutral-500">
            Importez un export « PLAN DE TRESORERIE » (.xlsx) pour afficher l'historique réel du{' '}
            {addDaysIso(HISTORY_START, 0).split('-').reverse().join('/')} au {CUTOFF_DATE.split('-').reverse().join('/')}, puis
            la prévision — selon le modèle choisi — jusqu'au {HORIZON_END.split('-').reverse().join('/')}.
          </p>
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="flex items-center gap-1.5 rounded bg-brand-red px-3.5 py-1.5 text-[11px] font-semibold text-white hover:bg-brand-red-dark"
          >
            <UploadIcon className="h-3.5 w-3.5" />
            Importer un fichier
          </button>
          {parseError && <span className="text-[10px] font-semibold text-red-600">{parseError}</span>}
          <p className="text-[9.5px] text-neutral-400">
            Le fichier est conservé sur cet appareil (mémoire locale du navigateur) pour être retrouvé au prochain
            chargement de la page — pas encore partagé entre postes via SharePoint.
          </p>
        </div>
      </div>
    )
  }

  return (
    <PredictionGrid
      workbook={source.workbook}
      fileName={source.fileName}
      parseError={parseError}
      onReplaceFile={() => fileInputRef.current?.click()}
      onClearFile={() => clearPredictionSource()}
      uploadInput={uploadInput}
    />
  )
}

interface PredictionGridProps {
  workbook: ParsedTresorerieWorkbook
  fileName: string
  parseError: string | null
  onReplaceFile: () => void
  onClearFile: () => void
  uploadInput: React.ReactNode
}

function PredictionGrid({ workbook, fileName, parseError, onReplaceFile, onClearFile, uploadInput }: PredictionGridProps) {
  const [activeTab, setActiveTab] = useState('detail')
  // Land the grid on the cutoff so the real → predicted transition is visible immediately.
  const defaultViewDate = addDaysIso(CUTOFF_DATE, 1)
  const [year, setYear] = useState(() => Number(defaultViewDate.slice(0, 4)))
  const [month, setMonth] = useState(() => Number(defaultViewDate.slice(5, 7)) - 1)
  const [week, setWeek] = useState(1)
  const [activeCategories, setActiveCategories] = useState<Set<FlowCategory>>(
    new Set(['exploitation', 'investissement', 'financement']),
  )
  const [openingBalance] = useState(DEFAULT_OPENING_BALANCE)
  const [reserveRequirement, setReserveRequirement] = useState(DEFAULT_RESERVE_REQUIREMENT)
  const [selectedModelId, setSelectedModelId] = useState<ModelId>('calendar-aware')
  // The 6 neutralised (event-driven, never modeled) rows: the file actually
  // has real data for them through fileLastDate (25/07) — 'zero' hides it
  // and always shows 0 for the whole forecast period regardless; 'real'
  // shows the file's actual value wherever it has one, falling back to 0
  // only past fileLastDate, where nothing exists to show. Doesn't touch the
  // scorecards above (they forecast the closing balance directly as its own
  // series, never by summing per-row model output).
  const [unpredictableRowsMode, setUnpredictableRowsMode] = useState<'zero' | 'real'>('zero')

  // Historical (pre-cutoff) values are editable — a correction here feeds
  // straight into whichever model is selected, since it seeds from
  // realNumericWideValuesByRow below. Never written back to the uploaded
  // file itself, just layered on top in memory: switching files or clicking
  // "Réinitialiser mes modifications" drops it. Predicted (post-cutoff)
  // cells stay locked regardless — a prediction is computed, not typed in;
  // fixing the real input is how you fix a prediction you don't trust.
  const [localOverrides, setLocalOverrides] = useState<Record<string, Record<string, number>>>({})
  useEffect(() => {
    setLocalOverrides({})
  }, [workbook])
  const hasLocalEdits = Object.keys(localOverrides).length > 0

  const handleLocalEdit = (rowId: string, dayIndex: number, value: number) => {
    const column = viewedColumns[dayIndex]
    if (!column) return
    setLocalOverrides((prev) => ({
      ...prev,
      [rowId]: { ...(prev[rowId] ?? {}), [column.key]: value },
    }))
  }

  // One real date->value map per file row, keyed by its normalized label —
  // grouping every OCCURRENCE of a repeated label together (e.g. "Autres"
  // appears once per in/out section, in both the app and the file) rather
  // than dropping the collision outright. lookupFileSeries below only
  // resolves a multi-occurrence label to one specific occurrence when
  // DUPLICATE_LABEL_OCCURRENCE_INDEX names which one for that rowId —
  // otherwise it's left unmatched, exactly as before, rather than risking
  // the wrong series.
  const fileSeriesByNormalizedLabel = useMemo(() => {
    const map = new Map<string, Map<string, number>[]>()
    for (const row of workbook.rows) {
      const key = normalizeLabel(row.label)
      const byDate = new Map<string, number>()
      workbook.dates.forEach((date, i) => {
        const value = row.values[i]
        if (value !== null) byDate.set(date, value)
      })
      const occurrences = map.get(key) ?? []
      occurrences.push(byDate)
      map.set(key, occurrences)
    }
    return map
  }, [workbook])

  const lookupFileSeries = (rowId: string): Map<string, number> | null => {
    const alias = APP_LABEL_ALIASES[rowId]
    const key = normalizeLabel(alias ?? stripDirectionSuffix(ROW_LABEL_BY_ID[rowId]))
    const occurrences = fileSeriesByNormalizedLabel.get(key)
    if (!occurrences) return null
    if (occurrences.length === 1) return occurrences[0]
    const occurrenceIndex = DUPLICATE_LABEL_OCCURRENCE_INDEX[rowId]
    return occurrenceIndex !== undefined ? (occurrences[occurrenceIndex] ?? null) : null
  }

  const matchedFileRowCount = useMemo(
    () => ROW_IDS.filter((rowId) => lookupFileSeries(rowId) !== null).length,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [fileSeriesByNormalizedLabel],
  )

  // The last date the file actually has real data for — real coverage past
  // the cutoff (07/01 → this date) is what a predicted cell can be compared
  // against on hover; beyond it, "réel" is genuinely unknown.
  const fileLastDate = useMemo(() => {
    const sorted = [...workbook.dates].sort()
    return sorted[sorted.length - 1] ?? CUTOFF_DATE
  }, [workbook.dates])

  // A month is NOT always 4 weeks under this Monday-aligned grid — see
  // mockData.ts's weeksInMonth doc comment.
  const weekCount = useMemo(() => weeksInMonth(year, month), [year, month])
  const displayWeek = Math.min(week, weekCount)
  const viewedColumns = useMemo(() => getWeekColumns(year, month, displayWeek), [year, month, displayWeek])

  // Real values for every rubrique across the whole displayed range, 0-filled
  // where the file has no data — this is the GROUND TRUTH used to seed every
  // model and to compute the real subtotals/closing balance shown on hover
  // (masked to null past fileLastDate, see maskBeyond) and scored in the
  // scorecards. A local edit only overrides it up to CUTOFF_DATE (a
  // correction to real/training data, which should legitimately change
  // everything downstream) — an edit on a forecast-period cell (the
  // unpredictable-rows use case, see displayWideValuesByRow) must NOT leak
  // in here, or "Réel" on hover would start showing the user's own guess
  // back at them instead of the file's actual value.
  const realNumericWideValuesByRow = useMemo(() => {
    const out: Record<string, number[]> = {}
    for (const rowId of ROW_IDS) {
      const fileMap = lookupFileSeries(rowId)
      const overrides = localOverrides[rowId]
      out[rowId] = WIDE_COLUMNS.map((c) => {
        if (c.key <= CUTOFF_DATE && overrides?.[c.key] !== undefined) return overrides[c.key]
        return fileMap?.get(c.key) ?? 0
      })
    }
    return out
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fileSeriesByNormalizedLabel, localOverrides])

  const compareWideValuesByRow = useMemo(
    () => mapValues(realNumericWideValuesByRow, (arr) => maskBeyond(arr, WIDE_COLUMNS, fileLastDate)),
    [realNumericWideValuesByRow, fileLastDate],
  )

  const { sectionSummaries: realWideSectionSummariesRaw, groupTotals: realWideGroupTotalsRaw } = useMemo(
    () => computeCashFlowSummaries(realNumericWideValuesByRow, WIDE_COLUMNS.length),
    [realNumericWideValuesByRow],
  )

  const realClosingBalanceWideRaw = useMemo(() => {
    return computeBalanceSeries(realWideGroupTotalsRaw, WIDE_COLUMNS.length, openingBalance).closingBalance
  }, [realWideGroupTotalsRaw, openingBalance])

  const compareSectionSummariesWide = useMemo(
    () => mapValues(realWideSectionSummariesRaw, (arr) => maskBeyond(arr, WIDE_COLUMNS, fileLastDate)),
    [realWideSectionSummariesRaw, fileLastDate],
  )
  const compareGroupTotalsWide = useMemo(
    () => mapValues(realWideGroupTotalsRaw, (arr) => maskBeyond(arr, WIDE_COLUMNS, fileLastDate)),
    [realWideGroupTotalsRaw, fileLastDate],
  )
  const compareClosingBalanceWide = useMemo(
    () => maskBeyond(realClosingBalanceWideRaw, WIDE_COLUMNS, fileLastDate),
    [realClosingBalanceWideRaw, fileLastDate],
  )

  // Every rubrique's blended (real up to cutoff, model-projected after)
  // values for ONE given model — the same bottom-up logic regardless of
  // which model, so it's computed once here and reused both for the grid
  // (the currently selected model only) and for the scorecards (all 4
  // models, so the WAPE shown there is the WAPE of what would actually be
  // displayed if that model were selected — not a separate calculation).
  const buildBlendedValuesForModel = (model: ForecastModel): Record<string, number[]> => {
    const out: Record<string, number[]> = {}
    for (const rowId of ROW_IDS) {
      const realArr = realNumericWideValuesByRow[rowId] ?? []

      // Only exploitation rows are forecast (see PREDICTED_FLAGS_WIDE_BY_GROUP) —
      // investissement/financement rows are never predicted, so they're
      // editable for the whole range including the forecast period; unlike
      // realNumericWideValuesByRow (ground truth only), a forecast-period
      // edit here is exactly the point (fill in what you know), so it's
      // read straight from localOverrides + the file, not through realArr.
      if (ROW_CATEGORY_BY_ID[rowId] !== 'exploitation') {
        const fileMap = lookupFileSeries(rowId)
        const overrides = localOverrides[rowId]
        out[rowId] = WIDE_COLUMNS.map((c) => overrides?.[c.key] ?? fileMap?.get(c.key) ?? 0)
        continue
      }

      // Neutralised rows (see NEUTRALIZED_ROW_IDS): real up to the cutoff;
      // past it, never THIS model (it's event-driven, not statistically
      // forecastable) — "Rubriques imprévisibles" picks 0 or the file's
      // own real value (fileLastDate), overridable by a manual entry either way.
      if ((NEUTRALIZED_ROW_IDS as readonly string[]).includes(rowId)) {
        const overrides = localOverrides[rowId]
        const fileMap = unpredictableRowsMode === 'real' ? lookupFileSeries(rowId) : null
        out[rowId] = WIDE_COLUMNS.map((c, i) => {
          if (c.key <= CUTOFF_DATE) return realArr[i] ?? 0
          return overrides?.[c.key] ?? fileMap?.get(c.key) ?? 0
        })
        continue
      }

      const seedSeries: SeriesPoint[] = WIDE_COLUMNS.filter((c) => c.key <= CUTOFF_DATE).map((c, i) => ({
        date: c.key,
        value: realArr[i] ?? 0,
      }))
      let predictedByDate = new Map<string, number>()
      try {
        const result = runHorizonProjection(seedSeries, CUTOFF_DATE, HORIZON_END, [model])
        predictedByDate = new Map(result.days.map((d) => [d.date, d.forecasts[model.id]]))
      } catch (err) {
        console.error('Projection failed for row', rowId, err)
      }
      out[rowId] = WIDE_COLUMNS.map((c, i) => {
        if (c.key <= CUTOFF_DATE) return realArr[i] ?? 0
        return predictedByDate.get(c.key) ?? realArr[i] ?? 0
      })
    }
    return out
  }

  /** openingBalance + cumulative sum of the 3 group totals — same formula for the grid's own closing balance and every model's scorecard. */
  const closingBalanceFromValues = (values: Record<string, number[]>): number[] => {
    const { groupTotals } = computeCashFlowSummaries(values, WIDE_COLUMNS.length)
    return computeBalanceSeries(groupTotals, WIDE_COLUMNS.length, openingBalance).closingBalance
  }

  // Blended values for all 4 models at once — the grid picks out
  // selectedModelId's; the scorecards score every one of them, each against
  // its OWN bottom-up closing balance, so switching "Rubriques imprévisibles"
  // (or editing a cell) changes every scorecard exactly the way it changes the grid.
  const blendedValuesByModelId = useMemo(() => {
    const out: Partial<Record<ModelId, Record<string, number[]>>> = {}
    for (const m of MODELS_TO_COMPARE) out[m.id] = buildBlendedValuesForModel(m.build())
    return out as Record<ModelId, Record<string, number[]>>
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [realNumericWideValuesByRow, localOverrides, fileSeriesByNormalizedLabel, unpredictableRowsMode])

  const displayWideValuesByRow = blendedValuesByModelId[selectedModelId]

  // The three-model comparison feeding the scorecards — each model's OWN
  // bottom-up closing balance (same one the grid would show if that model
  // were selected), scored only over the window where the file's real data
  // actually lets us check (CUTOFF_DATE → fileLastDate). Built as a
  // HorizonProjectionResult-shaped object so it can reuse summarizeProjection
  // unchanged, even though these values didn't come from a single
  // runHorizonProjection call — they're the per-model-summed grid output.
  const modelComparison = useMemo(() => {
    if (fileLastDate <= CUTOFF_DATE) return null
    const closingBalanceByModelId: Partial<Record<ModelId, number[]>> = {}
    for (const m of MODELS_TO_COMPARE) closingBalanceByModelId[m.id] = closingBalanceFromValues(blendedValuesByModelId[m.id])

    const days: ProjectedDay[] = WIDE_COLUMNS.map((c, i) => {
      const forecasts: Record<string, number> = {}
      for (const m of MODELS_TO_COMPARE) forecasts[m.id] = closingBalanceByModelId[m.id]?.[i] ?? NaN
      return { date: c.key, actual: compareClosingBalanceWide[i] ?? null, forecasts }
    }).filter((d) => d.date > CUTOFF_DATE && d.date <= fileLastDate)
    const result: HorizonProjectionResult = { cutoffDate: CUTOFF_DATE, endDate: fileLastDate, days }
    const models = MODELS_TO_COMPARE.map((m) => m.build())
    return summarizeProjection(result, models, FAIL_THRESHOLD_PCT)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [blendedValuesByModelId, compareClosingBalanceWide, fileLastDate])

  const bestModel =
    modelComparison && modelComparison.length > 0
      ? [...modelComparison].filter((s) => Number.isFinite(s.wape)).sort((a, b) => a.wape - b.wape)[0]
      : null

  const visibleGroups = CASH_FLOW_GROUPS.filter((group) => activeCategories.has(group.category))

  const { sectionSummaries: blendedWideSectionSummaries, groupTotals: blendedWideGroupTotals } = useMemo(
    () => computeCashFlowSummaries(displayWideValuesByRow, WIDE_COLUMNS.length),
    [displayWideValuesByRow],
  )

  const blendedClosingBalanceWide = useMemo(
    () => closingBalanceFromValues(displayWideValuesByRow),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [displayWideValuesByRow, openingBalance],
  )

  /** "Solde d'ouverture BEAC" per column — each day's own opening (the previous
   * day's closing balance), not just the single `openingBalance` constant
   * repeated. Mirrors useClosingBalanceSeries's `openingBalance` field. */
  const blendedOpeningBalanceWide = useMemo(() => {
    const { groupTotals } = computeCashFlowSummaries(displayWideValuesByRow, WIDE_COLUMNS.length)
    return computeBalanceSeries(groupTotals, WIDE_COLUMNS.length, openingBalance).openingBalance
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [displayWideValuesByRow, openingBalance])

  // Narrow (viewed-week) slices for the grid.
  const values = useMemo(() => {
    const out: Record<string, number[]> = {}
    for (const [rowId, arr] of Object.entries(displayWideValuesByRow)) out[rowId] = sliceForColumns(WIDE_COLUMNS, arr, viewedColumns, 0)
    return out
  }, [displayWideValuesByRow, viewedColumns])

  const compareValues = useMemo(() => {
    const out: Record<string, (number | null)[]> = {}
    for (const [rowId, arr] of Object.entries(compareWideValuesByRow)) out[rowId] = sliceForColumns(WIDE_COLUMNS, arr, viewedColumns, null)
    return out
  }, [compareWideValuesByRow, viewedColumns])

  const sectionSummaries = useMemo(() => {
    const out: Record<string, number[]> = {}
    for (const [id, arr] of Object.entries(blendedWideSectionSummaries)) out[id] = sliceForColumns(WIDE_COLUMNS, arr, viewedColumns, 0)
    return out
  }, [blendedWideSectionSummaries, viewedColumns])

  const compareSectionSummaries = useMemo(() => {
    const out: Record<string, (number | null)[]> = {}
    for (const [id, arr] of Object.entries(compareSectionSummariesWide)) out[id] = sliceForColumns(WIDE_COLUMNS, arr, viewedColumns, null)
    return out
  }, [compareSectionSummariesWide, viewedColumns])

  const groupTotals = useMemo(() => {
    const out: Record<string, number[]> = {}
    for (const [id, arr] of Object.entries(blendedWideGroupTotals)) out[id] = sliceForColumns(WIDE_COLUMNS, arr, viewedColumns, 0)
    return out
  }, [blendedWideGroupTotals, viewedColumns])

  const compareGroupTotals = useMemo(() => {
    const out: Record<string, (number | null)[]> = {}
    for (const [id, arr] of Object.entries(compareGroupTotalsWide)) out[id] = sliceForColumns(WIDE_COLUMNS, arr, viewedColumns, null)
    return out
  }, [compareGroupTotalsWide, viewedColumns])

  const closingBalance = useMemo(
    () => sliceForColumns(WIDE_COLUMNS, blendedClosingBalanceWide, viewedColumns, 0),
    [blendedClosingBalanceWide, viewedColumns],
  )
  const openingBalanceByDay = useMemo(
    () => sliceForColumns(WIDE_COLUMNS, blendedOpeningBalanceWide, viewedColumns, 0),
    [blendedOpeningBalanceWide, viewedColumns],
  )
  const compareClosingBalance = useMemo(
    () => sliceForColumns(WIDE_COLUMNS, compareClosingBalanceWide, viewedColumns, null),
    [compareClosingBalanceWide, viewedColumns],
  )
  // Closing balance: still a genuine forecast past the cutoff (exploitation
  // rows really are projected), so it keeps the simple "past cutoff" flag.
  const predictedFlags = useMemo(() => sliceForColumns(WIDE_COLUMNS, HORIZON_FLAGS_WIDE, viewedColumns, false), [viewedColumns])
  // The grid: per-group, so investissement/financement render as real (never purple) past the cutoff.
  const predictedFlagsByGroup = useMemo(
    () => mapValues(PREDICTED_FLAGS_WIDE_BY_GROUP, (arr) => sliceForColumns(WIDE_COLUMNS, arr, viewedColumns, false)),
    [viewedColumns],
  )
  // Per-row override on top of the group-level flag above: the 6 neutralised
  // rubriques stay real (never purple) even though their group (exploitation)
  // is otherwise predicted past the cutoff.
  const predictedFlagOverridesByRow = useMemo(
    () => mapValues(PREDICTED_FLAG_OVERRIDES_BY_ROW, (arr) => sliceForColumns(WIDE_COLUMNS, arr, viewedColumns, false)),
    [viewedColumns],
  )

  // "Moyenne de solde BEAC" resets to a fresh running average at the start of
  // each réserve obligatoire période — computed over the full WIDE range
  // (already spans HISTORY_START..HORIZON_END, well beyond any période) so
  // it stays correct across week navigation, then sliced to the viewed week.
  const reservePeriods = useReservePeriods()
  const averageBalanceWide = useMemo(
    () => computePeriodAverageBalance(WIDE_COLUMNS.map((c) => c.key), blendedClosingBalanceWide, reservePeriods),
    [blendedClosingBalanceWide, reservePeriods],
  )
  const averageBalance = useMemo(
    () => sliceForColumns(WIDE_COLUMNS, averageBalanceWide, viewedColumns, 0),
    [averageBalanceWide, viewedColumns],
  )
  // Flags "Solde de clôture BEAC" in yellow on a période's last constitution day.
  const periodEndFlags = useMemo(
    () => viewedColumns.map((column) => reservePeriods.some((p) => p.fin === column.key)),
    [viewedColumns, reservePeriods],
  )
  // Écart = Moyenne de solde BEAC − Réserve obligatoire, matching the
  // reference workbook (period average, not the daily balance).
  const gap = useMemo(() => averageBalance.map((avg) => avg - reserveRequirement), [averageBalance, reserveRequirement])

  const handleExport = () => {
    const modelLabel = MODELS_TO_COMPARE.find((m) => m.id === selectedModelId)?.label ?? selectedModelId
    const periodLabel = `Semaine ${displayWeek} — ${viewedColumns[0]?.date ?? ''} au ${viewedColumns[viewedColumns.length - 1]?.date ?? ''} — modèle : ${modelLabel} — historique ${HISTORY_START} → ${CUTOFF_DATE} — prévision → ${HORIZON_END}`
    const monthSlug = String(month + 1).padStart(2, '0')
    exportMatrixToXlsx(
      {
        groups: visibleGroups,
        columns: viewedColumns,
        values,
        sectionSummaries,
        groupTotals,
        openingBalance: openingBalanceByDay,
        closingBalance,
        reserveRequirement: viewedColumns.map(() => reserveRequirement),
        averageBalance,
        gap,
        periodLabel,
      },
      `Prevision_${selectedModelId}_${year}-${monthSlug}_S${displayWeek}.xlsx`,
    )
  }

  const toggleCategory = (category: FlowCategory) => {
    setActiveCategories((current) => {
      const next = new Set(current)
      if (next.has(category)) next.delete(category)
      else next.add(category)
      return next
    })
  }

  const resetFilters = () => {
    setActiveCategories(new Set(['exploitation', 'investissement', 'financement']))
    setYear(Number(defaultViewDate.slice(0, 4)))
    setMonth(Number(defaultViewDate.slice(5, 7)) - 1)
    setWeek(1)
  }

  const nfFull = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 })
  const nfPct = new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  const frDate = (iso: string) => iso.split('-').reverse().join('/')

  return (
    <div className="flex flex-1 flex-col overflow-hidden bg-white/60">
      <PageHeader title="Prévision de trésorerie" badge="Prévision" onExport={handleExport} />
      {uploadInput}
      <PageTabs tabs={TABS} activeTab={activeTab} onTabChange={setActiveTab} />
      <FiltersToolbar week={displayWeek} weekCount={weekCount} onWeekChange={setWeek} onRefresh={() => {}} />

      <div className="flex flex-wrap items-end gap-3 border-b border-purple-200 bg-purple-50 px-4 py-1.5">
        <label className="flex flex-col gap-0.5 text-[10.5px] text-neutral-700">
          <span className="font-semibold uppercase tracking-wide text-purple-800">Modèle de prévision</span>
          <select
            value={selectedModelId}
            onChange={(e) => setSelectedModelId(e.target.value as ModelId)}
            className="rounded border border-purple-300 bg-white px-2 py-1 text-[10.5px] outline-none focus:border-purple-500"
          >
            {MODELS_TO_COMPARE.map((m) => (
              <option key={m.id} value={m.id}>
                {m.label}
              </option>
            ))}
          </select>
        </label>

        <label className="flex flex-col gap-0.5 text-[10.5px] text-neutral-700">
          <span className="font-semibold uppercase tracking-wide text-purple-800">Rubriques imprévisibles</span>
          <select
            value={unpredictableRowsMode}
            onChange={(e) => setUnpredictableRowsMode(e.target.value as 'zero' | 'real')}
            title="Les 6 rubriques événementielles jamais modélisées (Retrait agence, Prévisions exceptionnelles, RETOURS DE FONDS, Autres) — comment les traiter du 01/07 au 31/12."
            className="rounded border border-purple-300 bg-white px-2 py-1 text-[10.5px] outline-none focus:border-purple-500"
          >
            <option value="zero">À zéro (actuel)</option>
            <option value="real">Valeurs réelles du fichier</option>
          </select>
        </label>

        <button
          type="button"
          onClick={onReplaceFile}
          className="flex items-center gap-1.5 rounded border border-purple-300 bg-white px-2.5 py-1 text-[10.5px] font-semibold text-purple-800 hover:bg-purple-100"
        >
          <UploadIcon className="h-3 w-3" />
          Changer le fichier
        </button>
        <button
          type="button"
          onClick={onClearFile}
          title="Retire le fichier importé et réinitialise le modèle, la vue et les filtres à leurs valeurs par défaut."
          className="flex items-center gap-1.5 rounded border border-brand-red/40 bg-white px-2.5 py-1 text-[10.5px] font-semibold text-brand-red hover:bg-brand-red/10"
        >
          <RotateCcwIcon className="h-3 w-3" />
          Réinitialiser la simulation
        </button>

        <span className="text-[10px] text-purple-700">
          {fileName} · {matchedFileRowCount} rubrique(s) reconnue(s) sur {ROW_IDS.length} · données du {frDate(HISTORY_START)} au{' '}
          {frDate(fileLastDate)}
        </span>
        {hasLocalEdits && (
          <button
            type="button"
            onClick={() => setLocalOverrides({})}
            className="text-[10px] font-medium text-purple-700 underline hover:text-purple-900"
          >
            Annuler mes modifications
          </button>
        )}
        {parseError && <span className="text-[10px] font-semibold text-red-600">{parseError}</span>}
      </div>

      {matchedFileRowCount === 0 && (
        <div className="border-b border-amber-200 bg-amber-50 px-4 py-1 text-[10px] text-amber-800">
          Aucune rubrique du fichier ne correspond aux libellés de cette page — vérifie qu'il s'agit bien d'un export « PLAN
          DE TRESORERIE ».
        </div>
      )}

      {modelComparison && (
        <div className="grid grid-cols-4 gap-2 border-b border-neutral-200 bg-white px-4 py-2">
          {modelComparison.map((s) => (
            <div
              key={s.modelId}
              className={`rounded border p-2 ${s.modelId === selectedModelId ? 'border-purple-400 ring-1 ring-purple-200' : 'border-neutral-200'}`}
            >
              <div className="mb-1 flex items-center justify-between">
                <h3 className="text-[10.5px] font-semibold text-neutral-900">
                  {MODELS_TO_COMPARE.find((m) => m.id === s.modelId)?.label}
                </h3>
                <div className="flex items-center gap-1">
                  {s.modelId === selectedModelId && (
                    <span className="rounded-[3px] border border-purple-200 bg-purple-50 px-1.5 py-0.5 text-[9px] font-semibold text-purple-700">
                      Affiché
                    </span>
                  )}
                  {bestModel?.modelId === s.modelId && (
                    <span className="rounded-[3px] border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-[9px] font-semibold text-emerald-700">
                      Plus précis
                    </span>
                  )}
                </div>
              </div>
              <dl className="grid grid-cols-2 gap-x-2 gap-y-0.5 text-[10px] text-neutral-600">
                <dt className="font-semibold">WAPE</dt>
                <dd
                  className={`text-right font-semibold tabular-nums ${s.wape <= 100 ? 'text-neutral-900' : 'text-brand-red'}`}
                >
                  {nfPct.format(s.wape)}%
                </dd>
                <dt className="text-neutral-400">— repère zéro constant</dt>
                <dd className="text-right tabular-nums text-neutral-400">100,00%</dd>
                <dt>Jours comparés</dt>
                <dd className="text-right tabular-nums text-neutral-900">{s.daysEvaluated}</dd>
                <dt>dont actuel = 0</dt>
                <dd className="text-right tabular-nums text-neutral-900">{nfPct.format(s.pctZeroActualDays)}%</dd>
                <dt>Écart moyen</dt>
                <dd className="text-right tabular-nums text-neutral-900">{nfFull.format(Math.round(s.mae))} XAF</dd>
                <dt>MAPE (jours actuel≠0)</dt>
                <dd className="text-right tabular-nums text-neutral-900">{Number.isFinite(s.mape) ? `${nfPct.format(s.mape)}%` : '—'}</dd>
                <dt>Au-delà de {FAIL_THRESHOLD_PCT}% (MAPE)</dt>
                <dd className="text-right tabular-nums text-neutral-900">{Number.isFinite(s.failRate) ? `${nfPct.format(s.failRate)}%` : '—'}</dd>
              </dl>
            </div>
          ))}
        </div>
      )}

      <div className="flex flex-1 overflow-hidden">
        <FiltersPanel
          year={year}
          month={month}
          activeCategories={activeCategories}
          onYearChange={setYear}
          onMonthChange={setMonth}
          onToggleCategory={toggleCategory}
          onReset={resetFilters}
        />

        <div className="flex-1 overflow-auto px-2 pb-2">
          {/* One shared min-w-max wrapper: the flow table and the closing-balance
              block get the same width, so their day columns line up exactly. */}
          <div className="min-w-max">
            <CashFlowTable
              groups={visibleGroups}
              columns={viewedColumns}
              openingBalance={openingBalanceByDay}
              values={values}
              sectionSummaries={sectionSummaries}
              groupTotals={groupTotals}
              onValueChange={handleLocalEdit}
              predictedFlags={predictedFlagsByGroup}
              predictedFlagOverridesByRow={predictedFlagOverridesByRow}
              compareValues={compareValues}
              compareSectionSummaries={compareSectionSummaries}
              compareGroupTotals={compareGroupTotals}
            />
            <div className="mt-2">
              <ClosingBalanceSection
                columns={viewedColumns}
                closingBalance={closingBalance}
                reserveRequirementValues={viewedColumns.map(() => reserveRequirement)}
                averageBalance={averageBalance}
                gap={gap}
                onReserveRequirementChange={(_dayIndex, value) => setReserveRequirement(value)}
                predictedFlags={predictedFlags}
                compareClosingBalance={compareClosingBalance}
                periodEndFlags={periodEndFlags}
              />
            </div>
          </div>
        </div>
      </div>

      <StatusBar
        lastEdit={null}
        status={`Historique ${HISTORY_START} → ${CUTOFF_DATE} · prévision → ${HORIZON_END} · modèle : ${MODELS_TO_COMPARE.find((m) => m.id === selectedModelId)?.label ?? ''}`}
        onShowHistory={() => {}}
      />
    </div>
  )
}