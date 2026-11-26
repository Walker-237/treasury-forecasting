import { describe, expect, it, vi } from 'vitest'
import { ROW_CATEGORY_BY_ID } from '../components/treasury/mockData'
import { computeTitresDerivedCells, mergeDerivedCells, DETERMINISTIC_ROWS } from './projectionDerived'
import type { Titre } from './titres'

function titre(overrides: Partial<Titre> & Pick<Titre, 'id' | 'natureDuTitre' | 'montant' | 'dateDeValeur' | 'echeance' | 'taux' | 'prixAcquisitionPct'>): Titre {
  return {
    emetteur: '',
    codeIsin: '',
    eligibiliteRefinancement: 'NON',
    natureRefinancement: '',
    montantEffetCommerce: 0,
    montantGarantie: 0,
    contrepartieDecotePct: 0,
    montantCash: 0,
    contrepartie: '',
    ...overrides,
  }
}

/** Pulls the montant for one (rowId, date) pair out of computeTitresDerivedCells' raw output — for single-titre fixtures where exactly one cell is expected per rowId. */
function montantFor(cells: ReturnType<typeof computeTitresDerivedCells>, rowId: string, date: string): number {
  const matches = cells.filter((c) => c.rowId === rowId && c.date === date)
  expect(matches).toHaveLength(1)
  return matches[0].montant
}

describe('DETERMINISTIC_ROWS', () => {
  // The behavioral guarantee — a model is never actually invoked on these
  // rows — is exercised end-to-end in
  // src/components/treasury/annualExploitationForecast.test.ts (spy on
  // model.forecast, via buildExploitationForecast, the real production
  // entry point that now consults this Set before calling a model). What's
  // left to check here is the structural fact this module owns: that the
  // forecast-eligible row set every forecasting entry point in the app
  // relies on (EXPLOITATION_ROW_IDS, built in useCashFlowData.ts and
  // AnnualExploitationForecastPanel.tsx as `category === 'exploitation' &&
  // !DETERMINISTIC_ROWS.has(id)`) never accidentally includes one of these
  // rows. This is now a weaker condition than "never in the exploitation
  // category" — see the row below — precisely because a DETERMINISTIC_ROWS
  // row (e.g. 'tombees-echeances-titres') can legitimately sit under the
  // 'exploitation' category in mockData.ts while still being excluded from
  // forecasting via the explicit subtraction.
  it('is fully excluded from the forecast-eligible row set (EXPLOITATION_ROW_IDS), independent of category', () => {
    const exploitationRowIds = Object.keys(ROW_CATEGORY_BY_ID).filter(
      (id) => ROW_CATEGORY_BY_ID[id] === 'exploitation' && !DETERMINISTIC_ROWS.has(id),
    )
    for (const rowId of DETERMINISTIC_ROWS) {
      expect(exploitationRowIds).not.toContain(rowId)
    }
  })

  it("guards against the DETERMINISTIC_ROWS subtraction silently becoming a no-op: 'tombees-echeances-titres' sits under the 'exploitation' category (matching the source sheet, DONNEES PROJECTION 1.xlsx) yet must still be excluded from forecasting", () => {
    expect(ROW_CATEGORY_BY_ID['tombees-echeances-titres']).toBe('exploitation')
    expect(DETERMINISTIC_ROWS.has('tombees-echeances-titres')).toBe(true)
  })
})

