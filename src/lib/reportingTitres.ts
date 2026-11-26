/**
 * Feuille « Reporting » du classeur — neuf blocs, tous reconstruits ici à
 * partir des données réelles de l'application (portefeuille titres,
 * obligations, opérations sur titres) plutôt que saisis.
 *
 *   1. ENCOURS PORTEFEUILLE TITRES (poids par émetteur)            B5:G15
 *   2. ENCOURS hebdomadaire S-1 / S + variation                    B18:M30
 *   3. ENCOURS mensuel M-1 / M + variation                         B33:M45
 *   4. REMBOURSEMENT TITRES MENSUEL (M+1)                          U2:AA11
 *   5. ACHAT/VENTE DE TITRES                                       U18:AA27
 *   6. PRODUITS PRÉVISIONNELS MENSUELS DE TITRES (M+1)             AD18:AG27
 *   7. PENSION LIVRÉE                                              AD2:AJ13, AM2:AS13
 *   9. SWAP DE TITRES                                              AV2:BI15
 *
 * Tous les montants rendus par ce module sont en FCFA. La feuille, elle,
 * mélange les échelles (blocs d'encours « en millions », blocs de
 * remboursement en unités) : la conversion est faite à l'affichage, une
 * seule fois, par le sélecteur d'unité de ReportingTitresPage — jamais ici,
 * pour qu'aucun bloc ne puisse partir dans une échelle différente d'un autre.
 */

import { dateDiff } from './formulas/excel'
import type { Titre } from './titres'
import type { ObligationRow } from './obligations'
import {
  SENS_META,
  operationEngageTitre,
  type FamilleOperationTitre,
  type OperationTitre,
} from './operationsTitres'
import { computeOperationTitreDerived } from './formulas/operationsTitres'

// --- Axes du reporting ----------------------------------------------------

/** Les sept émetteurs en ligne dans la feuille, dans son ordre exact. */
export const EMETTEURS_REPORTING = [
  'CAMEROUN',
  'CONGO',
  'GABON',
  'GUINEE EQUATORIALE',
  'TCHAD',
  'RCA',
  'BDEAC',
] as const
export type EmetteurReporting = (typeof EMETTEURS_REPORTING)[number]

/** Ligne « AUTRES INSTITUTIONS » : tout émetteur hors des sept ci-dessus. */
export const AUTRES_INSTITUTIONS = 'AUTRES INSTITUTIONS'

export type NatureReporting = 'BTA' | 'OTA' | 'OBLIGATIONS' | 'ACTIONS'
export const NATURES_REPORTING: NatureReporting[] = ['BTA', 'OTA', 'OBLIGATIONS', 'ACTIONS']

function sansAccents(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .trim()
}

/**
 * L'application saisit les émetteurs sous la forme CEMAC_COUNTRIES
 * (« Cameroun », « République centrafricaine »…) tandis que la feuille les
 * écrit en capitales et abrège la Centrafrique en « RCA ». La normalisation
 * se fait ici, en un seul endroit ; tout ce qui ne tombe dans aucun des sept
 * cas part en AUTRES INSTITUTIONS plutôt que d'être silencieusement perdu.
 */
export function normaliserEmetteur(emetteur: string): EmetteurReporting | typeof AUTRES_INSTITUTIONS {
  const n = sansAccents(emetteur)
  if (!n) return AUTRES_INSTITUTIONS
  if (n.includes('CAMEROUN')) return 'CAMEROUN'
  if (n.includes('CENTRAFRIC') || n === 'RCA') return 'RCA'
  if (n.includes('CONGO')) return 'CONGO'
  if (n.includes('GABON')) return 'GABON'
  if (n.includes('GUINEE')) return 'GUINEE EQUATORIALE'
  if (n.includes('TCHAD')) return 'TCHAD'
  if (n.includes('BDEAC')) return 'BDEAC'
  return AUTRES_INSTITUTIONS
}

/** BTA / OTA / ACTIONS sont reconnus explicitement ; tout le reste est classé en OBLIGATIONS, comme dans la feuille. */
export function normaliserNature(nature: string): NatureReporting {
  const n = sansAccents(nature)
  if (n === 'BTA') return 'BTA'
  if (n === 'OTA') return 'OTA'
  if (n.startsWith('ACTION')) return 'ACTIONS'
  return 'OBLIGATIONS'
}

