/**
 * Tableau de bord « Devise » — calculs purs (aucun état, aucun accès stockage).
 *
 * Lit les lignes d'encaisse en devise (EUR, USD, XOF, CHF) du suivi de caisse et en
 * tire les indicateurs de la journée choisie : total réseau par devise, variation
 * par rapport à l'import précédent, concentration sur les premières agences,
 * mouvements, positions nouvelles ou soldées, soldes négatifs, historique.
 *
 * Deux choix à connaître :
 *   - Chaque devise reste dans son unité. Aucun cours de change n'existe dans les
 *     données : on ne somme jamais deux devises et rien n'est converti en XAF.
 *   - Une devise sans ligne à une date vaut 0 ce jour-là (l'import n'enregistre que les
 *     soldes non nuls). La « journée précédente » est donc la précédente qui porte des
 *     soldes en devise, toutes devises confondues, et non une précédente par devise.
 */

import {
  DEVISES_ETRANGERES,
  DEVISE_XAF,
  datePrecedente,
  type DeviseEtrangere,
  type EncaisseLigne,
} from './suiviCaisse'

/**
 * Une couleur par devise, la même partout (tuiles, courbes, barres) : la couleur suit
 * l'entité, jamais son rang. Quatre teintes validées ensemble avec le validateur de
 * palette (adjacent ET toutes paires, ΔE daltonisme ≥ 8, vision normale ≥ 15) ; le jaune
 * du jeu par défaut est remplacé par le violet, car jaune / orange échouent à 13,7.
 * Le vert d'eau passe sous 3:1 de contraste sur fond blanc : chaque graphique porte donc
 * le code de sa devise en toutes lettres et un tableau équivalent l'accompagne.
 */
export const COULEURS_DEVISES: Record<DeviseEtrangere, string> = {
  EUR: '#2a78d6',
  USD: '#eb6834',
  XOF: '#1baf7a',
  CHF: '#4a3aa7',
}

/** Nombre de journées des courbes d'évolution par défaut. */
export const NB_JOURNEES_SERIE = 30

/**
 * Périodes proposées : elles gouvernent à la fois les courbes et la rotation. « tout » est le
 * choix par défaut (le meilleur classement sur tout l'historique) ; « depuis » laisse choisir
 * la date de départ, la fin étant toujours la journée affichée.
 */
export type Periode = '7' | '30' | 'tout' | 'depuis'

export const PERIODES: { valeur: Periode; libelle: string; nb: number }[] = [
  { valeur: 'tout', libelle: "Tout l'historique", nb: Infinity },
  { valeur: '7', libelle: '7 dernières journées', nb: 7 },
  { valeur: '30', libelle: '30 dernières journées', nb: NB_JOURNEES_SERIE },
  { valeur: 'depuis', libelle: 'Depuis une date…', nb: Infinity },
]

/** Filtres du tableau de bord : tout ce qui est affiché se recalcule sur la même tranche. */
export interface OptionsTableau {
  /** Devises retenues ; toutes par défaut. */
  devises?: readonly DeviseEtrangere[]
  /** Restreint tout le tableau à une agence (par code) ; null = tout le réseau. */
  code?: string | null
  /** Journées de la période ; Infinity = tout l'historique. Ignoré quand `depuis` est donné. */
  nbJournees?: number
  /** Date de départ (AAAA-MM-JJ) : la période court de ce jour à la journée affichée. */
  depuis?: string | null
}
const NB_TOP = 5
const NB_MOUVEMENTS = 8

export interface PositionDevise {
  code: string
  agence: string
  devise: DeviseEtrangere
  /** Solde du jour ; 0 pour une position soldée depuis l'import précédent. */
  montant: number
  /** Solde à l'import précédent ; 0 quand l'agence n'avait pas cette devise. */
  precedent: number
  variation: number
  /** Variation relative ; null quand il n'y avait rien à l'import précédent. */
  variationPct: number | null
}

export interface TopAgence {
  code: string
  agence: string
  montant: number
  /** Part du total réseau dans cette devise, de 0 à 1. */
  part: number
}

