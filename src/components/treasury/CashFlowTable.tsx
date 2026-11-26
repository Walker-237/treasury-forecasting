import { Fragment } from 'react'
import { AmountCell } from './AmountCell'
import { GroupHeader } from './GroupHeader'
import { gridTemplateColumns } from './gridLayout'
import { MatrixRow } from './MatrixRow'
import { SubtotalRow } from './SubtotalRow'
import type { CashFlowGroup, DayColumn, EditRecord } from './types'
import { isWeekendColumn } from './weekend'
import { WeekendCell } from './WeekendCell'

interface CashFlowTableProps {
  groups: CashFlowGroup[]
  columns: DayColumn[]
  openingBalance?: number[]
  values: Record<string, number[]>
  sectionSummaries: Record<string, number[]>
  groupTotals: Record<string, number[]>
  onValueChange: (rowId: string, dayIndex: number, value: number) => void
  lastEditByCell?: Record<string, EditRecord>
  /** When true, every amount cell renders read-only (used for the Agent role). */
  readOnly?: boolean
  /** Allows the privileged role to override purple forecast cells. */
  allowPredictedEdit?: boolean
  /** One flag array per column per group id (prediction page) — lets some groups (e.g. exploitation) be forecast while others (too little real data to model meaningfully) stay real/flat. Keyed by CashFlowGroup.id. */
  predictedFlags?: Record<string, boolean[]>
  /** Per-row override on top of `predictedFlags`, keyed by rowId — for rows neutralised within an otherwise-forecast group (e.g. event-driven exploitation rubriques forced to a hard zero). Present for a rowId ⇒ used verbatim instead of the group's flags for that row only. */
  predictedFlagOverridesByRow?: Record<string, boolean[]>
  /** Real values to reveal on hover for predicted cells — same shape as `values`/`sectionSummaries`/`groupTotals`. `null` means the source file has no real value for that date. */
  compareValues?: Record<string, (number | null)[]>
  compareSectionSummaries?: Record<string, (number | null)[]>
  compareGroupTotals?: Record<string, (number | null)[]>
  /** Per-row flags for cells holding a manual override on an otherwise-forecastable row — see useCashFlowData's manualOverrideByRow. Drives the "Effacer" control. */
  manualOverrideByRow?: Record<string, boolean[]>
  onClearOverride?: (rowId: string, dayIndex: number) => void
}

function GroupBlock({
  group,
  columns,
  values,
  sectionSummaries,
  groupTotal,
  onValueChange,
  lastEditByCell,
  readOnly,
  allowPredictedEdit,
  predictedFlags,
  predictedFlagOverridesByRow,
  compareValues,
  compareSectionSummaries,
  compareGroupTotal,
  manualOverrideByRow,
  onClearOverride,
}: {
  group: CashFlowGroup
  columns: DayColumn[]
  values: Record<string, number[]>
  sectionSummaries: Record<string, number[]>
  groupTotal: number[]
  onValueChange: (rowId: string, dayIndex: number, value: number) => void
  lastEditByCell?: Record<string, EditRecord>
  readOnly?: boolean
  allowPredictedEdit?: boolean
  /** Already resolved to this one group — CashFlowTable looks up the right array per group id before passing it down. */
  predictedFlags?: boolean[]
  predictedFlagOverridesByRow?: Record<string, boolean[]>
  compareValues?: Record<string, (number | null)[]>
  compareSectionSummaries?: Record<string, (number | null)[]>
  compareGroupTotal?: (number | null)[]
  manualOverrideByRow?: Record<string, boolean[]>
  onClearOverride?: (rowId: string, dayIndex: number) => void
}) {
  const totalRows =
    group.sections.reduce(
      (count, section) =>
        count + section.rows.length + 1 + (section.nested ? section.nested.rows.length + 1 : 0),
      0,
    ) + 1

  return (
    <div className="grid" style={{ gridTemplateColumns: gridTemplateColumns(columns.length) }}>
      <GroupHeader label={group.label} rowSpan={totalRows} />

      {group.sections.map((section) => (
        <Fragment key={section.id}>
          <SubtotalRow
            label={section.summaryLabel}
            values={sectionSummaries[section.id] ?? []}
            columns={columns}
            variant="summary"
            predictedFlags={predictedFlags}
            compareValues={compareSectionSummaries?.[section.id]}
          />
          {section.rows.map((dataRow) => (
            <MatrixRow
              key={dataRow.id}
              rowId={dataRow.id}
              label={dataRow.label}
              values={values[dataRow.id] ?? []}
              columns={columns}
              onChange={(dayIndex, value) => onValueChange(dataRow.id, dayIndex, value)}
              lastEditByCell={lastEditByCell}
              readOnly={readOnly}
              allowPredictedEdit={allowPredictedEdit}
              predictedFlags={predictedFlagOverridesByRow?.[dataRow.id] ?? predictedFlags}
              compareValues={compareValues?.[dataRow.id]}
              clearableFlags={manualOverrideByRow?.[dataRow.id]}
              onClearOverride={onClearOverride ? (dayIndex) => onClearOverride(dataRow.id, dayIndex) : undefined}
            />
          ))}

          {section.nested && (
            <>
              <SubtotalRow
                label={section.nested.summaryLabel}
                values={sectionSummaries[section.nested.id] ?? []}
                columns={columns}
                variant="summary"
                predictedFlags={predictedFlags}
                compareValues={compareSectionSummaries?.[section.nested.id]}
              />
              {section.nested.rows.map((dataRow) => (
                <MatrixRow
                  key={dataRow.id}
                  rowId={dataRow.id}
                  label={dataRow.label}
                  values={values[dataRow.id] ?? []}
                  columns={columns}
                  onChange={(dayIndex, value) => onValueChange(dataRow.id, dayIndex, value)}
                  lastEditByCell={lastEditByCell}
                  readOnly={readOnly}
                  allowPredictedEdit={allowPredictedEdit}
                  predictedFlags={predictedFlagOverridesByRow?.[dataRow.id] ?? predictedFlags}
                  compareValues={compareValues?.[dataRow.id]}
                  clearableFlags={manualOverrideByRow?.[dataRow.id]}
                  onClearOverride={onClearOverride ? (dayIndex) => onClearOverride(dataRow.id, dayIndex) : undefined}
                />
              ))}
            </>
          )}
        </Fragment>
      ))}

      <SubtotalRow
        label={group.totalLabel}
        values={groupTotal}
        columns={columns}
        variant="total"
        predictedFlags={predictedFlags}
        compareValues={compareGroupTotal}
      />
    </div>
  )
}