export type LigneEmetteur = EmetteurReporting | typeof AUTRES_INSTITUTIONS
export const LIGNES_EMETTEUR: LigneEmetteur[] = [...EMETTEURS_REPORTING, AUTRES_INSTITUTIONS]

function matriceVide(): Record<LigneEmetteur, Record<NatureReporting, number>> {
  const out = {} as Record<LigneEmetteur, Record<NatureReporting, number>>
  for (const e of LIGNES_EMETTEUR) {
    out[e] = { BTA: 0, OTA: 0, OBLIGATIONS: 0, ACTIONS: 0 }
  }
  return out
}

// --- Encours --------------------------------------------------------------

/** Un titre est en portefeuille à la date d s'il est entré et pas encore échu. */
function titreDetenuA(titre: Titre, dateIso: string): boolean {
  if (!titre.dateDeValeur || !titre.echeance) return false
  return titre.dateDeValeur <= dateIso && titre.echeance > dateIso
}

/**
 * Encours d'une obligation à la date d : l'encours restant de la dernière
 * échéance déjà passée. Avant la première échéance, le titre n'a rien amorti
 * et vaut son montant d'émission.
 */
export function encoursObligationA(lignes: readonly ObligationRow[], dateIso: string): number {
  const passees = lignes.filter((l) => l.date <= dateIso).sort((a, b) => a.date.localeCompare(b.date))
  if (passees.length === 0) {
    const future = [...lignes].sort((a, b) => a.date.localeCompare(b.date))[0]
    return future ? future.montant : 0
  }
  const derniere = passees[passees.length - 1]
  // Entièrement amortie : plus rien en portefeuille.
  return derniere.encoursRestant
}

export interface MatriceEncours {
  parEmetteur: Record<LigneEmetteur, Record<NatureReporting, number>>
  totalParEmetteur: Record<LigneEmetteur, number>
  totalParNature: Record<NatureReporting, number>
  total: number
  /** Poids de chaque émetteur dans le sous-total « titres publics ». */
  poidsParEmetteur: Record<LigneEmetteur, number>
  /** Sous-total des sept émetteurs publics, hors AUTRES INSTITUTIONS. */
  sousTotalPublics: number
}

export function calculerEncours(
  titres: readonly Titre[],
  obligations: readonly ObligationRow[],
  dateIso: string,
  operations: readonly OperationTitre[] = [],
): MatriceEncours {
  const parEmetteur = matriceVide()

  /*
   * Collatéral reçu en pension : la Banque en a la garde, pas la propriété
   * économique. Le titre figure au portefeuille pour que le collatéral détenu
   * soit visible, mais il est retiré de l'encours — l'y laisser gonflerait les
   * placements et investissements d'actifs qui ne sont pas les siens.
   *
   * La réciproque n'est pas vraie : un titre MIS en pension reste au bilan et
   * donc dans l'encours, la pension ne le décomptabilisant pas.
   */
  const collateralRecu = new Set(
    operations
      .filter((op) => op.sens === 'PRISE EN PENSION' && operationEngageTitre(op, dateIso))
      .map((op) => op.codeValeur.trim().toUpperCase()),
  )

  for (const t of titres) {
    if (!titreDetenuA(t, dateIso)) continue
    if (collateralRecu.has(t.codeIsin.trim().toUpperCase())) continue
    parEmetteur[normaliserEmetteur(t.emetteur)][normaliserNature(t.natureDuTitre)] += t.montant
  }

  // Les obligations sont tenues par (émetteur, libellé) : chaque groupe a son
  // propre échéancier, donc son propre encours à la date d'arrêté.
  const groupes = new Map<string, ObligationRow[]>()
  for (const ligne of obligations) {
    const cle = `${ligne.emetteurPays}|${ligne.libelle}`
    const liste = groupes.get(cle) ?? []
    liste.push(ligne)
    groupes.set(cle, liste)
  }
  for (const [cle, lignes] of groupes) {
    const emetteur = normaliserEmetteur(cle.split('|')[0])
    parEmetteur[emetteur].OBLIGATIONS += encoursObligationA(lignes, dateIso)
  }

  const totalParEmetteur = {} as Record<LigneEmetteur, number>
  const totalParNature: Record<NatureReporting, number> = { BTA: 0, OTA: 0, OBLIGATIONS: 0, ACTIONS: 0 }
  let total = 0
  let sousTotalPublics = 0

  for (const e of LIGNES_EMETTEUR) {
    const somme = NATURES_REPORTING.reduce((acc, n) => acc + parEmetteur[e][n], 0)
    totalParEmetteur[e] = somme
    total += somme
    if (e !== AUTRES_INSTITUTIONS) sousTotalPublics += somme
    for (const n of NATURES_REPORTING) totalParNature[n] += parEmetteur[e][n]
  }

  const poidsParEmetteur = {} as Record<LigneEmetteur, number>
  for (const e of LIGNES_EMETTEUR) {
    poidsParEmetteur[e] = sousTotalPublics === 0 ? 0 : totalParEmetteur[e] / sousTotalPublics
  }

  return { parEmetteur, totalParEmetteur, totalParNature, total, poidsParEmetteur, sousTotalPublics }
}