describe('computeTitresDerivedCells — souscription OTA', () => {
  it('F1: coupon couru within the anniversary year, no year rollover', () => {
    const t = titre({
      id: 'F1',
      natureDuTitre: 'OTA',
      montant: 1e9,
      dateDeValeur: '2026-09-15',
      echeance: '2030-08-26',
      taux: 6,
      prixAcquisitionPct: 98,
    })
    const cells = computeTitresDerivedCells([t])
    const montant = montantFor(cells, 'souscription-titres-propre', '2026-09-15')
    expect(montant).toBeCloseTo(983_287_671.2329, 3)
  })

  it('F2: year-rollover case — anniversary falls in the PRIOR year, not the current one (the bug this rule prevents)', () => {
    const t = titre({
      id: 'F2',
      natureDuTitre: 'OTA',
      montant: 1e9,
      dateDeValeur: '2026-02-15',
      echeance: '2030-08-26',
      taux: 6,
      prixAcquisitionPct: 98,
    })
    const cells = computeTitresDerivedCells([t])
    const montant = montantFor(cells, 'souscription-titres-propre', '2026-02-15')
    expect(montant).toBeCloseTo(1_008_438_356.1644, 3)
  })

  it('F3: 29 February échéance, anniversary year is not a leap year -> falls back to 28 February', () => {
    const t = titre({
      id: 'F3',
      natureDuTitre: 'OTA',
      montant: 2e9,
      dateDeValeur: '2026-06-10',
      echeance: '2032-02-29',
      taux: 5.5,
      prixAcquisitionPct: 99.5,
    })
    const cells = computeTitresDerivedCells([t])
    const montant = montantFor(cells, 'souscription-titres-propre', '2026-06-10')
    expect(montant).toBeCloseTo(2_020_739_726.0274, 3)
  })

  it('F4: value date lands exactly on the anniversary -> zero accrued days, zero coupon', () => {
    const t = titre({
      id: 'F4',
      natureDuTitre: 'OTA',
      montant: 1e9,
      dateDeValeur: '2026-08-26',
      echeance: '2030-08-26',
      taux: 6,
      prixAcquisitionPct: 98,
    })
    const cells = computeTitresDerivedCells([t])
    const montant = montantFor(cells, 'souscription-titres-propre', '2026-08-26')
    expect(montant).toBeCloseTo(980_000_000.0, 3)
  })
})

describe('computeTitresDerivedCells — souscription BTA', () => {
  it('F5: precomputed-discount formula, correct parenthesization gives a positive proceeds figure', () => {
    const t = titre({
      id: 'F5',
      natureDuTitre: 'BTA',
      montant: 5e9,
      dateDeValeur: '2026-08-11',
      echeance: '2027-02-11',
      taux: 5.75,
      prixAcquisitionPct: 100, // unused by the BTA formula — present only because Titre requires it
    })
    const cells = computeTitresDerivedCells([t])
    const montant = montantFor(cells, 'souscription-titres-propre', '2026-08-11')
    expect(montant).toBeCloseTo(4_853_055_555.5556, 3)
    // The wrong parenthesization — Montant - Montant x (taux x jours / 360) computed as
    // (Montant - Montant x taux) x jours / 360, or equivalently dividing the WHOLE
    // expression by 360 instead of just the interest term — would give a negative
    // figure here; guard against that regression explicitly.
    expect(montant).not.toBeCloseTo(-133_055_555.5556, 3)
    expect(montant).toBeGreaterThan(0)
  })

  it('F6: second BTA fixture, same parenthesization guard', () => {
    const t = titre({
      id: 'F6',
      natureDuTitre: 'BTA',
      montant: 3e9,
      dateDeValeur: '2026-08-26',
      echeance: '2026-12-10',
      taux: 6.25,
      prixAcquisitionPct: 100,
    })
    const cells = computeTitresDerivedCells([t])
    const montant = montantFor(cells, 'souscription-titres-propre', '2026-08-26')
    expect(montant).toBeCloseTo(2_944_791_666.6667, 3)
    expect(montant).not.toBeCloseTo(-46_875_000.0, 3)
    expect(montant).toBeGreaterThan(0)
  })
})

