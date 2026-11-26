/**
 * Feuilles « MT320 PIB » et « MT320 EIB » du classeur source.
 *
 * Une feuille MT320 est un bordereau de confirmation SWIFT : le bloc de
 * gauche (colonne B) est le message brut, le bloc de droite (colonnes K/L)
 * la version lisible. Les 91 formules des deux feuilles se répartissent en
 * quatre familles :
 *
 *   1. Calcul des intérêts, de la TVA et du montant à régler (L13 à L19).
 *   2. Décomposition des dates SWIFT (N4 à R6).
 *   3. Composition des lignes de message (B11, B13, B19, B21, B31, B32).
 *   4. Conversions et calculs de portage (T14, T20, Q25 à Q28).
 */

import { dateDiff, excelRoundDown, excelRoundUp, left, right } from './excel'

/**
 * Taux de TVA appliqué aux intérêts interbancaires.
 *
 * Le facteur `*0` de L17/L54 neutralise la TVA dans les deux blocs
 * d'exemple, mais T17 (`=+IF(T9="XAF",0.1925,0)*T16`) est la règle
 * effectivement gouvernante du bordereau : la TVA s'applique automatiquement
 * à 19,25 % quand la devise de l'opération est le XAF, et à 0 sinon — ce
 * n'est pas un taux saisi à la main. Voir `tvaSelonDevise`.
 */
export const TAUX_TVA_INTERBANCAIRE = 0.1925

/** Parité fixe euro / franc CFA, cellule T14 : `=8000000*655.957`. */
export const PARITE_EUR_XAF = 655.957

export interface Mt320Input {
  /** L10 — date de négociation. */
  tradeDate: string
  /** L11 — date de valeur. */
  valueDate: string
  /** L12 — date d'échéance. */
  terminationDate: string
  /** L14 — montant nominal. */
  montant: number
  /**
   * L15 — taux. Deux conventions coexistent dans le classeur : le bloc
   * principal de MT320 PIB stocke 0,07 et divise par 360, le bloc d'exemple
   * (lignes 45 à 56) stocke 5,5 et divise par 36000. Les deux reviennent au
   * même ; `tauxEnPourcentage` indique laquelle est employée.
   */
  taux: number
  /** `true` si `taux` vaut 5,5 pour 5,5 % ; `false` s'il vaut 0,055. */
  tauxEnPourcentage?: boolean
  /** Applique la TVA au lieu de la neutraliser (cf. TAUX_TVA_INTERBANCAIRE). */
  appliquerTva?: boolean
}

export interface Mt320Computed {
  /** L13 — `=L12-L11` : durée en jours. */
  duree: number
  /** L16 — `=(L14*L15*L13)/360` : intérêts. */
  interets: number
  /** L17 — `=L16*19,25%*0` : TVA (neutralisée par défaut). */
  tva: number
  /** L18 — `=L16+L17`. */
  interetsEtTva: number
  /** L19 — `=L14+L18` : montant à régler à l'échéance. */
  montantARegler: number
}

/**
 * Intérêts, TVA et montant à régler.
 */
export function computeMt320(input: Mt320Input): Mt320Computed {
  const duree = dateDiff(input.valueDate, input.terminationDate)
  const diviseur = input.tauxEnPourcentage ? 36000 : 360
  const interets = (input.montant * input.taux * duree) / diviseur
  const tva = input.appliquerTva ? interets * TAUX_TVA_INTERBANCAIRE : 0
  const interetsEtTva = interets + tva

  return {
    duree,
    interets,
    tva,
    interetsEtTva,
    montantARegler: input.montant + interetsEtTva,
  }
}

/**
 * T17 — `=+IF(T9="XAF",0.1925,0)*T16` : la TVA sur intérêts interbancaires
 * ne se saisit pas, elle se déduit de la devise de l'opération. T9 est la
 * devise, T16 les intérêts (L16 côté formulaire).
 */
export function tvaSelonDevise(interets: number, devise: string): number {
  return devise.trim().toUpperCase() === 'XAF' ? interets * TAUX_TVA_INTERBANCAIRE : 0
}

/** I5 — `=TODAY()` : date d'émission du bordereau, au format ISO. */
export function dateEmission(): string {
  return new Date().toISOString().slice(0, 10)
}

// ---------------------------------------------------------------------------
// Décomposition des dates SWIFT (N4 à R6)
// ---------------------------------------------------------------------------

export interface DateSwiftDecomposee {
  /** N — `=RIGHT(B;8)` : la date telle qu'extraite de la ligne de message. */
  brut: string
  /** O — `=LEFT(N;6)` : année et mois. */
  anneeMois: string
  /** P — `=LEFT(O;4)` : année. */
  annee: string
  /** Q — `=RIGHT(O;2)` : mois. */
  mois: string
  /** R — `=RIGHT(N;2)` : jour. */
  jour: string
}

/**
 * Décompose une ligne de date SWIFT (`:30T:20260812`) en ses composantes.
 * Reproduit la cascade N4 -> O4 -> P4/Q4 -> R4 des deux feuilles.
 */
export function decomposeDateSwift(ligneMessage: string): DateSwiftDecomposee {
  const brut = right(ligneMessage, 8)
  const anneeMois = left(brut, 6)
  return {
    brut,
    anneeMois,
    annee: left(anneeMois, 4),
    mois: right(anneeMois, 2),
    jour: right(brut, 2),
  }
}

