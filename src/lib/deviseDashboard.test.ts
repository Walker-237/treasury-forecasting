import { describe, expect, it } from 'vitest'
import { agencesDevise, construireTableauDevise, datesDevise, NB_JOURNEES_SERIE } from './deviseDashboard'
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

const lignes: EncaisseLigne[] = [
  // Veille
  l('00001', 'EUR', 1000, J1),
  l('00002', 'EUR', 500, J1),
  l('00003', 'EUR', 200, J1), // sera soldée
  l('00001', 'USD', 400, J1),
  // Jour
  l('00001', 'EUR', 1500, J2),
  l('00002', 'EUR', 500, J2),
  l('00004', 'EUR', 300, J2), // nouvelle
  l('00001', 'USD', 100, J2),
  l('00002', 'USD', -50, J2), // négatif, nouvelle
  l('00001', 'CHF', 39200, J2),
  // XAF : ne doit compter ni dans les devises ni dans les dates de devise
  l('00001', 'XAF', 9_000_000, J2),
  l('00002', 'XAF', 1_000_000, J2),
  l('00009', 'XAF', 5, '2026-09-24'),
]

describe('datesDevise', () => {
  it('ne retient que les journées portant des soldes en devise, la plus récente d’abord', () => {
    expect(datesDevise(lignes)).toEqual([J2, J1])
  })
})

describe('construireTableauDevise', () => {
  const t = construireTableauDevise(lignes, J2)
  const kpi = (d: string) => t.kpis.find((k) => k.devise === d)!

  it('compare à la journée précédente portant des devises', () => {
    expect(t.precedente).toBe(J1)
    expect(construireTableauDevise(lignes, J1).precedente).toBeNull()
  })

  it('totalise chaque devise dans son unité, avec variation absolue et relative', () => {
    expect(kpi('EUR')).toMatchObject({ total: 2300, precedent: 1700, variation: 600, nbAgences: 3, nbAgencesPrecedent: 3 })
    expect(kpi('EUR').variationPct).toBeCloseTo(600 / 1700, 10)
    expect(kpi('USD')).toMatchObject({ total: 50, precedent: 400, variation: -350 })
    expect(kpi('CHF')).toMatchObject({ total: 39200, precedent: 0, variation: 39200, variationPct: null })
    expect(kpi('XOF')).toMatchObject({ total: 0, nbAgences: 0, partTop: 0 })
  })

  it('mesure la concentration sur les premières agences', () => {
    const eur = kpi('EUR')
    expect(eur.top.map((a) => [a.code, a.montant])).toEqual([
      ['00001', 1500],
      ['00002', 500],
      ['00004', 300],
    ])
    expect(eur.top[0].part).toBeCloseTo(1500 / 2300, 10)
    expect(eur.partTop).toBeCloseTo(1, 10)
    expect(eur.autres).toBe(0)
  })

  it('donne une série par journée, en comptant 0 quand une devise n’a pas de ligne', () => {
    expect(kpi('EUR').serie).toEqual([
      { date: J1, total: 1700 },
      { date: J2, total: 2300 },
    ])
    expect(kpi('CHF').serie).toEqual([
      { date: J1, total: 0 },
      { date: J2, total: 39200 },
    ])
    expect(construireTableauDevise(lignes, J1).kpis[0].serie).toEqual([{ date: J1, total: 1700 }])
  })

  it('repère positions nouvelles, soldées et soldes négatifs', () => {
    expect(t.nouvelles.map((p) => `${p.code}/${p.devise}`).sort()).toEqual(['00001/CHF', '00002/USD', '00004/EUR'])
    expect(t.soldees.map((p) => `${p.code}/${p.devise}/${p.precedent}`)).toEqual(['00003/EUR/200'])
    expect(t.negatifs.map((p) => [p.code, p.devise, p.montant])).toEqual([['00002', 'USD', -50]])
    expect(kpi('USD').negatifs).toBe(1)
  })

  it('classe les mouvements par amplitude, positions nouvelles et soldées comprises', () => {
    expect(t.mouvements[0]).toMatchObject({ code: '00001', devise: 'CHF', variation: 39200 })
    expect(t.plusGrosseVariation).toMatchObject({ code: '00001', devise: 'CHF' })
    expect(t.mouvements.some((p) => p.code === '00003' && p.variation === -200)).toBe(true)
    expect(t.mouvements.every((p) => p.variation !== 0)).toBe(true)
  })

  it('identifie la plus forte position et compte les agences', () => {
    expect(t.plusForte).toMatchObject({ code: '00001', devise: 'CHF', montant: 39200 })
    expect(t.agencesAvecSolde).toBe(3)
    expect(t.agencesXaf).toBe(2)
  })

  it('range les soldes par agence, une colonne par devise', () => {
    const a1 = t.agences.find((a) => a.code === '00001')!
    expect(a1.soldes.EUR).toEqual({ montant: 1500, variation: 500 })
    expect(a1.soldes.USD).toEqual({ montant: 100, variation: -300 })
    expect(a1.soldes.CHF).toEqual({ montant: 39200, variation: 39200 })
    expect(a1.soldes.XOF).toBeNull()
    expect(t.agences.some((a) => a.code === '00003')).toBe(false)
  })

  it('sur la première journée, ni variation ni positions nouvelles ou soldées', () => {
    const premier = construireTableauDevise(lignes, J1)
    expect(premier.nouvelles).toEqual([])
    expect(premier.soldees).toEqual([])
    expect(premier.plusGrosseVariation).toBeNull()
    expect(premier.agencesXaf).toBeNull()
  })

  it('limite la série aux dernières journées', () => {
    const jour = (i: number) => new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10)
    const beaucoup = Array.from({ length: NB_JOURNEES_SERIE + 5 }, (_, i) => l('00001', 'EUR', i + 1, jour(i)))
    const dernier = jour(NB_JOURNEES_SERIE + 4)
    const s = construireTableauDevise(beaucoup, dernier).kpis[0].serie
    expect(s).toHaveLength(NB_JOURNEES_SERIE)
    expect(s[0].date).toBe(jour(5))
    expect(s[s.length - 1]).toEqual({ date: dernier, total: NB_JOURNEES_SERIE + 5 })
  })
})

