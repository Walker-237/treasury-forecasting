/**
 * Suivi de caisse — logique pure (aucun état, aucun accès stockage).
 *
 * Reprend le classeur de suivi des caisses :
 *   - Encaisse XAF    : encaisse veille / jour, variation, respect de la limite,
 *                       plan d'action (RETRAIT / VERSEMENT) et montant.
 *   - Encaisse devise : EUR, USD, XOF, CHF par agence, veille / jour.
 * et remplace la saisie manuelle des soldes XAF par l'import du fichier texte
 * quotidien ENCAISSE_DEMO_JJMMAAAA.txt :
 *
 *     CODE|NOM AGENCE|MONTANT|
 *
 * une ligne par agence, barre verticale finale, virgule décimale, code sur
 * 5 chiffres avec zéros initiaux (donc traité comme du TEXTE, jamais comme un
 * nombre). DIRECTION GENERALE à 0 est une ligne valide et doit être conservée.
 *
 * Stockage : voir suiviCaisseStore.ts.
 */

import type { AgenceReferentiel } from './suiviCaisseSeed'

export const DEVISE_XAF = 'XAF'
/** Devises saisies à la main : le fichier texte ne porte que le solde XAF. */
export const DEVISES_ETRANGERES = ['EUR', 'USD', 'XOF', 'CHF'] as const
export type DeviseEtrangere = (typeof DEVISES_ETRANGERES)[number]
export type Devise = typeof DEVISE_XAF | DeviseEtrangere

/** Une ligne de la table `Tresorerie_Encaisse` : un solde, une agence, une devise, un jour. */
export interface EncaisseLigne {
  id: string
  code: string
  agence: string
  devise: Devise
  montant: number
  /** Jour du solde, AAAA-MM-JJ. */
  dateEncaisse: string
  /** Nom du fichier importé (XAF) ; vide pour une saisie manuelle. */
  fichierSource: string
  /** Commentaire libre sur cet encaisse ; absent tant que personne n'en a saisi. */
  commentaire?: string
}

/**
 * Une agence du suivi de caisse. Créée automatiquement à l'import du fichier
 * (une par code) ; seul le responsable est choisi à la main, dans l'annuaire, et son
 * adresse e-mail est reprise du même résultat.
 */
export interface AgenceSuivi {
  /** Identifiant SharePoint de la ligne ; absent en stockage local. */
  id?: string
  code: string
  agence: string
  /** Nom de la personne à contacter pour cette agence ; vide tant que non saisi. */
  responsable: string
  /**
   * Adresse e-mail du responsable (colonne EmailResponsable de la liste), vide tant que non
   * saisie. C'est la SEULE donnée que lit le flux Power Automate qui relance par courriel les
   * agences en dépassement d'encaisse : sans adresse, aucune alerte ne part pour cette agence.
   * Un responsable saisi « tel quel, hors annuaire » n'en a pas.
   */
  email: string
}

/** Limite d'encaisse XAF d'une agence, indexée par code. */
export interface LimiteAgence {
  /** Identifiant SharePoint de la ligne ; absent en stockage local. */
  id?: string
  code: string
  agence: string
  limite: number
}

// ---------------------------------------------------------------------------
// Lecture du fichier texte
// ---------------------------------------------------------------------------

export interface LigneImportee {
  /** Numéro de ligne dans le fichier (à partir de 1). */
  ligne: number
  code: string
  agence: string
  montant: number
  avertissements: string[]
}

export interface ErreurImport {
  ligne: number
  brut: string
  colonne: string
  message: string
}

export interface ResultatLecture {
  lignes: LigneImportee[]
  erreurs: ErreurImport[]
  /** Nombre de lignes non vides lues (valides ou non). */
  totalLignes: number
}

const CODE_RE = /^\d{1,5}$/
const MONTANT_RE = /^-?\d+([.,]\d+)?$/

