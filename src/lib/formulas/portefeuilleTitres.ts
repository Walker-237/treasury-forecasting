/**
 * Feuille « Portefeuille titres » du classeur source — 872 formules,
 * qui se ramènent à trois blocs :
 *
 *   1. Colonnes dérivées ligne à ligne (G, J, K, L, M, N), lignes 10 à 138.
 *   2. Lignes de total et de moyenne pondérée (161 à 167).
 *   3. Bloc de détermination des réserves obligatoires (lignes 170 à 182).
 *
 * Chaque fonction porte en commentaire la cellule d'origine, de façon à
 * pouvoir rouvrir la feuille et confronter les deux.
 */

import {
  dateDiff,
  excelDate,
  excelRound,
  sum,
  weightedAverage,
  year,
} from './excel'

/** Une ligne de titre, telle que saisie dans les colonnes A à I. */
export interface TitreInput {
  /** Colonne A — « OTA », « BTA »… */
  natureDuTitre: string
  /** Colonne D — montant nominal. */
  montant: number
  /** Colonne E — date de valeur. */
  dateDeValeur: string
  /** Colonne F — échéance. */
  echeance: string
  /** Colonne H — taux facial (0,07 pour 7 %). */
  taux: number
  /** Colonne I — prix d'acquisition en pourcentage (0,98 pour 98 %). */
  prixAcquisitionPct: number
}

export interface TitreDerived {
  /** G — `=YEAR(E)` */
  annee: number
  /** J — `=+$D$1-E` : jours courus à la date d'état. */
  joursCourus: number
  /** K — `=DATE(2026,12,31)-E` : jours courus au 31 décembre. */
  joursCourusFinAnnee: number
  /** L — `=F-$D$1` : durée résiduelle. */
  dureeResiduelle: number
  /** M — rendement, cf. `computeRendement`. */
  rendement: number
  /** N — `=F-E` : duration en jours (durée totale du titre). */
  duration: number
}

/**
 * Colonne M — rendement. La feuille contient DEUX variantes, ce qui n'est
 * pas un accident de saisie mais deux conventions successives :
 *
 *   - lignes 10 à 16 (7 cellules) :
 *     `=IF(AND(D<>0;A="OTA");(((100%-I)/(N/365))+H);H)`
 *     rendement actuariel approché — surcote/décote étalée sur la durée de
 *     vie annualisée, ajoutée au taux facial.
 *
 *   - lignes 17 à 138 (122 cellules) :
 *     `=IF(AND(D<>0;A="OTA");(((1-I+H)/I));H/(1-H))`
 *     rendement en rendement-prix : pour une OTA, (1 − prix + coupon)/prix ;
 *     pour un BTA, taux précompté converti en taux post-compté H/(1−H).
 *
 * La seconde est la version courante (elle couvre 122 lignes contre 7, et
 * les 7 premières lignes sont au-dessus de la zone de saisie active). C'est
 * elle qui est retenue par défaut ; la première reste disponible sous
 * `variante: 'lignes10a16'` pour pouvoir reproduire à l'identique le haut de
 * la feuille.
 */
export type VarianteRendement = 'courante' | 'lignes10a16'

export function computeRendement(
  titre: TitreInput,
  duration: number,
  variante: VarianteRendement = 'courante',
): number {
  const estOta = titre.montant !== 0 && titre.natureDuTitre.trim().toUpperCase() === 'OTA'

  if (variante === 'lignes10a16') {
    if (!estOta) return titre.taux
    if (duration === 0) return titre.taux
    return (1 - titre.prixAcquisitionPct) / (duration / 365) + titre.taux
  }

  if (estOta) {
    if (titre.prixAcquisitionPct === 0) return 0
    return (1 - titre.prixAcquisitionPct + titre.taux) / titre.prixAcquisitionPct
  }
  // BTA : taux précompté -> post-compté.
  if (titre.taux === 1) return 0
  return titre.taux / (1 - titre.taux)
}

/**
 * Colonnes G, J, K, L, M, N pour une ligne de titre.
 *
 * `dateEtat` correspond à la cellule D1 (`=+TODAY()`, « ETAT DES TITRES
 * AU »), qui reste modifiable dans l'interface pour arrêter le portefeuille
 * à une date passée.
 */
export function computeTitreDerived(
  titre: TitreInput,
  dateEtat: string,
  variante: VarianteRendement = 'courante',
): TitreDerived {
  const annee = year(titre.dateDeValeur)
  const joursCourus = dateDiff(titre.dateDeValeur, dateEtat)
  const joursCourusFinAnnee = dateDiff(titre.dateDeValeur, excelDate(year(dateEtat), 12, 31))
  const dureeResiduelle = dateDiff(dateEtat, titre.echeance)
  const duration = dateDiff(titre.dateDeValeur, titre.echeance)
  const rendement = computeRendement(titre, duration, variante)

  return { annee, joursCourus, joursCourusFinAnnee, dureeResiduelle, rendement, duration }
}

// ---------------------------------------------------------------------------
// Lignes de total (161 à 167)
// ---------------------------------------------------------------------------