describe('filtres', () => {
  const J0 = '2026-09-21'
  const histo: EncaisseLigne[] = [
    l('00001', 'EUR', 100, J0),
    l('00002', 'EUR', 300, J0),
    l('00001', 'EUR', 150, J1),
    l('00002', 'EUR', 250, J1),
    l('00002', 'USD', 90, J1),
    // 00001 n'a rien le J1 en USD, ni le J0 : c'est une journée où le réseau a pourtant des devises.
    l('00001', 'EUR', 400, J2),
    l('00002', 'EUR', 250, J2),
    l('00003', 'EUR', 700, J2),
    l('00001', 'USD', 60, J2),
  ]

  it('ne garde que les devises demandées, dans l’ordre d’affichage', () => {
    const t = construireTableauDevise(histo, J2, { devises: ['USD', 'EUR'] })
    expect(t.devises).toEqual(['EUR', 'USD'])
    expect(t.kpis.map((k) => k.devise)).toEqual(['EUR', 'USD'])
    expect(t.agences.every((a) => a.soldes.XOF === null && a.soldes.CHF === null)).toBe(true)
    expect(construireTableauDevise(histo, J2, { devises: [] }).devises).toHaveLength(4)
  })

  it('une devise exclue ne compte plus dans les indicateurs transverses', () => {
    const t = construireTableauDevise(histo, J2, { devises: ['USD'] })
    expect(t.plusForte).toMatchObject({ devise: 'USD', montant: 60 })
    expect(t.agencesAvecSolde).toBe(1)
  })

  it('restreint tout à une agence : totaux, série, positions', () => {
    const t = construireTableauDevise(histo, J2, { code: '00001' })
    expect(t.agence).toEqual({ code: '00001', agence: 'AG 00001' })
    const eur = t.kpis.find((k) => k.devise === 'EUR')!
    expect(eur.total).toBe(400)
    expect(eur.serie.map((p) => p.total)).toEqual([100, 150, 400])
    expect(t.kpis.find((k) => k.devise === 'USD')!.serie.map((p) => p.total)).toEqual([0, 0, 60])
    expect(t.agences.map((a) => a.code)).toEqual(['00001'])
  })

  it('compare l’agence à la journée précédente du réseau, pas à sa propre dernière journée', () => {
    // 00001 n'a aucun USD le J1 : le « précédent » du 23 est le 22 (0), pas une journée plus ancienne.
    const t = construireTableauDevise(histo, J2, { code: '00001' })
    expect(t.precedente).toBe(J1)
    const usd = t.kpis.find((k) => k.devise === 'USD')!
    expect(usd).toMatchObject({ precedent: 0, variation: 60, variationPct: null })
  })

  it('situe l’agence dans le réseau : rang, part, nombre de détentrices', () => {
    const t = construireTableauDevise(histo, J2, { code: '00001' })
    expect(t.reseau?.EUR).toMatchObject({ totalReseau: 1350, nbDetentrices: 3, soldeAgence: 400, rang: 2 })
    expect(t.reseau?.EUR.part).toBeCloseTo(400 / 1350, 10)
    expect(t.reseau?.USD).toMatchObject({ totalReseau: 60, nbDetentrices: 1, rang: 1 })
    expect(t.reseau?.USD.part).toBeCloseTo(1, 10)
    expect(construireTableauDevise(histo, J2).reseau).toBeNull()
  })

  it('une agence sans cette devise n’a ni rang ni part', () => {
    const t = construireTableauDevise(histo, J2, { code: '00003' })
    expect(t.reseau?.USD).toMatchObject({ soldeAgence: 0, rang: null, part: 0 })
  })

  it('donne la variation d’une journée à l’autre, y compris pour la première journée de la fenêtre', () => {
    const t = construireTableauDevise(histo, J2)
    const eur = t.kpis.find((k) => k.devise === 'EUR')!
    expect(eur.serie.map((p) => p.total)).toEqual([400, 400, 1350])
    expect(eur.variations).toEqual([
      { date: J1, variation: 0 },
      { date: J2, variation: 950 },
    ])
    const court = construireTableauDevise(histo, J2, { nbJournees: 2 }).kpis.find((k) => k.devise === 'EUR')!
    expect(court.serie.map((p) => p.date)).toEqual([J1, J2])
    expect(court.variations).toEqual([
      { date: J1, variation: 0 },
      { date: J2, variation: 950 },
    ])
  })

  it('liste les agences pour le filtre, avec leur libellé le plus récent', () => {
    const avecRenommage = [...histo, l('00001', 'EUR', 1, '2026-09-24', 'NOUVEAU NOM')]
    expect(agencesDevise(avecRenommage).map((a) => [a.code, a.agence])).toEqual([
      ['00002', 'AG 00002'],
      ['00003', 'AG 00003'],
      ['00001', 'NOUVEAU NOM'],
    ].sort((x, y) => x[1].localeCompare(y[1], 'fr')))
  })
})

