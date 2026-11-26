/**
 * Derived (read-only-by-default) values fed into the Projection matrix from
 * other modules — Emprunt BEAC AIM and PIB/EIB interbank operations — so the
 * matrix isn't 100% manually typed for movements the app already knows
 * about elsewhere. A cell here only shows up if nobody has manually entered
 * a value for that exact (row, date) yet — see useCashFlowData's `values`
 * memo, which checks the manual store first and only falls back to this.
 */

import type { AimLoan } from './beacAim'
import { effectiveAimSchedule } from './beacAim'
import type { OperationInterbancaire } from './interbancaire'
import { computeOperationDerived } from './interbancaireCalc'
import type { Titre } from './titres'
import type { OtherInstitutionLoan } from './otherInstitutionLoan'
import { effectiveOtherInstitutionSchedule } from './otherInstitutionLoan'
import type { ObligationRow } from './obligations'

export interface DerivedCell {
  rowId: string
  date: string
  montant: number
}

/**
 * Tenor threshold between "jour le jour" and "hebdomadaire" BEAC refinancing,
 * confirmed by the trésorerie: strictly under 7 days is overnight, 7 days and
 * up is weekly. Named _EXCLUSIF and compared with `<` (not `<=`) so the
 * boundary is legible from the constant itself without having to reason
 * about an off-by-one. Corroborated against DONNEES PROJECTION 1.xlsx: every
 * operation actually booked as "hebdomadaire" there runs exactly 7 days, and
 * both operations booked as "jour le jour" run 3 and 6 days — a former
 * threshold of <=3 misrouted the 6-day operation into "hebdomadaire".
 */
const JOUR_LE_JOUR_MAX_DAYS_EXCLUSIF = 7

/**
 * The BEAC's own BIC: BEACCMCXXXX (BIC11 — BEACCMCX is the 8-char
 * institution/country/location root, XXX the primary-office branch code).
 * Matched by root prefix below so either the BIC8 or BIC11 form a user
 * types as contrepartieBic is recognized as "this counterparty is the BEAC".
 */
const BEAC_BIC_ROOT = 'BEACCMCX'

/** Whole days between two ISO dates (b - a), for classifying an EIB's tenor. */
function daysBetween(isoA: string, isoB: string): number {
  const [ya, ma, da] = isoA.split('-').map(Number)
  const [yb, mb, db] = isoB.split('-').map(Number)
  return Math.round((Date.UTC(yb, mb - 1, db) - Date.UTC(ya, ma - 1, da)) / 86_400_000)
}

/**
 * RowIds this module fills deterministically from an échéancier (titres,
 * loans, interbank operations already booked) — never a genuine forecast,
 * because the underlying cash flow is already known, not estimated. A
 * statistical model must never be run against these; see
 * projectionDerived.test.ts, which checks these stay out of the
 * forecast-eligible row set (EXPLOITATION_ROW_IDS, built in
 * AnnualExploitationForecastPanel.tsx and useCashFlowData.ts) — the only set
 * of rows the app's forecasting entry points (AnnualExploitationForecastPanel,
 * the retired ProjectionTestPage) ever hand to a model. Note this is NOT the
 * same thing as ROW_CATEGORY_BY_ID's 'exploitation' set: 'tombees-echeances-titres'
 * lives under the 'exploitation' category (matching the source sheet) while
 * staying out of EXPLOITATION_ROW_IDS, because that filter explicitly
 * subtracts DETERMINISTIC_ROWS on top of the category check.
 */
export const DETERMINISTIC_ROWS: ReadonlySet<string> = new Set([
  'tombees-echeances-titres-propre',
  'souscription-titres-propre',
  // Compte clients: only the tombée side is deterministic (see
  // computeTitresClientsDerivedCells below) — souscription-titres stays a
  // manual entry (client-order system not integrated into this app), and is
  // deliberately NOT in this set. It's excluded from forecasting all the
  // same, but via EVENT_DRIVEN_ROWS below, not here: it's a one-off manual
  // entry, not a known échéancier — the distinction this set exists to draw.
  // 'tombees-echeances-titres' itself now
  // lives under the 'exploitation' category in mockData.ts (matching the
  // source sheet), so being in EXPLOITATION_ROW_IDS's forecast-eligible set
  // relies entirely on the DETERMINISTIC_ROWS subtraction in that filter,
  // not on category alone.
  'tombees-echeances-titres',
  // Flux de financement — chaque ligne vient d'un échéancier d'une opération
  // réellement saisie (EIB, emprunt BEAC AIM, emprunt autres institutions).
  // L'extrapoler statistiquement produirait un double emploi avec
  // l'opération elle-même : le tirage/remboursement est déjà connu, pas
  // estimé — voir computeInterbancaireDerivedCells, computeAimDerivedCells,
  // computeOtherInstitutionDerivedCells ci-dessous.
  'refinancements-hebdo-beac',
  'aim-mobilise',
  'refinancement-autre-institutions',
  'refinancements-jour-le-jour',
  'refinancements-terme-interbancaires',
  'remboursements-refinancements-hebdo',
  'remboursement-aim',
  'remboursement-refinancement-autre-institutions',
  'remboursements-refinancements-jour-le-jour',
  'remboursements-emprunts-terme-interbancaires',
])

