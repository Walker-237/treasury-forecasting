/**
 * Opérations sur titres — swap, achat/vente ferme, emprunt/prêt de titre,
 * pension livrée.
 *
 * Les quatre feuilles « Swap des Titres », « Achat et Vente », « EMPRUNTS ET
 * PRETS DE TITRE » et les blocs « PENSION LIVREE » du classeur ne sont pas
 * quatre modèles de données distincts : ce sont quatre vues d'une même ligne
 * d'opération, discriminées par la colonne « SENS DE L'OPERATION ». La
 * feuille « EMPRUNTS ET PRETS DE TITRE » porte d'ailleurs le jeu de colonnes
 * complet dont les deux autres sont des sous-ensembles. Un seul store est
 * donc tenu ici, et OperationsTitresPage en projette la famille demandée
 * (voir FAMILLE_PAR_SENS ci-dessous).
 *
 * Rattachement au portefeuille : `codeValeur` est le code ISIN du titre
 * concerné, la même clé que Titre.codeIsin. C'est ce rattachement qui rend le
 * titre indisponible dans « Portefeuille titres » — voir
 * indisponibiliteParCodeIsin().
 *
 * Persistance : localStorage uniquement pour l'instant. Aucune liste
 * SharePoint « Tresorerie_Operations_Titres » (ancien commentaire : la liste n'existait pas encore côté Power
 * Apps, donc aucun service n'est généré dans src/generated. Le jour où elle
 * est créée, le branchement se fait exactement comme lib/obligations.ts
 * (recordToX / xToPayload + reload paginé) ; le mapping de colonnes visé est
 * noté dans operationsTitresTemplateIO.ts.
 */

import { useEffect, useSyncExternalStore } from 'react'
import { isPowerAppsEnvironment } from './environment'
import { toDateOnlyIso } from './dateColumns'
import { Tresorerie_Operations_TitresService } from '../generated/services/Tresorerie_Operations_TitresService'
import type { Tresorerie_Operations_TitresRead } from '../generated/models/Tresorerie_Operations_TitresModel'

export type FamilleOperationTitre = 'swap' | 'achat-vente' | 'pension'

export type SensOperationTitre =
  | 'ACHAT TEMPORAIRE'
  | 'VENTE TEMPORAIRE'
  | 'ACHAT DEFINITIF'
  | 'VENTE DEFINITIVE'
  | 'MISE EN PENSION'
  | 'PRISE EN PENSION'

/**
 * Pour chaque sens : la famille (donc l'onglet qui l'affiche), le motif
 * d'indisponibilité affiché dans le portefeuille, et `temporaire` — vrai
 * quand le titre revient au bilan à la date de rétrocession, faux quand il
 * en sort définitivement.
 */
export const SENS_META: Record<
  SensOperationTitre,
  { famille: FamilleOperationTitre; motif: string; temporaire: boolean }
> = {
  'ACHAT TEMPORAIRE': { famille: 'swap', motif: 'Swappé (achat temporaire)', temporaire: true },
  'VENTE TEMPORAIRE': { famille: 'swap', motif: 'Swappé (vente temporaire)', temporaire: true },
  'ACHAT DEFINITIF': { famille: 'achat-vente', motif: 'Acheté (ferme)', temporaire: false },
  'VENTE DEFINITIVE': { famille: 'achat-vente', motif: 'Cédé (vente ferme)', temporaire: false },
  'MISE EN PENSION': { famille: 'pension', motif: 'Collatéralisé (mis en pension)', temporaire: true },
  'PRISE EN PENSION': { famille: 'pension', motif: 'Collatéralisé (pris en pension)', temporaire: true },
}

/**
 * Sens qui font SORTIR un titre du bilan — les seuls pour lesquels le titre
 * doit déjà figurer au portefeuille compte propre, et les seuls qui peuvent le
 * rendre indisponible.
 *
 * Les quatre autres sens font ENTRER un titre que la Banque ne détient pas
 * encore : un achat, un emprunt de titre ou une prise en pension portent sur
 * un code qui n'est pas au portefeuille au moment de la saisie. Imposer la
 * sélection dans le portefeuille pour ces sens rendrait leur enregistrement
 * impossible ; le code valeur y reste donc libre, et le portefeuille ne sert
 * qu'à préremplir ce qu'il connaît.
 */
