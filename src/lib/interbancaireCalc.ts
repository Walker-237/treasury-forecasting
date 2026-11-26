/**
 * Adaptateur entre le modèle de données de l'application et les formules des
 * feuilles « MT320 PIB » et « MT320 EIB » (src/lib/formulas/mt320.ts).
 *
 * L'application stocke le taux en points de pourcentage (7 pour 7 %) et un
 * taux de TVA propre à l'opération ; la feuille stocke un taux décimal et
 * neutralise la TVA. La conversion est faite ici.
 */

import type { OperationInterbancaire } from './interbancaire'
import { computeMt320, computePortage, TAUX_TVA_INTERBANCAIRE, tvaSelonDevise, type PortageResult } from './formulas/mt320'

export interface OperationComputed {
  /** L13 — durée en jours. */
  duree: number
  /** L16 — intérêts. */
  interets: number
  /** L17 / T17 — TVA. */
  tva: number
  /** L18 — intérêts et TVA. */
  interetTva: number
  /** L19 — montant à régler. */
  montantGlobal: number
}

type OperationCalcInput = Pick<
  OperationInterbancaire,
  'valueDate' | 'terminationDate' | 'montant' | 'tauxPct' | 'baseInteret' | 'currency'
> &
  Partial<Pick<OperationInterbancaire, 'appliquerTva' | 'contrepartieBic'>>

/** Only Cameroonian counterparties are subject to the automatic TVA rule.
 * BEAC is exempt even though its BIC contains the Cameroon country code.
 * An explicit manual `appliquerTva` value still overrides this default. */
export function isTvaExemptCounterparty(contrepartieBic: string | undefined): boolean {
  const bic = (contrepartieBic ?? '').replace(/\s+/g, '').toUpperCase()
  if (bic.startsWith('BEAC')) return true
  return !bic.slice(4).includes('CM')
}

/**
 * Intérêts et montant à régler d'une opération.
 *
 * `baseInteret` reste respecté (360 par défaut, 365 possible) là où la
 * feuille écrit 360 en dur : c'est le seul écart volontaire, il permet de
 * traiter une contrepartie en base exact/365 sans dupliquer le module.
 *
 * La TVA (T17) n'est pas un taux saisi : elle vaut 19,25 % des intérêts si
 * la devise de l'opération est le XAF, et 0 sinon — voir `tvaSelonDevise`.
 */
export function computeOperationDerived(op: OperationCalcInput): OperationComputed {
  const base = op.baseInteret > 0 ? op.baseInteret : 360
  const calc = computeMt320({
    tradeDate: '',
    valueDate: op.valueDate,
    terminationDate: op.terminationDate,
    montant: op.montant,
    taux: op.tauxPct / 100,
  })

  // computeMt320 divise par 360 ; on reproportionne si la base diffère.
  const facteurBase = 360 / base
  const interets = calc.interets * facteurBase
  const appliquerTva = op.appliquerTva ?? !isTvaExemptCounterparty(op.contrepartieBic)
  const tva = appliquerTva ? tvaSelonDevise(interets, op.currency) : 0
  const interetTva = interets + tva

  return {
    duree: calc.duree,
    interets,
    tva,
    interetTva,
    montantGlobal: op.montant + interetTva,
  }
}

/**
 * Marge de portage d'une opération EIB (cellules Q25 à Q28 de MT320 EIB) :
 * compare les intérêts perçus au taux de l'opération à ceux payés au taux
 * de refinancement, sur la même durée que l'opération.
 */
export function computeEibPortage(
  montant: number,
  tauxPct: number,
  tauxRefinancementPct: number,
  dureeJours: number,
): PortageResult {
  return computePortage(montant, tauxPct / 100, tauxRefinancementPct / 100, dureeJours)
}

export { computePortage, TAUX_TVA_INTERBANCAIRE }
export type { PortageResult }