export function CashFlowTable({
  groups,
  columns,
  openingBalance,
  values,
  sectionSummaries,
  groupTotals,
  onValueChange,
  lastEditByCell,
  readOnly,
  allowPredictedEdit,
  predictedFlags,
  predictedFlagOverridesByRow,
  compareValues,
  compareSectionSummaries,
  compareGroupTotals,
  manualOverrideByRow,
  onClearOverride,
}: CashFlowTableProps) {
  return (
    <div className="min-w-max bg-white">
      {/* Header — sticks to the top of the shared scroll area */}
      <div className="sticky top-0 z-20 grid" style={{ gridTemplateColumns: gridTemplateColumns(columns.length) }}>
        <div className="col-span-2 flex items-center justify-center border border-brand-green-dark bg-brand-green px-2 py-1.5 text-center text-[10px] font-bold uppercase tracking-wide text-white">
          Rubriques
        </div>
        {columns.map((column) => (
          <div
            key={column.key}
            className="flex items-center justify-center border border-brand-green-dark bg-brand-green px-1 py-1.5 text-center text-[10px] font-bold text-white"
          >
            {column.weekday.toLowerCase()} {column.date}
            {isWeekendColumn(column) && (
              <span className="ml-1 rounded bg-black/15 px-1 py-0.5 text-[8px] font-semibold normal-case">
                Décalé
              </span>
            )}
          </div>
        ))}
      </div>

      {openingBalance && (
        <div className="grid" style={{ gridTemplateColumns: gridTemplateColumns(columns.length) }}>
          <div
            className="sticky left-0 z-10 flex items-center border border-brand-green-dark bg-brand-green px-2 py-1 text-[10px] font-bold uppercase leading-tight text-white"
            style={{ gridColumn: '1 / span 2' }}
          >
            Solde d'ouverture BEAC
          </div>
          {columns.map((column, index) =>
            isWeekendColumn(column) ? (
              <WeekendCell key={column.key} dark />
            ) : (
              <AmountCell key={column.key} value={openingBalance[index] ?? 0} variant="total" />
            ),
          )}
        </div>
      )}

      {/* Groups */}
      <div className="flex flex-col">
        {groups.map((group) => (
          <GroupBlock
            key={group.id}
            group={group}
            columns={columns}
            values={values}
            sectionSummaries={sectionSummaries}
            groupTotal={groupTotals[group.id] ?? []}
            onValueChange={onValueChange}
            lastEditByCell={lastEditByCell}
            readOnly={readOnly}
            allowPredictedEdit={allowPredictedEdit}
            predictedFlags={predictedFlags?.[group.id]}
            predictedFlagOverridesByRow={predictedFlagOverridesByRow}
            compareValues={compareValues}
            compareSectionSummaries={compareSectionSummaries}
            compareGroupTotal={compareGroupTotals?.[group.id]}
            manualOverrideByRow={manualOverrideByRow}
            onClearOverride={onClearOverride}
          />
        ))}
      </div>
    </div>
  )
}