describe('rotation et liste complète', () => {
  const J0 = '2026-09-21'
  const histo: EncaisseLigne[] = [
    l('00001', 'EUR', 100, J0),
    l('00002', 'EUR', 300, J0),
    l('00001', 'EUR', 150, J1),
    l('00002', 'EUR', 250, J1),
    l('00002', 'USD', 90, J1), // une seule journée : passage, pas rotation
    l('00001', 'EUR', 400, J2),
    l('00002', 'EUR', 250, J2),
    l('00003', 'EUR', 700, J2), // une seule journée
    l('00001', 'USD', 60, J2),
  ]

  it('mesure mouvements cumulés ÷ solde moyen, la plus forte rotation d’abord', () => {
    const t = construireTableauDevise(histo, J2)
    expect(t.fenetre).toBe(3)
    expect(t.rotations.map((r) => `${r.code}/${r.devise}`)).toEqual(['00001/EUR', '00002/EUR'])
    // 00001 : soldes 100, 150, 400 → mouvements 50 + 250 = 300 ; moyenne 216,67
    expect(t.rotations[0]).toMatchObject({ mouvement: 300, journeesDetenues: 3 })
    expect(t.rotations[0].soldeMoyen).toBeCloseTo(216.67, 2)
    expect(t.rotations[0].rotation).toBeCloseTo(300 / (650 / 3), 10)
    // 00002 : 300, 250, 250 → 50 / 266,67
    expect(t.rotations[1].rotation).toBeCloseTo(50 / (800 / 3), 10)
    expect(t.meilleureRotation).toMatchObject({ code: '00001', devise: 'EUR' })
  })

  it('ne classe pas une position tenue une seule journée', () => {
    const t = construireTableauDevise(histo, J2)
    expect(t.rotations.some((r) => r.code === '00003')).toBe(false)
    expect(t.rotations.some((r) => r.devise === 'USD')).toBe(false)
  })

  it('sans deux journées, pas de rotation', () => {
    const t = construireTableauDevise(histo, J0)
    expect(t.fenetre).toBe(1)
    expect(t.rotations).toEqual([])
    expect(t.meilleureRotation).toBeNull()
  })

  it('la période des courbes fixe la fenêtre de la rotation', () => {
    const t = construireTableauDevise(histo, J2, { nbJournees: 2 })
    expect(t.fenetre).toBe(2)
    // 00001 sur J1..J2 : 150 → 400, mouvement 250, moyenne 275
    expect(t.rotations.find((r) => r.code === '00001')?.rotation).toBeCloseTo(250 / 275, 10)
  })

  it('en filtrant une agence, seules ses rotations restent', () => {
    const t = construireTableauDevise(histo, J2, { code: '00002' })
    expect(t.rotations.map((r) => r.code)).toEqual(['00002'])
  })

  it('donne toutes les agences détentrices, pas seulement les cinq premières', () => {
    const beaucoup: EncaisseLigne[] = Array.from({ length: 9 }, (_, i) => l(`0000${i + 1}`, 'EUR', (i + 1) * 100, J2))
    const eur = construireTableauDevise(beaucoup, J2).kpis.find((k) => k.devise === 'EUR')!
    expect(eur.toutes).toHaveLength(9)
    expect(eur.top).toHaveLength(5)
    expect(eur.toutes.map((a) => a.montant)).toEqual([900, 800, 700, 600, 500, 400, 300, 200, 100])
    expect(eur.toutes.reduce((t, a) => t + a.part, 0)).toBeCloseTo(1, 10)
  })
})

