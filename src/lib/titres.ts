/**
 * Portefeuille titres — compte propre.
 *
 * Backed by the Tresorerie_Portefeuille_Titres_Propre SharePoint list inside
 * Power Apps (same pattern as lib/rbac.ts's users store). Outside Power
 * Apps (local dev has no connector to reach), falls back to a localStorage
 * store so the UI keeps working undeployed. Field names below mirror the
 * "Portefeuille titres" sheet in the source workbook column-for-column —
 * the live list's own columns are plain text/number (generic SharePoint
 * field_N internal names) — field_1=NatureDuTitre, field_2=Emetteur,
 * field_3=CodeIsin, field_4=Montant, field_5=DateDeValeur, field_6=Echeance,
 * field_7=Taux, field_8=PrixAcquisitionPct, field_9=EligibiliteRefinancement,
 * field_10=NatureRefinancement, field_11=MontantEffetCommerce,
 * field_12=MontantGarantie, field_13=ContrepartieDecotePct,
 * field_14=MontantCash, field_15=Contrepartie, field_16=DurationOverride.
 */

import { useEffect, useSyncExternalStore } from 'react'
import { isPowerAppsEnvironment } from './environment'
import { toDateOnlyIso } from './dateColumns'
import { Tresorerie_Portefeuille_Titres_PropreService } from '../generated/services/Tresorerie_Portefeuille_Titres_PropreService'
import type { Tresorerie_Portefeuille_Titres_PropreRead } from '../generated/models/Tresorerie_Portefeuille_Titres_PropreModel'

export type Eligibilite = 'OUI' | 'NON'

/**
 * BTA (Bon du Trésor Assimilable) and OTA (Obligation du Trésor Assimilable)
 * are always eligible for refinancement — a fixed business rule, not
 * something any single record's own EligibiliteRefinancement field should be
 * trusted to get right on its own (imports, manual SharePoint edits, or a
 * stale value from before this rule existed could all disagree). Applied at
 * the read boundary (recordToTitre below, and titresClients.ts's own
 * mapper) so it holds regardless of what's actually stored.
 */
export function isRefinancementEligibleNature(natureDuTitre: string): boolean {
  return /^(bta|ota)$/i.test(natureDuTitre.trim())
}

export interface Titre {
  id: string
  natureDuTitre: string
  emetteur: string
  codeIsin: string
  montant: number
  dateDeValeur: string
  echeance: string
  taux: number
  prixAcquisitionPct: number
  eligibiliteRefinancement: Eligibilite
  natureRefinancement: string
  montantEffetCommerce: number
  montantGarantie: number
  contrepartieDecotePct: number
  montantCash: number
  contrepartie: string
  /** Manual override for the "Duration (en jours)" column — see titresCalc.ts. */
  durationOverride?: number
  /**
   * Date à laquelle la ligne est revenue au portefeuille après un swap.
   *
   * Vide tant que le titre n'a jamais été donné en swap. Au dénouement, la
   * régularisation y inscrit la date de rétrocession de l'opération et remet
   * le montant à son niveau d'origine — la date de valeur initiale, elle,
   * reste intacte. Colonne stockée et non dérivée : elle est aussi saisissable
   * à la main depuis l'écran Portefeuille.
   */
  nouvelleDateValeur?: string
}

const TITRES_STORAGE_KEY = 'treasury-titres'

const DEFAULT_TITRES: Titre[] = []

function loadLocalTitres(): Titre[] {
  if (typeof window === 'undefined') return DEFAULT_TITRES
  try {
    const raw = window.localStorage.getItem(TITRES_STORAGE_KEY)
    if (!raw) return DEFAULT_TITRES
    const parsed = JSON.parse(raw) as Titre[]
    return Array.isArray(parsed) ? parsed : DEFAULT_TITRES
  } catch {
    return DEFAULT_TITRES
  }
}

let titres: Titre[] = isPowerAppsEnvironment() ? [] : loadLocalTitres()

const titreListeners = new Set<() => void>()

function emitTitres() {
  if (!isPowerAppsEnvironment() && typeof window !== 'undefined') {
    window.localStorage.setItem(TITRES_STORAGE_KEY, JSON.stringify(titres))
  }
  titreListeners.forEach((listener) => listener())
}