/**
 * Lit le contenu du fichier. Tolère CRLF/LF, un BOM, des lignes vides et
 * l'absence de barre finale ; refuse tout le reste plutôt que de deviner.
 * Un code en double est une erreur (la 2ᵉ occurrence est rejetée) : deux soldes
 * pour la même agence ne peuvent pas être départagés automatiquement.
 */
export function lireFichierEncaisse(contenu: string): ResultatLecture {
  const texte = contenu.replace(/^﻿/, '')
  const lignes: LigneImportee[] = []
  const erreurs: ErreurImport[] = []
  const codesVus = new Map<string, number>()
  let totalLignes = 0

  texte.split(/\r\n|\n|\r/).forEach((brut, index) => {
    if (brut.trim() === '') return
    totalLignes += 1
    const ligne = index + 1
    const champs = brut.split('|')
    const erreur = (colonne: string, message: string) => erreurs.push({ ligne, brut, colonne, message })

    // 3 champs (sans barre finale) ou 4 (dernier vide) ; tout autre nombre = ligne mal formée.
    if (champs.length < 3 || champs.length > 4 || (champs.length === 4 && champs[3].trim() !== '')) {
      erreur('Ligne', 'Format attendu : CODE|NOM AGENCE|MONTANT|')
      return
    }

    const codeBrut = champs[0].trim()
    const agence = champs[1].trim()
    const montantBrut = champs[2].trim().replace(/[\s ]/g, '')
    const avertissements: string[] = []
    let ok = true

    if (!CODE_RE.test(codeBrut)) {
      erreur('Code', `Code invalide « ${codeBrut} » (1 à 5 chiffres attendus).`)
      ok = false
    }
    if (agence === '') {
      erreur('Agence', "Nom d'agence vide.")
      ok = false
    }
    if (!MONTANT_RE.test(montantBrut)) {
      erreur('Montant', `Montant invalide « ${champs[2].trim()} ».`)
      ok = false
    }
    if (!ok) return

    const code = codeBrut.padStart(5, '0')
    if (code !== codeBrut) avertissements.push(`Code complété à 5 chiffres : ${codeBrut} → ${code}.`)

    const premiere = codesVus.get(code)
    if (premiere !== undefined) {
      erreur('Code', `Code ${code} déjà présent à la ligne ${premiere} — ligne ignorée.`)
      return
    }
    codesVus.set(code, ligne)

    lignes.push({ ligne, code, agence, montant: Number(montantBrut.replace(',', '.')), avertissements })
  })

  return { lignes, erreurs, totalLignes }
}

/** ENCAISSE_DEMO_23092026.txt → 2026-09-23 ; null si le nom ne porte pas de date JJMMAAAA valide. */
export function dateDepuisNomFichier(nom: string): string | null {
  const m = /(\d{2})(\d{2})(\d{4})/.exec(nom)
  if (!m) return null
  const [, jj, mm, aaaa] = m
  const d = new Date(Date.UTC(Number(aaaa), Number(mm) - 1, Number(jj)))
  const valide =
    d.getUTCFullYear() === Number(aaaa) && d.getUTCMonth() === Number(mm) - 1 && d.getUTCDate() === Number(jj)
  return valide ? `${aaaa}-${mm}-${jj}` : null
}

/** 2026-09-23 → 23092026 (pour nommer le modèle). */
export function dateVersJjmmaaaa(iso: string): string {
  return `${iso.slice(8, 10)}${iso.slice(5, 7)}${iso.slice(0, 4)}`
}

// ---------------------------------------------------------------------------
// Modèle téléchargeable
// ---------------------------------------------------------------------------

/** 9000000123 → « 9000000123,0 » ; 12.5 → « 12,5 » (même écriture que le fichier source). */
export function formaterMontantFichier(montant: number): string {
  const texte = String(montant).replace('.', ',')
  return texte.includes(',') ? texte : `${texte},0`
}

