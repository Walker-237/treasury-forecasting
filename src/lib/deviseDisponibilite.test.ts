import { describe, expect, it } from 'vitest'
import { construireDisponibiliteDevise, datesDisponibiliteDevise } from './deviseDisponibilite'
import type { Devise, EncaisseLigne } from './suiviCaisse'

const l = (code: string, devise: Devise, montant: number, dateEncaisse: string, agence = `AG ${code}`): EncaisseLigne => ({
  id: `${code}-${devise}-${dateEncaisse}`,
  code,
  agence,
  devise,
  montant,
  dateEncaisse,
  fichierSource: '',
})

const J1 = '2026-09-22'
const J2 = '2026-09-23'

describe('construireDisponibiliteDevise', () => {
  it("classe en tiers de taille égale parmi les agences à solde positif, jamais d'après un seuil absolu", () => {
    // 6 agences à solde positif, triées croissant : 10, 20, 30, 40, 50, 60 -> 2 par tiers.
    const lignes = [
      l('00001', 'EUR', 10, J2, 'A'),
      l('00002', 'EUR', 20, J2, 'B'),
      l('00003', 'EUR', 30, J2, 'C'),
      l('00004', 'EUR', 40, J2, 'D'),
      l('00005', 'EUR', 50, J2, 'E'),
      l('00006', 'EUR', 60, J2, 'F'),
    ]
    const resultat = construireDisponibiliteDevise(lignes, 'EUR', J2)
    const niveauDe = (code: string) => resultat.find((r) => r.code === code)?.niveau
    expect(niveauDe('00001')).toBe('Faible')
    expect(niveauDe('00002')).toBe('Faible')
    expect(niveauDe('00003')).toBe('Moyen')
    expect(niveauDe('00004')).toBe('Moyen')
    expect(niveauDe('00005')).toBe('Eleve')
    expect(niveauDe('00006')).toBe('Eleve')
  })

  it('une agence à 0 ce jour-là est "Indisponible", jamais mêlée au tiers le plus bas', () => {
    // Seule agence à solde positif du lot -> aucune comparaison possible, elle
    // tombe dans le premier tiers (Faible) par construction — ce qui compte
    // ici, c'est qu'elle reste bien distincte de l'agence à 0 (Indisponible).
    const lignes = [l('00001', 'EUR', 0, J2, 'A'), l('00002', 'EUR', 100, J2, 'B')]
    const resultat = construireDisponibiliteDevise(lignes, 'EUR', J2)
    expect(resultat.find((r) => r.code === '00001')?.niveau).toBe('Indisponible')
    expect(resultat.find((r) => r.code === '00002')?.niveau).toBe('Faible')
  })

  it('une agence déjà connue pour cette devise mais sans ligne CE jour-là (pas de report) est "Indisponible"', () => {
    const lignes = [l('00001', 'EUR', 500, J1, 'A'), l('00002', 'EUR', 100, J2, 'B')]
    const resultat = construireDisponibiliteDevise(lignes, 'EUR', J2)
    expect(resultat.find((r) => r.code === '00001')?.niveau).toBe('Indisponible')
  })

  it("une agence jamais vue avec cette devise n'apparaît pas du tout", () => {
    const lignes = [l('00001', 'USD', 500, J2, 'A')]
    const resultat = construireDisponibiliteDevise(lignes, 'EUR', J2)
    expect(resultat).toEqual([])
  })

  it('trié par nom d’agence', () => {
    const lignes = [l('00001', 'EUR', 10, J2, 'Zoo'), l('00002', 'EUR', 20, J2, 'Alpha')]
    const resultat = construireDisponibiliteDevise(lignes, 'EUR', J2)
    expect(resultat.map((r) => r.agence)).toEqual(['Alpha', 'Zoo'])
  })

  it('ne mélange jamais les devises entre elles', () => {
    // Un très gros solde USD ne doit avoir aucune influence sur le tiers EUR de la même agence.
    const lignes = [l('00001', 'EUR', 10, J2, 'A'), l('00001', 'USD', 999999, J2, 'A')]
    const resultat = construireDisponibiliteDevise(lignes, 'EUR', J2)
    expect(resultat).toEqual([{ code: '00001', agence: 'A', devise: 'EUR', niveau: 'Faible' }])
  })
})

describe('datesDisponibiliteDevise', () => {
  it('ne retient que les journées portant des soldes en devise étrangère, la plus récente d’abord, et exclut le XAF', () => {
    const lignes = [l('00001', 'EUR', 10, J1), l('00001', 'EUR', 10, J2), l('00001', 'XAF', 999, '2026-09-24')]
    expect(datesDisponibiliteDevise(lignes)).toEqual([J2, J1])
  })
})
