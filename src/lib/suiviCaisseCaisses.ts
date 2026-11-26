/**
 * Suivi de caisse — fichier des soldes de caisses (caisses_solde_JJMMAAAA.txt).
 *
 * Alimente l'onglet « Encaisse en devise ». Contrairement au fichier ENCAISSE_DEMO
 * (un solde par agence), celui-ci a UNE LIGNE PAR CAISSE — plus de 3 600 lignes —
 * et le solde d'une agence dans une devise est la somme de ses caisses :
 *
 *   0 code agence (5 chiffres)   1 n° de caisse       2 « FE »
 *   3 date (dernier mouvement)   4 SOLDE              5 code caissier
 *   6 nom du caissier            7 libellé de caisse  8 DEVISE (ISO, 3 lettres)
 *   9 compte comptable          10 drapeau O/N        11-13 autres soldes
 *
 * Vérifié sur le fichier du 23/09/2026 : la somme des caisses XAF de chaque agence
 * retombe exactement sur le solde du fichier ENCAISSE_DEMO (95 agences, 0 écart), et
 * les soldes EUR / USD / XOF / CHF concordent avec le classeur d'origine. Seul le
 * champ 4 est utilisé ; le champ 3 est la date du dernier mouvement, pas celle du
 * solde (qui vient du nom du fichier).
 *
 * Deux particularités du fichier réel, gérées ici :
 *   - un enregistrement peut être coupé sur deux lignes physiques (un nom de
 *     caissier finit par « \ » puis un saut de ligne) : on recolle tant que
 *     l'enregistrement compte moins de 14 barres verticales ;
 *   - la plupart des devises n'ont aucun solde (SAR, GBP, ITL…) : seules celles
 *     suivies dans l'application (EUR, USD, XOF, CHF) sont retenues, et une autre
 *     devise à solde non nul est SIGNALÉE au lieu d'être écartée en silence.
 */

import {
  DEVISES_ETRANGERES,
  DEVISE_XAF,
  type DeviseEtrangere,
  type EncaisseLigne,
  type ErreurImport,
} from './suiviCaisse'

/** Barres verticales d'un enregistrement complet : 14 champs, chacun suivi d'une barre. */
const BARRES_PAR_ENREGISTREMENT = 14
const DEBUT_ENREGISTREMENT = /^\s*\d{1,5}\|/
const CODE_RE = /^\d{1,5}$/
const MONTANT_RE = /^-?\d+([.,]\d+)?$/
const DEVISE_RE = /^[A-Z]{3}$/

export interface LigneCaisse {
  /** Numéro de la ligne physique où commence l'enregistrement (à partir de 1). */
  ligne: number
  code: string
  caisse: string
  devise: string
  montant: number
  avertissements: string[]
}

export interface ResultatLectureCaisses {
  lignes: LigneCaisse[]
  erreurs: ErreurImport[]
  /** Enregistrements lus (valides ou non), une ligne coupée en deux comptant pour un. */
  totalLignes: number
}

const barres = (texte: string) => texte.split('|').length - 1

