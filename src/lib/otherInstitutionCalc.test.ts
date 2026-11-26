import { describe, expect, it } from 'vitest'
import {
  combinedOtherInstitutionLoan,
  combinedOtherInstitutionSchedule,
  combinedOtherInstitutionTotals,
  computeOtherInstitutionSchedule,
  computeOtherInstitutionTotals,
  type OtherInstitutionLoan,
  type OtherInstitutionType,
} from './otherInstitutionCalc'

const pret = (montant: number, dateDepart: string, nombreTrimestres = 8, tauxAnnuelPct = 3.5): OtherInstitutionLoan => ({
  montant,
  tauxAnnuelPct,
  dateDepart,
  nombreTrimestres,
})

const type = (id: string, nom: string, loan: OtherInstitutionLoan | null): OtherInstitutionType => ({ id, nom, loan })

describe('échéancier d’un emprunt', () => {
  it('suit la formule de l’AIM : intérêt trimestriel = taux annuel / 4', () => {
    const rows = computeOtherInstitutionSchedule(pret(4_000_000_000, '2026-01-01', 8, 3.5))
    const premiere = rows.find((r) => r.numeroEcheance !== null)!
    // 4 000 000 000 × 0,00875
    expect(premiere.interet).toBeCloseTo(35_000_000, 0)
    expect(rows.filter((r) => r.numeroEcheance !== null)).toHaveLength(8)
  })

  it('rembourse tout le capital : le solde final est nul', () => {
    const totaux = computeOtherInstitutionTotals(computeOtherInstitutionSchedule(pret(1_000_000_000, '2026-01-01', 12, 5)))
    expect(totaux.totalCapital).toBeCloseTo(1_000_000_000, -1)
    expect(Math.abs(totaux.soldeFinal)).toBeLessThan(10)
  })
})

describe('plusieurs emprunts réunis', () => {
  const bad = type('1', 'Emprunt BAD', pret(1_000_000_000, '2026-01-01', 8))
  const afx = type('2', 'Emprunt Afreximbank', pret(500_000_000, '2026-04-01', 4, 4))
  const sansConditions = type('3', 'Emprunt à définir', null)
  const tous = [bad, afx, sansConditions]

  it('l’échéancier réuni contient les échéances de chaque emprunt, triées par date', () => {
    const reuni = combinedOtherInstitutionSchedule(tous)
    const apart = computeOtherInstitutionSchedule(bad.loan!).length + computeOtherInstitutionSchedule(afx.loan!).length
    expect(reuni).toHaveLength(apart)
    const dates = reuni.map((r) => r.date)
    expect(dates).toEqual([...dates].sort())
  })

  it('ignore un emprunt dont les conditions ne sont pas définies', () => {
    expect(combinedOtherInstitutionSchedule([sansConditions])).toEqual([])
    expect(combinedOtherInstitutionSchedule([bad, sansConditions])).toEqual(computeOtherInstitutionSchedule(bad.loan!))
  })

  it('les totaux réunis sont la somme des totaux de chaque emprunt, pas ceux de l’échéancier mélangé', () => {
    const t1 = computeOtherInstitutionTotals(computeOtherInstitutionSchedule(bad.loan!))
    const t2 = computeOtherInstitutionTotals(computeOtherInstitutionSchedule(afx.loan!))
    const reunis = combinedOtherInstitutionTotals(tous)
    expect(reunis.totalCapital).toBeCloseTo(t1.totalCapital + t2.totalCapital, 2)
    expect(reunis.totalInterets).toBeCloseTo(t1.totalInterets + t2.totalInterets, 2)
    expect(reunis.totalTrimestrialites).toBeCloseTo(t1.totalTrimestrialites + t2.totalTrimestrialites, 2)
    expect(reunis.soldeFinal).toBeCloseTo(t1.soldeFinal + t2.soldeFinal, 2)
  })

  it('l’emprunt agrégé additionne les montants et part de la date la plus ancienne', () => {
    expect(combinedOtherInstitutionLoan(tous)).toMatchObject({ montant: 1_500_000_000, dateDepart: '2026-01-01' })
    expect(combinedOtherInstitutionLoan([afx, bad])?.dateDepart).toBe('2026-01-01')
  })

  it('sans aucun emprunt défini, il n’y a ni emprunt agrégé ni échéancier', () => {
    expect(combinedOtherInstitutionLoan([])).toBeNull()
    expect(combinedOtherInstitutionLoan([sansConditions])).toBeNull()
    expect(combinedOtherInstitutionSchedule([])).toEqual([])
    expect(combinedOtherInstitutionTotals([])).toEqual({ totalCapital: 0, totalInterets: 0, totalTrimestrialites: 0, soldeFinal: 0 })
  })
})
