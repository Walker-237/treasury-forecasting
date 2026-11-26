import { reporterSurJoursOuvres } from '../../lib/joursOuvres'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { getCurrentUserName } from '../../lib/currentUser'
import { isPowerAppsEnvironment } from '../../lib/environment'
import { appendLocalHistorique, appendManyLocalHistorique, removeFromLocalHistorique } from '../../lib/localHistorique'
import { ROW_LABEL_BY_ID, ROW_CATEGORY_BY_ID, formatColumnLabelFromKey } from './mockData'
import { computeCashFlowSummaries } from './cashFlowSummaries'
import { buildExploitationForecast } from './annualExploitationForecast'
import { loadEditHistoryEntries } from './editHistoryLoader'
import type { DayColumn, EditRecord } from './types'
import { Tresorerie_HistoriqueService } from '../../generated/services/Tresorerie_HistoriqueService'
import { Tresorerie_MouvementsService } from '../../generated/services/Tresorerie_MouvementsService'
import { useAimTypes } from '../../lib/beacAim'
import { useOperations } from '../../lib/interbancaire'
import { useTitres } from '../../lib/titres'
import { useTitresClients } from '../../lib/titresClients'
import { useOtherInstitutionTypes } from '../../lib/otherInstitutionLoan'
import { useObligations } from '../../lib/obligations'
import {
  computeAimDerivedCells,
  computeInterbancaireDerivedCells,
  computeTitresDerivedCells,
  computeTitresClientsDerivedCells,
  computeOtherInstitutionDerivedCells,
  computeObligationsDerivedCells,
  mergeDerivedCells,
  DETERMINISTIC_ROWS,
} from '../../lib/projectionDerived'
import { useLocalMovements } from '../../lib/localMovements'
import { createJoursOuvresModel, type SeriesPoint } from '../../lib/forecast/models'
import { buildFileSeriesByRowId } from '../../lib/forecast/matchTresorerieLabels'
import type { ParsedTresorerieWorkbook } from '../../lib/forecast/parseTresorerieXlsx'
import { addDaysIso, buildDayRangeColumns, PROJECTION_START_DATE, sliceForColumns } from '../../lib/dateColumns'

/** Only "Flux d'Exploitation" is ever statistically forecast — see
 * AnnualExploitationForecastPanel's header doc: investissement/financement
 * are driven by AIM/PIB/EIB/titres operations already entered elsewhere.
 * Also excludes DETERMINISTIC_ROWS: a row can sit in the 'exploitation'
 * category (e.g. 'tombees-echeances-titres', filled from the titres
 * échéancier) while still being off-limits to the statistical model — see
 * projectionDerived.ts's header comment on DETERMINISTIC_ROWS. */
const EXPLOITATION_ROW_IDS = Object.keys(ROW_LABEL_BY_ID).filter(
  (id) => ROW_CATEGORY_BY_ID[id] === 'exploitation' && !DETERMINISTIC_ROWS.has(id),
)

/** How far ahead the live purple-prediction overlay reaches — matches the "Annuel" tab's own horizon so both surfaces of the same forecast agree. */
const FORECAST_HORIZON_DAYS = 365

/**
 * Real "PLAN DE TRESORERIE" values have already been uploaded for every date
 * up to and including this one — a échéancier-derived cell (AIM, PIB/EIB,
 * titres, autre institutions, obligations) for an earlier date would only
 * ever be a recomputation racing an already-recorded real figure, never a
 * genuine gap to fill in. "Manual always wins" per cell isn't enough of a
 * guard on its own: it only protects dates the real import actually matched
 * a (row, date) cell for, and says nothing about one it missed. Dropping
 * every derived cell before this date outright means a miss there falls
 * through to 0 (visibly incomplete) instead of silently showing a
 * recomputed guess next to figures that are supposed to be the real, already
 * uploaded numbers. Fixed to this one date, not a rolling "today" — it marks
 * a specific real upload, not an ever-advancing boundary.
 */
const REAL_DATA_UPLOAD_CUTOFF = '2026-09-26'