/**
 * Modèle .txt : toutes les agences connues à 0,0, au format exact attendu à
 * l'import. Un modèle « vide » d'exemple serait dangereux — importé tel quel il
 * écraserait la journée avec de fausses données — alors qu'ici il ne peut que
 * remettre à zéro, ce que l'aperçu avant import rend visible.
 */
export function construireModeleTxt(agences: readonly Pick<AgenceReferentiel, 'code' | 'agence'>[]): string {
  return [...agences]
    .sort((a, b) => a.code.localeCompare(b.code))
    .map((a) => `${a.code}|${a.agence}|${formaterMontantFichier(0)}|`)
    .join('\n')
    .concat('\n')
}

/** Modèle texte pour importer/mettre à jour le répertoire d'agences du suivi de caisse. */
export function construireModeleAgences(
  agences: readonly { code: string; agence: string; responsable?: string }[],
): string {
  const lignes = [...agences]
    .sort((a, b) => a.code.localeCompare(b.code))
    .map((a) => `${a.code}|${a.agence}|${(a.responsable ?? '').trim()}|`)
  return ['Code|Agence|Responsable|', ...lignes].join('\n').concat('\n')
}

/** Lit le fichier texte d'import des agences : Code|Agence|Responsable| (optionnel). */
export function lireFichierAgences(contenu: string): {
  lignes: { code: string; agence: string; responsable: string }[]
  erreurs: ErreurImport[]
  totalLignes: number
} {
  const texte = contenu.replace(/^﻿/, '')
  const lignes: { code: string; agence: string; responsable: string }[] = []
  const erreurs: ErreurImport[] = []
  const codesVus = new Map<string, number>()
  let totalLignes = 0

  texte.split(/\r\n|\n|\r/).forEach((brut, index) => {
    if (brut.trim() === '') return
    totalLignes += 1
    const ligne = index + 1
    const champs = brut.split(/[|,;\t]/)
    const erreur = (colonne: string, message: string) => erreurs.push({ ligne, brut, colonne, message })

    const hasTrailingEmpty = champs.length > 0 && champs[champs.length - 1].trim() === ''
    if (hasTrailingEmpty) champs.pop()

    if (champs.length < 2 || champs.length > 3) {
      erreur('Ligne', 'Format attendu : CODE|NOM AGENCE|RESPONSABLE|')
      return
    }

    const codeBrut = champs[0].trim()
    const agence = champs[1].trim()
    const responsable = champs[2]?.trim() ?? ''
    if (codeBrut.toLowerCase() === 'code' && agence.toLowerCase() === 'agence') {
      return
    }
    if (!CODE_RE.test(codeBrut)) {
      erreur('Code', `Code invalide « ${codeBrut} » (1 à 5 chiffres attendus).`)
      return
    }
    if (agence === '') {
      erreur('Agence', "Nom d'agence vide.")
      return
    }

    const code = codeBrut.padStart(5, '0')
    const premiere = codesVus.get(code)
    if (premiere !== undefined) {
      erreur('Code', `Code ${code} déjà présent à la ligne ${premiere} — ligne ignorée.`)
      return
    }
    codesVus.set(code, ligne)
    lignes.push({ code, agence, responsable })
  })

  return { lignes, erreurs, totalLignes }
}

// ---------------------------------------------------------------------------
// Calculs — port des formules du classeur
// ---------------------------------------------------------------------------

/** ARRONDI d'Excel : demi-unité s'éloignant de zéro, `chiffres` négatif = dizaines, centaines… */
export function arrondiExcel(valeur: number, chiffres: number): number {
  const facteur = 10 ** -chiffres
  const arrondi = Math.round(Math.abs(valeur) / facteur) * facteur
  return valeur < 0 ? -arrondi : arrondi
}

export type Respect = 'OK' | 'Dépassement'
export type PlanAction = 'RETRAIT' | 'VERSEMENT' | ''

