/**
 * Feuilles « Recapitulatif PIB » et « Recapitulatif EIB ».
 *
 * Ces deux feuilles concentrent 6 417 des 7 521 formules du classeur, mais
 * elles ne portent presque aucun calcul : chaque cellule est de la forme
 *
 *     =+IF(A2='MT320 PIB'!$A$5; 'MT320 PIB'!$L$8; 0)
 *
 * c'est-à-dire « si la ligne du registre correspond au bordereau
 * actuellement ouvert, recopier telle cellule du bordereau, sinon zéro ».
 * C'est un mécanisme de liaison propre à Excel — une seule feuille MT320
 * servant de saisie pour des centaines de lignes de registre — qui n'a plus
 * de raison d'être dans une application où chaque opération est un
 * enregistrement autonome.
 *
 * Ce module conserve donc uniquement ce qui porte de la valeur : la
 * projection d'une opération en ligne de registre, le témoin de
 * rapprochement (colonne Q) et les sous-totaux (colonnes G, K, M, N).
 */

import { subtotalSum } from './excel'
import { computeMt320, type Mt320Input } from './mt320'

export interface LigneRecapitulatif {
  /** A — identifiant de l'opération dans le registre. */
  reference: string
  /** B — `'MT320'!$E$5` : BIC de la contrepartie. */
  contrepartieBic: string
  /** C — devise. */
  currency: string
  /** D/E/F — dates de négociation, de valeur et d'échéance. */
  tradeDate: string
  valueDate: string
  terminationDate: string
  /** G — montant nominal (colonne sous-totalisée). */
  montant: number
  /** H — taux. */
  taux: number
  /** J — durée en jours. */
  duree: number
  /** K — intérêts (colonne sous-totalisée). */
  interets: number
  /** L — TVA. */
  tva: number
  /** M — `=+K+L` : intérêts et TVA. */
  interetsEtTva: number
  /** N — `=+G+M` : montant global à régler. */
  montantGlobal: number
  /** O — `'MT320'!B` : ligne de message SWIFT de référence. */
  ligneMessage: string
  /** Q — `=+IF(A='MT320'!$A$5;"Ok";"No")` : témoin de rapprochement. */
  rapprochement: 'Ok' | 'No'
}

export interface OperationSource extends Mt320Input {
  reference: string
  contrepartieBic: string
  currency: string
  ligneMessage?: string
}

/**
 * Projette une opération en ligne de registre.
 *
 * `referenceBordereau` reproduit la comparaison `A2='MT320 PIB'!$A$5` : la
 * ligne est marquée « Ok » lorsqu'elle correspond au bordereau ouvert.
 * Quand aucun bordereau n'est ouvert, toutes les lignes valent « Ok »,
 * l'application n'ayant pas la contrainte de feuille unique d'Excel.
 */
export function projeterLigne(
  operation: OperationSource,
  referenceBordereau?: string,
): LigneRecapitulatif {
  const calc = computeMt320(operation)
  const rapprochement: 'Ok' | 'No' =
    referenceBordereau === undefined || referenceBordereau === operation.reference ? 'Ok' : 'No'

  return {
    reference: operation.reference,
    contrepartieBic: operation.contrepartieBic,
    currency: operation.currency,
    tradeDate: operation.tradeDate,
    valueDate: operation.valueDate,
    terminationDate: operation.terminationDate,
    montant: operation.montant,
    taux: operation.taux,
    duree: calc.duree,
    interets: calc.interets,
    tva: calc.tva,
    interetsEtTva: calc.interetsEtTva,
    montantGlobal: calc.montantARegler,
    ligneMessage: operation.ligneMessage ?? '',
    rapprochement,
  }
}

export interface TotauxRecapitulatif {
  /** G — `=SUBTOTAL(9;G:G)` : total des nominaux. */
  totalMontant: number
  /** K — `=SUBTOTAL(9;K:K)` : total des intérêts. */
  totalInterets: number
  /** Total des intérêts et TVA. */
  totalInteretsEtTva: number
  /** Total des montants globaux. */
  totalMontantGlobal: number
  /** Nombre de lignes non rapprochées (témoin « No »). */
  nonRapprochees: number
}

/**
 * Sous-totaux du registre. Comme dans la feuille, ce sont des SUBTOTAL(9) :
 * ils portent sur les lignes visibles, donc sur la liste déjà filtrée que
 * l'appelant transmet.
 */
export function computeTotauxRecapitulatif(lignes: readonly LigneRecapitulatif[]): TotauxRecapitulatif {
  return {
    totalMontant: subtotalSum(lignes.map((l) => l.montant)),
    totalInterets: subtotalSum(lignes.map((l) => l.interets)),
    totalInteretsEtTva: subtotalSum(lignes.map((l) => l.interetsEtTva)),
    totalMontantGlobal: subtotalSum(lignes.map((l) => l.montantGlobal)),
    nonRapprochees: lignes.filter((l) => l.rapprochement === 'No').length,
  }
}