/**
 * RowIds that are genuinely manual, one-off exceptional entries — confirmed
 * by the trésorerie as never statistically forecastable, unlike the rest of
 * "Flux d'Exploitation" (Autres, Retrait agence, Retours de fonds BEAC, etc.,
 * which DO get a real projection like any recurring flow). Not filled from a
 * known échéancier like DETERMINISTIC_ROWS above; running a statistical model
 * against them would fit noise, not a trend. This exclusion was first
 * established in the retired ProjectionTestPage's NEUTRALIZED_ROW_IDS but
 * never carried over to the production forecast — buildExploitationForecast
 * (annualExploitationForecast.ts), which both AnnualExploitationForecastPanel
 * and useCashFlowData's live "Vue détaillée" overlay call — so these rows
 * were silently being modeled like any recurring flow.
 */
export const EVENT_DRIVEN_ROWS: ReadonlySet<string> = new Set([
  'previsions-entree-exceptionnelle',
  'prevision-sortie-exceptionnelle',
  // Souscription sur titres publics compte clients : dépend d'un système
  // d'ordres clients non intégré à cette application (voir
  // computeTitresClientsDerivedCells ci-dessous, dont seule la tombée est
  // dérivée) — une saisie ponctuelle par nature, pas un flux récurrent à
  // extrapoler.
  'souscription-titres',
])

/**
 * The app's data model stores rates and prices in POINTS DE POURCENTAGE (7
 * means 7 %, 98 means 98 %) — see titresCalc.ts's header comment and
 * titresTemplateIO.ts's `* 100` at the parsing boundary (`taux:
 * tauxFraction * 100`), which is the ONLY place raw file values (themselves
 * decimal — 0.065 for 6.5 %) are converted to this convention. This
 * function does that conversion's inverse, once, at the boundary of the
 * titres échéancier formulas below — never inside a formula itself — and
 * asserts the result is a plausible interest rate before handing it to any
 * formula.
 *
 * Lower bound is 0.5 % (0.005), not 0 %: observed OTA/BTA rates run 2.85 %
 * to 7 %, so 0.5 % is a safe floor with real margin, and — unlike a bound of
 * literally 0 — it actually catches a units mixup that SHRINKS the value
 * (e.g. a raw decimal 0.065 landing in the points-de-pourcentage field
 * unconverted: 0.065 / 100 = 0.00065, which a `> 0` floor would have let
 * through silently as a "valid" near-zero rate). A bound of exactly 0 only
 * ever catches a mixup that grows the value out of range (forgetting to
 * divide at all, landing e.g. 65 % of decimal-as-rate) — it cannot catch the
 * shrinking direction, which is just as real a mistake. See
 * projectionDerived.test.ts's "0.065 arrivant là où on attend 6.5" case.
 */
function toDecimalRate(pointsDePourcentage: number, titreId: string): number {
  const decimal = pointsDePourcentage / 100
  if (!(decimal > 0.005 && decimal < 0.5)) {
    throw new Error(
      `Titre ${titreId} : taux hors plage plausible après conversion en décimal (${pointsDePourcentage} points de pourcentage -> ${decimal}). Attendu strictement entre 0,005 et 0,5.`,
    )
  }
  return decimal
}

/** Same conversion/assertion as toDecimalRate, for prix d'acquisition (plausible range: 50 % to 150 % of par). */
function toDecimalPrix(pointsDePourcentage: number, titreId: string): number {
  const decimal = pointsDePourcentage / 100
  if (!(decimal > 0.5 && decimal < 1.5)) {
    throw new Error(
      `Titre ${titreId} : prix d'acquisition hors plage plausible après conversion en décimal (${pointsDePourcentage} points de pourcentage -> ${decimal}). Attendu strictement entre 0,5 et 1,5.`,
    )
  }
  return decimal
}