export interface TotauxPortefeuille {
  /** D161 / D163 — `=SUM(D:D)` ou `=SUBTOTAL(9;D:D)`. */
  montantTotal: number
  /** H161 — `=SUMPRODUCT(D:D;H:H)/D161` : taux moyen pondéré par les montants. */
  tauxMoyenPondere: number
  /** M161 — `=SUMPRODUCT(D:D;M:M)/D161` : rendement moyen pondéré. */
  rendementMoyenPondere: number
}

/**
 * Totaux d'un groupe de titres (marché financier, marché monétaire, ou
 * portefeuille entier selon la plage passée).
 */
export function computeTotaux(lignes: readonly { montant: number; taux: number; rendement: number }[]): TotauxPortefeuille {
  const montants = lignes.map((l) => l.montant)
  return {
    montantTotal: sum(montants),
    tauxMoyenPondere: weightedAverage(montants, lignes.map((l) => l.taux)),
    rendementMoyenPondere: weightedAverage(montants, lignes.map((l) => l.rendement)),
  }
}

// ---------------------------------------------------------------------------
// Bloc réserves obligatoires (lignes 170 à 182)
// ---------------------------------------------------------------------------

/**
 * Coefficient de réserves obligatoires : `G180 = 1-0.0685`, soit 6,85 %.
 * Isolé ici parce que c'est un paramètre réglementaire susceptible de
 * changer, alors qu'il est écrit en dur dans la feuille.
 */
export const TAUX_RESERVES_OBLIGATOIRES = 0.0685

export interface ReservesObligatoiresInput {
  /** F170 — solde du compte courant BEAC, importé du plan de trésorerie. */
  soldeCompteCourant: number
  /** F174 — total des prélèvements et retraits à déduire. */
  prelevements: number
  /** F176 — ajustement d'intérêts courus. */
  ajustementInterets: number
  /** F179 — apport ou besoin complémentaire. */
  apportComplementaire: number
  /** Coefficient effectif, `TAUX_RESERVES_OBLIGATOIRES` par défaut. */
  tauxReserves?: number
}

export interface ReservesObligatoiresResult {
  /** F175 — `=F170-F174` : solde après prélèvements. */
  soldeApresPrelevements: number
  /** F177 — `=F175+F176`. */
  soldeAjuste: number
  /** F178 — `=ROUND(F177;-6)` : arrondi au million. */
  soldeArrondi: number
  /** F180 — `=F178+F179` : assiette avant application du coefficient. */
  assiette: number
  /** G180 — `=1-0,0685`. */
  coefficient: number
  /** F181 — `=F180/G180` : besoin brut de liquidité. */
  besoinBrut: number
  /** F182 — `=ROUND(F181;-6)` : montant à mobiliser, arrondi au million. */
  montantAMobiliser: number
  /** G182 — `=F182*G180` : contrôle de bouclage, doit retomber sur F180. */
  controleBouclage: number
  /** Écart entre le contrôle de bouclage et l'assiette (effet de l'arrondi). */
  ecartArrondi: number
}

/** Bloc « réserves obligatoires » : montant à mobiliser à partir du solde du compte courant. */
export function computeReservesObligatoires(input: ReservesObligatoiresInput): ReservesObligatoiresResult {
  const coefficient = 1 - (input.tauxReserves ?? TAUX_RESERVES_OBLIGATOIRES)

  const soldeApresPrelevements = input.soldeCompteCourant - input.prelevements
  const soldeAjuste = soldeApresPrelevements + input.ajustementInterets
  const soldeArrondi = excelRound(soldeAjuste, -6)
  const assiette = soldeArrondi + input.apportComplementaire
  const besoinBrut = coefficient === 0 ? 0 : assiette / coefficient
  const montantAMobiliser = excelRound(besoinBrut, -6)
  const controleBouclage = montantAMobiliser * coefficient

  return {
    soldeApresPrelevements,
    soldeAjuste,
    soldeArrondi,
    assiette,
    coefficient,
    besoinBrut,
    montantAMobiliser,
    controleBouclage,
    ecartArrondi: controleBouclage - assiette,
  }
}

// ---------------------------------------------------------------------------
// Bloc garanties / décote (lignes 171 à 173)
// ---------------------------------------------------------------------------

export interface GarantieResult {
  /** D171 — `=+D*(1-I)` : montant garanti après décote de la contrepartie. */
  montantApresDecote: number
  /** D172 — `=+D*H*6/12` : intérêts semestriels sur le montant garanti. */
  interetsSemestriels: number
  /** F172 — `=(D*I)` : montant de la décote. */
  montantDecote: number
  /** D173 — `=+D171+D172` : total mobilisable. */
  totalMobilisable: number
}

/** Décote appliquée à un titre remis en garantie (lignes 171 à 173). */
export function computeGarantie(montant: number, decotePct: number, taux: number): GarantieResult {
  const montantApresDecote = montant * (1 - decotePct)
  const interetsSemestriels = montant * taux * (6 / 12)
  return {
    montantApresDecote,
    interetsSemestriels,
    montantDecote: montant * decotePct,
    totalMobilisable: montantApresDecote + interetsSemestriels,
  }
}
