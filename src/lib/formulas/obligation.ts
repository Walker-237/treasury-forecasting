/**
 * Constant-annuity amortization for an "Obligation" (government bond held
 * to maturity), one échéance per year — same recurrence as
 * formulas/empruntAim.ts's quarterly loan (T = P × i / (1 - (1+i)^-n)),
 * just without AIM's intercalary in-between months: every period here IS
 * an échéance, so there's no month-by-month walk to reproduce.
 *
 *     interets        = encoursDebut × tauxAnnuel
 *     principalAmorti = annuite - interets
 *     encoursRestant  = encoursDebut - principalAmorti
 */

export interface ObligationInput {
  /** Nominal principal. */
  montant: number
  /** Coupon rate, decimal (0.056 for 5.6%). */
  tauxAnnuel: number
  /** ISO date of the first échéance. */
  premiereEcheanceIso: string
  /** Number of annual échéances (e.g. 5 for "2018-2023" if the bond starts amortizing the year after issue). */
  nombreEcheances: number
  /**
   * Annuité. If not supplied, computed by the constant-annuity formula —
   * same "propose it, don't require re-entering it" convenience as AIM's
   * trimestrialiteConstante.
   */
  annuite?: number
}

export interface LigneEcheancierObligation {
  numeroEcheance: number
  date: string
  encoursDebut: number
  principalAmorti: number
  interets: number
  annuite: number
  encoursRestant: number
}

/** Constant annuity: `A = P × i / (1 - (1+i)^-n)`. */
export function annuiteConstante(montant: number, tauxAnnuel: number, nombreEcheances: number): number {
  if (nombreEcheances <= 0) return 0
  if (tauxAnnuel === 0) return montant / nombreEcheances
  return (montant * tauxAnnuel) / (1 - Math.pow(1 + tauxAnnuel, -nombreEcheances))
}

/** `iso` + `years` years, same calendar day (Feb 29 on a non-leap target year rolls to Mar 1, same as native Date arithmetic — acceptable here since bond échéance dates are essentially never Feb 29). */
function addYearsIso(iso: string, years: number): string {
  const [y, m, d] = iso.split('-').map(Number)
  return new Date(Date.UTC(y + years, m - 1, d)).toISOString().slice(0, 10)
}

/** Full échéancier, one line per year from `premiereEcheanceIso`. */
export function computeEcheancierObligation(input: ObligationInput): LigneEcheancierObligation[] {
  const annuite = input.annuite ?? annuiteConstante(input.montant, input.tauxAnnuel, input.nombreEcheances)

  const lignes: LigneEcheancierObligation[] = []
  let encoursDebut = input.montant

  for (let numero = 1; numero <= input.nombreEcheances; numero++) {
    const date = addYearsIso(input.premiereEcheanceIso, numero - 1)
    const interets = encoursDebut * input.tauxAnnuel
    const principalAmorti = annuite - interets
    const encoursRestant = encoursDebut - principalAmorti
    lignes.push({ numeroEcheance: numero, date, encoursDebut, principalAmorti, interets, annuite, encoursRestant })
    encoursDebut = encoursRestant
  }

  return lignes
}

export interface TotauxObligation {
  totalPrincipal: number
  totalInterets: number
  totalAnnuites: number
  /** Encours restant after the last échéance — should read ~0; a residual signals mismatched inputs. */
  soldeFinal: number
}

export function computeTotauxObligation(lignes: readonly LigneEcheancierObligation[]): TotauxObligation {
  return {
    totalPrincipal: lignes.reduce((a, l) => a + l.principalAmorti, 0),
    totalInterets: lignes.reduce((a, l) => a + l.interets, 0),
    totalAnnuites: lignes.reduce((a, l) => a + l.annuite, 0),
    soldeFinal: lignes.length > 0 ? lignes[lignes.length - 1].encoursRestant : 0,
  }
}
