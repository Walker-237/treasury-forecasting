/**
 * Matches a "PLAN DE TRESORERIE" export's own row labels
 * (parseTresorerieXlsx.ts) against this app's rowId space (mockData.ts) —
 * the file spells a handful of rubriques differently from the app, or has a
 * genuine name collision that only the row's position in the sheet
 * resolves. Same matching rules ProjectionTestPage.tsx built and verified
 * against a real export, pulled into a shared module so more than one
 * feature (the annual exploitation forecast's historical-upload button) can
 * use them without re-deriving or drifting from the original.
 */
import type { ParsedTresorerieWorkbook } from './parseTresorerieXlsx'
import { ROW_LABEL_BY_ID } from '../../components/treasury/mockData'

const DIACRITIC_MARKS = new RegExp('[̀-ͯ]', 'g')

function normalizeLabel(label: string): string {
  return label
    .normalize('NFD')
    .replace(DIACRITIC_MARKS, '')
    .replace(/[^A-Z0-9]/gi, '')
    .toUpperCase()
}

// The app disambiguates in/out rows that share a base name with a "(entrant)"
// / "(sortant)" suffix (e.g. "Rétrocession (entrant)") — the source file
// never does, it relies on which section the row sits in instead. Stripped
// before matching so this systematic difference doesn't block a real match.
function stripDirectionSuffix(label: string): string {
  return label.replace(/\s*\((entrant|sortant)\)\s*$/i, '')
}

// A handful of rows are worded differently enough in the source file that
// stripping the direction suffix still isn't enough. Kept as an explicit,
// auditable list rather than fuzzy matching, which risks silently attaching
// the wrong row's numbers.
const APP_LABEL_ALIASES: Partial<Record<string, string>> = {
  'frais-retrocession': 'FRAIS / RETROCESSION',
  // The rest are spelling/pluralization quirks specific to the bank's own
  // "PLAN DE TRESORERIE" template — worth aliasing since the same template
  // repeats on every export, unlike a one-off typo.
  'previsions-entree-exceptionnelle': "Prévisions d'entrée exceptionelle", // sic — template omits the second "n"
  'credocs-echoir': 'Crédocs à écheoir dans 1 mois non débités à la BEAC', // sic — template says "écheoir"
  'prevision-sortie-exceptionnelle': 'Prévisions de sortie exceptionnelle', // sic — template uses the plural
  'remboursement-refinancement-autre-institutions':
    "Rembourssement sur Refinancement obtenu d'autre institutions financières", // sic — template double-s's "Rembourssement"
}

// "Autres" appears twice in the source template with the exact same literal
// label — once under the entrées section, once under sorties — so
// normalizing collapses them to the same key. The entrées one always
// appears first in the sheet (occurrence 0), the sorties one second
// (occurrence 1) — a stable structural fact of this template (entrées
// section before sorties section), not a guess.
const DUPLICATE_LABEL_OCCURRENCE_INDEX: Partial<Record<string, number>> = {
  'autres-entrees': 0,
  'autres-sorties': 1,
}

/**
 * rowId -> ISO date -> value, for every rowId this app knows about that the
 * uploaded file has a matching column for. A label appearing more than once
 * in the file (e.g. "Autres") is only resolved to a specific rowId when
 * DUPLICATE_LABEL_OCCURRENCE_INDEX names which occurrence — otherwise left
 * unmatched rather than risking the wrong series.
 */
export function buildFileSeriesByRowId(workbook: ParsedTresorerieWorkbook): Record<string, Map<string, number>> {
  const byNormalizedLabel = new Map<string, Map<string, number>[]>()
  for (const row of workbook.rows) {
    const key = normalizeLabel(row.label)
    const byDate = new Map<string, number>()
    workbook.dates.forEach((date, i) => {
      const value = row.values[i]
      if (value !== null) byDate.set(date, value)
    })
    const occurrences = byNormalizedLabel.get(key) ?? []
    occurrences.push(byDate)
    byNormalizedLabel.set(key, occurrences)
  }

  const out: Record<string, Map<string, number>> = {}
  for (const rowId of Object.keys(ROW_LABEL_BY_ID)) {
    const alias = APP_LABEL_ALIASES[rowId]
    const key = normalizeLabel(alias ?? stripDirectionSuffix(ROW_LABEL_BY_ID[rowId]))
    const occurrences = byNormalizedLabel.get(key)
    if (!occurrences) continue
    if (occurrences.length === 1) {
      out[rowId] = occurrences[0]
      continue
    }
    const occurrenceIndex = DUPLICATE_LABEL_OCCURRENCE_INDEX[rowId]
    if (occurrenceIndex !== undefined && occurrences[occurrenceIndex]) out[rowId] = occurrences[occurrenceIndex]
  }
  return out
}
