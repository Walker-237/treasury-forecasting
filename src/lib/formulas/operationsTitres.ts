/**
 * Feuilles « Swap des Titres », « Achat et Vente » et « EMPRUNTS ET PRETS DE
 * TITRE » — les trois portent les deux mêmes colonnes calculées, sur des
 * jeux de colonnes de saisie identiques (voir lib/operationsTitres.ts sur le
 * choix d'un modèle unique).
 *
 * Colonne « INTERETS courus » (N dans EMPRUNTS ET PRETS, G dans Swap, E dans
 * Achat et Vente) :
 *
 *   intérêts courus = montant × taux × (date de valeur − dernière date
 *                     d'anniversaire) / 365
 *
 * Le signe suit l'ordre des deux dates et n'est pas une convention
 * arbitraire : quand la date de valeur précède la prochaine échéance de
 * coupon (le cas de la ligne 2 du classeur), l'acheteur encaissera un coupon
 * entier alors qu'il n'aura porté le titre qu'une fraction de la période —
 * il déduit donc la fraction non courue, et le montant est négatif.
 *
 * Colonne « Montant à régler par l'acheteur » (O / H / F) :
 *
 *   montant à régler = montant × prix/taux de l'opération + intérêts courus
 */

import { dateDiff } from './excel'

/** Base de calcul du classeur : exact/365, sans ajustement de fin de mois. */
export const BASE_JOURS = 365

export interface OperationTitreInput {
  /** MONTANT DE L'OPERATION. */
  montant: number
  /** TAUX D'INTERET en décimal (0,0575 pour 5,75 %). */
  taux: number
  /** PRIX/TAUX DE L'OPERATION en décimal (0,95). */
  prixOperation: number
  /** Date de valeur de l'opération, ISO. */
  dateValeur: string
  /** DERNIERE DATE D'ANNIVERSAIRE DU TITRE, ISO. */
  derniereDateAnniversaire: string
}

export interface OperationTitreDerived {
  /** Nombre de jours séparant la dernière date d'anniversaire de la date de valeur (signé). */
  joursCourus: number
  interetsCourus: number
  /** Montant × prix de l'opération, avant intérêts courus. */
  montantPied: number
  montantARegler: number
}

export function computeOperationTitreDerived(input: OperationTitreInput): OperationTitreDerived {
  const joursCourus =
    input.dateValeur && input.derniereDateAnniversaire
      ? dateDiff(input.derniereDateAnniversaire, input.dateValeur)
      : 0
  const interetsCourus = (input.montant * input.taux * joursCourus) / BASE_JOURS
  const montantPied = input.montant * input.prixOperation
  return {
    joursCourus,
    interetsCourus,
    montantPied,
    montantARegler: montantPied + interetsCourus,
  }
}