function subscribeTitres(listener: () => void) {
  titreListeners.add(listener)
  return () => titreListeners.delete(listener)
}

function getTitresSnapshot() {
  return titres
}

function recordToTitre(record: Tresorerie_Portefeuille_Titres_PropreRead): Titre | null {
  if (
    record.ID === undefined ||
    !record.field_1 ||
    record.field_4 === undefined ||
    !record.field_5 ||
    !record.field_6 ||
    record.field_7 === undefined ||
    record.field_8 === undefined
  ) {
    // Une ligne écartée ici disparaît du tableau et des totaux. On le dit,
    // plutôt que de la laisser s'évanouir : c'est ainsi qu'une ligne créée par
    // un titre reçu en swap, sans nature ni échéance, était restée invisible.
    console.warn('Tresorerie_Portefeuille_Titres_Propre : ligne ignorée, champ obligatoire manquant', {
      id: record.ID,
      codeIsin: record.field_3,
      nature: record.field_1,
      montant: record.field_4,
      dateDeValeur: record.field_5,
      echeance: record.field_6,
      taux: record.field_7,
      prixAcquisition: record.field_8,
    })
    return null
  }
  return {
    id: String(record.ID),
    natureDuTitre: record.field_1,
    emetteur: record.field_2 ?? '',
    codeIsin: record.field_3 ?? '',
    montant: record.field_4,
    // field_5/6 are typed date-time on the live list, despite this file's
    // own doc comment above — they round-trip as full ISO datetimes, which
    // breaks every date util in this app that assumes plain YYYY-MM-DD.
    dateDeValeur: toDateOnlyIso(record.field_5),
    echeance: toDateOnlyIso(record.field_6),
    taux: record.field_7,
    prixAcquisitionPct: record.field_8,
    eligibiliteRefinancement: isRefinancementEligibleNature(record.field_1) || record.field_9 === 'OUI' ? 'OUI' : 'NON',
    natureRefinancement: record.field_10 ?? '',
    montantEffetCommerce: record.field_11 ?? 0,
    montantGarantie: record.field_12 ?? 0,
    contrepartieDecotePct: record.field_13 ?? 0,
    montantCash: record.field_14 ?? 0,
    contrepartie: record.field_15 ?? '',
    durationOverride: record.field_16,
    nouvelleDateValeur: record.NouvelleDateValeur ? toDateOnlyIso(record.NouvelleDateValeur) : undefined,
  }
}

function titreToPayload(input: Omit<Titre, 'id'>) {
  return {
    Title: `${input.natureDuTitre} ${input.codeIsin || input.emetteur}`.trim(),
    field_1: input.natureDuTitre,
    field_2: input.emetteur,
    field_3: input.codeIsin,
    field_4: input.montant,
    field_5: input.dateDeValeur,
    field_6: input.echeance,
    field_7: input.taux,
    field_8: input.prixAcquisitionPct,
    field_9: input.eligibiliteRefinancement,
    field_10: input.natureRefinancement,
    field_11: input.montantEffetCommerce,
    field_12: input.montantGarantie,
    field_13: input.contrepartieDecotePct,
    field_14: input.montantCash,
    field_15: input.contrepartie,
    field_16: input.durationOverride,
    NouvelleDateValeur: input.nouvelleDateValeur || undefined,
  }
}

let titresLoadPromise: Promise<void> | null = null

async function reloadTitresFromSharePoint(): Promise<void> {
  if (!isPowerAppsEnvironment()) return

  const records: Tresorerie_Portefeuille_Titres_PropreRead[] = []
  let skipToken: string | undefined
  let pageCount = 0
  const MAX_PAGES = 50

  try {
    do {
      // top set explicitly — left to the connector's own default it lands
      // around ~100/page (see editHistoryLoader.ts, where this was first
      // diagnosed), silently truncating any list past that.
      const result = await Tresorerie_Portefeuille_Titres_PropreService.getAll({ top: 5000, skipToken })
      if (!result.success) {
        console.error('Failed to load Tresorerie_Portefeuille_Titres_Propre', result.error)
        break
      }
      records.push(...(result.data ?? []))
      skipToken = result.skipToken
      pageCount += 1
    } while (skipToken && pageCount < MAX_PAGES)

    if (skipToken && pageCount >= MAX_PAGES) {
      console.error('Tresorerie_Portefeuille_Titres_Propre: aborted pagination after', MAX_PAGES, 'pages — possible stuck skipToken')
    }
  } catch (err) {
    console.error('Failed to load Tresorerie_Portefeuille_Titres_Propre', err)
  }

  titres = records.map(recordToTitre).filter((t): t is Titre => t !== null)
  console.log('[TITRES] relecture portefeuille propre', {
    lignesSharePoint: records.length,
    lignesConservees: titres.length,
    lignesIgnorees: records.length - titres.length,
    pages: pageCount,
  })
  emitTitres()
}

