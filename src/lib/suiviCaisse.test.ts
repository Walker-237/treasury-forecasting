import { describe, expect, it } from 'vitest'
import {
  arrondiExcel,
  calculerLigneXaf,
  construireModeleAgences,
  construireModeleTxt,
  construireTableauXaf,
  controlerImport,
  dateDepuisNomFichier,
  datePrecedente,
  formaterMontantFichier,
  fusionnerAgencesConnues,
  statutsDuLot,
  fusionnerAgencesImportees,
  reporterCommentaires,
  lireFichierAgences,
  lireFichierEncaisse,
  totaliserXaf,
  type EncaisseLigne,
} from './suiviCaisse'

describe('lireFichierEncaisse', () => {
  it('lit le format du fichier source : code texte, virgule décimale, barre finale', () => {
    const r = lireFichierEncaisse('00002|DEMO BANK AGENCE 002|9000000123,0|\n00001|DEMO BANK AGENCE 001|6000000456,0|\n')
    expect(r.erreurs).toEqual([])
    expect(r.lignes.map((l) => [l.code, l.agence, l.montant])).toEqual([
      ['00002', 'DEMO BANK AGENCE 002', 9000000123],
      ['00001', 'DEMO BANK AGENCE 001', 6000000456],
    ])
  })

  it('conserve DIRECTION GENERALE à 0 et garde les zéros initiaux du code', () => {
    const r = lireFichierEncaisse('00006|DIRECTION GENERALE|0,0|')
    expect(r.erreurs).toEqual([])
    expect(r.lignes).toHaveLength(1)
    expect(r.lignes[0]).toMatchObject({ code: '00006', montant: 0 })
  })

  it('tolère CRLF, BOM, lignes vides et barre finale absente', () => {
    const r = lireFichierEncaisse('﻿00001|A|10,5|\r\n\r\n00002|B|20\r\n')
    expect(r.erreurs).toEqual([])
    expect(r.lignes.map((l) => l.montant)).toEqual([10.5, 20])
    expect(r.totalLignes).toBe(2)
  })

  it('complète un code amputé de ses zéros (Excel) avec avertissement', () => {
    const r = lireFichierEncaisse('6|DIRECTION GENERALE|0,0|')
    expect(r.lignes[0].code).toBe('00006')
    expect(r.lignes[0].avertissements).toHaveLength(1)
  })

  it('rejette les lignes mal formées sans arrêter la lecture', () => {
    const r = lireFichierEncaisse(
      ['00001|OK|1,0|', 'pas une ligne', 'ABCDE|CODE|1,0|', '00003||1,0|', '00004|MONTANT|1 234,5x|', '00005|TROP|1|2|3|'].join('\n'),
    )
    expect(r.lignes.map((l) => l.code)).toEqual(['00001'])
    expect(r.erreurs.map((e) => e.ligne)).toEqual([2, 3, 4, 5, 6])
    expect(r.totalLignes).toBe(6)
  })

  it('rejette le doublon de code et garde la première occurrence', () => {
    const r = lireFichierEncaisse('00001|A|1,0|\n00001|A BIS|2,0|')
    expect(r.lignes).toHaveLength(1)
    expect(r.lignes[0].montant).toBe(1)
    expect(r.erreurs).toHaveLength(1)
    expect(r.erreurs[0].message).toContain('ligne 1')
  })

  it('accepte un montant négatif', () => {
    expect(lireFichierEncaisse('00001|A|-5,5|').lignes[0].montant).toBe(-5.5)
  })
})

describe('dateDepuisNomFichier', () => {
  it('extrait JJMMAAAA', () => {
    expect(dateDepuisNomFichier('ENCAISSE_DEMO_23092026.txt')).toBe('2026-09-23')
  })
  it('renvoie null sans date valide', () => {
    expect(dateDepuisNomFichier('ENCAISSE_DEMO.txt')).toBeNull()
    expect(dateDepuisNomFichier('ENCAISSE_DEMO_31022026.txt')).toBeNull()
  })
})

describe('modèle .txt', () => {
  it('reproduit le format exact du fichier, montants à 0,0, trié par code', () => {
    const txt = construireModeleTxt([
      { code: '00002', agence: 'B' },
      { code: '00001', agence: 'A' },
    ])
    expect(txt).toBe('00001|A|0,0|\n00002|B|0,0|\n')
    expect(lireFichierEncaisse(txt).erreurs).toEqual([])
  })
  it('formate les montants comme le fichier source', () => {
    expect(formaterMontantFichier(9000000123)).toBe('9000000123,0')
    expect(formaterMontantFichier(12.5)).toBe('12,5')
  })
})