function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0
}

const ISO_DATE_PREFIX = /^\d{4}-\d{2}-\d{2}/

/**
 * Guards anniversaireOnOrBefore's assumption that both dates are ISO
 * (YYYY-MM-DD). Without this, a date like '15/09/2026' parses as year
 * "15/09/2026".slice(0,4) = "15/0" -> NaN, or a value like '15-09-2026'
 * silently reads year=15, month=09, day=2026 — either way producing a
 * bogus, non-obviously-wrong anniversary (e.g. "an 15") instead of a clear
 * failure at the point the bad date entered this function.
 */
function assertIsoDate(value: string, champ: string, titreId: string): void {
  if (!ISO_DATE_PREFIX.test(value)) {
    throw new Error(`Titre ${titreId} : ${champ} "${value}" n'est pas au format ISO (AAAA-MM-JJ).`)
  }
}

/**
 * Date d'anniversaire d'un coupon OTA : mêmes jour et mois que l'échéance,
 * dans l'année qui en fait la date la plus récente <= dateDeValeur — jamais
 * l'année courante prise sans condition, qui produirait un jours-courus
 * négatif dès que dateDeValeur tombe avant l'anniversaire de l'année en
 * cours (voir projectionDerived.test.ts, cas de bascule d'année). Un
 * échéance au 29 février retombe au 28 dans une année d'anniversaire non
 * bissextile — l'échéance elle-même garde sa propre année, seuls jour/mois
 * en sont repris.
 *
 * Comparaison par chaîne ISO (jamais par objet Date) : deux dates
 * "YYYY-MM-DD" se comparent chronologiquement dans le même ordre que
 * lexicographiquement, sans aucun des pièges de fuseau horaire d'un objet
 * Date construit depuis une chaîne.
 */
function anniversaireOnOrBefore(echeanceIso: string, dateDeValeurIso: string, titreId: string): string {
  assertIsoDate(echeanceIso, 'echeance', titreId)
  assertIsoDate(dateDeValeurIso, 'dateDeValeur', titreId)
  const [, moisStr, jourStr] = echeanceIso.split('-')
  const mois = Number(moisStr)
  const jour = Number(jourStr)
  const anneeValeur = Number(dateDeValeurIso.slice(0, 4))

  function candidat(annee: number): string {
    const jourAjuste = mois === 2 && jour === 29 && !isLeapYear(annee) ? 28 : jour
    return `${annee}-${String(mois).padStart(2, '0')}-${String(jourAjuste).padStart(2, '0')}`
  }

  const memeAnnee = candidat(anneeValeur)
  return memeAnnee <= dateDeValeurIso ? memeAnnee : candidat(anneeValeur - 1)
}

/**
 * Emprunt BEAC AIM -> 'aim-mobilise' (drawdown, on disbursement day) and,
 * per quarterly repayment (trimestrialité), 'remboursement-aim'. The BEAC
 * overnight/weekly refinancing rows are fed separately, by actual
 * BEAC-countersigned EIB operations — see computeInterbancaireDerivedCells.
 */
export function computeAimDerivedCells(loan: AimLoan | null): DerivedCell[] {
  if (!loan) return []
  const cells: DerivedCell[] = [{ rowId: 'aim-mobilise', date: loan.dateDepart, montant: loan.montant }]

  for (const ligne of effectiveAimSchedule(loan)) {
    if (ligne.numeroEcheance === null || ligne.trimestrialite === null) continue
    cells.push({ rowId: 'remboursement-aim', date: ligne.date, montant: ligne.trimestrialite })
  }
  return cells
}

/**
 * Emprunt auprès d'une autre institution -> 'refinancement-autre-institutions'
 * (drawdown) et, par échéance trimestrielle, 'remboursement-refinancement-
 * autre-institutions'. Structure identique à computeAimDerivedCells (même
 * traitement des mois intercalaires, même formule d'échéancier —
 * OtherInstitutionLoan est modelé sur AimLoan, voir otherInstitutionLoan.ts).
 *
 * HYPOTHÈSE NON TRANCHÉE : le tirage est placé sur `loan.dateDepart`, par
 * symétrie avec 'aim-mobilise' — le module OtherInstitutionLoan n'a aucun
 * champ de décaissement distinct de dateDepart, donc il n'y a pas d'autre
 * date disponible. Signalé, pas résolu de façon autonome.
 */
