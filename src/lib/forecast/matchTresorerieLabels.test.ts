import { describe, expect, it } from 'vitest'
import { buildFileSeriesByRowId } from './matchTresorerieLabels'
import type { ParsedTresorerieWorkbook } from './parseTresorerieXlsx'

function workbook(rows: { label: string; values: (number | null)[] }[], dates: string[]): ParsedTresorerieWorkbook {
  return { dates, rows }
}

describe('buildFileSeriesByRowId', () => {
  it('matches a row whose label is identical to the app label, case/diacritics aside', () => {
    const wb = workbook([{ label: 'RETROCESSION', values: [1_000, 2_000] }], ['2026-03-02', '2026-03-03'])
    const out = buildFileSeriesByRowId(wb)
    expect(out['retrocession']?.get('2026-03-02')).toBe(1_000)
    expect(out['retrocession']?.get('2026-03-03')).toBe(2_000)
  })

  it('strips the app-only "(entrant)"/"(sortant)" suffix before matching', () => {
    const wb = workbook([{ label: 'RETROCESSION', values: [10] }], ['2026-03-02'])
    const out = buildFileSeriesByRowId(wb)
    // The app has BOTH 'retrocession' (labeled "Rétrocession (entrant)") and
    // 'frais-retrocession' (aliased to "FRAIS / RETROCESSION") — a bare
    // "RETROCESSION" in the file should resolve to the entrant row only.
    expect(out['retrocession']?.get('2026-03-02')).toBe(10)
    expect(out['frais-retrocession']).toBeUndefined()
  })

  it('resolves an aliased label the template spells differently from the app', () => {
    const wb = workbook([{ label: 'FRAIS / RETROCESSION', values: [55] }], ['2026-03-02'])
    const out = buildFileSeriesByRowId(wb)
    expect(out['frais-retrocession']?.get('2026-03-02')).toBe(55)
  })

  it('resolves the duplicate "Autres" label to the correct rowId by occurrence order (entrées first, sorties second)', () => {
    const wb = workbook(
      [
        { label: 'Autres', values: [100] },
        { label: 'Autres', values: [200] },
      ],
      ['2026-03-02'],
    )
    const out = buildFileSeriesByRowId(wb)
    expect(out['autres-entrees']?.get('2026-03-02')).toBe(100)
    expect(out['autres-sorties']?.get('2026-03-02')).toBe(200)
  })

  it('leaves a rowId unmatched (never guesses) when the file has no corresponding label', () => {
    const wb = workbook([{ label: 'UNE RUBRIQUE INCONNUE', values: [1] }], ['2026-03-02'])
    const out = buildFileSeriesByRowId(wb)
    expect(out['retrocession']).toBeUndefined()
  })

  it('skips a null cell rather than treating it as zero', () => {
    const wb = workbook([{ label: 'RETROCESSION', values: [null, 5] }], ['2026-03-02', '2026-03-03'])
    const out = buildFileSeriesByRowId(wb)
    expect(out['retrocession']?.has('2026-03-02')).toBe(false)
    expect(out['retrocession']?.get('2026-03-03')).toBe(5)
  })
})