function ensureTitresLoaded(): Promise<void> {
  if (!isPowerAppsEnvironment()) return Promise.resolve()
  if (!titresLoadPromise) titresLoadPromise = reloadTitresFromSharePoint()
  return titresLoadPromise
}

void ensureTitresLoaded()

/** All securities, kept in sync across every component using it. */
export function useTitres(): Titre[] {
  useEffect(() => {
    void ensureTitresLoaded()
  }, [])
  return useSyncExternalStore(subscribeTitres, getTitresSnapshot, () => DEFAULT_TITRES)
}

function generateId(): string {
  return `tit-${Math.random().toString(36).slice(2, 10)}`
}

/**
 * `skipReload` is for bulk-import callers only: doing a full list refetch
 * after every single row (as this always did before) turns an N-row import
 * into N creates + N full-list-refetches, sequentially — painfully slow,
 * and easy to mistake for "the import silently lost my data" if you
 * navigate away before that chain finishes. Batch callers should pass
 * `skipReload: true` in their loop and call `refreshTitres()` once at the
 * end instead.
 */
export async function upsertTitre(
  input: Omit<Titre, 'id'> & { id?: string },
  options?: { skipReload?: boolean },
): Promise<void> {
  if (!isPowerAppsEnvironment()) {
    if (input.id) {
      titres = titres.map((t) => (t.id === input.id ? { ...t, ...input, id: t.id } : t))
    } else {
      titres = [...titres, { ...input, id: generateId() }]
    }
    emitTitres()
    return
  }

  const payload = titreToPayload(input)
  console.log(`[TITRES] ${input.id ? 'mise à jour' : 'création'} d'une ligne du portefeuille propre`, {
    id: input.id,
    payload,
  })
  const result = input.id
    ? await Tresorerie_Portefeuille_Titres_PropreService.update(input.id, payload)
    : await Tresorerie_Portefeuille_Titres_PropreService.create(payload)
  console.log('[TITRES] réponse SharePoint', {
    succes: result.success,
    idCree: (result as { data?: { ID?: number } }).data?.ID,
    erreur: result.success ? undefined : result.error,
  })

  if (!result.success) {
    console.error('Tresorerie_Portefeuille_Titres_Propre write rejected', result.error)
    throw new Error("L'enregistrement du titre a échoué. Veuillez réessayer.")
  }
  if (!options?.skipReload) {
    await reloadTitresFromSharePoint()
    const code = (input.codeIsin ?? '').trim().toUpperCase()
    const retrouvee = titres.find((t) => t.codeIsin.trim().toUpperCase() === code)
    console.log('[TITRES] ligne retrouvée après relecture ?', {
      codeIsin: code,
      retrouvee: !!retrouvee,
      montant: retrouvee?.montant,
    })
  }
}

/** For bulk-import callers that passed `skipReload: true` to upsertTitre — refetches once after the whole batch. No-op outside Power Apps. */
export async function refreshTitres(): Promise<void> {
  await reloadTitresFromSharePoint()
}

export async function removeTitre(id: string): Promise<void> {
  if (!isPowerAppsEnvironment()) {
    titres = titres.filter((t) => t.id !== id)
    emitTitres()
    return
  }

  try {
    await Tresorerie_Portefeuille_Titres_PropreService.delete(id)
  } catch (err) {
    console.error('Failed to delete from Tresorerie_Portefeuille_Titres_Propre', err)
  }
  await reloadTitresFromSharePoint()
}