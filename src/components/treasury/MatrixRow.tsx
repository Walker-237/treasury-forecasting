import { Fragment } from 'react'
import { AmountCell } from './AmountCell'
import type { DayColumn, EditRecord } from './types'
import { isWeekendColumn } from './weekend'
import { WeekendCell } from './WeekendCell'

interface MatrixRowProps {
  rowId: string
  label: string
  values: number[]
  columns: DayColumn[]
  onChange: (dayIndex: number, value: number) => void
  lastEditByCell?: Record<string, EditRecord>
  readOnly?: boolean
  /** One flag per column, shared across every row (prediction page) — when true, `values` at that index is a model prediction, rendered purple. */
  predictedFlags?: boolean[]
  /** The Super Trésorier may turn a prediction into an audited manual override. */
  allowPredictedEdit?: boolean
  /** This row's real value per column — only read where predictedFlags is true. `null` means the source file has no real value for that date. */
  compareValues?: (number | null)[]
  /** One flag per column — true where this cell holds a manual override on an otherwise-forecastable row, so "Effacer" can delete it and restore the live prediction. */
  clearableFlags?: boolean[]
  onClearOverride?: (dayIndex: number) => void
}

export function MatrixRow({
  rowId,
  label,
  values,
  columns,
  onChange,
  lastEditByCell,
  readOnly = false,
  predictedFlags,
  allowPredictedEdit = false,
  compareValues,
  clearableFlags,
  onClearOverride,
}: MatrixRowProps) {
  return (
    <Fragment>
      <div
        className="sticky left-[96px] z-10 flex items-center border border-neutral-200 bg-white px-2 py-1 text-[10.5px] leading-tight text-neutral-700"
        style={{ gridColumn: 2 }}
      >
        {label}
      </div>
      {columns.map((column, index) => {
        if (isWeekendColumn(column)) return <WeekendCell key={column.key} />
        const predicted = predictedFlags?.[index] ?? false
        const clearable = clearableFlags?.[index] ?? false
        return (
          <AmountCell
            key={column.key}
            value={values[index] ?? 0}
            variant={predicted ? 'predicted' : 'light'}
            editable={!readOnly && (!predicted || allowPredictedEdit)}
            onChange={(value) => onChange(index, value)}
            lastEdit={lastEditByCell?.[`${rowId}:${column.key}`] ?? null}
            compareReal={predicted ? (compareValues?.[index] ?? null) : undefined}
            tooltipLabel={predicted ? `${label} · ${column.date}` : undefined}
            lockedTooltip={undefined}
            clearable={!readOnly && clearable}
            onClear={onClearOverride ? () => onClearOverride(index) : undefined}
          />
        )
      })}
    </Fragment>
  )
}
