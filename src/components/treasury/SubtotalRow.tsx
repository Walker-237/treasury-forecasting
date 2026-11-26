import { Fragment } from 'react'
import { AmountCell } from './AmountCell'
import type { DayColumn } from './types'
import { isWeekendColumn } from './weekend'
import { WeekendCell } from './WeekendCell'

interface SubtotalRowProps {
  label: string
  values: number[]
  columns: DayColumn[]
  variant: 'summary' | 'total'
  /** One flag per column, shared with every MatrixRow on the page (prediction page) — when true, `values` at that index sums predicted rows, not real ones: rendered purple, with the real total in `compareValues` revealed on hover. */
  predictedFlags?: boolean[]
  /** This subtotal's real total per column (sum of real rows) — only read where predictedFlags is true. `null` means at least the relevant real data isn't known for that date. */
  compareValues?: (number | null)[]
}

export function SubtotalRow({ label, values, columns, variant, predictedFlags, compareValues }: SubtotalRowProps) {
  return (
    <Fragment>
      <div
        className="sticky left-[96px] z-10 flex items-center border border-brand-green-dark bg-brand-green px-2 py-1 text-[10px] font-bold uppercase leading-tight text-white"
        style={{ gridColumn: 2 }}
      >
        {label}
      </div>
      {columns.map((column, index) => {
        if (isWeekendColumn(column)) return <WeekendCell key={column.key} dark />
        const predicted = predictedFlags?.[index] ?? false
        return (
          <AmountCell
            key={column.key}
            value={values[index] ?? 0}
            variant={predicted ? 'predicted' : variant}
            compareReal={predicted ? (compareValues?.[index] ?? null) : undefined}
            tooltipLabel={predicted ? `${label} · ${column.date}` : undefined}
          />
        )
      })}
    </Fragment>
  )
}
