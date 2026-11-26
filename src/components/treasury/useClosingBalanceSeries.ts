import { useMemo } from 'react'
import type { DayColumn } from './types'
import { computeCashFlowSummaries } from './cashFlowSummaries'
import { computePeriodAverageBalance, findPeriodForDate, type ReservePeriod } from '../../lib/reservesCalendar'
import { buildDayRangeColumns, sliceForColumns } from '../../lib/dateColumns'

/** Solde d'ouverture du plan de trésorerie — valeur de démonstration. */
export const DEFAULT_OPENING_BALANCE = 50_000_000_000
export const OPENING_BALANCE_DATE = '2026-02-23'

export interface ClosingBalanceInputs {
  columns: DayColumn[]
  valuesForColumns: (cols: DayColumn[]) => Record<string, number[]>
  openingBalance: number
  allReservePeriods: ReservePeriod[]
  /** Manuel > calendrier > null, un par colonne — voir DetailedCashPlanPage pour la résolution. */
  reserveRequirementByDate: (number | null)[]
  closingBalanceOverridesByDate: Record<string, number>
}

export interface ClosingBalanceSeries {
  /** "Solde d'ouverture BEAC" per column — each day's own opening (the
  * previous day's closing balance), not just the single `openingBalance`
  * constant repeated. The opening input applies only on
  * OPENING_BALANCE_DATE; later days are carried forward from the previous
  * closing balance. */
  openingBalance: number[]
  closingBalance: number[]
  averageBalance: number[]
  gap: number[]
}

export function computeBalanceSeries(
  groupTotals: Record<string, number[]>,
  length: number,
  openingBalance: number,
  closingBalanceOverrides: (number | null)[] = [],
): { openingBalance: number[]; closingBalance: number[] } {
  // There is no default closing balance: the first closing balance is
  // derived from the default opening balance and that day's three flows.
  const grandTotal = Array.from({ length }, (_, i) =>
    (groupTotals.exploitation?.[i] ?? 0) +
    (groupTotals.investissement?.[i] ?? 0) +
    (groupTotals.financement?.[i] ?? 0),
  )
  const opening: number[] = []
  const closing: number[] = []
  grandTotal.forEach((dayTotal, i) => {
    const previous = i === 0 ? openingBalance : closing[i - 1]
    opening.push(previous)
    closing.push(closingBalanceOverrides[i] ?? previous + dayTotal)
  })
  return { openingBalance: opening, closingBalance: closing }
}

/**
 * Solde de clôture BEAC / moyenne de solde BEAC / écart sur réserve
 * obligatoire, pour un ensemble de colonnes quelconque — extrait de
 * DetailedCashPlanPage (seul consommateur historique) pour être partagé
 * avec RapportGeneralPage sans dupliquer ce calcul : le report du solde
 * d'ouverture jour après jour doit repartir du début de la période de
 * réserve obligatoire couvrant le premier jour demandé (la moyenne se
 * réinitialise à chaque nouvelle période — computePeriodAverageBalance),
 * pas seulement des colonnes affichées.
 */
export function useClosingBalanceSeries({
  columns,
  valuesForColumns,
  openingBalance,
  allReservePeriods,
  reserveRequirementByDate,
  closingBalanceOverridesByDate,
}: ClosingBalanceInputs): ClosingBalanceSeries {
  const extendedColumns = useMemo(() => {
    const firstVisible = columns[0]?.key
    const lastVisible = columns[columns.length - 1]?.key
    if (!firstVisible || !lastVisible) return columns
    const coveringPeriod = findPeriodForDate(allReservePeriods, firstVisible)
    const periodStart = coveringPeriod?.debut ?? firstVisible
    const wideStart = lastVisible >= OPENING_BALANCE_DATE ? OPENING_BALANCE_DATE : periodStart
    return wideStart < firstVisible ? buildDayRangeColumns(wideStart, lastVisible) : columns
  }, [columns, allReservePeriods])

  const wideValues = useMemo(() => valuesForColumns(extendedColumns), [valuesForColumns, extendedColumns])
  const wideGroupTotals = useMemo(
    () => computeCashFlowSummaries(wideValues, extendedColumns.length).groupTotals,
    [wideValues, extendedColumns.length],
  )

  return useMemo(() => {
    const { openingBalance: wideOpening, closingBalance: wideBalance } = computeBalanceSeries(
      wideGroupTotals,
      extendedColumns.length,
      openingBalance,
      extendedColumns.map((column) => closingBalanceOverridesByDate[column.key] ?? null),
    )

    const wideAverage = computePeriodAverageBalance(
      extendedColumns.map((c) => c.key),
      wideBalance,
      allReservePeriods,
    )

    const opening = sliceForColumns(extendedColumns, wideOpening, columns, 0)
    const balance = sliceForColumns(extendedColumns, wideBalance, columns, 0)
    const average = sliceForColumns(extendedColumns, wideAverage, columns, 0)

    // Écart = Moyenne de solde BEAC − Réserve obligatoire, matching row 56
    // of the reference workbook (period average, not the daily balance).
    // No période covering a date -> no defined requirement -> no écart to show either (0, renders as "—").
    const gapValues = average.map((avg, i) =>
      reserveRequirementByDate[i] !== null ? avg - (reserveRequirementByDate[i] as number) : 0,
    )

    return { openingBalance: opening, closingBalance: balance, averageBalance: average, gap: gapValues }
  }, [columns, extendedColumns, wideGroupTotals, openingBalance, reserveRequirementByDate, closingBalanceOverridesByDate, allReservePeriods])
}