describe('agences importables', () => {
  it('lit le format CODE|NOM AGENCE| et normalise les codes', () => {
    const r = lireFichierAgences('00002|DEMO BANK AGENCE 002|\n6|DIRECTION GENERALE|\n')
    expect(r.erreurs).toEqual([])
    expect(r.lignes).toEqual([
      { code: '00002', agence: 'DEMO BANK AGENCE 002', responsable: '' },
      { code: '00006', agence: 'DIRECTION GENERALE', responsable: '' },
    ])
  })

  it('génère un modèle texte prêt à compléter avec en-tête de colonnes', () => {
    const txt = construireModeleAgences([
      { code: '00002', agence: 'B' },
      { code: '00001', agence: 'A' },
    ])
    expect(txt).toBe('Code|Agence|Responsable|\n00001|A||\n00002|B||\n')
    expect(lireFichierAgences(txt).erreurs).toEqual([])
  })

  it('ignore une ligne d’en-tête Code|Agence|Responsable| dans le fichier importé', () => {
    const r = lireFichierAgences('Code|Agence|Responsable|\n00002|DEMO BANK AGENCE 002|Jean Dupont|\n6|DIRECTION GENERALE|\n')
    expect(r.erreurs).toEqual([])
    expect(r.lignes).toEqual([
      { code: '00002', agence: 'DEMO BANK AGENCE 002', responsable: 'Jean Dupont' },
      { code: '00006', agence: 'DIRECTION GENERALE', responsable: '' },
    ])
  })

  it('rejette les lignes mal formées sans arrêter les autres', () => {
    const r = lireFichierAgences(['00001|A|', 'pas une ligne', 'ABC|BAD|', '00003|C|', '00003|D|'].join('\n'))
    expect(r.lignes.map((l) => l.code)).toEqual(['00001', '00003'])
    expect(r.erreurs.map((e) => e.ligne)).toEqual([2, 3, 5])
  })
})

describe('arrondiExcel', () => {
  it('arrondit la demi-unité en s’éloignant de zéro', () => {
    expect(arrondiExcel(150, -2)).toBe(200)
    expect(arrondiExcel(-150, -2)).toBe(-200)
    expect(arrondiExcel(-52345678, -2)).toBe(-52345700)
    expect(arrondiExcel(152345679, -2)).toBe(152345700)
  })
})

describe('calculerLigneXaf — valeurs de démonstration', () => {
  it('agence au-dessus de sa limite : dépassement, VERSEMENT', () => {
    const l = calculerLigneXaf({ code: '00071', agence: 'DEMO BANK AGENCE 073' }, 312345678, 450000789, 260000000)
    expect(l.variation).toBe(-137655111)
    expect(l.variationPct).toBeCloseTo(-0.3058997103225079, 12)
    expect(l.respect).toBe('Dépassement')
    expect(l.depassement).toBe(52345678)
    expect(l.montant).toBe(-52345700)
    expect(l.action).toBe('VERSEMENT')
  })

  it('agence sous sa limite, RETRAIT', () => {
    const l = calculerLigneXaf({ code: '00007', agence: 'DEMO BANK AGENCE 017' }, 387654321, 460000987, 540000000)
    expect(l.respect).toBe('OK')
    expect(l.depassement).toBe(-152345679)
    expect(l.montant).toBe(152345700)
    expect(l.action).toBe('RETRAIT')
  })

  it('pas de variation % quand la veille est nulle ou absente (le classeur affichait #DIV/0!)', () => {
    expect(calculerLigneXaf({ code: 'x', agence: 'x' }, 10, 0, 5).variationPct).toBeNull()
    const sansVeille = calculerLigneXaf({ code: 'x', agence: 'x' }, 10, null, 5)
    expect(sansVeille.variation).toBeNull()
    expect(sansVeille.variationPct).toBeNull()
  })

  it('sans limite connue : aucun respect, aucun plan d’action', () => {
    const l = calculerLigneXaf({ code: '00006', agence: 'DIRECTION GENERALE' }, 0, null, null)
    expect(l).toMatchObject({ respect: null, depassement: null, action: '', montant: null })
  })

  it('solde nul avec limite : arrondi à la dizaine (branche ARRONDI(−I;−1) du classeur), RETRAIT', () => {
    const l = calculerLigneXaf({ code: 'x', agence: 'x' }, 0, 100, 1234)
    expect(l.montant).toBe(1230)
    expect(l.action).toBe('RETRAIT')
  })
})

const ligne = (code: string, agence: string, montant: number, dateEncaisse: string, devise: EncaisseLigne['devise'] = 'XAF'): EncaisseLigne => ({
  id: `${code}-${dateEncaisse}-${devise}`,
  code,
  agence,
  devise,
  montant,
  dateEncaisse,
  fichierSource: '',
})