/** Date ISO -> forme SWIFT longue (`20260812`), utilisée par `:30T:` et `:30V:`. */
export function toSwiftDate(iso: string): string {
  return iso ? iso.replace(/-/g, '') : ''
}

// ---------------------------------------------------------------------------
// Composition des lignes de message (B19, B21, B31, B32)
// ---------------------------------------------------------------------------

/**
 * `=CONCATENATE(T;" ";L)` et ses variantes avec ROUNDDOWN / ROUNDUP.
 *
 * Les feuilles arrondissent différemment selon le champ : `:33B:` prend
 * l'entier par défaut (B31, ROUNDDOWN) tandis que `:33E:` prend l'entier
 * supérieur (B32, ROUNDUP) — l'écart d'une unité entre les deux est voulu,
 * il couvre l'arrondi de règlement.
 */
export function ligneMontant(
  prefixe: string,
  montant: number,
  arrondi: 'aucun' | 'inferieur' | 'superieur' = 'aucun',
): string {
  const valeur =
    arrondi === 'inferieur'
      ? excelRoundDown(montant, 0)
      : arrondi === 'superieur'
        ? excelRoundUp(montant, 0)
        : montant
  return `${prefixe} ${valeur}`
}

/** B11 — `=LEFT(Y;15)&LEFT(E;4)&RIGHT(E;2)` : composition du champ `:22C:`. */
export function champ22C(reference: string, bicDestinataire: string): string {
  return `${left(reference, 15)}${left(bicDestinataire, 4)}${right(bicDestinataire, 2)}`
}

/** B13 — `=":87A:"&E` : BIC du destinataire. */
export function champ87A(bicDestinataire: string): string {
  return `:87A:${bicDestinataire}`
}

/** B7 — `=":20:"&référence` : ligne brute de la référence de dossier ("File Reference"). */
export function champ20(reference: string): string {
  return `:20:${reference}`
}

/**
 * L8 — `=RIGHT(B7,19)` : la référence ré-extraite de sa ligne SWIFT brute.
 *
 * C'est ce qui fait que « changer la référence change tout le reste » dans
 * la feuille source : B7 est la ligne composée, L8 la relit. Toute case qui
 * affiche la référence ailleurs dans le bordereau doit passer par cette
 * relecture plutôt que par la valeur saisie directement, pour rester
 * cohérente si un jour le préfixe `:20:` change de longueur.
 */
export function referenceReextraite(reference: string): string {
  return right(champ20(reference), 19)
}

/**
 * N7/O7/P7 — `=LEN(B19)`, `=N7-8`, `=RIGHT(B19,O7)`, et le même trio en
 * N8/O8/P8 sur B22 : la feuille retire les 8 premiers caractères d'une
 * ligne composée (l'étiquette de tag + son séparateur) pour n'en garder que
 * la valeur numérique. Le formulaire garde déjà cette valeur à part (celle
 * qui a servi à composer la ligne), donc `extraitValeur` est un port fidèle
 * de la formule pour les cas où seule la ligne composée est disponible,
 * plutôt que le chemin utilisé pour l'affichage courant.
 */
export function extraitValeur(ligneComposee: string): string {
  const longueur = ligneComposee.length
  return right(ligneComposee, Math.max(0, longueur - 8))
}

/**
 * L9 — `=RIGHT(LEFT(B19,9),3)` : un extrait court (3 caractères) pris au
 * milieu d'une ligne composée — utilisé dans la feuille comme repère visuel
 * rapide à côté du bordereau plutôt que pour un calcul en aval.
 */
export function extraitCourt(ligneComposee: string): string {
  return right(left(ligneComposee, 9), 3)
}

// ---------------------------------------------------------------------------
// Conversions et portage
// ---------------------------------------------------------------------------

/** T14 (PIB) — `=8000000*655,957` : conversion euro -> franc CFA. */
export function eurVersXaf(montantEur: number): number {
  return montantEur * PARITE_EUR_XAF
}

/** T14 (EIB) — `=+L/655,957` : conversion franc CFA -> euro. */
export function xafVersEur(montantXaf: number): number {
  return montantXaf / PARITE_EUR_XAF
}

export interface PortageResult {
  /** Q25 — intérêts perçus au taux de placement. */
  interetsPlacement: number
  /** Q26 — intérêts payés au taux de refinancement. */
  interetsRefinancement: number
  /** Q27 — `=Q25-Q26` : marge de portage sur la période. */
  margePortage: number
  /** Q28 — `=Q27*2` : marge extrapolée sur deux périodes. */
  margePortageExtrapolee: number
}

/**
 * Bloc de portage de MT320 EIB (cellules Q25 à Q28).
 */
export function computePortage(
  montant: number,
  tauxPlacement: number,
  tauxRefinancement: number,
  jours: number,
): PortageResult {
  const interetsPlacement = (montant * tauxPlacement * jours) / 360
  const interetsRefinancement = (montant * tauxRefinancement * jours) / 360
  const margePortage = interetsPlacement - interetsRefinancement
  return {
    interetsPlacement,
    interetsRefinancement,
    margePortage,
    margePortageExtrapolee: margePortage * 2,
  }
}