export interface KpiDevise {
  devise: DeviseEtrangere
  total: number
  precedent: number
  variation: number
  variationPct: number | null
  nbAgences: number
  nbAgencesPrecedent: number
  /** Toutes les agences qui détiennent cette devise (solde positif), de la plus forte à la plus faible. */
  toutes: TopAgence[]
  /** Les premières d'entre elles, pour le graphique de concentration. */
  top: TopAgence[]
  /** Reste du réseau hors des premières agences. */
  autres: number
  /** Part cumulée des premières agences, de 0 à 1 — plus elle est haute, plus la devise est concentrée. */
  partTop: number
  /** Total par journée (réseau, ou agence si filtrée), de la plus ancienne à la journée choisie. */
  serie: { date: string; total: number }[]
  /** Écart d'une journée à la précédente sur la même fenêtre ; la 1re journée de l'historique n'en a pas. */
  variations: { date: string; variation: number }[]
  negatifs: number
}

/**
 * Rotation d'une devise dans une agence sur la période des courbes : mouvements cumulés du
 * solde (somme des écarts d'une journée à l'autre, en valeur absolue) divisés par le solde
 * moyen. C'est un ratio sans unité, donc comparable d'une agence et d'une devise à l'autre
 * sans cours de change. Calculée sur des soldes de FIN de journée : deux mouvements qui
 * s'annulent dans la même journée n'apparaissent pas, la rotation réelle est au moins celle-ci.
 */
export interface RotationDevise {
  code: string
  agence: string
  devise: DeviseEtrangere
  soldeMoyen: number
  mouvement: number
  rotation: number
  /** Journées de la période où l'agence détient cette devise. */
  journeesDetenues: number
}

/** Place de l'agence filtrée dans le réseau, pour une devise. */
export interface ReseauDevise {
  totalReseau: number
  nbDetentrices: number
  /** Solde de l'agence ; 0 si elle n'a pas cette devise. */
  soldeAgence: number
  /** Rang parmi les agences détentrices (1 = plus forte) ; null si l'agence n'en détient pas. */
  rang: number | null
  /** Part du total réseau, de 0 à 1 ; null quand le total réseau n'est pas positif. */
  part: number | null
}

export interface LigneAgenceDevise {
  code: string
  agence: string
  soldes: Record<DeviseEtrangere, { montant: number; variation: number } | null>
}

export interface TableauDevise {
  /** Devises retenues par le filtre, dans l'ordre d'affichage. */
  devises: DeviseEtrangere[]
  /** L'agence sur laquelle le tableau est restreint, ou null pour tout le réseau. */
  agence: { code: string; agence: string } | null
  /** Place de l'agence dans le réseau, par devise ; null sans filtre d'agence. */
  reseau: Record<DeviseEtrangere, ReseauDevise> | null
  date: string
  /** Journée précédente portant des soldes en devise ; null pour la toute première. */
  precedente: string | null
  kpis: KpiDevise[]
  /** Rotations par agence et devise, la plus forte d'abord ; vide avec moins de deux journées de période. */
  rotations: RotationDevise[]
  meilleureRotation: RotationDevise | null
  /** Nombre de journées de la période (courbes et rotation). */
  fenetre: number
  /** Première journée de la période ; null sans aucune donnée. */
  periodeDebut: string | null
  /** Journées avec soldes en devise jusqu'à la journée affichée, quelle que soit la période — pour dire POURQUOI il manque de la rotation. */
  nbJourneesHistorique: number
  agences: LigneAgenceDevise[]
  /** Plus fortes variations en valeur absolue, y compris positions nouvelles et soldées. */
  mouvements: PositionDevise[]
  nouvelles: PositionDevise[]
  soldees: PositionDevise[]
  negatifs: PositionDevise[]
  plusForte: PositionDevise | null
  plusGrosseVariation: PositionDevise | null
  /** Agences ayant au moins un solde en devise ce jour-là. */
  agencesAvecSolde: number
  /** Agences de l'import XAF du jour (pour situer le chiffre ci-dessus) ; null sans import XAF. */
  agencesXaf: number | null
}

