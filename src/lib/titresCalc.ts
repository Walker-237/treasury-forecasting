/**
 * Adaptateur entre le modèle de données de l'application et les formules de
 * la feuille « Portefeuille titres » (src/lib/formulas/portefeuilleTitres.ts).
 *
 * Seule différence de convention : l'application stocke les taux et les prix
 * en points de pourcentage (7 pour 7 %, 98 pour 98 %) parce que c'est ce que
 * l'utilisateur saisit, alors que les formules de la feuille travaillent en
 * décimal (0,07 et 0,98). La conversion se fait ici et nulle part ailleurs,
 * pour que les modules de formules restent une transcription fidèle du
 * classeur.
 */

import type { Titre } from './titres'
import {
  computeGarantie,
  computeReservesObligatoires,
  computeTitreDerived as computeTitreDerivedFormula,
  computeTotaux as computeTotauxFormula,
  TAUX_RESERVES_OBLIGATOIRES,
  type ReservesObligatoiresInput,
  type ReservesObligatoiresResult,
  type VarianteRendement,
} from './formulas/portefeuilleTitres'

export interface TitreComputed {
  /** Colonne J. */
  joursCourus: number
  /** Colonne K. */
  joursCourusFinAnnee: number
  /** Colonne L. */
  dureeResiduelle: number
  /** Colonne G. */
  annee: number
  /** Colonne M, exprimée en points de pourcentage pour l'affichage. */
  rendement: number
  /** Colonne N, ou la valeur forcée ligne à ligne. */
  duration: number
}

/**
 * Colonnes dérivées d'une ligne de titre, arrêtées à `reportDateIso`
 * (cellule D1, « ETAT DES TITRES AU »).
 */
export function computeTitreDerived(
  titre: Titre,
  reportDateIso: string,
  variante: VarianteRendement = 'courante',
): TitreComputed {
  const derived = computeTitreDerivedFormula(
    {
      natureDuTitre: titre.natureDuTitre,
      montant: titre.montant,
      dateDeValeur: titre.dateDeValeur,
      echeance: titre.echeance,
      taux: titre.taux / 100,
      prixAcquisitionPct: titre.prixAcquisitionPct / 100,
    },
    reportDateIso,
    variante,
  )

  return {
    annee: derived.annee,
    joursCourus: derived.joursCourus,
    joursCourusFinAnnee: derived.joursCourusFinAnnee,
    dureeResiduelle: derived.dureeResiduelle,
    rendement: derived.rendement * 100,
    duration: titre.durationOverride ?? derived.duration,
  }
}

export interface TotauxPortefeuilleAffichage {
  /** D161 — total des nominaux. */
  montantTotal: number
  /** H161 — taux moyen pondéré, en points de pourcentage. */
  tauxMoyenPondere: number
  /** M161 — rendement moyen pondéré, en points de pourcentage. */
  rendementMoyenPondere: number
  /** Total des montants affectés en garantie. */
  totalGarantie: number
  /** Total mobilisable après décote (lignes 171 à 173). */
  totalMobilisable: number
}

/** Totaux et moyennes pondérées d'un ensemble de titres (lignes 161 à 167). */
export function computeTotauxPortefeuille(
  titres: readonly Titre[],
  reportDateIso: string,
): TotauxPortefeuilleAffichage {
  const lignes = titres.map((t) => ({
    montant: t.montant,
    taux: t.taux,
    rendement: computeTitreDerived(t, reportDateIso).rendement,
  }))
  const totaux = computeTotauxFormula(lignes)

  const totalMobilisable = titres.reduce((acc, t) => {
    const g = computeGarantie(t.montantGarantie, t.contrepartieDecotePct / 100, t.taux / 100)
    return acc + g.totalMobilisable
  }, 0)

  return {
    montantTotal: totaux.montantTotal,
    tauxMoyenPondere: totaux.tauxMoyenPondere,
    rendementMoyenPondere: totaux.rendementMoyenPondere,
    totalGarantie: titres.reduce((acc, t) => acc + t.montantGarantie, 0),
    totalMobilisable,
  }
}

export { computeGarantie, computeReservesObligatoires, TAUX_RESERVES_OBLIGATOIRES }
export type { ReservesObligatoiresInput, ReservesObligatoiresResult, VarianteRendement }