export const SENS_SORTANT: Record<SensOperationTitre, boolean> = {
  'VENTE TEMPORAIRE': true,
  'VENTE DEFINITIVE': true,
  'MISE EN PENSION': true,
  'ACHAT TEMPORAIRE': false,
  'ACHAT DEFINITIF': false,
  'PRISE EN PENSION': false,
}

export const SENS_PAR_FAMILLE: Record<FamilleOperationTitre, SensOperationTitre[]> = {
  swap: ['ACHAT TEMPORAIRE', 'VENTE TEMPORAIRE'],
  'achat-vente': ['VENTE DEFINITIVE'],
  pension: ['MISE EN PENSION', 'PRISE EN PENSION'],
}

export const LIBELLE_FAMILLE: Record<FamilleOperationTitre, string> = {
  swap: 'Swap des titres',
  'achat-vente': 'Vente de titres',
  pension: 'Pension livrée',
}

export interface OperationTitre {
  id: string
  sens: SensOperationTitre
  /** CODE VALEUR — code ISIN du titre, clé de rattachement au portefeuille. */
  codeValeur: string
  /** NATURE — BTA, OTA, OBLIGATIONS… */
  nature: string
  emetteur: string
  contrepartieVendeur: string
  contrepartieAcheteur: string
  /** Date d'échéance du titre lui-même (pas de l'opération). */
  echeanceTitre: string
  /** MONTANT DE L'OPERATION, en FCFA. */
  montant: number
  /** TAUX D'INTERET du titre, en points de pourcentage (5,75 pour 5,75 %). */
  taux: number
  /** PRIX D'ACQUISITION, en points de pourcentage (90 pour 0,90). */
  prixAcquisitionPct: number
  /** PRIX/TAUX DE L'OPERATION, en points de pourcentage (95 pour 0,95). */
  prixOperationPct: number
  /** Date de valeur de l'opération. */
  dateValeur: string
  /** DERNIERE DATE D'ANNIVERSAIRE DU TITRE. */
  derniereDateAnniversaire: string
  /**
   * Date de rétrocession / dénouement — n'a de sens que pour un sens
   * temporaire (swap, prêt/emprunt, pension). Vide = opération ouverte sans
   * terme convenu : le titre reste indisponible tant qu'elle n'est pas
   * renseignée ou l'opération supprimée.
   */
  dateRetrocession?: string
  /**
   * Décote appliquée au collatéral, en points de pourcentage. Propre à la
   * pension livrée : le cash échangé est inférieur à la valeur du titre livré.
   */
  decotePct?: number
  /** Espèces effectivement échangées, après décote. Pension livrée uniquement. */
  montantCash?: number
  /**
   * Vrai une fois le retour du titre effectivement appliqué au portefeuille.
   *
   * Power Apps n'a pas d'ordonnanceur : le retour est régularisé au chargement
   * de l'application, par regulariserRetrocessions(). Sans cette marque, le
   * montant serait recrédité à chaque ouverture.
   */
  denouee?: boolean
  commentaire?: string
}

const STORAGE_KEY = 'treasury-operations-titres'

function loadLocal(): OperationTitre[] {
  if (typeof window === 'undefined') return []
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw) as OperationTitre[]
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

let operations: OperationTitre[] = isPowerAppsEnvironment() ? [] : loadLocal()
const listeners = new Set<() => void>()

function emit() {
  if (!isPowerAppsEnvironment() && typeof window !== 'undefined') {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(operations))
  }
  listeners.forEach((listener) => listener())
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

function getSnapshot() {
  return operations
}

/**
 * Correspondance avec les colonnes de la liste SharePoint.
 *
 * La liste a été créée par import CSV, d'où des noms internes en field_N pour
 * la plupart des colonnes ; seules DecotePct et MontantCash ont conservé un
 * nom explicite. L'ordre suit celui du modèle généré :
 *   Title    = codeValeur            field_8  = taux
 *   field_1  = sens                  field_9  = prixAcquisitionPct
 *   field_2  = nature                field_10 = prixOperationPct
 *   field_3  = emetteur              field_11 = dateValeur
 *   field_4  = contrepartieVendeur   field_12 = derniereDateAnniversaire
 *   field_5  = contrepartieAcheteur  field_13 = dateRetrocession
 *   field_6  = echeanceTitre         field_14 = commentaire
 *   field_7  = montant               DecotePct / MontantCash = pension livrée
 */