const estDevise = (l: EncaisseLigne): l is EncaisseLigne & { devise: DeviseEtrangere } => l.devise !== DEVISE_XAF

/** Journées portant au moins un solde en devise, de la plus récente à la plus ancienne. */
export function datesDevise(lignes: readonly EncaisseLigne[]): string[] {
  return [...new Set(lignes.filter(estDevise).map((l) => l.dateEncaisse))].sort().reverse()
}

const cle = (code: string, devise: string) => `${code}|${devise}`
const vide = (): ReseauDevise => ({ totalReseau: 0, nbDetentrices: 0, soldeAgence: 0, rang: null, part: null })
const arrondi2 = (n: number) => Math.round(n * 100) / 100
const pct = (variation: number, base: number): number | null => (base === 0 ? null : variation / Math.abs(base))

/** Agences ayant eu au moins un solde en devise, pour le filtre par agence ; le libellé le plus récent l'emporte. */
export function agencesDevise(lignes: readonly EncaisseLigne[]): { code: string; agence: string }[] {
  const parCode = new Map<string, { agence: string; date: string }>()
  for (const l of lignes.filter(estDevise)) {
    const connue = parCode.get(l.code)
    if (!connue || l.dateEncaisse >= connue.date) parCode.set(l.code, { agence: l.agence, date: l.dateEncaisse })
  }
  return [...parCode].map(([code, v]) => ({ code, agence: v.agence })).sort((a, b) => a.agence.localeCompare(b.agence, 'fr') || a.code.localeCompare(b.code))
}

