/**
 * Remboursement des titres — feuille « Remboursement Titres » du classeur.
 *
 * Rien n'est recopié d'un onglet à l'autre : la liste est DÉRIVÉE du
 * portefeuille. Un titre y entre dès que sa date d'échéance est atteinte,
 * sans action de l'utilisateur et sans tâche de fond — ce qui compte, parce
 * qu'une application Power Apps de ce type n'a pas d'ordonnanceur : un
 * « déplacement » réellement écrit en base au jour J supposerait quelqu'un ou
 * quelque chose pour l'exécuter ce jour-là, alors qu'une dérivation est
 * exacte à chaque ouverture de l'écran, y compris après trois semaines sans
 * connexion.
 *
 * Seul est stocké ce qui ne se déduit pas du titre : le montant effectivement
 * remboursé et la date de règlement (colonne « REMBOURSEMENT » de la
 * feuille), tenus dans un petit store de surcharges indexé par identifiant de
 * titre. Un titre non encore réglé sort donc avec remboursement = 0 et le
 * statut « À rembourser », exactement comme la ligne 2 du classeur.
 */

import { useEffect, useSyncExternalStore } from 'react'
import { dateDiff } from './formulas/excel'
import type { Titre } from './titres'

export type StatutRemboursement = 'À rembourser' | 'Partiellement remboursé' | 'Remboursé'

export interface RemboursementSurcharge {
  /** Identifiant du titre concerné (Titre.id). */
  titreId: string
  /** Montant effectivement remboursé, en FCFA. */
  remboursement: number
  /** Date de règlement effectif, ISO. Vide tant que rien n'est réglé. */
  dateReglement?: string
  commentaire?: string
}

export interface LigneRemboursement {
  /** Identifiant du titre — sert aussi d'identifiant de ligne (sélection, suppression de surcharge). */
  id: string
  codeIsin: string
  libelle: string
  nature: string
  emetteur: string
  montantInitial: number
  remboursement: number
  /** Reste dû = montant initial − remboursement. */
  resteDu: number
  /** MATURITE DU TITRE : échéance − date de valeur, en jours. */
  maturiteJours: number
  dateValeurInitiale: string
  dateFinEcheance: string
  /** Prochaine date anniversaire du coupon ; vide une fois le titre échu. */
  prochaineDateAnniversaire: string | null
  statut: StatutRemboursement
  /** Jours écoulés depuis l'échéance — négatif si l'échéance est à venir. */
  joursDepuisEcheance: number
  dateReglement?: string
  commentaire?: string
}

const STORAGE_KEY = 'treasury-remboursements-titres'

function loadLocal(): RemboursementSurcharge[] {
  if (typeof window === 'undefined') return []
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw) as RemboursementSurcharge[]
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

let surcharges: RemboursementSurcharge[] = loadLocal()
const listeners = new Set<() => void>()

function emit() {
  if (typeof window !== 'undefined') {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(surcharges))
  }
  listeners.forEach((listener) => listener())
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

function getSnapshot() {
  return surcharges
}

export function useRemboursementSurcharges(): RemboursementSurcharge[] {
  useEffect(() => {}, [])
  return useSyncExternalStore(subscribe, getSnapshot, () => [])
}

export async function upsertRemboursement(input: RemboursementSurcharge): Promise<void> {
  const existe = surcharges.some((s) => s.titreId === input.titreId)
  surcharges = existe
    ? surcharges.map((s) => (s.titreId === input.titreId ? { ...s, ...input } : s))
    : [...surcharges, input]
  emit()
}

/** Remet une ligne à l'état « À rembourser » : la ligne elle-même ne disparaît pas — elle est dérivée du titre. */
export async function removeRemboursement(titreId: string): Promise<void> {
  surcharges = surcharges.filter((s) => s.titreId !== titreId)
  emit()
}

// --- Dérivation -----------------------------------------------------------

