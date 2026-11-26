/**
 * Calendrier de constitution des réserves obligatoires — une période par
 * ligne (dates d'arrêtés comptables, fenêtre de constitution début/fin, et le
 * montant de réserve associé à cette période), saisie manuelle ou importée
 * depuis un fichier Excel (voir reservesCalendarTemplateIO.ts).
 *
 * Backed by two SharePoint lists inside Power Apps —
 * Tresorerie_Reserves_Obligatoires_Annees (years) and
 * Tresorerie_Reserves_Obligatoires_Periodes (periods) — same pattern as
 * lib/rbac.ts's users store. Outside Power Apps, falls back to localStorage.
 * Both lists load together (ensureReservesLoaded) since updateReserveYear/
 * removeReserveYear cascade across both and need both arrays fresh.
 *
 * Columns are plain text/number on the live lists (generic SharePoint
 * field_N internal names) — Annees: field_1=Annee. Periodes: field_1=Annee,
 * field_2=Numero, field_3=DatesArretesComptables, field_4=Debut, field_5=Fin,
 * field_6=Montant.
 */

import { useEffect, useSyncExternalStore } from 'react'
import { isPowerAppsEnvironment } from './environment'
import { toDateOnlyIso } from './dateColumns'
import { dateDiff } from './formulas/excel'
import { Tresorerie_Reserves_Obligatoires_AnneesService } from '../generated/services/Tresorerie_Reserves_Obligatoires_AnneesService'
import { Tresorerie_Reserves_Obligatoires_PeriodesService } from '../generated/services/Tresorerie_Reserves_Obligatoires_PeriodesService'
import type { Tresorerie_Reserves_Obligatoires_AnneesRead } from '../generated/models/Tresorerie_Reserves_Obligatoires_AnneesModel'
import type { Tresorerie_Reserves_Obligatoires_PeriodesRead } from '../generated/models/Tresorerie_Reserves_Obligatoires_PeriodesModel'

export interface ReservePeriod {
  id: string
  /** L'année du calendrier ce à quoi cette période (session) appartient — voir ReserveYear ; jamais ressaisie à l'édition, fixée une fois à la création selon l'année active de la page. */
  annee: number
  numero: number
  /** Texte libre tel qu'imprimé sur le calendrier BEAC, ex. "10, 20, et 31 décembre 2025". */
  datesArretesComptables: string
  /** ISO — premier jour de la fenêtre de constitution. */
  debut: string
  /** ISO — dernier jour de la fenêtre de constitution (inclus). */
  fin: string
  montant: number
}

/** Une année de calendrier — le conteneur dans lequel des périodes ("sessions") sont ajoutées. Existe indépendamment de ses périodes : une année peut être créée vide. */
export interface ReserveYear {
  id: string
  annee: number
}

const RESERVES_CALENDAR_YEARS_STORAGE_KEY = 'treasury-reserves-calendar-years'
const RESERVES_CALENDAR_STORAGE_KEY = 'treasury-reserves-calendar'

const DEFAULT_YEARS: ReserveYear[] = []
const DEFAULT_PERIODS: ReservePeriod[] = []

function loadLocalYears(): ReserveYear[] {
  if (typeof window === 'undefined') return DEFAULT_YEARS
  try {
    const raw = window.localStorage.getItem(RESERVES_CALENDAR_YEARS_STORAGE_KEY)
    if (!raw) return DEFAULT_YEARS
    const parsed = JSON.parse(raw) as ReserveYear[]
    return Array.isArray(parsed) ? parsed : DEFAULT_YEARS
  } catch {
    return DEFAULT_YEARS
  }
}

function loadLocalPeriods(): ReservePeriod[] {
  if (typeof window === 'undefined') return DEFAULT_PERIODS
  try {
    const raw = window.localStorage.getItem(RESERVES_CALENDAR_STORAGE_KEY)
    if (!raw) return DEFAULT_PERIODS
    const parsed = JSON.parse(raw) as ReservePeriod[]
    return Array.isArray(parsed) ? parsed : DEFAULT_PERIODS
  } catch {
    return DEFAULT_PERIODS
  }
}

let years: ReserveYear[] = isPowerAppsEnvironment() ? [] : loadLocalYears()
let periods: ReservePeriod[] = isPowerAppsEnvironment() ? [] : loadLocalPeriods()

const yearListeners = new Set<() => void>()
const periodListeners = new Set<() => void>()

function emitYears() {
  if (!isPowerAppsEnvironment() && typeof window !== 'undefined') {
    window.localStorage.setItem(RESERVES_CALENDAR_YEARS_STORAGE_KEY, JSON.stringify(years))
  }
  yearListeners.forEach((listener) => listener())
}

