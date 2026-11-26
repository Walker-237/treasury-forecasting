import { describe, expect, it } from 'vitest'
import { estJourNonOuvre, reporterSurJoursOuvres } from './joursOuvres'

const VENDREDI = '2026-02-27'
const SAMEDI = '2026-02-28'
const DIMANCHE = '2026-03-01'
const LUNDI = '2026-03-02'

describe('jours ouvrés', () => {
  it('reconnaît samedis, dimanches et jours fériés', () => {
    expect(estJourNonOuvre(VENDREDI)).toBe(false)
    expect(estJourNonOuvre(SAMEDI)).toBe(true)
    expect(estJourNonOuvre(DIMANCHE)).toBe(true)
    expect(estJourNonOuvre(LUNDI)).toBe(false)
    expect(estJourNonOuvre('2026-05-20')).toBe(true) // fête nationale
  })

  it('reporte samedi et dimanche sur le même lundi', () => {
    const dates = [VENDREDI, SAMEDI, DIMANCHE, LUNDI]
    const out = reporterSurJoursOuvres(
      { flux: [1_000, -3_000_000_000, -2_000_000_000, 500] },
      dates,
    )
    expect(out.flux).toEqual([1_000, 0, 0, 500 - 3_000_000_000 - 2_000_000_000])
  })

  it('laisse le montant en place quand aucun jour ouvré ne suit', () => {
    const out = reporterSurJoursOuvres({ flux: [10, 20] }, [VENDREDI, SAMEDI])
    expect(out.flux).toEqual([10, 20])
  })

  it("la clôture du vendredi est égale à l'ouverture du lundi", () => {
    const dates = [VENDREDI, SAMEDI, DIMANCHE, LUNDI]
    const brut = { exploitation: [0, -3_000_000_000, -2_000_000_000, 0] }
    const { exploitation } = reporterSurJoursOuvres(brut, dates)

    // Chaînage repris à l'identique de computeBalanceSeries.
    const openingBalance: number[] = []
    const closingBalance: number[] = []
    exploitation.forEach((total, i) => {
      const precedent = i === 0 ? 90_000_000_000 : closingBalance[i - 1]
      openingBalance.push(precedent)
      closingBalance.push(precedent + total)
    })

    // Les deux jours cachés du week-end ne doivent pas déplacer le solde.
    expect(closingBalance[0]).toBe(90_000_000_000)
    expect(openingBalance[3]).toBe(90_000_000_000)
    expect(closingBalance[3]).toBe(90_000_000_000 - 5_000_000_000)
  })
})