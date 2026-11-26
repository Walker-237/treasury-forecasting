import { CASH_FLOW_GROUPS } from './mockData'

export function sumArrays(arrays: number[][], columnCount: number): number[] {
  const totals = new Array(columnCount).fill(0)
  for (const values of arrays) {
    for (let i = 0; i < columnCount; i++) {
      totals[i] += values[i] ?? 0
    }
  }
  return totals
}

export interface CashFlowSummaries {
  sectionSummaries: Record<string, number[]>
  groupTotals: Record<string, number[]>
}

/**
 * Sums row values into section subtotals and group totals, exactly matching
 * the source sheet's formulas (see CASH_FLOW_GROUPS / row.excludeFromSummary).
 * Extracted out of useCashFlowData so ProjectionTestPage can run the same
 * math over a model-predicted matrix instead of the real one, without the
 * two ever drifting apart.
 */
export function computeCashFlowSummaries(values: Record<string, number[]>, columnCount: number): CashFlowSummaries {
  const sectionSummaries: Record<string, number[]> = {}
  const groupTotals: Record<string, number[]> = {}

  for (const group of CASH_FLOW_GROUPS) {
    const inTotals: number[][] = []
    const outTotals: number[][] = []

    for (const section of group.sections) {
      // Only rows NOT explicitly excluded feed the section's subtotal. The
      // reference workbook formulas here are contiguous SUM ranges.
      const summableRows = section.rows.filter((r) => !r.excludeFromSummary)
      const ownSum = sumArrays(
        summableRows.map((r) => values[r.id] ?? new Array(columnCount).fill(0)),
        columnCount,
      )

      let nestedSum = new Array(columnCount).fill(0)
      if (section.nested) {
        // The reference workbook calculates both nested Autres valeurs rows
        // from their detail rows before adding them to the parent subtotal.
        const nestedFormulaPresent = section.nested.id === 'autres-entrees' || section.nested.id === 'autres-sorties'
        if (nestedFormulaPresent || group.id !== 'exploitation') {
          nestedSum = sumArrays(
            section.nested.rows.map((r) => values[r.id] ?? new Array(columnCount).fill(0)),
            columnCount,
          )
        }
        sectionSummaries[section.nested.id] = nestedSum
      }

      const summary = ownSum.map((value, index) => value + nestedSum[index])
      sectionSummaries[section.id] = summary
      ;(section.kind === 'in' ? inTotals : outTotals).push(summary)
    }

    const entrees = sumArrays(inTotals, columnCount)
    const sorties = sumArrays(outTotals, columnCount)
    groupTotals[group.id] = entrees.map((value, index) => value - sorties[index])
  }

  return { sectionSummaries, groupTotals }
}