export function lireFichierCaisses(contenu: string): ResultatLectureCaisses {
  const lignes: LigneCaisse[] = []
  const erreurs: ErreurImport[] = []
  const caissesVues = new Map<string, number>()
  let totalLignes = 0

  let tampon = ''
  let debut = 0

  const erreur = (ligne: number, brut: string, colonne: string, message: string) =>
    erreurs.push({ ligne, brut, colonne, message })

  const traiter = () => {
    if (tampon === '') return
    const brut = tampon
    const ligne = debut
    tampon = ''
    totalLignes += 1

    if (barres(brut) < BARRES_PAR_ENREGISTREMENT) {
      erreur(ligne, brut, 'Ligne', 'Enregistrement incomplet (14 champs attendus).')
      return
    }
    const champs = brut.split('|')
    if (champs.length !== BARRES_PAR_ENREGISTREMENT + 1 || champs[BARRES_PAR_ENREGISTREMENT].trim() !== '') {
      erreur(ligne, brut, 'Ligne', 'Format attendu : 14 champs séparés par « | », barre finale comprise.')
      return
    }

    const codeBrut = champs[0].trim()
    const caisse = champs[1].trim()
    const montantBrut = champs[4].trim().replace(/[\s ]/g, '')
    const devise = champs[8].trim().toUpperCase()
    let ok = true

    if (!CODE_RE.test(codeBrut)) {
      erreur(ligne, brut, 'Code', `Code agence invalide « ${codeBrut} » (1 à 5 chiffres attendus).`)
      ok = false
    }
    if (caisse === '') {
      erreur(ligne, brut, 'Caisse', 'Numéro de caisse vide.')
      ok = false
    }
    if (!MONTANT_RE.test(montantBrut)) {
      erreur(ligne, brut, 'Solde', `Solde invalide « ${champs[4].trim()} ».`)
      ok = false
    }
    if (!DEVISE_RE.test(devise)) {
      erreur(ligne, brut, 'Devise', `Devise invalide « ${champs[8].trim()} » (code ISO sur 3 lettres attendu).`)
      ok = false
    }
    if (!ok) return

    const code = codeBrut.padStart(5, '0')
    const avertissements: string[] = []
    if (code !== codeBrut) avertissements.push(`Code complété à 5 chiffres : ${codeBrut} → ${code}.`)

    // Deux lignes pour la même caisse compteraient son solde deux fois.
    const cle = `${code}|${caisse}`
    const premiere = caissesVues.get(cle)
    if (premiere !== undefined) {
      erreur(ligne, brut, 'Caisse', `Caisse ${caisse} de l'agence ${code} déjà présente à la ligne ${premiere} — ligne ignorée.`)
      return
    }
    caissesVues.set(cle, ligne)

    lignes.push({ ligne, code, caisse, devise, montant: Number(montantBrut.replace(',', '.')), avertissements })
  }

  texteLignes(contenu).forEach((brut, index) => {
    if (brut.trim() === '') return
    const numero = index + 1

    // Suite d'un enregistrement coupé : on recolle tant qu'il n'est pas complet.
    if (tampon !== '' && barres(tampon) < BARRES_PAR_ENREGISTREMENT && !DEBUT_ENREGISTREMENT.test(brut)) {
      tampon += ` ${brut}`
      if (barres(tampon) >= BARRES_PAR_ENREGISTREMENT) traiter()
      return
    }

    traiter()
    if (DEBUT_ENREGISTREMENT.test(brut)) {
      tampon = brut
      debut = numero
      if (barres(tampon) >= BARRES_PAR_ENREGISTREMENT) traiter()
    } else {
      totalLignes += 1
      erreur(numero, brut, 'Ligne', 'Ligne inattendue : elle ne commence pas par un code agence.')
    }
  })
  traiter()

  return { lignes, erreurs, totalLignes }
}

function texteLignes(contenu: string): string[] {
  return contenu.replace(/^﻿/, '').split(/\r\n|\n|\r/)
}

// ---------------------------------------------------------------------------
// Agrégation par agence et par devise
// ---------------------------------------------------------------------------

export interface SoldeDevise {
  code: string
  agence: string
  devise: DeviseEtrangere
  montant: number
  /** Nombre de caisses (lignes non nulles ou non) qui composent ce solde. */
  nbCaisses: number
}

export interface DeviseIgnoree {
  devise: string
  lignes: number
  total: number
}

export interface AgregatCaisses {
  /** Soldes non nuls des devises suivies. Un solde nul n'est pas enregistré : absent = 0. */
  soldes: SoldeDevise[]
  /** Devises non suivies dont le solde total n'est pas nul — à signaler, jamais à perdre en silence. */
  devisesIgnorees: DeviseIgnoree[]
  /** Somme des caisses XAF par agence, pour recouper avec l'import XAF du jour. */
  xafParAgence: Map<string, number>
  agences: number
}

const arrondi2 = (n: number) => Math.round(n * 100) / 100