/**
 * Prochaine date anniversaire du coupon après `dateRefIso`, construite sur le
 * jour/mois de la date de valeur. Rend null si le titre est déjà échu — le
 * classeur laisse la cellule vide dans ce cas.
 */
export function prochaineDateAnniversaire(
  dateDeValeurIso: string,
  echeanceIso: string,
  dateRefIso: string,
): string | null {
  if (!dateDeValeurIso || !echeanceIso) return null
  if (echeanceIso <= dateRefIso) return null

  const [, mois, jour] = dateDeValeurIso.split('-')
  const anneeRef = Number(dateRefIso.slice(0, 4))
  for (let annee = anneeRef; annee <= anneeRef + 1; annee += 1) {
    const candidate = `${annee}-${mois}-${jour}`
    if (candidate > dateRefIso && candidate <= echeanceIso) return candidate
  }
  return null
}

function statutDe(montantInitial: number, remboursement: number): StatutRemboursement {
  if (remboursement <= 0) return 'À rembourser'
  if (remboursement >= montantInitial) return 'Remboursé'
  return 'Partiellement remboursé'
}

/**
 * Libellé de la feuille « Remboursement Titres » — le classeur y écrit
 * « GA2K00000025 OTA 4 ANS 5,75% 11 MARS 2026 », soit code + nature + durée
 * en années + taux + échéance. Reconstruit ici plutôt que saisi, pour qu'un
 * titre modifié dans le portefeuille ne laisse pas un libellé périmé.
 */
export function libelleRemboursement(titre: Titre): string {
  const anneesEntieres = Math.round(dateDiff(titre.dateDeValeur, titre.echeance) / 365)
  const taux = titre.taux.toLocaleString('fr-FR', { maximumFractionDigits: 3 })
  const echeance = new Date(`${titre.echeance}T00:00:00Z`)
    .toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
    .toUpperCase()
  return `${titre.codeIsin} ${titre.natureDuTitre} ${anneesEntieres} AN${anneesEntieres > 1 ? 'S' : ''} ${taux}% ${echeance}`.trim()
}

/**
 * Construit les lignes de remboursement à la date d'arrêté donnée.
 *
 * `horizonJours` élargit la sélection aux titres qui arrivent à échéance dans
 * les N jours à venir, de façon à pouvoir préparer les règlements sans
 * attendre le jour J. À 0, seuls les titres déjà échus ressortent.
 */
export function construireLignesRemboursement(
  titres: readonly Titre[],
  surchargesArg: readonly RemboursementSurcharge[],
  dateRefIso: string,
  horizonJours = 0,
): LigneRemboursement[] {
  const parTitre = new Map(surchargesArg.map((s) => [s.titreId, s]))

  return titres
    .filter((t) => {
      if (!t.echeance) return false
      return dateDiff(t.echeance, dateRefIso) >= -horizonJours
    })
    .map((t) => {
      const surcharge = parTitre.get(t.id)
      const remboursement = surcharge?.remboursement ?? 0
      return {
        id: t.id,
        codeIsin: t.codeIsin,
        libelle: libelleRemboursement(t),
        nature: t.natureDuTitre,
        emetteur: t.emetteur,
        montantInitial: t.montant,
        remboursement,
        resteDu: t.montant - remboursement,
        maturiteJours: dateDiff(t.dateDeValeur, t.echeance),
        dateValeurInitiale: t.dateDeValeur,
        dateFinEcheance: t.echeance,
        prochaineDateAnniversaire: prochaineDateAnniversaire(t.dateDeValeur, t.echeance, dateRefIso),
        statut: statutDe(t.montant, remboursement),
        joursDepuisEcheance: dateDiff(t.echeance, dateRefIso),
        dateReglement: surcharge?.dateReglement,
        commentaire: surcharge?.commentaire,
      }
    })
    .sort((a, b) => b.dateFinEcheance.localeCompare(a.dateFinEcheance))
}
