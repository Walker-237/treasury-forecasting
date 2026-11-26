import { describe, expect, it } from 'vitest'
import { agregerSoldesDevises, construireModeleCaisses, ecartsAvecImportXaf, lireFichierCaisses } from './suiviCaisseCaisses'
import type { EncaisseLigne } from './suiviCaisse'

/** Ligne au format réel : 14 champs, barre finale. Seuls code, caisse, solde et devise comptent. */
const caisse = (code: string, n: string, solde: string, devise: string) =>
  `${code}|${n}|FE|22/09/2026|${solde}|ABCD|NOM CAISSIER|Caisse ${n}|${devise}|00000000001|N|0,0|0,0|0,0|`

const noms = new Map([
  ['00001', 'DEMO BANK AGENCE 001'],
  ['00002', 'DEMO BANK AGENCE 002'],
])

describe('lireFichierCaisses', () => {
  it('lit une ligne par caisse au format du fichier réel', () => {
    const r = lireFichierCaisses(`${caisse('00001', '501', '39200,0', 'CHF')}\n${caisse('00001', '124', '-12,5', 'EUR')}\n`)
    expect(r.erreurs).toEqual([])
    expect(r.lignes.map((l) => [l.code, l.caisse, l.devise, l.montant])).toEqual([
      ['00001', '501', 'CHF', 39200],
      ['00001', '124', 'EUR', -12.5],
    ])
  })

  it('recolle un enregistrement coupé sur deux lignes (nom de caissier finissant par une barre oblique inverse)', () => {
    const coupe = [
      '00027|011|FE|22/09/2026|0,0|CAIS|CAISSIER FICTIF \\',
      'TEST|011 CLOTURE CAIS TEST|XAF|00000000012|N|0,0|0,0|0,0|',
      caisse('00027', '012', '5,0', 'EUR'),
    ].join('\n')
    const r = lireFichierCaisses(coupe)
    expect(r.erreurs).toEqual([])
    expect(r.totalLignes).toBe(2)
    expect(r.lignes.map((l) => [l.caisse, l.devise])).toEqual([
      ['011', 'XAF'],
      ['012', 'EUR'],
    ])
    expect(r.lignes[0].ligne).toBe(1)
  })

  it('tolère CRLF, BOM et lignes vides', () => {
    const r = lireFichierCaisses(`﻿${caisse('00001', '1', '1,0', 'EUR')}\r\n\r\n${caisse('00001', '2', '2,0', 'EUR')}\r\n`)
    expect(r.erreurs).toEqual([])
    expect(r.lignes).toHaveLength(2)
  })

  it('signale les enregistrements mal formés sans perdre les lignes voisines', () => {
    const r = lireFichierCaisses(
      [
        caisse('00001', '1', '1,0', 'EUR'),
        caisse('ABCDE', '2', '1,0', 'EUR'),
        caisse('00001', '3', 'douze', 'EUR'),
        caisse('00001', '4', '1,0', 'eu'),
        'pas une ligne',
        caisse('00001', '5', '1,0', 'USD'),
      ].join('\n'),
    )
    // « ABCDE|… » ne commence pas par des chiffres : ligne inattendue, comme « pas une ligne ».
    expect(r.lignes.map((l) => l.caisse)).toEqual(['1', '5'])
    expect(r.erreurs.map((e) => e.ligne)).toEqual([2, 3, 4, 5])
    expect(r.totalLignes).toBe(6)
  })

  it('ne recolle pas un enregistrement complet avec la ligne parasite qui le suit', () => {
    const r = lireFichierCaisses([caisse('00001', '1', '1,0', 'EUR'), 'parasite', caisse('00001', '2', '2,0', 'EUR')].join('\n'))
    expect(r.lignes.map((l) => l.caisse)).toEqual(['1', '2'])
    expect(r.erreurs).toHaveLength(1)
  })

  it('rejette un enregistrement incomplet suivi d’un nouvel enregistrement, et un doublon de caisse', () => {
    const r = lireFichierCaisses(
      ['00001|9|FE|22/09/2026|1,0|X', caisse('00001', '1', '1,0', 'EUR'), caisse('00001', '1', '9,0', 'EUR')].join('\n'),
    )
    expect(r.lignes).toHaveLength(1)
    expect(r.lignes[0].montant).toBe(1)
    expect(r.erreurs.map((e) => e.ligne)).toEqual([1, 3])
  })

  it('complète un code amputé de ses zéros avec avertissement', () => {
    const r = lireFichierCaisses(caisse('6', '1', '1,0', 'EUR'))
    expect(r.lignes[0].code).toBe('00006')
    expect(r.lignes[0].avertissements).toHaveLength(1)
  })
})

