import type { CashFlowGroup, CashFlowRow, DayColumn, FlowCategory } from './types'

const WEEKDAY_NAMES = ['Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi', 'Dimanche']

function mondayOfWeekContaining(date: Date) {
  const result = new Date(date)
  const isoDay = (result.getDay() + 6) % 7 // 0 = Monday
  result.setDate(result.getDate() - isoDay)
  return result
}

/**
 * How many Monday-aligned 7-day weeks it takes to reach the last day of
 * `monthIndex` — NOT a constant 4: a calendar month is 28-31 days and its
 * 1st can fall on any weekday, so depending on both, the last day can land
 * in week 4, 5, or 6 of the Monday-aligned grid `getWeekColumns` uses (e.g.
 * July 2026 needs a 5th week just to reach 27-31 July). Any caller offering
 * week navigation must use this instead of a hardcoded count, or the tail
 * end of most months becomes unreachable.
 */
export function weeksInMonth(year: number, monthIndex: number): number {
  const firstOfMonth = new Date(year, monthIndex, 1)
  const firstMonday = mondayOfWeekContaining(firstOfMonth)
  const lastOfMonth = new Date(year, monthIndex + 1, 0)
  const diffDays = Math.round((lastOfMonth.getTime() - firstMonday.getTime()) / 86_400_000)
  return Math.floor(diffDays / 7) + 1
}

/**
 * Locates which (year, monthIndex, week) of the Monday-aligned grid an ISO
 * date ("2026-03-02") falls in — the inverse of getWeekColumns. Used to jump
 * the "Vue détaillée" grid to wherever an imported file's data actually
 * lives, since the grid otherwise defaults to today's month, which has no
 * relation to whatever historical range was just imported.
 */
export function locateDateInMonthGrid(dateIso: string): { year: number; monthIndex: number; week: number } {
  const [y, m, d] = dateIso.split('-').map(Number)
  const target = new Date(y, m - 1, d)
  const firstOfMonth = new Date(y, m - 1, 1)
  const firstMonday = mondayOfWeekContaining(firstOfMonth)
  const diffDays = Math.round((target.getTime() - firstMonday.getTime()) / 86_400_000)
  return { year: y, monthIndex: m - 1, week: Math.floor(diffDays / 7) + 1 }
}