/**
 * Synthetic rowId for manual "Réserve obligatoire" overrides — not a real
 * flux rubrique (absent from ROW_LABEL_BY_ID/CASH_FLOW_GROUPS), but stored
 * in the exact same date-keyed `store` and written through the exact same
 * writeValue/updateValue path as every other cell, purely to reuse its
 * persistence, audit-trail (Tresorerie_Historique/localHistorique), and
 * "manual always wins" semantics for free — see ClosingBalanceSection.
 */
export const RESERVE_REQUIREMENT_ROW_ID = 'reserve-obligatoire'
export const CLOSING_BALANCE_OVERRIDE_ROW_ID = 'solde-cloture-beac-exception'

/** Stable empty object so a date with no override yet doesn't hand callers a fresh `{}` reference every render (would defeat their own useMemo). */
const EMPTY_STORE_ROW: Record<string, number> = {}

/** Internal storage: rowId -> { isoDateKey -> amount }. Keyed by the real
 * date (not day-of-week position), so values are stable across week/month
 * navigation instead of 7 slots being reused for every week. */
type ValueStore = Record<string, Record<string, number>>

export function useCashFlowData(columnCount: number, columns: DayColumn[]) {
  const [store, setStore] = useState<ValueStore>({})
  const [history, setHistory] = useState<EditRecord[]>([])
  const [currentUser, setCurrentUser] = useState('Chargement…')
  const [isLoadingHistory, setIsLoadingHistory] = useState(true)
  const [importProgress, setImportProgress] = useState<{ done: number; total: number } | null>(null)
  const nextHistoryId = useRef(1)

  // Read-only-until-overridden values sourced from the AIM loan, the PIB/EIB
  // operations, and the securities portfolio — see lib/projectionDerived.ts.
  // Recomputed whenever any of them changes, so the matrix stays live even
  // without a manual edit.
  const aimTypes = useAimTypes()
  const interbancaireOps = useOperations()
  const titres = useTitres()
  const titresClients = useTitresClients()
  const otherInstitutionTypes = useOtherInstitutionTypes()
  const obligations = useObligations()
  const derivedStore = useMemo(() => {
    const merged = mergeDerivedCells([
      ...aimTypes.map((t) => computeAimDerivedCells(t.loan)),
      computeInterbancaireDerivedCells(interbancaireOps),
      computeTitresDerivedCells(titres),
      computeTitresClientsDerivedCells(titresClients),
      ...otherInstitutionTypes.map((t) => computeOtherInstitutionDerivedCells(t.loan)),
      computeObligationsDerivedCells(obligations),
    ])
    // See REAL_DATA_UPLOAD_CUTOFF above: drop anything dated before the real
    // upload, row by row, rather than filtering DerivedCell[] beforehand —
    // mergeDerivedCells has already summed same-day cells from different
    // sources by then, which per-source filtering would have to redo.
    const filtered: ValueStore = {}
    for (const [rowId, byDate] of Object.entries(merged)) {
      const kept: Record<string, number> = {}
      for (const [date, amount] of Object.entries(byDate)) {
        if (date >= REAL_DATA_UPLOAD_CUTOFF) kept[date] = amount
      }
      filtered[rowId] = kept
    }
    return filtered
  }, [aimTypes, interbancaireOps, titres, titresClients, otherInstitutionTypes, obligations])

  // Locally-recorded movements (Phase 1 stand-in for Tresorerie_Historique —
  // see lib/localMovements.ts) written by useValidationQueue's approve().
  // Ranks between a direct edit in this session (which always wins) and the
  // AIM/PIB/EIB-derived default.
  const localMovements = useLocalMovements()
  const localMovementsStore = useMemo(() => {
    const map: ValueStore = {}
    for (const m of localMovements) {
      ;(map[m.rowId] ??= {})[m.date] = m.value
    }
    return map
  }, [localMovements])

  // Resolve once per session. Until the shared_office365users data source is
  // wired up (see src/lib/currentUser.ts), this resolves to a local fallback.
  useEffect(() => {
    let cancelled = false
    getCurrentUserName().then((name) => {
      if (!cancelled) setCurrentUser(name)
    })
    return () => {
      cancelled = true
    }
  }, [])

  // Hydrate values + history from Tresorerie_Historique on mount. This is
  // the full audit trail, so it's sufficient to reconstruct both "current
  // value per cell" (last write wins) and the display history — no need to
  // also read Tresorerie_Mouvements back in.
  useEffect(() => {
    let cancelled = false

    async function loadAll() {
      // No SharePoint to read through to locally — everything entered or
      // imported previously in this browser, persisted by writeValue/
      // importEntries below (see lib/localHistorique.ts). Starts empty, not
      // an old demo fixture, so the matrix reflects only real data.
      const entries = await loadEditHistoryEntries()
      if (cancelled) return

      const nextStore: ValueStore = {}
      for (const entry of entries) {
        nextStore[entry.rowId] = { ...(nextStore[entry.rowId] ?? {}), [entry.columnKey]: entry.newValue }
      }

      setStore(nextStore)
      setHistory(entries)
      nextHistoryId.current = entries.length + 1
      setIsLoadingHistory(false)
    }

    loadAll()
    return () => {
      cancelled = true
    }
  }, [])

  // Shared by updateValue (a single grid-cell edit, resolved from the
  // currently displayed columns) and importValues (a bulk write against
  // arbitrary dates, e.g. a forecast horizon far outside the visible week) —
  // both end up writing one (rowId, date) cell the exact same way.
  const writeValue = (rowId: string, rowLabel: string, columnKey: string, columnLabel: string, amount: number) => {
    const previousValue = store[rowId]?.[columnKey] ?? null

    setStore((current) => ({
      ...current,
      [rowId]: { ...(current[rowId] ?? {}), [columnKey]: amount },
    }))

    const entry: EditRecord = {
      id: `h${nextHistoryId.current++}`,
      rowId,
      rowLabel,
      columnKey,
      columnLabel,
      previousValue,
      newValue: amount,
      modifiedBy: currentUser,
      modifiedAt: new Date().toISOString(),
    }
    setHistory((current) => [...current, entry])

    // Fire-and-forget writes to SharePoint — only when actually running
    // inside Power Apps. Locally, there's no backend to write through to, so
    // the entry is persisted to localStorage instead (see
    // lib/localHistorique.ts) — otherwise a page reload would silently lose
    // every edit. create() resolves with { success: false, error } on
    // business-logic failures (e.g. permission denied) rather than throwing,
    // so both paths are checked — a bare .catch() alone would silently
    // swallow those failures.
    if (isPowerAppsEnvironment()) {
      // Both lists' columns are plain text on the live SharePoint lists
      // (generic field_N internal names) — see rbac.ts's recordToUser
      // comment for how that was confirmed. Historique: field_1=LigneId,
      // field_2=DateMouvement, field_3=AncienneValeur (number),
      // field_4=NouvelleValeur (text), field_5=ModifiePar, field_6=ModifieLe.
      void Tresorerie_HistoriqueService.create({
        Title: `${entry.rowId}:${entry.columnKey}`,
        field_1: entry.rowId,
        field_2: entry.columnKey,
        field_3: entry.previousValue ?? undefined,
        field_4: String(entry.newValue),
        field_5: entry.modifiedBy,
        field_6: entry.modifiedAt,
      })
        .then((result) => {
          if (!result.success) {
            console.error('Tresorerie_Historique write rejected', result.error)
          }
        })
        .catch((error) => {
          console.error('Failed to write edit history to Tresorerie_Historique', error)
        })

      // Mouvements: field_1=LigneId, field_2=DateMouvement, field_3=Montant (text), field_4=SaisiePar.
      void Tresorerie_MouvementsService.create({
        Title: `${entry.rowId}:${entry.columnKey}`,
        field_1: entry.rowId,
        field_2: entry.columnKey,
        field_3: String(entry.newValue),
        field_4: entry.modifiedBy,
      })
        .then((result) => {
          if (!result.success) {
            console.error('Tresorerie_Mouvements write rejected', result.error)
          }
        })
        .catch((error) => {
          console.error('Failed to write movement to Tresorerie_Mouvements', error)
        })
    } else {
      appendLocalHistorique(entry)
    }
  }

  const updateValue = (rowId: string, rowLabel: string, dayIndex: number, amount: number) => {
    const column = columns[dayIndex]
    const columnKey = column?.key ?? String(dayIndex)
    const columnLabel = column ? `${column.weekday} ${column.date}` : columnKey
    writeValue(rowId, rowLabel, columnKey, columnLabel, amount)
  }

  /** How many SharePoint creates run at once during a bulk import — high enough to not take forever, low enough to not trip connector throttling. */
  const IMPORT_CONCURRENCY = 6

  /** Runs `worker` over every item, at most `limit` in flight at a time. */
  async function runWithConcurrency<T>(items: T[], limit: number, worker: (item: T) => Promise<void>): Promise<void> {
    let cursor = 0
    async function lane(): Promise<void> {
      while (cursor < items.length) {
        const item = items[cursor++]
        await worker(item)
      }
    }
    await Promise.all(Array.from({ length: Math.min(limit, items.length) }, () => lane()))
  }

  /**
   * Bulk-writes arbitrary (rowId, date) cells — e.g. materializing a
   * forecast horizon, or every cell matched from an imported
   * "PLAN DE TRESORERIE" file — as real, editable history entries, exactly
   * like typing them in by hand one at a time.
   *
   * Deliberately does NOT loop calling writeValue: that would mean one
   * setStore/setHistory (and one re-render of the whole matrix) per cell,
   * which is fine for a handful of edits but freezes the UI for a
   * multi-hundred/thousand-cell import. Instead the whole batch is folded
   * into one state update, and (in Power Apps) written to SharePoint with
   * bounded concurrency — there's no batch-create endpoint (see
   * Tresorerie_HistoriqueService), so a big import still means many
   * individual requests and can take a while; importProgress tracks that for
   * the UI. Locally there's no backend, so it's just one localStorage write.
   */
  const importEntries = async (
    entries: { rowId: string; rowLabel: string; date: string; amount: number }[],
  ): Promise<{ imported: number; failed: number }> => {
    if (entries.length === 0) return { imported: 0, failed: 0 }

    const timestamp = new Date().toISOString()
    const editRecords: EditRecord[] = entries.map((entry, i) => ({
      id: `imp${Date.now()}-${i}`,
      rowId: entry.rowId,
      rowLabel: entry.rowLabel,
      columnKey: entry.date,
      columnLabel: formatColumnLabelFromKey(entry.date),
      previousValue: store[entry.rowId]?.[entry.date] ?? null,
      newValue: entry.amount,
      modifiedBy: currentUser,
      modifiedAt: timestamp,
    }))

    setStore((current) => {
      const next: ValueStore = { ...current }
      for (const entry of entries) next[entry.rowId] = { ...(next[entry.rowId] ?? {}), [entry.date]: entry.amount }
      return next
    })
    setHistory((current) => [...current, ...editRecords])

    if (!isPowerAppsEnvironment()) {
      appendManyLocalHistorique(editRecords)
      return { imported: entries.length, failed: 0 }
    }

    setImportProgress({ done: 0, total: editRecords.length })
    let done = 0
    // Tracked and actually surfaced to the caller now — this used to always
    // report `{ imported: entries.length }` regardless of whether any of
    // these writes actually succeeded, with failures only ever reaching
    // console.error. A large import that silently failed looked identical,
    // from the UI's perspective, to one that fully succeeded.
    let failed = 0
    await runWithConcurrency(editRecords, IMPORT_CONCURRENCY, async (entry) => {
      try {
        const historique = await Tresorerie_HistoriqueService.create({
          Title: `${entry.rowId}:${entry.columnKey}`,
          field_1: entry.rowId,
          field_2: entry.columnKey,
          field_3: entry.previousValue ?? undefined,
          field_4: String(entry.newValue),
          field_5: entry.modifiedBy,
          field_6: entry.modifiedAt,
        })
        if (!historique.success) {
          console.error('Tresorerie_Historique import write rejected', historique.error)
          failed += 1
          return
        }

        const mouvement = await Tresorerie_MouvementsService.create({
          Title: `${entry.rowId}:${entry.columnKey}`,
          field_1: entry.rowId,
          field_2: entry.columnKey,
          field_3: String(entry.newValue),
          field_4: entry.modifiedBy,
        })
        if (!mouvement.success) {
          console.error('Tresorerie_Mouvements import write rejected', mouvement.error)
          failed += 1
        }
      } catch (error) {
        console.error('Failed to write imported cell', entry.rowId, entry.columnKey, error)
        failed += 1
      } finally {
        done += 1
        setImportProgress({ done, total: editRecords.length })
      }
    })
    setImportProgress(null)

    return { imported: entries.length - failed, failed }
  }

  /** Same as importEntries, but takes a parsed "PLAN DE TRESORERIE" workbook directly and matches its rows to this app's rubriques itself (see matchTresorerieLabels.ts) — covers every category, not just exploitation.
   *
   * By default, a cell that already has a value (manually entered or from a
   * previous import) is left untouched — only new (rowId, date) cells are
   * written, so re-importing a file that now covers a wider date range only
   * adds the new days instead of clobbering everything already there. Pass
   * `{ overwrite: true }` (used by "Actualiser les flux") to restore the old
   * behavior of re-applying every value from the file. */
  const importWorkbook = (
    workbook: ParsedTresorerieWorkbook,
    options: { overwrite?: boolean } = {},
  ): Promise<{ imported: number; failed: number; skipped: number }> => {
    if (isLoadingHistory) {
      throw new Error('Historique en cours de chargement, réessayez dans un instant.')
    }

    const fileSeriesByRowId = buildFileSeriesByRowId(workbook)
    const entries: { rowId: string; rowLabel: string; date: string; amount: number }[] = []
    let skipped = 0
    for (const rowId of Object.keys(ROW_LABEL_BY_ID)) {
      const series = fileSeriesByRowId[rowId]
      if (!series) continue
      for (const [date, amount] of series) {
        if (!options.overwrite && store[rowId]?.[date] !== undefined) {
          skipped += 1
          continue
        }
        entries.push({ rowId, rowLabel: ROW_LABEL_BY_ID[rowId] ?? rowId, date, amount })
      }
    }
    return importEntries(entries).then((result) => ({ ...result, skipped }))
  }

  // Full known history per row (every date it has ANY value for — manual,
  // validated-local, or derived — not just the currently displayed columns),
  // sorted ascending. This is the training series a forecast model needs;
  // `values` below is deliberately narrowed to the visible week/month and
  // can't serve that purpose.
  const rowSeriesByRowId = useMemo(() => {
    const out: Record<string, SeriesPoint[]> = {}
    for (const rowId of Object.keys(ROW_LABEL_BY_ID)) {
      const dates = new Set<string>([
        ...Object.keys(store[rowId] ?? {}),
        ...Object.keys(localMovementsStore[rowId] ?? {}),
        ...Object.keys(derivedStore[rowId] ?? {}),
      ])
      out[rowId] = [...dates].sort().map((date) => ({
        date,
        value: store[rowId]?.[date] ?? localMovementsStore[rowId]?.[date] ?? derivedStore[rowId]?.[date] ?? 0,
      }))
    }
    return out
  }, [store, localMovementsStore, derivedStore])

  // Live forecast overlay for "Flux d'Exploitation" — Jours ouvrés, the
  // model confirmed best-performing (see ProjectionTestPage's model
  // comparison). Recomputed from the SAME real history as rowSeriesByRowId,
  // walking from each row's own last known date (see
  // buildExploitationForecast's doc — never blindly from the current date, or a real
  // data gap between the last entry and the cutoff permanently breaks the
  // same-weekday-lag model). This is what makes the "Vue détaillée" grid
  // show a live purple projection for any future exploitation cell nobody
  // has entered yet, without requiring the "Annuel" tab's one-time import.
  const forecastCutoff = useMemo(() => {
    // Only manually entered/imported history defines the global forecast
    // boundary. Derived échéancier dates can legitimately lie in the future
    // and must not move the live forecast cutoff or create row-specific gaps.
    const historyDates = Object.values(store)
      .concat(Object.values(localMovementsStore))
      .flatMap((series) => Object.keys(series))
      .sort()
    return historyDates[historyDates.length - 1] ?? PROJECTION_START_DATE
  }, [store, localMovementsStore])
  const forecastEnd = useMemo(() => addDaysIso(forecastCutoff, FORECAST_HORIZON_DAYS), [forecastCutoff])
  const { valuesByRowAndDate: predictedByRowAndDate } = useMemo(
    () => buildExploitationForecast(EXPLOITATION_ROW_IDS, rowSeriesByRowId, forecastCutoff, forecastEnd, createJoursOuvresModel()),
    [rowSeriesByRowId, forecastCutoff, forecastEnd],
  )

  // reporterSurJoursOuvres can only shift a weekend/holiday amount onto a
  // business day that's PRESENT in the array it's given. `cols` is routinely
  // just one Monday-Sunday week (see `values` below), so Saturday/Sunday are
  // its last two entries with no following business day in that same
  // array — computing the report per requested window would leave weekend
  // amounts sitting unshifted on their own day (WeekendCell's "Reporté"
  // label would then be lying about what the numbers actually show).
  //
  // Fixed by computing the report exactly ONCE, over a range wide enough to
  // contain every date this hook's data could touch (every stored key plus
  // the live forecast horizon, padded past the end for a business day to
  // land on) — never per narrow view. `valuesForColumns` then only slices
  // this already-correct wide result, so a Saturday/Sunday is zeroed and its
  // Monday incremented exactly once, consistently, regardless of which
  // week/month happens to be on screen when either is viewed.
  const REPORT_BUFFER_DAYS = 10
  const wideReportRange = useMemo(() => {
    const dates = [
      PROJECTION_START_DATE,
      forecastEnd,
      ...Object.values(store).flatMap((byDate) => Object.keys(byDate)),
      ...Object.values(derivedStore).flatMap((byDate) => Object.keys(byDate)),
      ...Object.values(localMovementsStore).flatMap((byDate) => Object.keys(byDate)),
    ]
    const start = dates.reduce((min, d) => (d < min ? d : min))
    const end = dates.reduce((max, d) => (d > max ? d : max))
    return { start, end: addDaysIso(end, REPORT_BUFFER_DAYS) }
  }, [store, derivedStore, localMovementsStore, forecastEnd])

  const wideReportColumns = useMemo(
    () => buildDayRangeColumns(wideReportRange.start, wideReportRange.end),
    [wideReportRange],
  )

  // Projects the date-keyed store into plain arrays over `wideReportColumns`
  // — same resolution order as `values` below (manual > locally-validated >
  // AIM/PIB/EIB-derived > live forecast > 0) — then reports weekends/jours
  // fériés forward exactly once (see above).
  const wideReportedValues = useMemo(() => {
    const raw: Record<string, number[]> = {}
    for (const rowId of Object.keys(ROW_LABEL_BY_ID)) {
      raw[rowId] = wideReportColumns.map((column) => {
        const manual = store[rowId]?.[column.key]
        if (manual !== undefined) return manual
        const local = localMovementsStore[rowId]?.[column.key]
        if (local !== undefined) return local
        const derived = derivedStore[rowId]?.[column.key]
        if (derived !== undefined) return derived
        const predicted = predictedByRowAndDate[rowId]?.get(column.key)
        if (predicted !== undefined) return predicted
        return 0
      })
    }
    return reporterSurJoursOuvres(raw, wideReportColumns.map((c) => c.key))
  }, [wideReportColumns, store, derivedStore, localMovementsStore, predictedByRowAndDate])

  // Exposed as `valuesForColumns` so a page can read this over a WIDER date
  // range than the currently displayed `columns` (e.g. to extend the
  // closing-balance series back to the start of a BEAC constitution période
  // for "Moyenne de solde BEAC" — see DetailedCashPlanPage) — now a cheap
  // slice of the already-reported wide result above, not a recomputation.
  const valuesForColumns = useCallback(
    (cols: DayColumn[]) => {
      const out: Record<string, number[]> = {}
      for (const rowId of Object.keys(ROW_LABEL_BY_ID)) {
        out[rowId] = sliceForColumns(wideReportColumns, wideReportedValues[rowId] ?? [], cols, 0)
      }
      return out
    },
    [wideReportColumns, wideReportedValues],
  )

  // Values aligned with the currently displayed columns — this is what
  // MatrixRow/CashFlowTable/etc already expect, so they don't need to change.
  const values = useMemo(() => valuesForColumns(columns), [valuesForColumns, columns])

  // Per-row/per-column flags for CashFlowTable's predictedFlagOverridesByRow
  // — true only where `values` above actually fell back to the live
  // forecast (i.e. no manual/local/derived entry exists for that cell), so
  // the purple/locked rendering exactly tracks what's really a guess.
  const predictedFlagOverridesByRow = useMemo(() => {
    const out: Record<string, boolean[]> = {}
    for (const rowId of EXPLOITATION_ROW_IDS) {
      out[rowId] = columns.map((column) => {
        if (store[rowId]?.[column.key] !== undefined) return false
        if (localMovementsStore[rowId]?.[column.key] !== undefined) return false
        return predictedByRowAndDate[rowId]?.has(column.key) ?? false
      })
    }
    return out
  }, [store, localMovementsStore, columns, predictedByRowAndDate])

  // Per-row/per-column flags for the "Effacer" action — true for any cell
  // that currently holds a manual override (store-backed, i.e. a real
  // Tresorerie_Historique entry). Deliberately NOT restricted to
  // EXPLOITATION_ROW_IDS: a stray manual value masks the live statistical
  // forecast on a forecastable row, but on a DETERMINISTIC_ROWS financing
  // row (aim-mobilise, remboursement-aim, refinancement-autre-institutions…)
  // it masks the échéancier-derived value instead (computeAimDerivedCells
  // etc.) — same "manual always wins" bug, same fix: delete the override and
  // let the next tier (derived or predicted) show through. Narrowing this to
  // exploitation rows only would leave the financing-row half of a bad test
  // session (e.g. a stray "0" on aim-mobilise) permanently un-clearable from
  // the UI.
  const manualOverrideByRow = useMemo(() => {
    const out: Record<string, boolean[]> = {}
    for (const rowId of Object.keys(ROW_LABEL_BY_ID)) {
      out[rowId] = columns.map((column) => store[rowId]?.[column.key] !== undefined)
    }
    return out
  }, [store, columns])

  // Most recent edit per cell, keyed "rowId:columnKey" — drives the
  // per-cell tooltip. `history` is append-only and chronological, so the
  // last matching entry always wins.
  const lastEditByCell = useMemo(() => {
    const map: Record<string, EditRecord> = {}
    for (const entry of history) {
      map[`${entry.rowId}:${entry.columnKey}`] = entry
    }
    return map
  }, [history])

  const lastEditOverall = history.length > 0 ? history[history.length - 1] : null

  /**
   * Deletes every Tresorerie_Historique entry for (rowId, columnKey) — not
   * just the latest — since repeated test edits on the same cell create
   * multiple rows (create, never update) on the live list; leaving an older
   * one behind would make the cell "reappear" overridden on the next reload.
   * Deletes against SharePoint happen first and must all succeed before the
   * local store/history are touched, so the grid never shows a cell as
   * cleared while the backing list still has the record.
   */
  const clearOverride = async (rowId: string, columnKey: string): Promise<{ success: boolean }> => {
    const toRemove = history.filter((entry) => entry.rowId === rowId && entry.columnKey === columnKey)
    if (toRemove.length === 0) return { success: true }

    if (isPowerAppsEnvironment()) {
      const results = await Promise.allSettled(toRemove.map((entry) => Tresorerie_HistoriqueService.delete(entry.id)))
      const failed = results.some((r) => r.status === 'rejected')
      if (failed) {
        console.error('Failed to delete some Tresorerie_Historique records while clearing override', results)
        return { success: false }
      }
    } else {
      removeFromLocalHistorique(toRemove.map((entry) => entry.id))
    }

    setStore((current) => {
      if (current[rowId]?.[columnKey] === undefined) return current
      const nextRow = { ...current[rowId] }
      delete nextRow[columnKey]
      return { ...current, [rowId]: nextRow }
    })
    setHistory((current) => current.filter((entry) => !(entry.rowId === rowId && entry.columnKey === columnKey)))
    return { success: true }
  }

  const computed = useMemo(() => computeCashFlowSummaries(values, columnCount), [values, columnCount])

  return {
    values,
    valuesForColumns,
    predictedFlagOverridesByRow,
    manualOverrideByRow,
    reserveRequirementOverridesByDate: store[RESERVE_REQUIREMENT_ROW_ID] ?? EMPTY_STORE_ROW,
    closingBalanceOverridesByDate: store[CLOSING_BALANCE_OVERRIDE_ROW_ID] ?? EMPTY_STORE_ROW,
    updateValue,
    clearOverride,
    importValues: importEntries,
    importWorkbook,
    importProgress,
    rowSeriesByRowId,
    history,
    lastEditByCell,
    lastEditOverall,
    isLoadingHistory,
    ...computed,
  }
}