function emitPeriods() {
  if (!isPowerAppsEnvironment() && typeof window !== 'undefined') {
    window.localStorage.setItem(RESERVES_CALENDAR_STORAGE_KEY, JSON.stringify(periods))
  }
  periodListeners.forEach((listener) => listener())
}

function subscribeYears(listener: () => void) {
  yearListeners.add(listener)
  return () => yearListeners.delete(listener)
}

function subscribePeriods(listener: () => void) {
  periodListeners.add(listener)
  return () => periodListeners.delete(listener)
}

function getYearsSnapshot() {
  return years
}

function getPeriodsSnapshot() {
  return periods
}

function recordToYear(record: Tresorerie_Reserves_Obligatoires_AnneesRead): ReserveYear | null {
  if (record.ID === undefined || record.field_1 === undefined) return null
  return { id: String(record.ID), annee: record.field_1 }
}

function recordToPeriod(record: Tresorerie_Reserves_Obligatoires_PeriodesRead): ReservePeriod | null {
  if (
    record.ID === undefined ||
    record.field_1 === undefined ||
    record.field_2 === undefined ||
    record.field_6 === undefined
  )
    return null
  return {
    id: String(record.ID),
    annee: record.field_1,
    numero: record.field_2,
    datesArretesComptables: record.field_3 ?? '',
    // field_4/5 are typed date-time on the live list — round-trip as full
    // ISO datetimes, which breaks nombreDeJours/dateDiff and every string
    // comparison elsewhere that assumes plain YYYY-MM-DD.
    debut: toDateOnlyIso(record.field_4),
    fin: toDateOnlyIso(record.field_5),
    montant: record.field_6,
  }
}

let reservesLoadPromise: Promise<void> | null = null

async function reloadReservesFromSharePoint(): Promise<void> {
  if (!isPowerAppsEnvironment()) return

  const yearRecords: Tresorerie_Reserves_Obligatoires_AnneesRead[] = []
  const periodRecords: Tresorerie_Reserves_Obligatoires_PeriodesRead[] = []
  const MAX_PAGES = 50

  try {
    let skipToken: string | undefined
    let pageCount = 0
    do {
      // top set explicitly — left to the connector's own default it lands
      // around ~100/page (see editHistoryLoader.ts, where this was first
      // diagnosed), silently truncating any list past that.
      const result = await Tresorerie_Reserves_Obligatoires_AnneesService.getAll({ top: 5000, skipToken })
      if (!result.success) {
        console.error('Failed to load Tresorerie_Reserves_Obligatoires_Annees', result.error)
        break
      }
      yearRecords.push(...(result.data ?? []))
      skipToken = result.skipToken
      pageCount += 1
    } while (skipToken && pageCount < MAX_PAGES)
  } catch (err) {
    console.error('Failed to load Tresorerie_Reserves_Obligatoires_Annees', err)
  }

  try {
    let skipToken: string | undefined
    let pageCount = 0
    do {
      // top set explicitly — left to the connector's own default it lands
      // around ~100/page (see editHistoryLoader.ts, where this was first
      // diagnosed), silently truncating any list past that.
      const result = await Tresorerie_Reserves_Obligatoires_PeriodesService.getAll({ top: 5000, skipToken })
      if (!result.success) {
        console.error('Failed to load Tresorerie_Reserves_Obligatoires_Periodes', result.error)
        break
      }
      periodRecords.push(...(result.data ?? []))
      skipToken = result.skipToken
      pageCount += 1
    } while (skipToken && pageCount < MAX_PAGES)
  } catch (err) {
    console.error('Failed to load Tresorerie_Reserves_Obligatoires_Periodes', err)
  }

  years = yearRecords.map(recordToYear).filter((y): y is ReserveYear => y !== null)
  periods = periodRecords.map(recordToPeriod).filter((p): p is ReservePeriod => p !== null)
  emitYears()
  emitPeriods()
}

function ensureReservesLoaded(): Promise<void> {
  if (!isPowerAppsEnvironment()) return Promise.resolve()
  if (!reservesLoadPromise) reservesLoadPromise = reloadReservesFromSharePoint()
  return reservesLoadPromise
}

void ensureReservesLoaded()

/** All calendar years created so far, kept in sync across every component using it. */
export function useReserveYears(): ReserveYear[] {
  useEffect(() => {
    void ensureReservesLoaded()
  }, [])
  return useSyncExternalStore(subscribeYears, getYearsSnapshot, () => DEFAULT_YEARS)
}