export interface ComparaisonEncours {
  precedent: MatriceEncours
  courant: MatriceEncours
  /** Variation (courant − précédent) par émetteur et par nature. */
  variationParEmetteur: Record<LigneEmetteur, number>
  variationParNature: Record<NatureReporting, number>
  variationTotale: number
  datePrecedente: string
  dateCourante: string
}

function comparer(
  titres: readonly Titre[],
  obligations: readonly ObligationRow[],
  datePrecedente: string,
  dateCourante: string,
): ComparaisonEncours {
  const precedent = calculerEncours(titres, obligations, datePrecedente)
  const courant = calculerEncours(titres, obligations, dateCourante)

  const variationParEmetteur = {} as Record<LigneEmetteur, number>
  for (const e of LIGNES_EMETTEUR) {
    variationParEmetteur[e] = courant.totalParEmetteur[e] - precedent.totalParEmetteur[e]
  }
  const variationParNature: Record<NatureReporting, number> = { BTA: 0, OTA: 0, OBLIGATIONS: 0, ACTIONS: 0 }
  for (const n of NATURES_REPORTING) {
    variationParNature[n] = courant.totalParNature[n] - precedent.totalParNature[n]
  }

  return {
    precedent,
    courant,
    variationParEmetteur,
    variationParNature,
    variationTotale: courant.total - precedent.total,
    datePrecedente,
    dateCourante,
  }
}