/** Generates the 7 day columns (Monday-Sunday) for `week` (1-based) of the given month. */
export function getWeekColumns(year: number, monthIndex: number, week: number): DayColumn[] {
  const firstOfMonth = new Date(year, monthIndex, 1)
  const firstMonday = mondayOfWeekContaining(firstOfMonth)
  const weekStart = new Date(firstMonday)
  weekStart.setDate(firstMonday.getDate() + (week - 1) * 7)

  return Array.from({ length: 7 }, (_, index) => {
    const day = new Date(weekStart)
    day.setDate(weekStart.getDate() + index)
    // ISO date (e.g. "2026-07-27") — unique across weeks/months/years, unlike
    // a plain "d0".."d6" index which would collide every week and make the
    // edit history / SharePoint DateMouvement column ambiguous.
    const isoDate = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`
    return {
      key: isoDate,
      weekday: WEEKDAY_NAMES[index],
      // Full French date ("2 juin 2025") so the header reads as a single line,
      // matching the reference sheet's "lundi 2 juin 2025" style.
      date: day.toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' }),
    }
  })
}

function row(id: string, label: string, options?: { excludeFromSummary?: boolean; agencyOnly?: boolean }): CashFlowRow {
  return { id, label, excludeFromSummary: options?.excludeFromSummary, agencyOnly: options?.agencyOnly }
}

export const CASH_FLOW_GROUPS: CashFlowGroup[] = [
  {
    id: 'exploitation',
    category: 'exploitation',
    label: "Flux d'Exploitation",
    totalLabel: "Variations flux d'exploitation",
    sections: [
      {
        id: 'entrees-beac',
        kind: 'in',
        // The reference workbook's row 4 formula is SUM(C5:C9), including
        // the calculated "Autres valeurs entrantes" row 9.
        rows: [
          row('retrocession', 'Rétrocession (entrant)'),
          row('systac-gimac-entrant', 'SYSTAC-GIMAC ENTRANT'),
          row('sigma-recus', 'SIGMA REÇUS'),
          row('retours-fonds-beac', 'RETOURS DE FONDS ET REGULS BEAC SUR PREFINANCEMENT'),
        ],
        nested: {
          id: 'autres-entrees',
          summaryLabel: 'Autres valeurs entrantes',
          rows: [
            // Compte clients tombée — moved here from Investissement to match
            // the source sheet (DONNEES PROJECTION 1.xlsx row 11, immediately
            // under row 10 "AUTRES VALEURS ENTRANTES"). This is a
            // DETERMINISTIC_ROWS row (see projectionDerived.ts): it is never
            // itself forecast, even though it now lives under 'exploitation'
            // — see EXPLOITATION_ROW_IDS in useCashFlowData.ts, which
            // excludes DETERMINISTIC_ROWS on top of the category filter. Do
            // not move 'tombees-echeances-titres-propre' (Compte propre) —
            // that one stays in Investissement.
            row('tombees-echeances-titres', "Tombées d'échéances sur titres publics compte clients"),
            row('versement-agence', 'Versement agence'),
            row('previsions-entree-exceptionnelle', "Prévisions d'entrée exceptionnelle", { agencyOnly: true }),
            row('autres-entrees', 'Autres'),
          ],
        },
        summaryLabel: 'Valeur entrantes compte BEAC',
      },
      {
        id: 'sorties-beac',
        kind: 'out',
        // The reference workbook's row 14 formula is SUM(C15:C19), including
        // the calculated "Autres valeurs sortantes" row 19.
        rows: [
          row('frais-retrocession', 'Rétrocession (sortant)'),
          row('systac-gimac-sortant', 'SYSTAC-GIMAC Sortant'),
          row('sigma-emis', 'SIGMA Émis'),
          row('prefinancement-credoc-transfert', 'Préfinancement crédoc transfert'),
        ],
        nested: {
          id: 'autres-sorties',
          summaryLabel: 'Autres valeurs sortantes',
          rows: [
            row('prefinancements-transferts-credocs', 'Préfinancements transferts/crédocs en attente de débit BEAC (MT 202 en cours)'),
            row('credocs-echoir', "Crédocs à échoir dans 1 mois non débités à la BEAC"),
            row('souscription-titres', 'Souscription sur titres publics compte clients'),
            row('retrait-agence-1', 'Retrait agence'),
            row('prevision-sortie-exceptionnelle', 'Prévision de sortie exceptionnelle'),
            row('autres-sorties', 'Autres'),
          ],
        },
        summaryLabel: 'Valeurs sortantes comptes BEAC',
      },
    ],
  },
  {
    id: 'investissement',
    category: 'investissement',
    label: "Flux d'Investissement et placements",
    totalLabel: "Variations flux d'investissement et placements",
    sections: [
      {
        id: 'entrees-investissement',
        kind: 'in',
        rows: [
          row('tombees-echeances-titres-propre', 'Tombées d\'échéances sur titres publics Compte propre'),
          row('remboursement-prets-interbancaires', 'Remboursement prêts interbancaires'),
        ],
        summaryLabel: 'Autres valeurs entrantes',
      },
      {
        id: 'sorties-investissement',
        kind: 'out',
        rows: [
          row('souscription-titres-propre', 'Souscription sur titres publics compte propre'),
          row('prets-interbancaires', 'Prêts interbancaires'),
        ],
        summaryLabel: 'Autres valeurs sortantes',
      },
    ],
  },
  {
    id: 'financement',
    category: 'financement',
    label: 'Flux de Financements',
    totalLabel: 'Variations flux de financement',
    sections: [
      {
        id: 'entrees-financement',
        kind: 'in',
        rows: [
          row('refinancements-hebdo-beac', 'Refinancements hebdomadaire auprès de la BEAC'),
          row('aim-mobilise', 'AIM Mobilisé'),
          row('refinancement-autre-institutions', 'Refinancement obtenu d\'autre institutions financières'),
          row('refinancements-jour-le-jour', 'Refinancements au jour le jour auprès de la BEAC'),
          row('refinancements-terme-interbancaires', 'Refinancements obtenus sur emprunts à terme interbancaires'),
        ],
        summaryLabel: 'Autres valeurs entrantes',
      },
      {
        id: 'sorties-financement',
        kind: 'out',
        rows: [
          row('remboursements-refinancements-hebdo', 'Remboursements Refinancements hebdomadaire auprès de la BEAC'),
          row('remboursement-aim', 'Remboursement AIM'),
          row('remboursement-refinancement-autre-institutions', 'Remboursement sur Refinancement obtenu d\'autre institutions financières'),
          row('remboursements-refinancements-jour-le-jour', 'Remboursements Refinancements au jour le jour auprès de la BEAC'),
          row('remboursements-emprunts-terme-interbancaires', 'Remboursements sur emprunts à terme interbancaires'),
        ],
        summaryLabel: 'Autres valeurs sortantes',
      },
    ],
  },
]

/** rowId -> human-readable label, across top-level and nested rows. Shared by
 * the page (for display) and the data hook (for reconstructing EditRecord
 * labels from SharePoint records, which only store rowId). */
export const ROW_LABEL_BY_ID: Record<string, string> = Object.fromEntries(
  CASH_FLOW_GROUPS.flatMap((group) =>
    group.sections.flatMap((section) => [
      ...section.rows.map((row) => [row.id, row.label] as const),
      ...(section.nested?.rows.map((row) => [row.id, row.label] as const) ?? []),
    ]),
  ),
)

/** rowId -> which category group it belongs to (exploitation / investissement / financement) — lets a caller (e.g. the prediction page) treat rows differently by category, such as restricting forecasting to exploitation only. */
export const ROW_CATEGORY_BY_ID: Record<string, FlowCategory> = Object.fromEntries(
  CASH_FLOW_GROUPS.flatMap((group) =>
    group.sections.flatMap((section) => [
      ...section.rows.map((row) => [row.id, group.category] as const),
      ...(section.nested?.rows.map((row) => [row.id, group.category] as const) ?? []),
    ]),
  ),
)

/** Formats an ISO date key ("2026-07-27") the same way column headers are
 * displayed ("lundi 27 juillet 2026"), so history reconstructed from
 * SharePoint (which only stores the ISO key) gets a matching label. */
export function formatColumnLabelFromKey(isoDate: string): string {
  const [year, month, day] = isoDate.split('-').map(Number)
  if (!year || !month || !day) return isoDate
  const date = new Date(year, month - 1, day)
  return date.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
}