describe('période : tout l’historique par défaut, ou depuis une date', () => {
  const jours = ['2026-09-18', '2026-09-19', '2026-09-20', '2026-09-21', '2026-09-22']
  const histo: EncaisseLigne[] = jours.flatMap((d, i) => [l('00001', 'EUR', 100 + i * 50, d), l('00002', 'EUR', 500, d)])
  const dernier = jours[jours.length - 1]

  it('par défaut, la rotation porte sur tout l’historique disponible', () => {
    const t = construireTableauDevise(histo, dernier, { nbJournees: Infinity })
    expect(t.fenetre).toBe(5)
    expect(t.periodeDebut).toBe('2026-09-18')
    expect(t.nbJourneesHistorique).toBe(5)
    // 00001 : 100 → 300, quatre écarts de 50 = 200 ; moyenne 200
    expect(t.rotations[0]).toMatchObject({ code: '00001', mouvement: 200 })
    expect(t.rotations[0].rotation).toBeCloseTo(1, 10)
    expect(t.rotations.find((r) => r.code === '00002')?.rotation).toBe(0)
  })

  it('« depuis » restreint la période à [date de départ, journée affichée]', () => {
    const t = construireTableauDevise(histo, dernier, { depuis: '2026-09-20' })
    expect(t.fenetre).toBe(3)
    expect(t.periodeDebut).toBe('2026-09-20')
    expect(t.nbJourneesHistorique).toBe(5)
    // 00001 : 200, 250, 300 → mouvements 100, moyenne 250
    expect(t.rotations[0].rotation).toBeCloseTo(100 / 250, 10)
  })

  it('une date de départ entre deux imports démarre à l’import suivant', () => {
    const t = construireTableauDevise(histo, dernier, { depuis: '2026-09-19T12:00' })
    expect(t.periodeDebut).toBe('2026-09-20')
  })

  it('une date de départ après la journée affichée retombe sur cette seule journée', () => {
    const t = construireTableauDevise(histo, '2026-09-20', { depuis: '2026-09-22' })
    expect(t.fenetre).toBe(1)
    expect(t.periodeDebut).toBe('2026-09-20')
  })

  it('distingue « pas assez d’historique » d’une période trop étroite', () => {
    const une = construireTableauDevise(histo, '2026-09-18', { nbJournees: Infinity })
    expect([une.fenetre, une.nbJourneesHistorique]).toEqual([1, 1])
    const etroite = construireTableauDevise(histo, dernier, { nbJournees: 1 })
    expect([etroite.fenetre, etroite.nbJourneesHistorique]).toEqual([1, 5])
  })
})
