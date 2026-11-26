/**
 * Échéancier de l'emprunt AIM : trimestrialité constante, intérêt sur le
 * capital restant dû et amortissement par différence.
 */

export interface EmpruntAimInput {
  /** F5 — capital emprunté. */
  montant: number
  /** B1 — taux nominal annuel (0,035 pour 3,5 %). */
  tauxAnnuel: number
  /** Date de départ ; la première échéance tombe trois mois plus tard. */
  dateDepart: string
  /** Nombre de trimestrialités. */
  nombreTrimestres: number
  /**
   * Trimestrialité. Si elle n'est pas fournie, elle est calculée par la
   * formule d'annuité constante — ce que la feuille ne fait pas, mais qui
   * donne la valeur que son auteur y a saisie.
   */
  trimestrialite?: number
}

export interface LigneEcheancierAim {
  /** B — date de fin de mois. */
  date: string
  /** A — numéro d'échéance, null les mois intercalaires. */
  numeroEcheance: number | null
  /** C — trimestrialité, null les mois intercalaires. */
  trimestrialite: number | null
  /** D — `=+C-E` : capital amorti. */
  capital: number | null
  /** E — `=+F(précédent)*$B$2` : intérêt de la période. */
  interet: number | null
  /** F — `=+F(précédent)-D` : restant dû. */
  restantDu: number
}

/** B2 — `=0,035/4`. */
export function tauxTrimestriel(tauxAnnuel: number): number {
  return tauxAnnuel / 4
}

/**
 * Trimestrialité constante par la formule d'annuité :
 * `T = P x i / (1 - (1+i)^-n)`.
 *
 * Permet de proposer la valeur à la création d'un emprunt sans la ressaisir.
 */
export function trimestrialiteConstante(montant: number, tauxTrim: number, nombreTrimestres: number): number {
  if (nombreTrimestres <= 0) return 0
  if (tauxTrim === 0) return montant / nombreTrimestres
  return (montant * tauxTrim) / (1 - Math.pow(1 + tauxTrim, -nombreTrimestres))
}

/** Dernier jour du mois situé `months` mois après `iso`, comme la colonne B. */
function finDeMois(iso: string, months: number): string {
  const [y, m] = iso.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1 + months + 1, 0)).toISOString().slice(0, 10)
}

/**
 * Échéancier complet, une ligne par mois. Reproduit la récurrence de la
 * feuille : seuls les mois de fin de trimestre portent une échéance, les
 * autres reportent le restant dû à l'identique.
 */
export function computeEcheancierAim(input: EmpruntAimInput): LigneEcheancierAim[] {
  const tauxTrim = tauxTrimestriel(input.tauxAnnuel)
  const trimestrialite =
    input.trimestrialite ?? trimestrialiteConstante(input.montant, tauxTrim, input.nombreTrimestres)

  const lignes: LigneEcheancierAim[] = []
  let restantDu = input.montant
  let numero = 0

  for (let mois = 1; mois <= input.nombreTrimestres * 3; mois++) {
    const date = finDeMois(input.dateDepart, mois)

    if (mois % 3 !== 0) {
      lignes.push({ date, numeroEcheance: null, trimestrialite: null, capital: null, interet: null, restantDu })
      continue
    }

    numero += 1
    const interet = restantDu * tauxTrim
    const capital = trimestrialite - interet
    restantDu = restantDu - capital
    lignes.push({ date, numeroEcheance: numero, trimestrialite, capital, interet, restantDu })
  }

  return lignes
}

export interface TotauxAim {
  totalCapital: number
  totalInterets: number
  totalTrimestrialites: number
  /** Restant dû après la dernière échéance : révèle un échéancier qui ne solde pas. */
  soldeFinal: number
}

/**
 * Totaux de l'échéancier. Le `soldeFinal` sert de contrôle de cohérence :
 * il doit retomber à zéro. Un solde résiduel signale une trimestrialité
 * saisie qui ne correspond pas aux paramètres de l'emprunt.
 */
export function computeTotauxAim(lignes: readonly LigneEcheancierAim[]): TotauxAim {
  const echeances = lignes.filter((l) => l.numeroEcheance !== null)
  return {
    totalCapital: echeances.reduce((a, l) => a + (l.capital ?? 0), 0),
    totalInterets: echeances.reduce((a, l) => a + (l.interet ?? 0), 0),
    totalTrimestrialites: echeances.reduce((a, l) => a + (l.trimestrialite ?? 0), 0),
    soldeFinal: lignes.length > 0 ? lignes[lignes.length - 1].restantDu : 0,
  }
}