/** All reserve periods, kept in sync across every component using it. */
export function useReservePeriods(): ReservePeriod[] {
  useEffect(() => {
    void ensureReservesLoaded()
  }, [])
  return useSyncExternalStore(subscribePeriods, getPeriodsSnapshot, () => DEFAULT_PERIODS)
}

function generateYearId(): string {
  return `resy-${Math.random().toString(36).slice(2, 10)}`
}

function generateId(): string {
  return `res-${Math.random().toString(36).slice(2, 10)}`
}

/** Adds a year if it doesn't already exist; no-op (not a duplicate) if it does. Returns the year's id either way. */
export async function addReserveYear(annee: number): Promise<string> {
  await ensureReservesLoaded()
  const existing = years.find((y) => y.annee === annee)
  if (existing) return existing.id

  if (!isPowerAppsEnvironment()) {
    const id = generateYearId()
    years = [...years, { id, annee }]
    emitYears()
    return id
  }

  const result = await Tresorerie_Reserves_Obligatoires_AnneesService.create({
    Title: String(annee),
    field_1: annee,
  })
  if (!result.success) {
    console.error('Tresorerie_Reserves_Obligatoires_Annees write rejected', result.error)
    throw new Error("La création de l'année a échoué. Veuillez réessayer.")
  }
  await reloadReservesFromSharePoint()
  return result.data?.ID !== undefined ? String(result.data.ID) : generateYearId()
}

/**
 * Renames a year (e.g. 2026 -> 2028). `ReservePeriod.annee` is a plain
 * number, not a foreign key to `ReserveYear.id` — so every période still
 * tagged with the OLD number is cascade-updated to the new one in the same
 * call, or it would silently fall out of every year filter (invisible, but
 * not deleted) the moment the year it belongs to is renamed. No-op if
 * `annee` already belongs to a DIFFERENT year (two years can't share the
 * same number) or if the id doesn't exist.
 */
export async function updateReserveYear(id: string, annee: number): Promise<void> {
  await ensureReservesLoaded()
  const target = years.find((y) => y.id === id)
  if (!target || target.annee === annee) return
  if (years.some((y) => y.id !== id && y.annee === annee)) return

  const oldAnnee = target.annee
  const affectedPeriods = periods.filter((p) => p.annee === oldAnnee)

  if (!isPowerAppsEnvironment()) {
    years = years.map((y) => (y.id === id ? { ...y, annee } : y))
    emitYears()
    if (affectedPeriods.length > 0) {
      periods = periods.map((p) => (p.annee === oldAnnee ? { ...p, annee } : p))
      emitPeriods()
    }
    return
  }

  const yearResult = await Tresorerie_Reserves_Obligatoires_AnneesService.update(id, { field_1: annee })
  if (!yearResult.success) {
    console.error('Tresorerie_Reserves_Obligatoires_Annees write rejected', yearResult.error)
    throw new Error("Le renommage de l'année a échoué. Veuillez réessayer.")
  }

  // No batch-update endpoint (see Tresorerie_Reserves_Obligatoires_PeriodesService) — cascade one write per affected période, sequentially.
  for (const period of affectedPeriods) {
    const periodResult = await Tresorerie_Reserves_Obligatoires_PeriodesService.update(period.id, { field_1: annee })
    if (!periodResult.success) {
      console.error('Tresorerie_Reserves_Obligatoires_Periodes cascade write rejected', period.id, periodResult.error)
    }
  }
  await reloadReservesFromSharePoint()
}

/** Removes a year AND every période still tagged with its number — a période belonging to no year would otherwise become permanently invisible (every view filters by year) without actually being deleted. Callers should confirm this with the user first (see ReservesCalendarPanel). */
export async function removeReserveYear(id: string): Promise<void> {
  await ensureReservesLoaded()
  const target = years.find((y) => y.id === id)
  const affectedPeriods = target ? periods.filter((p) => p.annee === target.annee) : []

  if (!isPowerAppsEnvironment()) {
    years = years.filter((y) => y.id !== id)
    emitYears()
    if (affectedPeriods.length > 0) {
      periods = periods.filter((p) => p.annee !== target!.annee)
      emitPeriods()
    }
    return
  }

  try {
    await Tresorerie_Reserves_Obligatoires_AnneesService.delete(id)
  } catch (err) {
    console.error('Failed to delete from Tresorerie_Reserves_Obligatoires_Annees', err)
  }

  for (const period of affectedPeriods) {
    try {
      await Tresorerie_Reserves_Obligatoires_PeriodesService.delete(period.id)
    } catch (err) {
      console.error('Failed to cascade-delete from Tresorerie_Reserves_Obligatoires_Periodes', period.id, err)
    }
  }
  await reloadReservesFromSharePoint()
}

