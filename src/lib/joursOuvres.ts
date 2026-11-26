/**
 * Jours ouvrés du plan de trésorerie.
 *
 * Règle métier : aucun flux ne peut exister un samedi, un dimanche ou un
 * jour férié. Le compte BEAC ne bouge pas ces jours-là. Un montant qui
 * tombe sur un jour non ouvré — une échéance de titre un samedi, un
 * remboursement un jour férié — est REPORTÉ sur le jour ouvré suivant,
 * conformément à la convention de règlement : le mouvement existe, il se
 * dénoue le premier jour d'ouverture qui suit.
 *
 * Conséquence attendue, et c'est le test à retenir : le solde de clôture
 * du vendredi est égal au solde d'ouverture du lundi.
 *
 * Avant ce module, « Décalé » n'était qu'un libellé d'affichage
 * (weekend.ts, utilisé par les seuls composants de rendu) : les montants
 * du week-end restaient dans les séries, alimentaient les totaux et
 * déplaçaient le solde sans être visibles nulle part. Rien n'était
 * réellement décalé.
 */
import { isWeekendDate } from './forecast/models'

/**
 * Jours fériés, au format ISO « AAAA-MM-JJ ».
 *
 * Une partie des jours fériés camerounais est mobile — lundi de Pâques,
 * Ascension, Aïd el-Fitr, Aïd el-Kébir — et ne se déduit d'aucune formule
 * fiable. Cette liste est donc tenue à la main, année par année. À terme,
 * elle a vocation à être alimentée par une liste SharePoint dédiée plutôt
 * que par une constante.
 *
 * Tant qu'elle est vide, seuls les samedis et dimanches sont traités.
 */
export const JOURS_FERIES: ReadonlySet<string> = new Set<string>([
  // 2026 — dates fixes uniquement, à compléter avec les dates mobiles.
  '2026-01-01', // Jour de l'An
  '2026-02-11', // Fête de la Jeunesse
  '2026-05-01', // Fête du Travail
  '2026-05-20', // Fête nationale
  '2026-08-15', // Assomption
  '2026-12-25', // Noël
])

export function estJourFerie(iso: string): boolean {
  return JOURS_FERIES.has(iso)
}

/** Samedi, dimanche ou jour férié. */
export function estJourNonOuvre(iso: string): boolean {
  return isWeekendDate(iso) || estJourFerie(iso)
}

/**
 * Pour chaque colonne, l'indice du prochain jour ouvré strictement
 * postérieur, ou -1 s'il n'y en a pas dans la plage.
 */
export function indicesDuProchainJourOuvre(dates: readonly string[]): number[] {
  const suivant = new Array<number>(dates.length).fill(-1)
  let prochain = -1
  for (let i = dates.length - 1; i >= 0; i -= 1) {
    suivant[i] = prochain
    if (!estJourNonOuvre(dates[i])) prochain = i
  }
  return suivant
}

/**
 * Reporte sur le jour ouvré suivant tout montant tombant un jour non
 * ouvré, et met ces jours à zéro.
 *
 * Deux samedi et dimanche consécutifs se reportent sur le même lundi,
 * leurs montants s'additionnant.
 *
 * Cas limite assumé : si aucun jour ouvré ne suit dans la plage demandée —
 * une plage qui se termine un dimanche — le montant reste sur son jour.
 * L'alternative serait de le perdre, ce qui fausserait les cumuls du
 * mois ; et comme aucune ouverture ne suit dans la plage, le report n'a de
 * toute façon plus de destination.
 */
export function reporterSurJoursOuvres(
  valeursParRubrique: Record<string, number[]>,
  dates: readonly string[],
): Record<string, number[]> {
  const nonOuvres = dates.map(estJourNonOuvre)
  if (!nonOuvres.some(Boolean)) return valeursParRubrique

  const suivant = indicesDuProchainJourOuvre(dates)
  const resultat: Record<string, number[]> = {}

  for (const [rubrique, serie] of Object.entries(valeursParRubrique)) {
    const valeurs = serie.slice()
    for (let i = 0; i < valeurs.length; i += 1) {
      if (!nonOuvres[i] || valeurs[i] === 0) continue
      const cible = suivant[i]
      if (cible === -1) continue
      valeurs[cible] += valeurs[i]
      valeurs[i] = 0
    }
    resultat[rubrique] = valeurs
  }
  return resultat
}