export function computeOtherInstitutionDerivedCells(loan: OtherInstitutionLoan | null): DerivedCell[] {
  if (!loan) return []
  const cells: DerivedCell[] = [
    { rowId: 'refinancement-autre-institutions', date: loan.dateDepart, montant: loan.montant },
  ]

  for (const ligne of effectiveOtherInstitutionSchedule(loan)) {
    if (ligne.numeroEcheance === null || ligne.trimestrialite === null) continue
    cells.push({
      rowId: 'remboursement-refinancement-autre-institutions',
      date: ligne.date,
      montant: ligne.trimestrialite,
    })
  }
  return cells
}

/**
 * Opérations interbancaires -> lignes du plan de trésorerie (voir la table
 * de correspondance "PLAN DE TRESORERIE PREVISIONNEL — ORIGINE DES DONNEES",
 * section 1) :
 *  - PIB (on prête) : décaissement en 'prets-interbancaires' à la value
 *    date, remboursement (capital + intérêts) en
 *    'remboursement-prets-interbancaires' à l'échéance. Toujours ces lignes,
 *    quelle que soit la contrepartie — la table de décision ne prévoit
 *    aucune ligne pour un PIB dont la contrepartie serait la BEAC
 *    ("cas non prévu par la structure").
 *  - EIB (on emprunte), contrepartie = BEAC (BIC BEACCMCXXXX) : refinancement
 *    banque centrale, vers les lignes dédiées "jour le jour" (tenor < 7
 *    jours) ou "hebdomadaire" (tenor >= 7 jours — seuil confirmé par la
 *    trésorerie, voir JOUR_LE_JOUR_MAX_DAYS_EXCLUSIF).
 *  - EIB, contrepartie autre que la BEAC : "Refinancements obtenus sur
 *    emprunts à terme interbancaires" (refinancements-terme-interbancaires /
 *    remboursements-emprunts-terme-interbancaires) — PAS
 *    "refinancement-autre-institutions", qui est une ligne distincte,
 *    alimentée non pas par une opération MT320 mais par l'échéancier de
 *    l'emprunt "autres institutions" (bailleurs, correspondants hors marché
 *    interbancaire) — voir computeOtherInstitutionDerivedCells ci-dessous,
 *    jamais dérivée d'une opération interbancaire ici.
 */
export function computeInterbancaireDerivedCells(operations: readonly OperationInterbancaire[]): DerivedCell[] {
  const cells: DerivedCell[] = []
  for (const op of operations) {
    const { interetTva } = computeOperationDerived(op)
    if (op.sens === 'pib') {
      cells.push({ rowId: 'prets-interbancaires', date: op.valueDate, montant: op.montant })
      cells.push({ rowId: 'remboursement-prets-interbancaires', date: op.terminationDate, montant: op.montant + interetTva })
      continue
    }

    const isBeacRefinancing = op.contrepartieBic.trim().toUpperCase().startsWith(BEAC_BIC_ROOT)
    if (isBeacRefinancing) {
      const tenor = daysBetween(op.valueDate, op.terminationDate)
      const entreeRow = tenor < JOUR_LE_JOUR_MAX_DAYS_EXCLUSIF ? 'refinancements-jour-le-jour' : 'refinancements-hebdo-beac'
      const sortieRow =
        tenor < JOUR_LE_JOUR_MAX_DAYS_EXCLUSIF
          ? 'remboursements-refinancements-jour-le-jour'
          : 'remboursements-refinancements-hebdo'
      cells.push({ rowId: entreeRow, date: op.valueDate, montant: op.montant })
      cells.push({ rowId: sortieRow, date: op.terminationDate, montant: op.montant + interetTva })
    } else {
      cells.push({ rowId: 'refinancements-terme-interbancaires', date: op.valueDate, montant: op.montant })
      cells.push({
        rowId: 'remboursements-emprunts-terme-interbancaires',
        date: op.terminationDate,
        montant: op.montant + interetTva,
      })
    }
  }
  return cells
}