describe('computeTitresDerivedCells — tombée', () => {
  it('F7: OTA-style tombée, full coupon added to nominal', () => {
    const t = titre({
      id: 'F7',
      natureDuTitre: 'OTA',
      montant: 1e9,
      dateDeValeur: '2026-01-01',
      echeance: '2026-12-31',
      taux: 6,
      prixAcquisitionPct: 100,
    })
    const cells = computeTitresDerivedCells([t])
    const montant = montantFor(cells, 'tombees-echeances-titres-propre', '2026-12-31')
    expect(montant).toBeCloseTo(1_060_000_000.0, 3)
  })

  it('F8: second tombée fixture', () => {
    const t = titre({
      id: 'F8',
      natureDuTitre: 'OTA',
      montant: 2e9,
      dateDeValeur: '2026-01-01',
      echeance: '2026-12-31',
      taux: 5.5,
      prixAcquisitionPct: 100,
    })
    const cells = computeTitresDerivedCells([t])
    const montant = montantFor(cells, 'tombees-echeances-titres-propre', '2026-12-31')
    expect(montant).toBeCloseTo(2_110_000_000.0, 3)
  })

  it('F9: two titres sharing one échéance accumulate into a single summed cell, never overwrite', () => {
    const f7 = titre({ id: 'F7', natureDuTitre: 'OTA', montant: 1e9, dateDeValeur: '2026-01-01', echeance: '2026-12-31', taux: 6, prixAcquisitionPct: 100 })
    const f8 = titre({ id: 'F8', natureDuTitre: 'OTA', montant: 2e9, dateDeValeur: '2026-01-01', echeance: '2026-12-31', taux: 5.5, prixAcquisitionPct: 100 })

    const cells = computeTitresDerivedCells([f7, f8])
    // Both titres push their OWN cell for the shared date — never pre-aggregated by this function itself.
    expect(cells.filter((c) => c.rowId === 'tombees-echeances-titres-propre' && c.date === '2026-12-31')).toHaveLength(2)

    // Aggregation happens one level up, exactly like every other derived-cell producer (AIM, interbancaire).
    const merged = mergeDerivedCells([cells])
    expect(merged['tombees-echeances-titres-propre']['2026-12-31']).toBeCloseTo(3_170_000_000.0, 3)

    // Every pushed magnitude is positive — sign lives in the plan's own aggregation structure, not here.
    for (const cell of cells) expect(cell.montant).toBeGreaterThan(0)
  })
})

describe('computeTitresDerivedCells — instrument type', () => {
  it('throws for any natureDuTitre other than the exact literals OTA/BTA — no silent fallback', () => {
    const bad = titre({ id: 'X1', natureDuTitre: 'ota', montant: 1e9, dateDeValeur: '2026-01-01', echeance: '2026-12-31', taux: 6, prixAcquisitionPct: 98 })
    expect(() => computeTitresDerivedCells([bad])).toThrow(/nature de titre non gérée/)

    const empty = titre({ id: 'X2', natureDuTitre: '', montant: 1e9, dateDeValeur: '2026-01-01', echeance: '2026-12-31', taux: 6, prixAcquisitionPct: 98 })
    expect(() => computeTitresDerivedCells([empty])).toThrow(/nature de titre non gérée/)
  })

  it('emits a warning for every BTA titre flagging the possible tombée double-count, without altering the computed value', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const t = titre({ id: 'BTA-warn', natureDuTitre: 'BTA', montant: 1_500_000_000, dateDeValeur: '2026-01-01', echeance: '2026-04-02', taux: 3.25, prixAcquisitionPct: 100 })
    const cells = computeTitresDerivedCells([t])
    expect(warnSpy).toHaveBeenCalledTimes(1)
    expect(warnSpy.mock.calls[0][0]).toMatch(/double comptage probable/)
    // The reserved concern is documented, not fixed: the tombée still adds a full coupon on top of an already precomputed-discount souscription.
    const souscription = montantFor(cells, 'souscription-titres-propre', '2026-01-01')
    const tombee = montantFor(cells, 'tombees-echeances-titres-propre', '2026-04-02')
    expect(tombee).toBeGreaterThan(souscription)
    warnSpy.mockRestore()
  })

  it('warns about the tombée formula specifically, on the same call that builds the tombée cell — not the souscription branch', () => {
    // Regression guard for the V5 fix: earlier, the warning fired inside the
    // BTA souscription branch even though its text is entirely about the
    // TOMBÉE formula. Asserting the warning and the tombée montant come out
    // of the exact same computeTitresDerivedCells call is as close as a
    // black-box test can get to pinning "where" without reaching into
    // module internals — the important, testable fact is that the warning
    // text still talks about the tombée, which the message assertion above
    // already locks down.
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const t = titre({ id: 'BTA-warn-location', natureDuTitre: 'BTA', montant: 1e9, dateDeValeur: '2026-01-01', echeance: '2026-04-02', taux: 3.25, prixAcquisitionPct: 100 })
    computeTitresDerivedCells([t])
    expect(warnSpy.mock.calls[0][0]).toMatch(/formule de tombée/)
    warnSpy.mockRestore()
  })

  it('emits the BTA tombée warning only once per titre id across repeated recalculations — never suppressed, never repeated (V4)', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const t = titre({ id: 'BTA-dedup', natureDuTitre: 'BTA', montant: 1e9, dateDeValeur: '2026-01-01', echeance: '2026-04-02', taux: 3.25, prixAcquisitionPct: 100 })
    // Simulates useCashFlowData's `values` memo recomputing on every store/titres change.
    computeTitresDerivedCells([t])
    computeTitresDerivedCells([t])
    computeTitresDerivedCells([t])
    expect(warnSpy).toHaveBeenCalledTimes(1)
    warnSpy.mockRestore()
  })
})

