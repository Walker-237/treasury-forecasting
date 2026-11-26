export type FlowCategory = 'exploitation' | 'investissement' | 'financement'

export interface DayColumn {
  key: string
  weekday: string
  date: string
}

export interface CashFlowRow {
  id: string
  label: string
  /**
  * True for lines that are displayed inside a section but are NOT part of
  * that section's own subtotal formula.
   */
  excludeFromSummary?: boolean
  /**
   * True for rows that can only be supplied through the agency
   * submit→validate workflow (see SaisieAgencesPage/ValidationTresoreriePage)
   * — the main matrix cell stays locked for every role, including
   * Administrateur/Trésorier, so its value only ever changes via an
   * approved agency submission.
   */
  agencyOnly?: boolean
}

/**
 * A subtotal block nested inside a parent CashFlowSection. Its own rows sum
 * to its own subtotal (displayed as its own row, e.g. "AUTRES VALEURS
 * ENTRANTES" at row 9), and that subtotal also feeds into the parent
 * section's summary (e.g. C4 = C5 + C6 + C9).
 */
export interface NestedCashFlowSection {
  id: string
  summaryLabel: string
  rows: CashFlowRow[]
}

export interface CashFlowSection {
  id: string
  kind: 'in' | 'out'
  rows: CashFlowRow[]
  nested?: NestedCashFlowSection
  summaryLabel: string
}

export interface CashFlowGroup {
  id: string
  category: FlowCategory
  label: string
  sections: CashFlowSection[]
  totalLabel: string
}

/**
 * One append-only entry in the edit history. Mirrors the columns of the
 * planned SharePoint `Tresorerie_Historique` list (LigneId, DateMouvement,
 * AncienneValeur, NouvelleValeur, ModifiePar, ModifieLe) so the eventual
 * write-through to SharePoint is a straight field mapping.
 */
export interface EditRecord {
  id: string
  rowId: string
  rowLabel: string
  columnKey: string
  columnLabel: string
  previousValue: number | null
  newValue: number
  modifiedBy: string
  modifiedAt: string
}