/** `skipReload` is for bulk-import callers — see titres.ts's upsertTitre doc for why. */
export async function upsertReservePeriod(
  input: Omit<ReservePeriod, 'id'> & { id?: string },
  options?: { skipReload?: boolean },
): Promise<void> {
  if (!isPowerAppsEnvironment()) {
    if (input.id) {
      periods = periods.map((p) => (p.id === input.id ? { ...p, ...input, id: p.id } : p))
    } else {
      periods = [...periods, { ...input, id: generateId() }]
    }
    emitPeriods()
    return
  }

  const payload = {
    Title: `${input.annee} - ${input.numero}`,
    field_1: input.annee,
    field_2: input.numero,
    field_3: input.datesArretesComptables,
    field_4: input.debut,
    field_5: input.fin,
    field_6: input.montant,
  }

  const result = input.id
    ? await Tresorerie_Reserves_Obligatoires_PeriodesService.update(input.id, payload)
    : await Tresorerie_Reserves_Obligatoires_PeriodesService.create(payload)

  if (!result.success) {
    console.error('Tresorerie_Reserves_Obligatoires_Periodes write rejected', result.error)
    throw new Error("L'enregistrement de la période a échoué. Veuillez réessayer.")
  }
  if (!options?.skipReload) await reloadReservesFromSharePoint()
}

/** For bulk-import callers that passed `skipReload: true` to upsertReservePeriod — refetches once after the whole batch. No-op outside Power Apps. */
export async function refreshReserves(): Promise<void> {
  await reloadReservesFromSharePoint()
}

export async function removeReservePeriod(id: string): Promise<void> {
  if (!isPowerAppsEnvironment()) {
    periods = periods.filter((p) => p.id !== id)
    emitPeriods()
    return
  }

  try {
    await Tresorerie_Reserves_Obligatoires_PeriodesService.delete(id)
  } catch (err) {
    console.error('Failed to delete from Tresorerie_Reserves_Obligatoires_Periodes', err)
  }
  await reloadReservesFromSharePoint()
}

/** Nombre de jours de la fenêtre de constitution, bornes incluses — jamais stocké, toujours recalculé depuis début/fin pour ne jamais diverger d'elles. */
export function nombreDeJours(period: Pick<ReservePeriod, 'debut' | 'fin'>): number {
  return dateDiff(period.debut, period.fin) + 1
}

/**
 * The période whose [début, fin] window covers `date`, across ALL years —
 * never filtered by a période's own `annee` tag. A période genuinely can
 * cross a year boundary (e.g. a December-to-January constitution window is
 * still tagged under the December year it started in), so matching by the
 * calendar year of `date` itself would wrongly miss it for the January days.
 * null if no période covers this date (before the first, after the last, or
 * a gap between two) — the caller decides what "uncovered" should display.
 */
export function findPeriodForDate(periods: readonly ReservePeriod[], date: string): ReservePeriod | null {
  return periods.find((p) => date >= p.debut && date <= p.fin) ?? null
}

/**
 * "Moyenne de solde BEAC" — a cumulative average of `balances` that resets
 * to a fresh running average every time the covering constitution période
 * changes (per findPeriodForDate), instead of averaging over the whole
 * series. A gap with no covering période is its own "no période" run, so it
 * also resets separately from whatever période comes before or after it.
 *
 * `dates`/`balances` must be the same length and index-aligned (one balance
 * per date), and — for the average to be meaningful in BEAC terms — must be
 * a contiguous run of calendar days reaching back at least to the start of
 * whichever période covers the first date the caller actually needs an
 * average for (see DetailedCashPlanPage/ProjectionTestPage, which extend
 * their closing-balance series back to the covering période's `debut`
 * before calling this).
 */
export function computePeriodAverageBalance(
  dates: readonly string[],
  balances: readonly number[],
  periods: readonly ReservePeriod[],
): number[] {
  const result: number[] = []
  let runningSum = 0
  let runningCount = 0
  let currentPeriodId: string | null = null
  let hasCurrentRun = false

  dates.forEach((date, i) => {
    const periodId = findPeriodForDate(periods, date)?.id ?? null
    if (!hasCurrentRun || periodId !== currentPeriodId) {
      currentPeriodId = periodId
      hasCurrentRun = true
      runningSum = 0
      runningCount = 0
    }
    runningSum += balances[i] ?? 0
    runningCount += 1
    result.push(runningSum / runningCount)
  })

  return result
}