export interface LigneXaf {
  /** Identifiant de la ligne d'encaisse d'origine (sélection et suppression) ; absent pour une ligne calculée à la volée. */
  id?: string
  code: string
  agence: string
  /** Solde de la veille (dernier import antérieur) ; null si l'agence n'y figurait pas. */
  precedent: number | null
  encaisse: number
  /** D − C (colonne Variation). */
  variation: number | null
  /** (D − C) / C ; null quand C est nul ou absent (le classeur affichait #DIV/0!). */
  variationPct: number | null
  limite: number | null
  respect: Respect | null
  /** D − H : positif = excédent au-dessus de la limite. */
  depassement: number | null
  action: PlanAction
  /** −I arrondi ; positif = RETRAIT à prévoir, négatif = VERSEMENT. */
  montant: number | null
  commentaire: string
}

/**
 * Formules des colonnes E à K du classeur, ligne par ligne :
 *   E  = D − C                       F  = E / C (IFERROR)
 *   G  = SI(D > H ; "Dépassement" ; "OK")
 *   I  = D − H
 *   K  = SI(I > −H ; ARRONDI(−I ; −2) ; SI(I < H ; ARRONDI(−I ; −1) ; 0))
 *   J  = SI(K > 0 ; "RETRAIT" ; SI(K < 0 ; "VERSEMENT" ; ""))
 *
 * Sans limite connue, G à K restent vides (le classeur traitait une limite vide
 * comme 0 et déclarait alors toute agence en dépassement). Dans K, « I > −H »
 * équivaut à « D > 0 » : la branche ARRONDI(−I ; −1) ne joue que pour un solde
 * nul ou négatif — comportement du classeur conservé tel quel.
 */
export function calculerLigneXaf(
  ref: { code: string; agence: string; id?: string },
  encaisse: number,
  precedent: number | null,
  limite: number | null,
  commentaire = '',
): LigneXaf {
  const variation = precedent === null ? null : encaisse - precedent
  const variationPct = variation === null || precedent === 0 || precedent === null ? null : variation / precedent

  if (limite === null) {
    return { ...ref, precedent, encaisse, variation, variationPct, limite, respect: null, depassement: null, action: '', montant: null, commentaire }
  }

  const depassement = encaisse - limite
  const montant = depassement > -limite ? arrondiExcel(-depassement, -2) : depassement < limite ? arrondiExcel(-depassement, -1) : 0
  const action: PlanAction = montant > 0 ? 'RETRAIT' : montant < 0 ? 'VERSEMENT' : ''
  return {
    ...ref,
    precedent,
    encaisse,
    variation,
    variationPct,
    limite,
    respect: encaisse > limite ? 'Dépassement' : 'OK',
    depassement,
    action,
    montant,
    commentaire,
  }
}

export interface TotauxXaf {
  precedent: number
  encaisse: number
  limites: number
  /** SOMME.SI(J = "VERSEMENT" ; I) — excédent à verser. */
  excedentAVerser: number
  /** SOMME.SI(J = "VERSEMENT" ; K) — montant total des versements (négatif). */
  totalVersement: number
  /** SOMME.SI(J = "RETRAIT" ; K) — « Prévision retrait ». */
  previsionRetrait: number
  nbDepassements: number
}

export function totaliserXaf(lignes: readonly LigneXaf[]): TotauxXaf {
  const somme = (valeur: (l: LigneXaf) => number | null, filtre: (l: LigneXaf) => boolean = () => true) =>
    lignes.filter(filtre).reduce((total, l) => total + (valeur(l) ?? 0), 0)
  return {
    precedent: somme((l) => l.precedent),
    encaisse: somme((l) => l.encaisse),
    limites: somme((l) => l.limite),
    excedentAVerser: somme((l) => l.depassement, (l) => l.action === 'VERSEMENT'),
    totalVersement: somme((l) => l.montant, (l) => l.action === 'VERSEMENT'),
    previsionRetrait: somme((l) => l.montant, (l) => l.action === 'RETRAIT'),
    nbDepassements: lignes.filter((l) => l.respect === 'Dépassement').length,
  }
}