describe('construireTableauXaf', () => {
  const lignes = [
    ligne('00001', 'A', 100, '2026-09-15'),
    ligne('00002', 'B', 500, '2026-09-15'),
    ligne('00001', 'A', 300, '2026-09-23'),
    ligne('00002', 'B', 400, '2026-09-23'),
    ligne('00006', 'DIRECTION GENERALE', 0, '2026-09-23'),
    ligne('00001', 'A', 9, '2026-09-23', 'EUR'),
  ]
  const limites = new Map([
    ['00001', 200],
    ['00002', 500],
  ])

  it('compare au dernier import antérieur, pas à la veille calendaire', () => {
    expect(datePrecedente(['2026-09-23', '2026-09-15'], '2026-09-23')).toBe('2026-09-15')
    expect(datePrecedente(['2026-09-15'], '2026-09-15')).toBeNull()
  })

  it('garde toutes les agences du fichier du jour, y compris sans limite ni historique', () => {
    const t = construireTableauXaf(lignes, limites, '2026-09-23')
    expect(t.precedente).toBe('2026-09-15')
    expect(t.lignes.map((l) => l.code)).toEqual(['00001', '00002', '00006'])
    expect(t.lignes[2]).toMatchObject({ code: '00006', encaisse: 0, precedent: null, respect: null })
  })

  it('ignore les lignes en devise étrangère', () => {
    expect(construireTableauXaf(lignes, limites, '2026-09-23').totaux.encaisse).toBe(700)
  })

  it('totalise comme les lignes 104-105 du classeur', () => {
    const t = totaliserXaf(construireTableauXaf(lignes, limites, '2026-09-23').lignes)
    // 00001 : 300 > 200 → dépassement 100, VERSEMENT −100 ; 00002 : 400 < 500 → RETRAIT 100
    expect(t).toMatchObject({
      precedent: 600,
      encaisse: 700,
      limites: 700,
      excedentAVerser: 100,
      totalVersement: -100,
      previsionRetrait: 100,
      nbDepassements: 1,
    })
  })
})

describe('fusionnerAgencesConnues / controlerImport', () => {
  const initiales = [
    { code: '00001', agence: 'A' },
    { code: '00002', agence: 'B' },
  ]
  const historique = [
    ligne('00002', 'B RENOMMEE', 1, '2026-09-15'),
    ligne('00003', 'C', 1, '2026-09-15'),
    ligne('00004', 'D', 1, '2026-09-15'),
  ]

  it('le libellé du fichier l’emporte et les agences nouvelles s’ajoutent', () => {
    expect(fusionnerAgencesConnues(initiales, historique)).toEqual([
      { code: '00001', agence: 'A' },
      { code: '00002', agence: 'B RENOMMEE' },
      { code: '00003', agence: 'C' },
      { code: '00004', agence: 'D' },
    ])
  })

  it('signale lignes rejetées, codes inconnus et agences manquantes par rapport à l’import précédent', () => {
    const lecture = lireFichierEncaisse(['00001|A|10,0|', '00003|C|20,0|', '00099|NOUVELLE|5,0|', 'pas une ligne'].join('\n'))
    const c = controlerImport(lecture, fusionnerAgencesConnues(initiales, historique), historique, '2026-09-23')
    expect(c).toMatchObject({ lignesLues: 4, lignesValides: 3, lignesRejetees: 1, total: 35, compareA: '2026-09-15' })
    expect(c.codesInconnus).toEqual([{ code: '00099', agence: 'NOUVELLE' }])
    expect(c.codesManquants.map((a) => a.code)).toEqual(['00002', '00004'])
  })
})

describe('statutsDuLot', () => {
  it('accepte des fichiers de dates distinctes', () => {
    expect(
      statutsDuLot([
        { date: '2026-09-21', lignesValides: 95 },
        { date: '2026-09-22', lignesValides: 95 },
      ]),
    ).toEqual(['ok', 'ok'])
  })

  it('écarte les deux fichiers d’une même date plutôt que d’en écraser un', () => {
    expect(
      statutsDuLot([
        { date: '2026-09-21', lignesValides: 95 },
        { date: '2026-09-21', lignesValides: 90 },
        { date: '2026-09-22', lignesValides: 95 },
      ]),
    ).toEqual(['date-en-double', 'date-en-double', 'ok'])
  })

  it('écarte les fichiers sans date ou sans ligne valide, sans bloquer les autres', () => {
    expect(
      statutsDuLot([
        { date: '', lignesValides: 95 },
        { date: '2026-09-22', lignesValides: 0 },
        { date: '2026-09-23', lignesValides: 95 },
      ]),
    ).toEqual(['sans-date', 'aucune-ligne', 'ok'])
  })

  it('un fichier vide ne compte pas dans le doublon de date', () => {
    expect(
      statutsDuLot([
        { date: '2026-09-21', lignesValides: 0 },
        { date: '2026-09-21', lignesValides: 95 },
      ]),
    ).toEqual(['aucune-ligne', 'ok'])
  })
})