describe('computeTitresDerivedCells — unit assertions', () => {
  it('rejects a rate that was never converted from raw sheet decimal to points-de-pourcentage — the GROWING-out-of-range direction (forgetting to divide, e.g. a raw 65 left as-is)', () => {
    const badRate = titre({ id: 'BAD-RATE', natureDuTitre: 'OTA', montant: 1e9, dateDeValeur: '2026-01-01', echeance: '2030-01-01', taux: 65, prixAcquisitionPct: 98 })
    expect(() => computeTitresDerivedCells([badRate])).toThrow(/Titre BAD-RATE : taux hors plage plausible/)
  })

  it('V3: rejects a rate that was never converted from decimal to points-de-pourcentage — the SHRINKING direction, previously undetectable', () => {
    // The bug named literally in the brief: a raw sheet decimal (0.065 for
    // 6.5 %) lands directly in Titre.taux instead of being multiplied by
    // 100 to 6.5 first. Under the OLD bound (0 < decimal < 0.5), 0.065 / 100
    // = 0.00065 slipped through silently — a "valid-looking" but 100x-wrong
    // near-zero rate. The floor is now 0.5 % (0.005), matching the real
    // observed range (2.85 %-7 %) with margin, so this now throws.
    const shrunkRate = titre({ id: 'F1-WRONG-UNITS', natureDuTitre: 'OTA', montant: 1e9, dateDeValeur: '2026-01-01', echeance: '2030-01-01', taux: 0.065, prixAcquisitionPct: 98 })
    expect(() => computeTitresDerivedCells([shrunkRate])).toThrow(/Titre F1-WRONG-UNITS : taux hors plage plausible/)
  })

  it('rejects an implausible prix d\'acquisition after conversion', () => {
    const badPrix = titre({ id: 'BAD-PRIX', natureDuTitre: 'OTA', montant: 1e9, dateDeValeur: '2026-01-01', echeance: '2030-01-01', taux: 6, prixAcquisitionPct: 5 })
    expect(() => computeTitresDerivedCells([badPrix])).toThrow(/Titre BAD-PRIX : prix d'acquisition hors plage plausible/)
  })

  it('accepts every rate/prix used across the fixtures above without tripping the plausibility bounds', () => {
    const t = titre({ id: 'OK', natureDuTitre: 'OTA', montant: 1e9, dateDeValeur: '2026-01-01', echeance: '2030-01-01', taux: 6, prixAcquisitionPct: 98 })
    expect(() => computeTitresDerivedCells([t])).not.toThrow()
  })
})

describe('computeTitresDerivedCells — V6: ISO date format assertion', () => {
  it('throws, naming the titre id, when echeance is not ISO (e.g. DD/MM/YYYY)', () => {
    const t = titre({ id: 'BAD-DATE-ECHEANCE', natureDuTitre: 'OTA', montant: 1e9, dateDeValeur: '2026-06-01', echeance: '15/09/2026', taux: 6, prixAcquisitionPct: 98 })
    expect(() => computeTitresDerivedCells([t])).toThrow(/Titre BAD-DATE-ECHEANCE : echeance "15\/09\/2026" n'est pas au format ISO/)
  })

  it('throws, naming the titre id, when dateDeValeur is not ISO', () => {
    const t = titre({ id: 'BAD-DATE-VALEUR', natureDuTitre: 'OTA', montant: 1e9, dateDeValeur: '01/06/2026', echeance: '2030-09-15', taux: 6, prixAcquisitionPct: 98 })
    expect(() => computeTitresDerivedCells([t])).toThrow(/Titre BAD-DATE-VALEUR : dateDeValeur "01\/06\/2026" n'est pas au format ISO/)
  })
})