function recordToOperation(record: Tresorerie_Operations_TitresRead): OperationTitre | null {
  // Un enregistrement sans sens ou sans code valeur ne peut être rattaché à
  // rien : il est écarté plutôt que chargé à moitié.
  if (record.ID === undefined || !record.Title || !record.field_1) return null
  const sens = record.field_1 as SensOperationTitre
  if (!SENS_META[sens]) return null

  return {
    id: String(record.ID),
    sens,
    codeValeur: record.Title,
    nature: record.field_2 ?? '',
    emetteur: record.field_3 ?? '',
    contrepartieVendeur: record.field_4 ?? '',
    contrepartieAcheteur: record.field_5 ?? '',
    echeanceTitre: record.field_6 ? toDateOnlyIso(record.field_6) : '',
    montant: record.field_7 ?? 0,
    taux: record.field_8 ?? 0,
    prixAcquisitionPct: record.field_9 ?? 100,
    prixOperationPct: record.field_10 ?? 100,
    dateValeur: record.field_11 ? toDateOnlyIso(record.field_11) : '',
    derniereDateAnniversaire: record.field_12 ? toDateOnlyIso(record.field_12) : '',
    dateRetrocession: record.field_13 ? toDateOnlyIso(record.field_13) : undefined,
    decotePct: record.DecotePct ?? undefined,
    montantCash: record.MontantCash ?? undefined,
    commentaire: record.field_14 ?? '',
    denouee: record.Denouee ?? false,
  }
}

function operationToPayload(input: Omit<OperationTitre, 'id'>) {
  return {
    Title: input.codeValeur,
    field_1: input.sens,
    field_2: input.nature,
    field_3: input.emetteur,
    field_4: input.contrepartieVendeur,
    field_5: input.contrepartieAcheteur,
    field_6: input.echeanceTitre,
    field_7: input.montant,
    field_8: input.taux,
    field_9: input.prixAcquisitionPct,
    field_10: input.prixOperationPct,
    field_11: input.dateValeur,
    field_12: input.derniereDateAnniversaire,
    field_13: input.dateRetrocession ?? '',
    field_14: input.commentaire,
    DecotePct: input.decotePct,
    MontantCash: input.montantCash,
    // N'est envoyé que lorsqu'il vaut vrai. À la création, SharePoint applique
    // sa valeur par défaut (non), et l'écriture ne dépend donc pas de
    // l'existence de la colonne : seule la régularisation des rétrocessions en
    // a besoin.
    ...(input.denouee ? { Denouee: true } : {}),
  }
}

let loadPromise: Promise<void> | null = null

async function reloadFromSharePoint(): Promise<void> {
  if (!isPowerAppsEnvironment()) return

  const records: Tresorerie_Operations_TitresRead[] = []
  let skipToken: string | undefined
  let pageCount = 0
  const MAX_PAGES = 50

  try {
    do {
      // top explicite : laissé au défaut du connecteur, la pagination tronque
      // silencieusement autour de la centaine de lignes.
      const result = await Tresorerie_Operations_TitresService.getAll({ top: 5000, skipToken })
      if (!result.success) {
        console.error('Failed to load Tresorerie_Operations_Titres', result.error)
        break
      }
      records.push(...(result.data ?? []))
      skipToken = result.skipToken
      pageCount += 1
    } while (skipToken && pageCount < MAX_PAGES)

    if (skipToken && pageCount >= MAX_PAGES) {
      console.error('Tresorerie_Operations_Titres: pagination interrompue après', MAX_PAGES, 'pages')
    }
  } catch (err) {
    console.error('Failed to load Tresorerie_Operations_Titres', err)
  }

  operations = records.map(recordToOperation).filter((o): o is OperationTitre => o !== null)
  emit()
}

function ensureLoaded(): Promise<void> {
  if (!isPowerAppsEnvironment()) return Promise.resolve()
  if (!loadPromise) loadPromise = reloadFromSharePoint()
  return loadPromise
}

void ensureLoaded()

/** Toutes les opérations sur titres, tenues à jour dans chaque composant qui les lit. */
export function useOperationsTitres(): OperationTitre[] {
  useEffect(() => {
    void ensureLoaded()
  }, [])
  return useSyncExternalStore(subscribe, getSnapshot, () => [])
}