/** Dates (AAAA-MM-JJ) pour lesquelles il existe au moins une ligne dans `devise`, de la plus récente à la plus ancienne. */
export function datesDisponibles(lignes: readonly EncaisseLigne[], devise: Devise | 'TOUTES' = DEVISE_XAF): string[] {
  const dates = new Set<string>()
  for (const l of lignes) if (devise === 'TOUTES' || l.devise === devise) dates.add(l.dateEncaisse)
  return [...dates].sort().reverse()
}

/** Import le plus proche strictement antérieur à `date` — pas « la veille » calendaire : week-ends et jours fériés n'ont pas d'import. */
export function datePrecedente(dates: readonly string[], date: string): string | null {
  let meilleure: string | null = null
  for (const d of dates) if (d < date && (meilleure === null || d > meilleure)) meilleure = d
  return meilleure
}

/**
 * Construit le tableau XAF d'une journée. Les lignes viennent de l'import du
 * jour — c'est le fichier qui fait foi, toute agence qui s'y trouve apparaît —
 * triées par nom d'agence, comme le classeur.
 */
export function construireTableauXaf(
  lignes: readonly EncaisseLigne[],
  limites: ReadonlyMap<string, number>,
  date: string,
): { date: string; precedente: string | null; lignes: LigneXaf[]; totaux: TotauxXaf } {
  const xaf = lignes.filter((l) => l.devise === DEVISE_XAF)
  const precedente = datePrecedente(datesDisponibles(xaf), date)
  const precedent = new Map(xaf.filter((l) => l.dateEncaisse === precedente).map((l) => [l.code, l.montant]))

  const calculees = xaf
    .filter((l) => l.dateEncaisse === date)
    .sort((a, b) => a.agence.localeCompare(b.agence, 'fr') || a.code.localeCompare(b.code))
    .map((l) =>
      calculerLigneXaf(
        { code: l.code, agence: l.agence, id: l.id },
        l.montant,
        precedent.get(l.code) ?? null,
        limites.get(l.code) ?? null,
        l.commentaire ?? '',
      ),
    )

  return { date, precedente, lignes: calculees, totaux: totaliserXaf(calculees) }
}

/**
 * Agences connues : le référentiel initial, mis à jour par les libellés des
 * imports (le fichier fait foi pour le nom, le plus récent l'emporte).
 * Sert au modèle .txt et au contrôle « agence inconnue » de l'import.
 */
export function fusionnerAgencesConnues(
  initiales: readonly Pick<AgenceReferentiel, 'code' | 'agence'>[],
  lignes: readonly EncaisseLigne[],
): { code: string; agence: string }[] {
  const parCode = new Map(initiales.map((a) => [a.code, a.agence]))
  const xaf = lignes.filter((l) => l.devise === DEVISE_XAF).sort((a, b) => a.dateEncaisse.localeCompare(b.dateEncaisse))
  for (const l of xaf) parCode.set(l.code, l.agence)
  return [...parCode].map(([code, agence]) => ({ code, agence })).sort((a, b) => a.code.localeCompare(b.code))
}

export interface ControleImport {
  lignesLues: number
  lignesValides: number
  lignesRejetees: number
  total: number
  /** Codes du fichier absents des agences connues. */
  codesInconnus: { code: string; agence: string }[]
  /** Agences de l'import de comparaison absentes du fichier (agence oubliée ?). */
  codesManquants: { code: string; agence: string }[]
  /** Date de l'import auquel le fichier est comparé (dernier import antérieur, sinon le plus récent). */
  compareA: string | null
}