/**
 * Titres du compte propre (Portefeuille titres compte propre) -> lignes du
 * plan de trésorerie. Le compte clients (Portefeuille titres compte client,
 * lib/titresClients.ts) a son propre portefeuille depuis peu, mais seule sa
 * tombée (L.10) est dérivée ici (computeTitresClientsDerivedCells,
 * ci-dessous) — sa souscription (L.22, 'souscription-titres') vient
 * toujours d'un système d'ordres clients distinct, non intégré à cette
 * application, et reste une saisie manuelle.
 *
 * Dates (inchangées) : souscription -> dateDeValeur, tombée -> echeance.
 *
 * Montants, par nature du titre (natureDuTitre doit être exactement 'OTA'
 * ou 'BTA' — toute autre valeur lève une exception, jamais de fallback) :
 *
 *  - Souscription OTA, base 365 : (montant x prix d'acquisition) + coupon
 *    couru, coupon couru = jours_courus x montant x taux / 365, où
 *    jours_courus = dateDeValeur - date_anniversaire (l'anniversaire le
 *    plus récent <= dateDeValeur, voir anniversaireOnOrBefore).
 *
 *  - Souscription BTA, base 360 : montant - (montant x taux x jours) / 360,
 *    jours = echeance - dateDeValeur. Un BTA n'a ni prix d'acquisition ni
 *    coupon couru — ses intérêts sont précomptés à la souscription, donc
 *    prixAcquisitionPct n'intervient pas dans cette formule.
 *
 *  - Tombée, identique pour OTA et BTA : montant + (montant x taux) — un
 *    coupon annuel plein, sans prorata sur les jours écoulés.
 *
 *    RÉSERVE (non résolue, calcul volontairement inchangé) : sur un BTA,
 *    cette formule majore le nominal d'un coupon plein alors que la décote
 *    a déjà été prise à la souscription (intérêts précomptés) — probable
 *    double comptage, non confirmé par la trésorerie. Exemple : BTA 1500 M
 *    à 3,25 % sur 91 jours -> souscription ~1487,68 M, tombée 1548,75 M,
 *    soit un gain de ~61,07 M sur la période (~16,24 % annualisés sur un
 *    titre à 3,25 %). Un avertissement est émis à l'exécution ; le calcul
 *    n'est pas modifié de sa propre initiative.
 *
 * Chaque titre pousse ses propres cellules (jamais pré-agrégées) — comme
 * pour l'AIM et les opérations interbancaires, c'est mergeDerivedCells qui
 * additionne plusieurs titres tombant sur la même (rowId, date). Toutes les
 * magnitudes poussées ici sont positives : le signe vient de la structure
 * d'agrégation du plan (lignes 29/32, nettées en ligne 35), pas de ce
 * module.
 */

/**
 * IDs des titres BTA pour lesquels l'avertissement de tombée (voir
 * bta_TOMBEE_WARNING ci-dessous) a déjà été émis dans cette session — cette
 * fonction est rappelée à chaque recalcul du memo `values` de
 * useCashFlowData (à chaque frappe, import, ou changement de titres), donc
 * sans ce garde-fou le même avertissement s'imprimerait des dizaines de
 * fois par seconde en usage normal. Une seule émission par titre et par
 * session ; jamais supprimé, seulement dédupliqué.
 */
const btaTombeeWarningsEmitted = new Set<string>()

export function computeTitresDerivedCells(titres: readonly Titre[]): DerivedCell[] {
  const cells: DerivedCell[] = []
  for (const titre of titres) {
    const taux = toDecimalRate(titre.taux, titre.id)

    let souscriptionMontant: number
    if (titre.natureDuTitre === 'OTA') {
      const prix = toDecimalPrix(titre.prixAcquisitionPct, titre.id)
      const anniversaire = anniversaireOnOrBefore(titre.echeance, titre.dateDeValeur, titre.id)
      const joursCourus = daysBetween(anniversaire, titre.dateDeValeur)
      if (joursCourus < 0) {
        throw new Error(
          `Titre ${titre.id} : jours courus négatifs (${joursCourus}) — anniversaire ${anniversaire} postérieur à la date de valeur ${titre.dateDeValeur}.`,
        )
      }
      const couponCouru = (joursCourus * titre.montant * taux) / 365
      souscriptionMontant = titre.montant * prix + couponCouru
    } else if (titre.natureDuTitre === 'BTA') {
      const jours = daysBetween(titre.dateDeValeur, titre.echeance)
      souscriptionMontant = titre.montant - (titre.montant * taux * jours) / 360
    } else {
      throw new Error(`Titre ${titre.id} : nature de titre non gérée "${titre.natureDuTitre}" (attendu 'OTA' ou 'BTA').`)
    }

    cells.push({ rowId: 'souscription-titres-propre', date: titre.dateDeValeur, montant: souscriptionMontant })

    // L'avertissement porte sur la formule de TOMBÉE (elle ajoute un coupon
    // plein à un titre déjà décoté à la souscription), donc il est émis ici,
    // pas dans la branche de souscription ci-dessus.
    if (titre.natureDuTitre === 'BTA' && !btaTombeeWarningsEmitted.has(titre.id)) {
      btaTombeeWarningsEmitted.add(titre.id)
      console.warn(
        `Titre ${titre.id} (BTA) : la formule de tombée (montant + montant x taux) ajoute un coupon plein alors que ce titre est déjà décoté à la souscription (intérêts précomptés) — double comptage probable, non confirmé. Calcul laissé inchangé.`,
      )
    }

    cells.push({
      rowId: 'tombees-echeances-titres-propre',
      date: titre.echeance,
      montant: titre.montant + titre.montant * taux,
    })
  }
  return cells
}