export function construireTableauDevise(lignes: readonly EncaisseLigne[], date: string, options: OptionsTableau = {}): TableauDevise {
  const retenues: DeviseEtrangere[] = options.devises && options.devises.length > 0 ? DEVISES_ETRANGERES.filter((d) => options.devises?.includes(d)) : [...DEVISES_ETRANGERES]
  const code = options.code ?? null
  const nbJournees = options.nbJournees ?? NB_JOURNEES_SERIE
  const depuis = options.depuis ?? null

  // Les journées et la « précédente » viennent de TOUT l'historique, jamais du filtre : une
  // agence sans solde hier ne doit pas être comparée à avant-hier comme si de rien n'était.
  const dates = datesDevise(lignes)
  const precedente = datePrecedente(dates, date)
  const deviseLignes = lignes.filter(estDevise).filter((l) => retenues.includes(l.devise))
  const devises = code === null ? deviseLignes : deviseLignes.filter((l) => l.code === code)

  const duJour = devises.filter((l) => l.dateEncaisse === date)
  const dAvant = precedente ? devises.filter((l) => l.dateEncaisse === precedente) : []

  const soldesJour = new Map(duJour.map((l) => [cle(l.code, l.devise), l]))
  const soldesAvant = new Map(dAvant.map((l) => [cle(l.code, l.devise), l]))
  const noms = new Map<string, string>()
  for (const l of [...dAvant, ...duJour]) noms.set(l.code, l.agence)

  // Toutes les positions présentes le jour ou à l'import précédent.
  const positions: PositionDevise[] = []
  for (const k of new Set([...soldesJour.keys(), ...soldesAvant.keys()])) {
    const jour = soldesJour.get(k)
    const avant = soldesAvant.get(k)
    const ref = (jour ?? avant) as EncaisseLigne & { devise: DeviseEtrangere }
    const montant = jour?.montant ?? 0
    const precedent = avant?.montant ?? 0
    const variation = arrondi2(montant - precedent)
    positions.push({
      code: ref.code,
      agence: noms.get(ref.code) ?? ref.agence,
      devise: ref.devise,
      montant,
      precedent,
      variation,
      variationPct: pct(variation, precedent),
    })
  }

  const totalParDate = new Map<string, Record<DeviseEtrangere, number>>()
  for (const l of devises) {
    const t = totalParDate.get(l.dateEncaisse) ?? { EUR: 0, USD: 0, XOF: 0, CHF: 0 }
    t[l.devise] += l.montant
    totalParDate.set(l.dateEncaisse, t)
  }
  const jusquAujourdhui = dates.filter((d) => d <= date)
  // « Depuis » choisit une date de départ ; sinon on garde les N dernières journées. La fin est toujours la journée affichée.
  const taille = depuis ? Math.max(1, jusquAujourdhui.filter((d) => d >= depuis).length) : Math.min(nbJournees, jusquAujourdhui.length)
  const datesSerie = jusquAujourdhui.slice(0, taille).reverse()
  // Une journée de plus en arrière : sans elle, la première variation n'aurait pas de point de départ.
  const datesVariation = jusquAujourdhui.slice(0, taille + 1).reverse()

  const kpis = retenues.map<KpiDevise>((devise) => {
    const detenues = positions.filter((p) => p.devise === devise && p.montant !== 0)
    const total = arrondi2(detenues.reduce((t, p) => t + p.montant, 0))
    const precedentTotal = arrondi2(positions.filter((p) => p.devise === devise).reduce((t, p) => t + p.precedent, 0))
    const variation = arrondi2(total - precedentTotal)
    const toutes = detenues
      .filter((p) => p.montant > 0)
      .sort((a, b) => b.montant - a.montant || a.code.localeCompare(b.code))
      .map<TopAgence>((p) => ({ code: p.code, agence: p.agence, montant: p.montant, part: total > 0 ? p.montant / total : 0 }))
    const top = toutes.slice(0, NB_TOP)
    const sommeTop = top.reduce((t, a) => t + a.montant, 0)
    return {
      devise,
      total,
      precedent: precedentTotal,
      variation,
      variationPct: pct(variation, precedentTotal),
      nbAgences: detenues.length,
      nbAgencesPrecedent: positions.filter((p) => p.devise === devise && p.precedent !== 0).length,
      toutes,
      top,
      autres: arrondi2(total - sommeTop),
      partTop: total > 0 ? sommeTop / total : 0,
      serie: datesSerie.map((d) => ({ date: d, total: arrondi2(totalParDate.get(d)?.[devise] ?? 0) })),
      variations: datesVariation.slice(1).map((d, i) => ({
        date: d,
        variation: arrondi2((totalParDate.get(d)?.[devise] ?? 0) - (totalParDate.get(datesVariation[i])?.[devise] ?? 0)),
      })),
      negatifs: detenues.filter((p) => p.montant < 0).length,
    }
  })

  const agencesMap = new Map<string, LigneAgenceDevise>()
  for (const p of positions) {
    if (p.montant === 0) continue
    const ligne = agencesMap.get(p.code) ?? {
      code: p.code,
      agence: p.agence,
      soldes: { EUR: null, USD: null, XOF: null, CHF: null },
    }
    ligne.soldes[p.devise] = { montant: p.montant, variation: p.variation }
    agencesMap.set(p.code, ligne)
  }
  const agences = [...agencesMap.values()].sort((a, b) => a.agence.localeCompare(b.agence, 'fr') || a.code.localeCompare(b.code))

  const parAmplitude = (a: PositionDevise, b: PositionDevise) =>
    Math.abs(b.variation) - Math.abs(a.variation) || a.code.localeCompare(b.code) || a.devise.localeCompare(b.devise)
  const detenuesJour = positions.filter((p) => p.montant !== 0)
  const xafDuJour = lignes.filter((l) => l.devise === DEVISE_XAF && l.dateEncaisse === date)

  // Rotation : il faut au moins deux journées, et une agence qui ne détient la devise qu'un seul jour
  // (0 → X → 0) n'a pas de rotation, seulement un passage — on ne la classe pas.
  const rotations: RotationDevise[] = []
  if (datesSerie.length >= 2) {
    const dansFenetre = new Set(datesSerie)
    const soldesParPosition = new Map<string, Map<string, number>>()
    for (const l of devises) {
      if (!dansFenetre.has(l.dateEncaisse)) continue
      const k = cle(l.code, l.devise)
      const parDate = soldesParPosition.get(k) ?? new Map<string, number>()
      parDate.set(l.dateEncaisse, (parDate.get(l.dateEncaisse) ?? 0) + l.montant)
      soldesParPosition.set(k, parDate)
    }
    for (const [k, parDate] of soldesParPosition) {
      const soldes = datesSerie.map((d) => parDate.get(d) ?? 0)
      const journeesDetenues = soldes.filter((v) => v !== 0).length
      const moyenne = soldes.reduce((t, v) => t + v, 0) / soldes.length
      if (journeesDetenues < 2 || moyenne <= 0) continue
      const mouvement = soldes.slice(1).reduce((t, v, i) => t + Math.abs(v - soldes[i]), 0)
      const [codeAgence, devise] = k.split('|')
      rotations.push({
        code: codeAgence,
        agence: noms.get(codeAgence) ?? devises.find((l) => l.code === codeAgence)?.agence ?? codeAgence,
        devise: devise as DeviseEtrangere,
        soldeMoyen: arrondi2(moyenne),
        mouvement: arrondi2(mouvement),
        rotation: mouvement / moyenne,
        journeesDetenues,
      })
    }
    rotations.sort((a, b) => b.rotation - a.rotation || b.mouvement - a.mouvement || a.code.localeCompare(b.code) || a.devise.localeCompare(b.devise))
  }

  // Place de l'agence dans le réseau : le classement se fait sur toutes les agences, pas sur la tranche filtrée.
  let reseau: Record<DeviseEtrangere, ReseauDevise> | null = null
  if (code !== null) {
    const duJourReseau = deviseLignes.filter((l) => l.dateEncaisse === date)
    reseau = { EUR: vide(), USD: vide(), XOF: vide(), CHF: vide() }
    for (const devise of retenues) {
      const detenteurs = duJourReseau.filter((l) => l.devise === devise && l.montant !== 0)
      const totalReseau = arrondi2(detenteurs.reduce((t, l) => t + l.montant, 0))
      const soldeAgence = arrondi2(detenteurs.filter((l) => l.code === code).reduce((t, l) => t + l.montant, 0))
      const classement = detenteurs.filter((l) => l.montant > 0).sort((a, b) => b.montant - a.montant)
      const position = classement.findIndex((l) => l.code === code)
      reseau[devise] = {
        totalReseau,
        nbDetentrices: detenteurs.length,
        soldeAgence,
        rang: soldeAgence > 0 && position >= 0 ? position + 1 : null,
        part: totalReseau > 0 ? soldeAgence / totalReseau : null,
      }
    }
  }

  return {
    devises: retenues,
    agence: code === null ? null : { code, agence: noms.get(code) ?? lignes.find((l) => l.code === code)?.agence ?? code },
    reseau,
    date,
    precedente,
    kpis,
    rotations,
    meilleureRotation: rotations[0] ?? null,
    fenetre: datesSerie.length,
    periodeDebut: datesSerie[0] ?? null,
    nbJourneesHistorique: jusquAujourdhui.length,
    agences,
    mouvements: positions.filter((p) => p.variation !== 0).sort(parAmplitude).slice(0, NB_MOUVEMENTS),
    // « Nouvelle » et « soldée » n'ont de sens que face à un import précédent.
    nouvelles: precedente ? positions.filter((p) => p.montant !== 0 && p.precedent === 0).sort(parAmplitude) : [],
    soldees: precedente ? positions.filter((p) => p.montant === 0 && p.precedent !== 0).sort(parAmplitude) : [],
    negatifs: detenuesJour.filter((p) => p.montant < 0).sort((a, b) => a.montant - b.montant),
    plusForte: [...detenuesJour].sort((a, b) => b.montant - a.montant)[0] ?? null,
    plusGrosseVariation: precedente ? ([...positions].sort(parAmplitude).find((p) => p.variation !== 0) ?? null) : null,
    agencesAvecSolde: agences.length,
    agencesXaf: xafDuJour.length > 0 ? new Set(xafDuJour.map((l) => l.code)).size : null,
  }
}