/** Bloc « Contrôle import » : ce que l'utilisateur doit vérifier avant de confirmer. */
export function controlerImport(
  lecture: ResultatLecture,
  connues: readonly { code: string }[],
  lignes: readonly EncaisseLigne[],
  date: string,
): ControleImport {
  const xaf = lignes.filter((l) => l.devise === DEVISE_XAF)
  const dates = datesDisponibles(xaf)
  const compareA = (date ? datePrecedente(dates, date) : null) ?? dates.find((d) => d !== date) ?? null
  const codesFichier = new Set(lecture.lignes.map((l) => l.code))
  const codesConnus = new Set(connues.map((a) => a.code))
  return {
    lignesLues: lecture.totalLignes,
    lignesValides: lecture.lignes.length,
    lignesRejetees: lecture.totalLignes - lecture.lignes.length,
    total: lecture.lignes.reduce((t, l) => t + l.montant, 0),
    codesInconnus: lecture.lignes.filter((l) => !codesConnus.has(l.code)).map((l) => ({ code: l.code, agence: l.agence })),
    codesManquants: xaf
      .filter((l) => l.dateEncaisse === compareA && !codesFichier.has(l.code))
      .map((l) => ({ code: l.code, agence: l.agence })),
    compareA,
  }
}

export type StatutFichier = 'ok' | 'aucune-ligne' | 'sans-date' | 'date-en-double'

export const LIBELLE_STATUT_FICHIER: Record<Exclude<StatutFichier, 'ok'>, string> = {
  'aucune-ligne': 'Aucune ligne valide — fichier ignoré.',
  'sans-date': "Date d'encaisse manquante — fichier ignoré.",
  'date-en-double': 'Un autre fichier du lot porte la même date — les deux sont ignorés, corrigez une des dates.',
}

/**
 * Quels fichiers d'un import groupé peuvent être chargés. Deux fichiers pour la
 * même date sont tous deux écartés plutôt que de laisser le dernier écraser
 * l'autre en silence : rien ne dit lequel est le bon.
 */
export function statutsDuLot(fichiers: readonly { date: string; lignesValides: number }[]): StatutFichier[] {
  const parDate = new Map<string, number>()
  for (const f of fichiers) if (f.date && f.lignesValides > 0) parDate.set(f.date, (parDate.get(f.date) ?? 0) + 1)
  return fichiers.map((f) =>
    f.lignesValides === 0 ? 'aucune-ligne' : !f.date ? 'sans-date' : (parDate.get(f.date) ?? 0) > 1 ? 'date-en-double' : 'ok',
  )
}

/**
 * Ajoute au répertoire les agences du fichier importé. Une agence déjà connue garde
 * son responsable ; seul son libellé suit le fichier, qui fait foi pour le nom.
 * Une agence absente du fichier reste dans le répertoire (elle peut réapparaître).
 */
export function fusionnerAgencesImportees(
  existantes: readonly AgenceSuivi[],
  lignes: readonly { code: string; agence: string; responsable?: string; email?: string }[],
): { agences: AgenceSuivi[]; nouvelles: number } {
  const parCode = new Map(existantes.map((a) => [a.code, a]))
  let nouvelles = 0
  for (const l of lignes) {
    const connue = parCode.get(l.code)
    const responsable = (l.responsable ?? '').trim()
    const email = (l.email ?? '').trim()
    if (connue) {
      parCode.set(l.code, {
        ...connue,
        agence: l.agence,
        responsable: responsable || connue.responsable,
        email: email || connue.email,
      })
    } else {
      parCode.set(l.code, {
        code: l.code,
        agence: l.agence,
        responsable,
        email,
      })
      nouvelles += 1
    }
  }
  return { agences: [...parCode.values()].sort((a, b) => a.code.localeCompare(b.code)), nouvelles }
}

/**
 * Réimporter une journée remplace ses lignes XAF ; les commentaires saisis dessus
 * sont reportés sur la ligne de même code, sinon ils disparaîtraient à chaque
 * correction du fichier.
 */
export function reporterCommentaires(
  remplacees: readonly EncaisseLigne[],
  nouvelles: readonly EncaisseLigne[],
): EncaisseLigne[] {
  const commentaires = new Map(remplacees.filter((l) => l.commentaire).map((l) => [l.code, l.commentaire as string]))
  return nouvelles.map((l) => (commentaires.has(l.code) ? { ...l, commentaire: commentaires.get(l.code) } : l))
}
