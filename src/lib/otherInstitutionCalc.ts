/**
 * Emprunts auprès d'autres institutions — types et calculs purs (aucun état, aucun accès stockage).
 *
 * Même modèle que les emprunts BEAC AIM (voir lib/beacAim.ts) : plusieurs emprunts NOMMÉS
 * (un par institution prêteuse ou par opération, ex. « Emprunt BAD », « Emprunt Afreximbank »),
 * chacun portant ses propres conditions — montant, taux annuel, date de départ, nombre de
 * trimestres — et son échéancier à annuités (trimestrialités) constantes. Un emprunt peut exister
 * avec ses conditions encore non définies (créé par son seul nom) : `loan` est alors null.
 *
 * Séparé de otherInstitutionLoan.ts (le stockage SharePoint) pour que ces calculs se testent sans
 * dépendre du connecteur.
 */

import {
  computeEcheancierAim,
  computeTotauxAim,
  tauxTrimestriel,
  trimestrialiteConstante,
  type TotauxAim,
} from './formulas/empruntAim'

export interface OtherInstitutionScheduleRow {
  date: string
  numeroEcheance: number | null
  trimestrialite: number | null
  capital: number | null
  interet: number | null
  restantDu: number
}

export interface OtherInstitutionLoan {
  montant: number
  tauxAnnuelPct: number
  dateDepart: string
  nombreTrimestres: number
  /** Trimestrialité saisie ; laissée optionnelle pour pouvoir la recalculer (cf. suggestOtherInstitutionTrimestrialite). */
  trimestrialite?: number
  /** Échéancier exact lu dans un classeur importé, quand il y en a un (comme pour AIM) ; jamais enregistré dans SharePoint. */
  importedSchedule?: OtherInstitutionScheduleRow[]
}

/** Un emprunt nommé — ex. « Emprunt BAD ». `loan` est null tant que ses conditions ne sont pas définies. */
export interface OtherInstitutionType {
  id: string
  nom: string
  loan: OtherInstitutionLoan | null
}

/** Échéancier de l'emprunt, délégué aux mêmes formules que l'emprunt BEAC AIM (annuité trimestrielle constante). */
export function computeOtherInstitutionSchedule(loan: OtherInstitutionLoan): OtherInstitutionScheduleRow[] {
  return computeEcheancierAim({
    montant: loan.montant,
    tauxAnnuel: loan.tauxAnnuelPct / 100,
    dateDepart: loan.dateDepart,
    nombreTrimestres: loan.nombreTrimestres,
    trimestrialite: loan.trimestrialite,
  })
}

/** Totaux de l'échéancier, dont le contrôle de solde final. */
export function computeOtherInstitutionTotals(rows: readonly OtherInstitutionScheduleRow[]): TotauxAim {
  return computeTotauxAim(rows)
}

/**
 * L'échéancier qui doit réellement piloter l'emprunt partout où l'app le
 * consomme : celui importé tel quel depuis le classeur (`importedSchedule`)
 * quand il existe, sinon celui recalculé par la formule d'annuité constante.
 * Même correctif que beacAim.ts's effectiveAimSchedule : avant ça, seule la
 * page "Emprunts d'autres institutions" préférait le fichier importé — le
 * Plan de Trésorerie (computeOtherInstitutionDerivedCells) et les vues
 * globales ci-dessous (combinedOtherInstitutionSchedule/Totals)
 * recalculaient tous silencieusement, pouvant diverger du fichier réel.
 */
export function effectiveOtherInstitutionSchedule(loan: OtherInstitutionLoan): OtherInstitutionScheduleRow[] {
  return loan.importedSchedule ?? computeOtherInstitutionSchedule(loan)
}

/** Trimestrialité proposée par défaut à la création d'un emprunt. */
export function suggestOtherInstitutionTrimestrialite(loan: Omit<OtherInstitutionLoan, 'trimestrialite'>): number {
  return trimestrialiteConstante(loan.montant, tauxTrimestriel(loan.tauxAnnuelPct / 100), loan.nombreTrimestres)
}

type TypeDefini = OtherInstitutionType & { loan: OtherInstitutionLoan }
const estDefini = (t: OtherInstitutionType): t is TypeDefini => t.loan !== null

/** Réunit l'échéancier de chaque emprunt en une seule liste triée par date — pour les vues qui ne veulent qu'un « Emprunts autres institutions » global (projection, rapports). */
export function combinedOtherInstitutionSchedule(types: readonly OtherInstitutionType[]): OtherInstitutionScheduleRow[] {
  return types
    .filter(estDefini)
    .flatMap((t) => effectiveOtherInstitutionSchedule(t.loan))
    .sort((a, b) => a.date.localeCompare(b.date))
}

/**
 * Somme des totaux propres à chaque emprunt (capital, intérêts, trimestrialités, solde final) — et NON les
 * totaux de l'échéancier mélangé, dont le « restant dû » n'a pas de sens : il ne s'additionne pas d'un
 * emprunt à l'autre au fil des dates.
 */
export function combinedOtherInstitutionTotals(types: readonly OtherInstitutionType[]): TotauxAim {
  return types.filter(estDefini).reduce<TotauxAim>(
    (acc, t) => {
      const totaux = computeOtherInstitutionTotals(effectiveOtherInstitutionSchedule(t.loan))
      return {
        totalCapital: acc.totalCapital + totaux.totalCapital,
        totalInterets: acc.totalInterets + totaux.totalInterets,
        totalTrimestrialites: acc.totalTrimestrialites + totaux.totalTrimestrialites,
        soldeFinal: acc.soldeFinal + totaux.soldeFinal,
      }
    },
    { totalCapital: 0, totalInterets: 0, totalTrimestrialites: 0, soldeFinal: 0 },
  )
}

/**
 * Un emprunt agrégé pour l'affichage (montant total, date de départ la plus ancienne) — null quand aucun emprunt
 * n'a ses conditions définies. Seuls `.montant` et l'existence sont à lire : taux et nombre de trimestres
 * n'ont pas de sens une fois plusieurs emprunts réunis.
 */
export function combinedOtherInstitutionLoan(types: readonly OtherInstitutionType[]): OtherInstitutionLoan | null {
  const definis = types.filter(estDefini)
  if (definis.length === 0) return null
  return {
    montant: definis.reduce((somme, t) => somme + t.loan.montant, 0),
    tauxAnnuelPct: 0,
    dateDepart: [...definis.map((t) => t.loan.dateDepart)].sort()[0],
    nombreTrimestres: 0,
  }
}