describe('agregerSoldesDevises', () => {
  const lignes = lireFichierCaisses(
    [
      caisse('00001', '289', '200,0', 'EUR'),
      caisse('00001', '280', '20000,0', 'EUR'),
      caisse('00001', '396', '20000,0', 'USD'),
      caisse('00001', '428', '8300,0', 'USD'),
      caisse('00001', '501', '39200,0', 'CHF'),
      caisse('00001', '234', '74500,0', 'XOF'),
      caisse('00001', '003', '3277275,0', 'XAF'),
      caisse('00001', '011', '42706554,0', 'XAF'),
      caisse('00001', '622', '0,0', 'SAR'),
      caisse('00002', '100', '0,0', 'EUR'),
      caisse('00002', '101', '15,0', 'GBP'),
      caisse('00099', '1', '7,0', 'USD'),
    ].join('\n'),
  ).lignes

  const agregat = agregerSoldesDevises(lignes, noms)

  it('additionne les caisses d’une agence par devise', () => {
    const s = (devise: string) => agregat.soldes.find((x) => x.code === '00001' && x.devise === devise)
    expect(s('EUR')).toMatchObject({ montant: 20200, nbCaisses: 2, agence: 'DEMO BANK AGENCE 001' })
    expect(s('USD')?.montant).toBe(28300)
    expect(s('CHF')?.montant).toBe(39200)
    expect(s('XOF')?.montant).toBe(74500)
  })

  it('n’enregistre pas les soldes nuls', () => {
    expect(agregat.soldes.some((x) => x.code === '00002')).toBe(false)
  })

  it('donne un nom de repli à une agence inconnue', () => {
    expect(agregat.soldes.find((x) => x.code === '00099')?.agence).toBe('Agence 00099')
  })

  it('signale une devise non suivie à solde non nul, pas une devise à zéro', () => {
    expect(agregat.devisesIgnorees).toEqual([{ devise: 'GBP', lignes: 1, total: 15 }])
  })

  it('somme les caisses XAF par agence', () => {
    expect(agregat.xafParAgence.get('00001')).toBe(45983829)
    expect(agregat.agences).toBe(3)
  })

  it('n’accumule pas d’erreur de virgule flottante', () => {
    const r = agregerSoldesDevises(lireFichierCaisses([caisse('00001', '1', '0,1', 'EUR'), caisse('00001', '2', '0,2', 'EUR')].join('\n')).lignes, noms)
    expect(r.soldes[0].montant).toBe(0.3)
  })
})

describe('ecartsAvecImportXaf', () => {
  const ligne = (code: string, montant: number, date = '2026-09-23'): EncaisseLigne => ({
    id: `${code}-${date}`,
    code,
    agence: code,
    devise: 'XAF',
    montant,
    dateEncaisse: date,
    fichierSource: '',
  })

  it('ne compare rien quand l’import XAF du jour n’existe pas', () => {
    expect(ecartsAvecImportXaf(new Map([['00001', 10]]), [ligne('00001', 10, '2026-09-22')], '2026-09-23')).toEqual({ comparable: false, ecarts: [] })
  })

  it('ne compare pas un fichier sans aucune caisse XAF (le modèle) : sinon toutes les agences « diffèrent »', () => {
    expect(ecartsAvecImportXaf(new Map(), [ligne('00001', 100), ligne('00002', 200)], '2026-09-23')).toEqual({ comparable: false, ecarts: [] })
  })

  it('confirme la concordance et relève chaque agence qui diffère ou manque', () => {
    const fichier = new Map([
      ['00001', 100],
      ['00002', 200],
      ['00003', 5],
    ])
    const r = ecartsAvecImportXaf(fichier, [ligne('00001', 100), ligne('00002', 250), ligne('00004', 9)], '2026-09-23')
    expect(r.comparable).toBe(true)
    expect(r.ecarts).toEqual([
      { code: '00002', fichier: 200, importe: 250 },
      { code: '00003', fichier: 5, importe: null },
      { code: '00004', fichier: 0, importe: 9 },
    ])
  })
})

describe('construireModeleCaisses', () => {
  const modele = construireModeleCaisses([{ code: '00002' }, { code: '00001' }], '25/09/2026')
  const lecture = lireFichierCaisses(modele)

  it('donne chaque agence dans chaque devise suivie, triée par code, au format exact du fichier', () => {
    expect(lecture.erreurs).toEqual([])
    expect(lecture.lignes.map((x) => `${x.code}/${x.devise}`)).toEqual([
      '00001/EUR', '00001/USD', '00001/XOF', '00001/CHF',
      '00002/EUR', '00002/USD', '00002/XOF', '00002/CHF',
    ])
    expect(lecture.lignes.every((x) => x.montant === 0)).toBe(true)
  })

  it('reste importable : aucun doublon de caisse, aucun solde à enregistrer', () => {
    expect(new Set(lecture.lignes.map((x) => `${x.code}|${x.caisse}`)).size).toBe(8)
    expect(agregerSoldesDevises(lecture.lignes, noms).soldes).toEqual([])
  })

  it('un solde saisi dans le champ 5 est repris tel quel', () => {
    const rempli = modele.replace('00001|MOD-USD|FE|25/09/2026|0,0|', '00001|MOD-USD|FE|25/09/2026|1250,5|')
    const s = agregerSoldesDevises(lireFichierCaisses(rempli).lignes, noms).soldes
    expect(s).toEqual([expect.objectContaining({ code: '00001', devise: 'USD', montant: 1250.5, agence: 'DEMO BANK AGENCE 001' })])
  })
})