export function agregerSoldesDevises(lignes: readonly LigneCaisse[], nomParCode: ReadonlyMap<string, string>): AgregatCaisses {
  const suivies = DEVISES_ETRANGERES as readonly string[]
  const parAgenceDevise = new Map<string, { code: string; devise: DeviseEtrangere; montant: number; nb: number }>()
  const autres = new Map<string, DeviseIgnoree>()
  const xafParAgence = new Map<string, number>()
  const codes = new Set<string>()

  for (const l of lignes) {
    codes.add(l.code)
    if (l.devise === DEVISE_XAF) {
      xafParAgence.set(l.code, (xafParAgence.get(l.code) ?? 0) + l.montant)
    } else if (suivies.includes(l.devise)) {
      const cle = `${l.code}|${l.devise}`
      const courant = parAgenceDevise.get(cle) ?? { code: l.code, devise: l.devise as DeviseEtrangere, montant: 0, nb: 0 }
      courant.montant += l.montant
      courant.nb += 1
      parAgenceDevise.set(cle, courant)
    } else {
      const courant = autres.get(l.devise) ?? { devise: l.devise, lignes: 0, total: 0 }
      courant.lignes += l.montant !== 0 ? 1 : 0
      courant.total += l.montant
      autres.set(l.devise, courant)
    }
  }

  const soldes = [...parAgenceDevise.values()]
    .map((s) => ({ ...s, montant: arrondi2(s.montant) }))
    .filter((s) => s.montant !== 0)
    .map<SoldeDevise>((s) => ({
      code: s.code,
      agence: nomParCode.get(s.code) ?? `Agence ${s.code}`,
      devise: s.devise,
      montant: s.montant,
      nbCaisses: s.nb,
    }))
    .sort((a, b) => a.code.localeCompare(b.code) || a.devise.localeCompare(b.devise))

  return {
    soldes,
    devisesIgnorees: [...autres.values()]
      .map((d) => ({ ...d, total: arrondi2(d.total) }))
      .filter((d) => d.total !== 0 || d.lignes > 0)
      .sort((a, b) => a.devise.localeCompare(b.devise)),
    xafParAgence: new Map([...xafParAgence].map(([c, m]) => [c, arrondi2(m)])),
    agences: codes.size,
  }
}

export interface EcartXaf {
  code: string
  fichier: number
  /** Solde de l'import ENCAISSE_DEMO du même jour ; null si l'agence n'y figure pas. */
  importe: number | null
}

/**
 * Recoupement : les caisses XAF de ce fichier doivent redonner le solde de l'import
 * ENCAISSE_DEMO du même jour. `comparable` est faux quand cet import n'existe pas encore.
 */
export function ecartsAvecImportXaf(
  xafParAgence: ReadonlyMap<string, number>,
  encaisses: readonly EncaisseLigne[],
  date: string,
): { comparable: boolean; ecarts: EcartXaf[] } {
  const importes = new Map(
    encaisses.filter((l) => l.devise === DEVISE_XAF && l.dateEncaisse === date).map((l) => [l.code, l.montant]),
  )
  // Un fichier sans aucune caisse XAF (le modèle, une extraction en devise seule) n'a rien à recouper :
  // le comparer ferait apparaître chaque agence comme « différente ».
  if (date === '' || importes.size === 0 || xafParAgence.size === 0) return { comparable: false, ecarts: [] }

  const codes = new Set([...xafParAgence.keys(), ...importes.keys()])
  const ecarts: EcartXaf[] = []
  for (const code of [...codes].sort()) {
    const fichier = xafParAgence.get(code) ?? 0
    const importe = importes.get(code)
    if (Math.abs(fichier - (importe ?? 0)) > 0.5) ecarts.push({ code, fichier, importe: importe ?? null })
  }
  return { comparable: true, ecarts }
}

// ---------------------------------------------------------------------------
// Modèle téléchargeable
// ---------------------------------------------------------------------------

/**
 * Modèle .txt du fichier des caisses : chaque agence connue dans chacune des devises
 * suivies, solde à 0,0, au format exact attendu à l'import (14 champs, barre finale).
 * Seuls le code agence, le numéro de caisse, le solde (champ 5) et la devise comptent ;
 * les autres champs sont des valeurs neutres. On remplace les 0,0 par les soldes, et
 * supprimer une ligne équivaut à un solde nul. Le numéro de caisse « MOD-EUR »… ne peut pas
 * entrer en collision avec une vraie caisse (numéros à 3 chiffres).
 * Importé tel quel, le modèle remet à zéro les soldes en devise de la journée : l'aperçu
 * de l'import le montre avant de confirmer.
 */
export function construireModeleCaisses(agences: readonly { code: string }[], dateJjmmaaaa: string): string {
  return [...agences]
    .sort((a, b) => a.code.localeCompare(b.code))
    .flatMap((a) =>
      DEVISES_ETRANGERES.map(
        (d) => `${a.code}|MOD-${d}|FE|${dateJjmmaaaa}|0,0|MODL|MODELE A COMPLETER|Solde ${d} (modele)|${d}|0|N|0,0|0,0|0,0|`,
      ),
    )
    .join('\n')
    .concat('\n')
}
