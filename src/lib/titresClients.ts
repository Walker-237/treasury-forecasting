/**
 * Portefeuille titres — compte clients.
 *
 * Backed by the Tresorerie_Portefeuille_Titres_Clients SharePoint list
 * inside Power Apps — fully separate list from lib/titres.ts's compte
 * propre, so the two can never accidentally merge or leak into each
 * other's totals/exports. Outside Power Apps, falls back to a localStorage
 * store. Same column mapping as compte propre (same list shape) —
 * field_1=NatureDuTitre, field_2=Emetteur, field_3=CodeIsin, field_4=Montant,
 * field_5=DateDeValeur, field_6=Echeance, field_7=Taux,
 * field_8=PrixAcquisitionPct, field_9=EligibiliteRefinancement,
 * field_10=NatureRefinancement, field_11=MontantEffetCommerce,
 * field_12=MontantGarantie, field_13=ContrepartieDecotePct,
 * field_14=MontantCash, field_15=Contrepartie, field_16=DurationOverride.
 */

import { useEffect, useSyncExternalStore } from 'react'
import { isPowerAppsEnvironment } from './environment'
import { toDateOnlyIso } from './dateColumns'
import { Tresorerie_Portefeuille_Titres_ClientsService } from '../generated/services/Tresorerie_Portefeuille_Titres_ClientsService'
import type { Tresorerie_Portefeuille_Titres_ClientsRead } from '../generated/models/Tresorerie_Portefeuille_Titres_ClientsModel'
import { isRefinancementEligibleNature, type Titre } from './titres'

const TITRES_CLIENTS_STORAGE_KEY = 'treasury-titres-clients'

const DEFAULT_TITRES_CLIENTS: Titre[] = []

function loadLocalTitresClients(): Titre[] {
  if (typeof window === 'undefined') return DEFAULT_TITRES_CLIENTS
  try {
    const raw = window.localStorage.getItem(TITRES_CLIENTS_STORAGE_KEY)
    if (!raw) return DEFAULT_TITRES_CLIENTS
    const parsed = JSON.parse(raw) as Titre[]
    return Array.isArray(parsed) ? parsed : DEFAULT_TITRES_CLIENTS
  } catch {
    return DEFAULT_TITRES_CLIENTS
  }
}

let titresClients: Titre[] = isPowerAppsEnvironment() ? [] : loadLocalTitresClients()

const titreClientListeners = new Set<() => void>()

function emitTitresClients() {
  if (!isPowerAppsEnvironment() && typeof window !== 'undefined') {
    window.localStorage.setItem(TITRES_CLIENTS_STORAGE_KEY, JSON.stringify(titresClients))
  }
  titreClientListeners.forEach((listener) => listener())
}

function subscribeTitresClients(listener: () => void) {
  titreClientListeners.add(listener)
  return () => titreClientListeners.delete(listener)
}

function getTitresClientsSnapshot() {
  return titresClients
}

function recordToTitre(record: Tresorerie_Portefeuille_Titres_ClientsRead): Titre | null {
  if (
    record.ID === undefined ||
    !record.field_1 ||
    record.field_4 === undefined ||
    !record.field_5 ||
    !record.field_6 ||
    record.field_7 === undefined ||
    record.field_8 === undefined
  )
    return null
  return {
    id: String(record.ID),
    natureDuTitre: record.field_1,
    emetteur: record.field_2 ?? '',
    codeIsin: record.field_3 ?? '',
    montant: record.field_4,
    // field_5/6 are typed date-time on the live list — see titres.ts's
    // identical comment for why this normalization is needed.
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

let titresClientsLoadPromise: Promise<void> | null = null

async function reloadTitresClientsFromSharePoint(): Promise<void> {
  if (!isPowerAppsEnvironment()) return

  const records: Tresorerie_Portefeuille_Titres_ClientsRead[] = []
  let skipToken: string | undefined
  let pageCount = 0
  const MAX_PAGES = 50

  try {
    do {
      // top set explicitly — left to the connector's own default it lands
      // around ~100/page (see editHistoryLoader.ts, where this was first
      // diagnosed), silently truncating any list past that.
      const result = await Tresorerie_Portefeuille_Titres_ClientsService.getAll({ top: 5000, skipToken })
      if (!result.success) {
        console.error('Failed to load Tresorerie_Portefeuille_Titres_Clients', result.error)
        break
      }
      records.push(...(result.data ?? []))
      skipToken = result.skipToken
      pageCount += 1
    } while (skipToken && pageCount < MAX_PAGES)

    if (skipToken && pageCount >= MAX_PAGES) {
      console.error('Tresorerie_Portefeuille_Titres_Clients: aborted pagination after', MAX_PAGES, 'pages — possible stuck skipToken')
    }
  } catch (err) {
    console.error('Failed to load Tresorerie_Portefeuille_Titres_Clients', err)
  }

  titresClients = records.map(recordToTitre).filter((t): t is Titre => t !== null)
  emitTitresClients()
}

function ensureTitresClientsLoaded(): Promise<void> {
  if (!isPowerAppsEnvironment()) return Promise.resolve()
  if (!titresClientsLoadPromise) titresClientsLoadPromise = reloadTitresClientsFromSharePoint()
  return titresClientsLoadPromise
}

void ensureTitresClientsLoaded()

/** All compte-clients securities, kept in sync across every component using it. */
export function useTitresClients(): Titre[] {
  useEffect(() => {
    void ensureTitresClientsLoaded()
  }, [])
  return useSyncExternalStore(subscribeTitresClients, getTitresClientsSnapshot, () => DEFAULT_TITRES_CLIENTS)
}

function generateId(): string {
  return `titc-${Math.random().toString(36).slice(2, 10)}`
}

/** `skipReload` is for bulk-import callers — see titres.ts's upsertTitre doc for why. */
export async function upsertTitreClient(
  input: Omit<Titre, 'id'> & { id?: string },
  options?: { skipReload?: boolean },
): Promise<void> {
  if (!isPowerAppsEnvironment()) {
    if (input.id) {
      titresClients = titresClients.map((t) => (t.id === input.id ? { ...t, ...input, id: t.id } : t))
    } else {
      titresClients = [...titresClients, { ...input, id: generateId() }]
    }
    emitTitresClients()
    return
  }

  const payload = titreToPayload(input)
  const result = input.id
    ? await Tresorerie_Portefeuille_Titres_ClientsService.update(input.id, payload)
    : await Tresorerie_Portefeuille_Titres_ClientsService.create(payload)

  if (!result.success) {
    console.error('Tresorerie_Portefeuille_Titres_Clients write rejected', result.error)
    throw new Error("L'enregistrement du titre a échoué. Veuillez réessayer.")
  }
  if (!options?.skipReload) await reloadTitresClientsFromSharePoint()
}

/** For bulk-import callers that passed `skipReload: true` to upsertTitreClient — refetches once after the whole batch. No-op outside Power Apps. */
export async function refreshTitresClients(): Promise<void> {
  await reloadTitresClientsFromSharePoint()
}

export async function removeTitreClient(id: string): Promise<void> {
  if (!isPowerAppsEnvironment()) {
    titresClients = titresClients.filter((t) => t.id !== id)
    emitTitresClients()
    return
  }

  try {
    await Tresorerie_Portefeuille_Titres_ClientsService.delete(id)
  } catch (err) {
    console.error('Failed to delete from Tresorerie_Portefeuille_Titres_Clients', err)
  }
  await reloadTitresClientsFromSharePoint()
}