function decalerJours(dateIso: string, jours: number): string {
  const d = new Date(`${dateIso}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + jours)
  return d.toISOString().slice(0, 10)
}

function decalerMois(dateIso: string, mois: number): string {
  const [y, m, j] = dateIso.split('-').map(Number)
  const d = new Date(Date.UTC(y, m - 1 + mois, 1))
  // Un 31 reporté sur un mois de 30 jours doit tomber sur le dernier jour du
  // mois, pas déborder sur le suivant.
  const dernierJour = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate()
  d.setUTCDate(Math.min(j, dernierJour))
  return d.toISOString().slice(0, 10)
}

export function comparerHebdomadaire(
  titres: readonly Titre[],
  obligations: readonly ObligationRow[],
  dateIso: string,
): ComparaisonEncours {
  return comparer(titres, obligations, decalerJours(dateIso, -7), dateIso)
}

export function comparerMensuel(
  titres: readonly Titre[],
  obligations: readonly ObligationRow[],
  dateIso: string,
): ComparaisonEncours {
  return comparer(titres, obligations, decalerMois(dateIso, -1), dateIso)
}

// --- Fenêtre M+1 ----------------------------------------------------------

export interface FenetreMois {
  debut: string
  fin: string
  libelle: string
}

/** Le mois calendaire suivant celui de la date d'arrêté — la fenêtre « M+1 » de la feuille. */
export function fenetreMoisSuivant(dateIso: string): FenetreMois {
  const [y, m] = dateIso.split('-').map(Number)
  const debut = new Date(Date.UTC(y, m, 1))
  const fin = new Date(Date.UTC(y, m + 1, 0))
  return {
    debut: debut.toISOString().slice(0, 10),
    fin: fin.toISOString().slice(0, 10),
    libelle: debut.toLocaleDateString('fr-FR', { month: 'long', year: 'numeric', timeZone: 'UTC' }),
  }
}

function dansFenetre(dateIso: string, fenetre: FenetreMois): boolean {
  return !!dateIso && dateIso >= fenetre.debut && dateIso <= fenetre.fin
}

/**
 * Coupon d'une période annuelle. Un BTA est précompté — l'intérêt est acquis
 * à la souscription, jamais versé à l'échéance : la feuille ne lui ouvre
 * d'ailleurs aucune colonne « INTERETS » (bloc U2:AA11, colonne Z sans
 * colonne d'intérêts en regard).
 */
function couponAnnuel(titre: Titre): number {
  if (normaliserNature(titre.natureDuTitre) === 'BTA') return 0
  const dureeTotale = dateDiff(titre.dateDeValeur, titre.echeance)
  const periode = Math.min(dureeTotale, 365)
  return (titre.montant * (titre.taux / 100) * periode) / 365
}

export interface LigneRemboursementPrevisionnel {
  emetteur: LigneEmetteur
  otaNominal: number
  otaInterets: number
  obligationNominal: number
  obligationInterets: number
  btaNominal: number
  total: number
}

/** Bloc 4 — les titres arrivant à échéance pendant le mois suivant. */
export function calculerRemboursementsMoisSuivant(
  titres: readonly Titre[],
  obligations: readonly ObligationRow[],
  dateIso: string,
): { lignes: LigneRemboursementPrevisionnel[]; fenetre: FenetreMois; total: LigneRemboursementPrevisionnel } {
  const fenetre = fenetreMoisSuivant(dateIso)
  const parEmetteur = new Map<LigneEmetteur, LigneRemboursementPrevisionnel>(
    LIGNES_EMETTEUR.map((e) => [
      e,
      { emetteur: e, otaNominal: 0, otaInterets: 0, obligationNominal: 0, obligationInterets: 0, btaNominal: 0, total: 0 },
    ]),
  )

  for (const t of titres) {
    if (!dansFenetre(t.echeance, fenetre)) continue
    const ligne = parEmetteur.get(normaliserEmetteur(t.emetteur))!
    const nature = normaliserNature(t.natureDuTitre)
    if (nature === 'BTA') {
      ligne.btaNominal += t.montant
    } else if (nature === 'OTA') {
      ligne.otaNominal += t.montant
      ligne.otaInterets += couponAnnuel(t)
    } else {
      ligne.obligationNominal += t.montant
      ligne.obligationInterets += couponAnnuel(t)
    }
  }

  // Les obligations remboursent par échéancier : chaque ligne dont la date
  // tombe dans la fenêtre apporte son principal amorti et ses intérêts.
  for (const o of obligations) {
    if (!dansFenetre(o.date, fenetre)) continue
    const ligne = parEmetteur.get(normaliserEmetteur(o.emetteurPays))!
    ligne.obligationNominal += o.principalAmorti
    ligne.obligationInterets += o.interets
  }

  const lignes = LIGNES_EMETTEUR.map((e) => {
    const l = parEmetteur.get(e)!
    l.total = l.otaNominal + l.otaInterets + l.obligationNominal + l.obligationInterets + l.btaNominal
    return l
  })

  const total = lignes.reduce<LigneRemboursementPrevisionnel>(
    (acc, l) => ({
      emetteur: acc.emetteur,
      otaNominal: acc.otaNominal + l.otaNominal,
      otaInterets: acc.otaInterets + l.otaInterets,
      obligationNominal: acc.obligationNominal + l.obligationNominal,
      obligationInterets: acc.obligationInterets + l.obligationInterets,
      btaNominal: acc.btaNominal + l.btaNominal,
      total: acc.total + l.total,
    }),
    { emetteur: AUTRES_INSTITUTIONS, otaNominal: 0, otaInterets: 0, obligationNominal: 0, obligationInterets: 0, btaNominal: 0, total: 0 },
  )

  return { lignes, fenetre, total }
}

export interface LigneProduitPrevisionnel {
  emetteur: LigneEmetteur
  ota: number
  obligation: number
  total: number
}

/**
 * Bloc 6 — produits d'intérêts courus sur le mois suivant : comptabilité
 * d'engagement, pas de caisse. Un titre détenu tout ou partie du mois
 * accumule 1/12 de son coupon annuel ce mois-là, qu'il verse effectivement un
 * coupon ce mois-ci ou non (ex. un OTA dont l'anniversaire tombe en novembre
 * a quand même couru un douzième de son coupon en octobre). Un titre remboursé
 * dans la même fenêtre est exclu : son coupon final est déjà porté en entier
 * par le bloc 4 (Remboursement), l'y compter aussi ici le compterait deux fois.
 */
export function calculerProduitsMoisSuivant(
  titres: readonly Titre[],
  obligations: readonly ObligationRow[],
  dateIso: string,
): { lignes: LigneProduitPrevisionnel[]; fenetre: FenetreMois; total: LigneProduitPrevisionnel } {
  const fenetre = fenetreMoisSuivant(dateIso)
  const parEmetteur = new Map<LigneEmetteur, LigneProduitPrevisionnel>(
    LIGNES_EMETTEUR.map((e) => [e, { emetteur: e, ota: 0, obligation: 0, total: 0 }]),
  )

  for (const t of titres) {
    if (dansFenetre(t.echeance, fenetre)) continue
    // Détenu tout ou partie du mois (chevauchement titre / fenêtre) — sinon
    // un titre pas encore émis ou déjà échu avant la fenêtre n'a rien couru.
    if (!t.dateDeValeur || t.dateDeValeur > fenetre.fin || t.echeance <= fenetre.debut) continue
    const ligne = parEmetteur.get(normaliserEmetteur(t.emetteur))!
    const coupon = couponAnnuel(t) / 12
    if (normaliserNature(t.natureDuTitre) === 'OTA') ligne.ota += coupon
    else ligne.obligation += coupon
  }

  // Même règle d'engagement que pour les titres, à l'identique : une échéance
  // d'obligation pas encore due (ni déjà comptée en entier par le bloc
  // Remboursement) court à raison de 1/12 de ses intérêts par mois.
  for (const o of obligations) {
    if (dansFenetre(o.date, fenetre)) continue
    if (o.date <= fenetre.debut) continue
    parEmetteur.get(normaliserEmetteur(o.emetteurPays))!.obligation += o.interets / 12
  }

  const lignes = LIGNES_EMETTEUR.map((e) => {
    const l = parEmetteur.get(e)!
    l.total = l.ota + l.obligation
    return l
  })

  const total = lignes.reduce<LigneProduitPrevisionnel>(
    (acc, l) => ({ emetteur: acc.emetteur, ota: acc.ota + l.ota, obligation: acc.obligation + l.obligation, total: acc.total + l.total }),
    { emetteur: AUTRES_INSTITUTIONS, ota: 0, obligation: 0, total: 0 },
  )

  return { lignes, fenetre, total }
}

// --- Blocs alimentés par les opérations sur titres ------------------------

function derivedDe(op: OperationTitre) {
  return computeOperationTitreDerived({
    montant: op.montant,
    taux: op.taux / 100,
    prixOperation: op.prixOperationPct / 100,
    dateValeur: op.dateValeur,
    derniereDateAnniversaire: op.derniereDateAnniversaire,
  })
}

/**
 * Produit dégagé par une cession : ce que la contrepartie règle, moins ce que
 * le titre a coûté au prix d'acquisition. Intérêts courus compris, puisqu'ils
 * sont dans le montant réglé.
 */
export function produitGenere(op: OperationTitre): number {
  return derivedDe(op).montantARegler - op.montant * (op.prixAcquisitionPct / 100)
}

export interface LigneAchatVente {
  emetteur: LigneEmetteur
  otaNominal: number
  otaProduit: number
  btaNominal: number
  btaProduit: number
  total: number
}

/** Bloc 5 — achats et ventes fermes, par émetteur. */
export function calculerAchatVente(
  operations: readonly OperationTitre[],
  periode?: { debut: string; fin: string },
): { lignes: LigneAchatVente[]; total: LigneAchatVente } {
  const parEmetteur = new Map<LigneEmetteur, LigneAchatVente>(
    LIGNES_EMETTEUR.map((e) => [e, { emetteur: e, otaNominal: 0, otaProduit: 0, btaNominal: 0, btaProduit: 0, total: 0 }]),
  )

  for (const op of operations) {
    if (SENS_META[op.sens].famille !== 'achat-vente') continue
    if (periode && (op.dateValeur < periode.debut || op.dateValeur > periode.fin)) continue
    const ligne = parEmetteur.get(normaliserEmetteur(op.emetteur))!
    const nature = normaliserNature(op.nature)
    // Un achat mobilise de la trésorerie, une vente en dégage : le signe du
    // nominal suit le sens, sans quoi un aller-retour sur la même ligne
    // ressortirait au double au lieu de se compenser.
    const signe = op.sens === 'ACHAT DEFINITIF' ? -1 : 1
    if (nature === 'BTA') {
      ligne.btaNominal += signe * op.montant
      ligne.btaProduit += signe * produitGenere(op)
    } else {
      ligne.otaNominal += signe * op.montant
      ligne.otaProduit += signe * produitGenere(op)
    }
  }

  const lignes = LIGNES_EMETTEUR.map((e) => {
    const l = parEmetteur.get(e)!
    l.total = l.otaNominal + l.otaProduit + l.btaNominal + l.btaProduit
    return l
  })

  const total = lignes.reduce<LigneAchatVente>(
    (acc, l) => ({
      emetteur: acc.emetteur,
      otaNominal: acc.otaNominal + l.otaNominal,
      otaProduit: acc.otaProduit + l.otaProduit,
      btaNominal: acc.btaNominal + l.btaNominal,
      btaProduit: acc.btaProduit + l.btaProduit,
      total: acc.total + l.total,
    }),
    { emetteur: AUTRES_INSTITUTIONS, otaNominal: 0, otaProduit: 0, btaNominal: 0, btaProduit: 0, total: 0 },
  )

  return { lignes, total }
}

export interface LigneCorrespondant {
  correspondant: string
  /** Durée de l'opération en jours (date de rétrocession − date de valeur). */
  dureeJours: number
  empruntNominal: number
  empruntInterets: number
  pretNominal: number
  pretInterets: number
  /** Nominal du titre remis en garantie / échangé. */
  montantEngage: number
}

/**
 * Blocs 7 et 8 — pension livrée et prêt/emprunt de titres, une ligne par
 * correspondant.
 *
 * Le sens détermine la colonne : ce qui nous apporte des liquidités ou des
 * titres (mise en pension, emprunt de titre) alimente EMPRUNT ; ce que nous
 * mettons à disposition (prise en pension, prêt de titre) alimente PRÊT.
 *
 * Les intérêts sont ceux de la jambe cash sur la durée de l'opération,
 * calculés au taux porté par l'opération : montant pied de coupon × taux ×
 * durée / 365. Une opération sans date de rétrocession n'a pas de durée
 * arrêtée — elle ne porte donc pas d'intérêts jusqu'à ce qu'elle en ait une.
 */
export function calculerParCorrespondant(
  operations: readonly OperationTitre[],
  famille: FamilleOperationTitre,
): { lignes: LigneCorrespondant[]; total: LigneCorrespondant } {
  const parCorrespondant = new Map<string, LigneCorrespondant>()

  for (const op of operations) {
    const meta = SENS_META[op.sens]
    if (meta.famille !== famille) continue

    // Le correspondant est la contrepartie face à nous : selon le sens, c'est
    // l'acheteur ou le vendeur de la ligne.
    const estEmprunt = op.sens === 'MISE EN PENSION'
    const correspondant = (estEmprunt ? op.contrepartieAcheteur : op.contrepartieVendeur) || op.contrepartieAcheteur || op.contrepartieVendeur || '—'

    const ligne =
      parCorrespondant.get(correspondant) ??
      { correspondant, dureeJours: 0, empruntNominal: 0, empruntInterets: 0, pretNominal: 0, pretInterets: 0, montantEngage: 0 }

    const derived = derivedDe(op)
    const dureeJours = op.dateRetrocession ? dateDiff(op.dateValeur, op.dateRetrocession) : 0
    const interets = (derived.montantPied * (op.taux / 100) * dureeJours) / 365

    if (estEmprunt) {
      ligne.empruntNominal += derived.montantPied
      ligne.empruntInterets += interets
    } else {
      ligne.pretNominal += derived.montantPied
      ligne.pretInterets += interets
    }
    ligne.montantEngage += op.montant
    // La durée affichée est celle de l'opération la plus longue du
    // correspondant : agréger des durées par addition n'aurait aucun sens.
    ligne.dureeJours = Math.max(ligne.dureeJours, dureeJours)

    parCorrespondant.set(correspondant, ligne)
  }

  const lignes = [...parCorrespondant.values()].sort((a, b) => a.correspondant.localeCompare(b.correspondant))
  const total = lignes.reduce<LigneCorrespondant>(
    (acc, l) => ({
      correspondant: 'TOTAL',
      dureeJours: Math.max(acc.dureeJours, l.dureeJours),
      empruntNominal: acc.empruntNominal + l.empruntNominal,
      empruntInterets: acc.empruntInterets + l.empruntInterets,
      pretNominal: acc.pretNominal + l.pretNominal,
      pretInterets: acc.pretInterets + l.pretInterets,
      montantEngage: acc.montantEngage + l.montantEngage,
    }),
    { correspondant: 'TOTAL', dureeJours: 0, empruntNominal: 0, empruntInterets: 0, pretNominal: 0, pretInterets: 0, montantEngage: 0 },
  )

  return { lignes, total }
}

export interface LigneSwap {
  correspondant: string
  /** Montants par émetteur puis par nature (OTA / BTA), comme les colonnes AW:BH. */
  parEmetteur: Record<EmetteurReporting, { OTA: number; BTA: number }>
  total: number
}

/** Bloc 9 — swap de titres : une ligne par correspondant, deux colonnes (OTA, BTA) par pays. */
export function calculerSwaps(operations: readonly OperationTitre[]): { lignes: LigneSwap[]; total: LigneSwap } {
  const vide = (): Record<EmetteurReporting, { OTA: number; BTA: number }> => {
    const out = {} as Record<EmetteurReporting, { OTA: number; BTA: number }>
    for (const e of EMETTEURS_REPORTING) out[e] = { OTA: 0, BTA: 0 }
    return out
  }

  const parCorrespondant = new Map<string, LigneSwap>()

  for (const op of operations) {
    if (SENS_META[op.sens].famille !== 'swap') continue
    const correspondant = op.contrepartieAcheteur || op.contrepartieVendeur || '—'
    const ligne = parCorrespondant.get(correspondant) ?? { correspondant, parEmetteur: vide(), total: 0 }
    const emetteur = normaliserEmetteur(op.emetteur)
    // La feuille n'ouvre de colonnes que pour les six États ; un swap sur un
    // émetteur hors périmètre compte au total sans colonne dédiée.
    if (emetteur !== AUTRES_INSTITUTIONS) {
      const nature = normaliserNature(op.nature)
      ligne.parEmetteur[emetteur][nature === 'BTA' ? 'BTA' : 'OTA'] += op.montant
    }
    ligne.total += op.montant
    parCorrespondant.set(correspondant, ligne)
  }

  const lignes = [...parCorrespondant.values()].sort((a, b) => a.correspondant.localeCompare(b.correspondant))
  const total: LigneSwap = { correspondant: 'TOTAL', parEmetteur: vide(), total: 0 }
  for (const l of lignes) {
    for (const e of EMETTEURS_REPORTING) {
      total.parEmetteur[e].OTA += l.parEmetteur[e].OTA
      total.parEmetteur[e].BTA += l.parEmetteur[e].BTA
    }
    total.total += l.total
  }

  return { lignes, total }
}

// --- Unités d'affichage ---------------------------------------------------

export type UniteReporting = 'FCFA' | 'milliers' | 'millions'

export const DIVISEUR_UNITE: Record<UniteReporting, number> = {
  FCFA: 1,
  milliers: 1_000,
  millions: 1_000_000,
}

export const LIBELLE_UNITE: Record<UniteReporting, string> = {
  FCFA: 'en FCFA',
  milliers: 'en milliers',
  millions: 'en millions',
}