function generateId(): string {
  return `opt-${Math.random().toString(36).slice(2, 10)}`
}

/**
 * `skipReload` n'a pas d'effet tant que le store est purement local ; il est
 * accepté pour que les appelants d'import en masse s'écrivent déjà comme
 * ceux de titres.ts / obligations.ts et n'aient rien à changer le jour du
 * branchement SharePoint.
 */
export async function upsertOperationTitre(
  input: Omit<OperationTitre, 'id'> & { id?: string },
  options?: { skipReload?: boolean },
): Promise<void> {
  if (!isPowerAppsEnvironment()) {
    if (input.id) {
      operations = operations.map((o) => (o.id === input.id ? { ...o, ...input, id: o.id } : o))
    } else {
      operations = [...operations, { ...input, id: generateId() }]
    }
    emit()
    return
  }

  const payload = operationToPayload(input)
  const result = input.id
    ? await Tresorerie_Operations_TitresService.update(input.id, payload)
    : await Tresorerie_Operations_TitresService.create(payload)

  if (!result.success) {
    console.error('Tresorerie_Operations_Titres write rejected', result.error)
    throw new Error("L'enregistrement de l'opération a échoué. Veuillez réessayer.")
  }
  if (!options?.skipReload) await reloadFromSharePoint()
}

export async function removeOperationTitre(id: string): Promise<void> {
  if (!isPowerAppsEnvironment()) {
    operations = operations.filter((o) => o.id !== id)
    emit()
    return
  }

  try {
    await Tresorerie_Operations_TitresService.delete(id)
  } catch (err) {
    console.error('Failed to delete from Tresorerie_Operations_Titres', err)
  }
  await reloadFromSharePoint()

  // Le service généré ignore le résultat de la suppression : un refus de
  // SharePoint (400) ne lève aucune exception. La seule preuve fiable est
  // l'absence de l'enregistrement après relecture.
  if (operations.some((o) => o.id === id)) {
    console.error('[TITRES] suppression refusée par SharePoint — opération toujours présente', { id })
    throw new Error("La suppression a été refusée par SharePoint : l'opération est toujours présente.")
  }
}

/** Relit la liste. Appelé une fois en fin d'import en masse, les lignes ayant été écrites avec `skipReload`. Sans effet hors Power Apps. */
export async function refreshOperationsTitres(): Promise<void> {
  await reloadFromSharePoint()
}

// --- Indisponibilité ------------------------------------------------------

export interface Indisponibilite {
  motif: string
  sens: SensOperationTitre
  /** Date de retour attendue ; undefined pour une sortie définitive ou une opération sans terme. */
  dateRetour?: string
  temporaire: boolean
  operationId: string
}

/**
 * Une opération engage le titre à partir de sa date de valeur, et cesse de
 * l'engager une fois la date de rétrocession passée (opération temporaire
 * dénouée). Une vente ferme ne se dénoue jamais : le titre reste sorti.
 */
export function operationEngageTitre(op: OperationTitre, dateRefIso: string): boolean {
  if (op.dateValeur && op.dateValeur > dateRefIso) return false
  const meta = SENS_META[op.sens]
  if (!meta.temporaire) return true
  if (!op.dateRetrocession) return true
  return op.dateRetrocession > dateRefIso
}

/**
 * Index « code ISIN -> indisponibilité » à la date donnée, consommé par
 * Portefeuille titres. Quand plusieurs opérations engagent le même titre, la
 * plus récente par date de valeur l'emporte pour l'affichage du motif.
 */
export function indisponibiliteParCodeIsin(
  ops: readonly OperationTitre[],
  dateRefIso: string,
): Map<string, Indisponibilite> {
  const index = new Map<string, Indisponibilite>()
  const actives = ops
    .filter((op) => op.codeValeur.trim() !== '' && operationEngageTitre(op, dateRefIso))
    .sort((a, b) => a.dateValeur.localeCompare(b.dateValeur))

  for (const op of actives) {
    const meta = SENS_META[op.sens]
    index.set(op.codeValeur.trim().toUpperCase(), {
      motif: meta.motif,
      sens: op.sens,
      temporaire: meta.temporaire,
      dateRetour: meta.temporaire ? op.dateRetrocession : undefined,
      operationId: op.id,
    })
  }
  return index
}