describe('semaine importée d’un coup', () => {
  const fichier = (nom: string, montant1: number, montant2: number) => {
    const date = dateDepuisNomFichier(nom) as string
    return lireFichierEncaisse(`00001|A|${montant1},0|
00002|B|${montant2},0|
`).lignes.map<EncaisseLigne>((l) => ({
      id: `${nom}-${l.code}`,
      code: l.code,
      agence: l.agence,
      devise: 'XAF',
      montant: l.montant,
      dateEncaisse: date,
      fichierSource: nom,
    }))
  }

  // Lundi 21 → mercredi 23 septembre 2026, chargés dans le désordre.
  const lot = [
    ...fichier('ENCAISSE_DEMO_23092026.txt', 300, 400),
    ...fichier('ENCAISSE_DEMO_21092026.txt', 100, 200),
    ...fichier('ENCAISSE_DEMO_22092026.txt', 150, 250),
  ]

  it('chaque journée est comparée à la précédente du lot, quel que soit l’ordre de chargement', () => {
    const jour = (d: string) => construireTableauXaf(lot, new Map(), d)
    expect(jour('2026-09-21').precedente).toBeNull()
    expect(jour('2026-09-22').precedente).toBe('2026-09-21')
    expect(jour('2026-09-23').precedente).toBe('2026-09-22')
    expect(jour('2026-09-23').lignes.map((l) => l.variation)).toEqual([150, 150])
    expect(jour('2026-09-22').totaux).toMatchObject({ precedent: 300, encaisse: 400 })
  })
})

describe('répertoire des agences et commentaires', () => {
  it('enregistre chaque agence du fichier, une fois, sans effacer le responsable saisi', () => {
    const { agences, nouvelles } = fusionnerAgencesImportees(
      [{ code: '00001', agence: 'A', responsable: 'Marie N.', email: 'marie.n@demobank.example' }],
      [
        { code: '00001', agence: 'A RENOMMEE' },
        { code: '00006', agence: 'DIRECTION GENERALE' },
      ],
    )
    expect(nouvelles).toBe(1)
    expect(agences).toEqual([
      { code: '00001', agence: 'A RENOMMEE', responsable: 'Marie N.', email: 'marie.n@demobank.example' },
      { code: '00006', agence: 'DIRECTION GENERALE', responsable: '', email: '' },
    ])
  })

  it('une agence renommée par le fichier garde son adresse e-mail (celle que lit le flux de relance)', () => {
    const { agences } = fusionnerAgencesImportees(
      [{ id: '12', code: '00001', agence: 'A', responsable: 'Marie N.', email: 'marie.n@demobank.example' }],
      [{ code: '00001', agence: 'A RENOMMEE' }],
    )
    expect(agences).toEqual([
      { id: '12', code: '00001', agence: 'A RENOMMEE', responsable: 'Marie N.', email: 'marie.n@demobank.example' },
    ])
  })

  it('garde une agence absente du fichier du jour', () => {
    const { agences } = fusionnerAgencesImportees([{ code: '00009', agence: 'X', responsable: '', email: '' }], [{ code: '00001', agence: 'A' }])
    expect(agences.map((a) => a.code)).toEqual(['00001', '00009'])
  })

  it('reporte les commentaires quand la journée est réimportée', () => {
    const avant = [
      { ...ligne('00001', 'A', 100, '2026-09-23'), commentaire: 'Retrait prévu lundi' },
      ligne('00002', 'B', 200, '2026-09-23'),
    ]
    const apres = reporterCommentaires(avant, [ligne('00001', 'A', 150, '2026-09-23'), ligne('00002', 'B', 250, '2026-09-23')])
    expect(apres.map((l) => l.commentaire)).toEqual(['Retrait prévu lundi', undefined])
    expect(apres[0].montant).toBe(150)
  })

  it('chaque ligne du tableau porte l’identifiant de sa ligne d’encaisse (sélection et suppression)', () => {
    const source = [ligne('00001', 'A', 100, '2026-09-23'), ligne('00002', 'B', 200, '2026-09-23')]
    const t = construireTableauXaf(source, new Map(), '2026-09-23')
    expect(t.lignes.map((l) => l.id)).toEqual(source.map((l) => l.id))
  })

  it('le commentaire d’un encaisse apparaît sur la ligne du tableau', () => {
    const t = construireTableauXaf([{ ...ligne('00001', 'A', 100, '2026-09-23'), commentaire: 'RAS' }], new Map(), '2026-09-23')
    expect(t.lignes[0].commentaire).toBe('RAS')
  })
})
