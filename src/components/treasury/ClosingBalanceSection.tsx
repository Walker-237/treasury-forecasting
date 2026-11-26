import { AmountCell } from './AmountCell'
import { GroupHeader } from './GroupHeader'
import { gridTemplateColumns } from './gridLayout'
import type { DayColumn, EditRecord } from './types'
import { isWeekendColumn } from './weekend'
import { WeekendCell } from './WeekendCell'

interface ClosingBalanceSectionProps {
  columns: DayColumn[]
  closingBalance: number[]
  /**
   * Per column — resolved value for that date (manual override if the user
   * typed one for that exact date, else the calendar période covering it,
   * else 0). 0 renders as "—" via formatAmount, which is also exactly what
   * an uncovered/undefined date should look like — see DetailedCashPlanPage.
   */
  reserveRequirementValues: number[]
  averageBalance: number[]
  gap: number[]
  /** One flag per column — true when that date is the `fin` (last day) of some réserve obligatoire période, highlighting "Solde de clôture BEAC" in yellow that day. */
  periodEndFlags?: boolean[]
  onReserveRequirementChange: (dayIndex: number, value: number) => void
  readOnly?: boolean
  /** One flag per column (prediction page) — when true, closingBalance/averageBalance/gap at that index are derived from the selected model's predicted rows, not real ones: rendered purple, with the real figures revealed on hover. */
  predictedFlags?: boolean[]
  /** Real closing balance per column — only read where predictedFlags is true. `null` means the source file has no real closing balance for that date. */
  compareClosingBalance?: (number | null)[]
  /** Last manual edit per "Réserve obligatoire" cell, keyed by column date (ISO) — drives the same red-dot/tooltip every other editable cell in the grid shows. */
  lastReserveRequirementEditByDate?: Record<string, EditRecord>
  onClosingBalanceClick?: (dayIndex: number) => void
}

export function ClosingBalanceSection({
  columns,
  closingBalance,
  reserveRequirementValues,
  averageBalance,
  gap,
  onReserveRequirementChange,
  readOnly,
  predictedFlags,
  compareClosingBalance,
  lastReserveRequirementEditByDate,
  periodEndFlags,
  onClosingBalanceClick,
}: ClosingBalanceSectionProps) {
  return (
    <div className="grid" style={{ gridTemplateColumns: gridTemplateColumns(columns.length) }}>
      <GroupHeader label="Solde BEAC et réserve obligatoire" rowSpan={4} />

      {/* Solde de clôture BEAC — total row */}
      <div
        className="sticky left-[96px] z-10 flex items-center border border-brand-green-dark bg-brand-green px-2 py-1 text-[10px] font-bold uppercase leading-tight text-white"
        style={{ gridColumn: 2 }}
      >
        Solde de clôture BEAC
      </div>
      {columns.map((column, index) => {
        if (isWeekendColumn(column)) return <WeekendCell key={column.key} dark />
        const predicted = predictedFlags?.[index] ?? false
        return (
          <AmountCell
            key={column.key}
            value={closingBalance[index] ?? 0}
            variant={predicted ? 'predicted' : 'total'}
            compareReal={predicted ? (compareClosingBalance?.[index] ?? null) : undefined}
            tooltipLabel={predicted ? `Solde de clôture BEAC · ${column.date}` : undefined}
            highlighted={periodEndFlags?.[index] ?? false}
            onClick={!predicted && onClosingBalanceClick ? () => onClosingBalanceClick(index) : undefined}
          />
        )
      })}

      {/* Réserve obligatoire — editable, always real (not a forecast target) */}
      <div
        className="sticky left-[96px] z-10 flex items-center border border-brand-green-dark bg-brand-green px-2 py-1 text-[10px] font-bold uppercase leading-tight text-white"
        style={{ gridColumn: 2 }}
      >
        Réserve obligatoire
      </div>
      {columns.map((column, index) =>
        isWeekendColumn(column) ? (
          <WeekendCell key={column.key} dark />
        ) : (
          <AmountCell
            key={column.key}
            value={reserveRequirementValues[index] ?? 0}
            variant="reserve"
            editable={!readOnly}
            onChange={(value) => onReserveRequirementChange(index, value)}
            lastEdit={lastReserveRequirementEditByDate?.[column.key] ?? null}
          />
        ),
      )}

      {/* Moyenne de solde BEAC — plain row */}
      <div
        className="sticky left-[96px] z-10 flex items-center border border-neutral-200 bg-white px-2 py-1 text-[10.5px] leading-tight text-neutral-700"
        style={{ gridColumn: 2 }}
      >
        Moyenne de solde BEAC
      </div>
      {columns.map((column, index) =>
        isWeekendColumn(column) ? (
          <WeekendCell key={column.key} />
        ) : (
          <AmountCell key={column.key} value={averageBalance[index] ?? 0} variant="light" />
        ),
      )}

      {/* Écart sur réserve obligatoire — red alert band */}
      <div
        className="sticky left-[96px] z-10 flex items-center border border-brand-red-dark bg-brand-red px-2 py-1 text-[10px] font-bold uppercase leading-tight text-white"
        style={{ gridColumn: 2 }}
      >
        Écart sur réserve obligatoire
      </div>
      {columns.map((column, index) =>
        isWeekendColumn(column) ? (
          <WeekendCell key={column.key} dark />
        ) : (
          <AmountCell key={column.key} value={gap[index] ?? 0} variant="alert" />
        ),
      )}
    </div>
  )
}