/**
 * Obligations (lib/obligations.ts) -> 'tombees-echeances-titres-propre',
 * same rowId as the BTA/OTA titres above: an obligation échéance row is
 * itself a titre public held compte propre (see obligations.ts's header
 * comment), and its Annuité — principal + intérêts due, entered directly on
 * the row — IS that échéance's tombée, in cash-flow terms. One cell per row,
 * fed at the row's own date; mergeDerivedCells sums it in alongside whatever
 * BTA/OTA titres already land on the same date. No souscription counterpart
 * here: unlike a BTA/OTA, an obligation's issuance isn't modeled as a dated
 * acquisition event in this app, so nothing is pushed to
 * 'souscription-titres-propre' for it.
 */
export function computeObligationsDerivedCells(obligations: readonly ObligationRow[]): DerivedCell[] {
  return obligations.map((row) => ({ rowId: 'tombees-echeances-titres-propre', date: row.date, montant: row.annuite }))
}

/**
 * Compte-clients counterpart of computeTitresDerivedCells above — same
 * tombée formula (montant + montant x taux, identical for OTA/BTA, same
 * BTA double-counting caveat), but only the tombée side: souscription for
 * compte clients has no équivalent échéancier in this app (see the header
 * comment on this file) and stays a manual matrix entry under
 * 'souscription-titres'. Feeds the 'tombees-echeances-titres' rowId, kept
 * in DETERMINISTIC_ROWS exactly like the compte-propre pair, so it's never
 * handed to the statistical forecast model either — even though this rowId
 * now lives under the 'exploitation' category in mockData.ts (matching the
 * source sheet), the DETERMINISTIC_ROWS subtraction in EXPLOITATION_ROW_IDS
 * (useCashFlowData.ts, AnnualExploitationForecastPanel.tsx) keeps it out of
 * the forecast-eligible set.
 */
const btaTombeeClientsWarningsEmitted = new Set<string>()

export function computeTitresClientsDerivedCells(titres: readonly Titre[]): DerivedCell[] {
  const cells: DerivedCell[] = []
  for (const titre of titres) {
    const taux = toDecimalRate(titre.taux, titre.id)
    if (titre.natureDuTitre !== 'OTA' && titre.natureDuTitre !== 'BTA') {
      throw new Error(`Titre ${titre.id} : nature de titre non gérée "${titre.natureDuTitre}" (attendu 'OTA' ou 'BTA').`)
    }

    if (titre.natureDuTitre === 'BTA' && !btaTombeeClientsWarningsEmitted.has(titre.id)) {
      btaTombeeClientsWarningsEmitted.add(titre.id)
      console.warn(
        `Titre ${titre.id} (BTA, compte clients) : la formule de tombée (montant + montant x taux) ajoute un coupon plein alors que ce titre est déjà décoté à la souscription (intérêts précomptés) — double comptage probable, non confirmé. Calcul laissé inchangé.`,
      )
    }

    cells.push({
      rowId: 'tombees-echeances-titres',
      date: titre.echeance,
      montant: titre.montant + titre.montant * taux,
    })
  }
  return cells
}

/** Merges derived cells into a `rowId -> date -> montant` map, summing when several land on the same (row, date). */
export function mergeDerivedCells(cellGroups: readonly DerivedCell[][]): Record<string, Record<string, number>> {
  const merged: Record<string, Record<string, number>> = {}
  for (const cells of cellGroups) {
    for (const cell of cells) {
      if (!cell.date) continue
      const forRow = (merged[cell.rowId] ??= {})
      forRow[cell.date] = (forRow[cell.date] ?? 0) + cell.montant
    }
  }
  return merged
}