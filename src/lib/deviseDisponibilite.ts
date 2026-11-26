/**
 * Disponibilité d'une devise par agence — calcul pur (aucun état, aucun accès
 * stockage), dérivé des mêmes lignes d'encaisse que deviseDashboard.ts
 * (Tresorerie_Encaisse, voir suiviCaisseStore.ts), mais pour le rôle
 * "Devise" : jamais un montant, seulement un niveau relatif entre agences.
 *
 * Même convention que deviseDashboard.ts (voir son en-tête) : une devise sans
 * ligne à une date donnée vaut 0 ce jour-là, jamais reportée d'un jour
 * précédent — l'import ne porte que les soldes non nuls.
 *
 * Classement en tiers parmi les agences à solde STRICTEMENT positif ce
 * jour-là (Faible / Moyen / Élevé). Une agence à 0 (ou sans ligne du tout)
 * est "Indisponible" — jamais mêlée aux tiers positifs : les y mélanger
 * ferait du tier le plus bas un indicateur quasi binaire "a quelque chose vs.
 * proche de zéro", ce qui reviendrait à laisser deviner un montant proche de
 * zéro. Le tiers d'une agence dépend des AUTRES agences détentrices ce
 * jour-là, jamais d'un seuil absolu : aucun montant n'est donc jamais
 * récupérable, même en comparant plusieurs jours ou plusieurs devises.
 */
import { DEVISES_ETRANGERES, type Devise, type EncaisseLigne } from './suiviCaisse'

export type NiveauDisponibilite = 'Indisponible' | 'Faible' | 'Moyen' | 'Eleve'

export const LIBELLE_NIVEAU: Record<NiveauDisponibilite, string> = {
  Indisponible: 'Indisponible',
  Faible: 'Disponible — faible',
  Moyen: 'Disponible — moyen',
  Eleve: 'Disponible — élevé',
}

export interface LigneDisponibilite {
  code: string
  agence: string
  devise: Devise
  niveau: NiveauDisponibilite
}

/** Agences déjà vues avec cette devise, tous jours confondus — le libellé le plus récent l'emporte (même règle que deviseDashboard.agencesDevise). */
function agencesConnues(lignes: readonly EncaisseLigne[], devise: Devise): Map<string, string> {
  const parCode = new Map<string, { agence: string; date: string }>()
  for (const l of lignes) {
    if (l.devise !== devise) continue
    const connue = parCode.get(l.code)
    if (!connue || l.dateEncaisse >= connue.date) parCode.set(l.code, { agence: l.agence, date: l.dateEncaisse })
  }
  return new Map([...parCode].map(([code, v]) => [code, v.agence]))
}

/** Classe les agences à solde positif en tiers de taille égale — index croissant = solde croissant. */
function niveauxParTiers(soldesPositifsTries: readonly (readonly [string, number])[]): Map<string, NiveauDisponibilite> {
  const n = soldesPositifsTries.length
  const niveaux = new Map<string, NiveauDisponibilite>()
  soldesPositifsTries.forEach(([code], index) => {
    const tier = Math.floor((index / n) * 3)
    niveaux.set(code, tier <= 0 ? 'Faible' : tier === 1 ? 'Moyen' : 'Eleve')
  })
  return niveaux
}

/**
 * Niveau de disponibilité de chaque agence pour `devise`, à `date` — triées
 * par nom d'agence. Une agence jamais vue avec cette devise n'apparaît pas
 * (rien à classer) ; une agence déjà vue mais à 0 ce jour-là apparaît en
 * "Indisponible".
 */
export function construireDisponibiliteDevise(
  lignes: readonly EncaisseLigne[],
  devise: Devise,
  date: string,
): LigneDisponibilite[] {
  const noms = agencesConnues(lignes, devise)
  const soldeParCode = new Map(
    lignes.filter((l) => l.devise === devise && l.dateEncaisse === date).map((l) => [l.code, l.montant]),
  )

  const positifsTries = [...soldeParCode].filter(([, montant]) => montant > 0).sort((a, b) => a[1] - b[1])
  const niveaux = niveauxParTiers(positifsTries)

  return [...noms.keys()]
    .sort((a, b) => (noms.get(a) ?? a).localeCompare(noms.get(b) ?? b, 'fr'))
    .map((code) => ({
      code,
      agence: noms.get(code) ?? code,
      devise,
      niveau: niveaux.get(code) ?? 'Indisponible',
    }))
}

/** Journées où au moins une devise étrangère a un solde — même liste que le tableau de bord Devise complet. */
export function datesDisponibiliteDevise(lignes: readonly EncaisseLigne[]): string[] {
  return [...new Set(lignes.filter((l) => (DEVISES_ETRANGERES as readonly string[]).includes(l.devise)).map((l) => l.dateEncaisse))]
    .sort()
    .reverse()
}
