/**
 * Obligations — one row per échéance of a government bond held to maturity,
 * grouped by (émetteur, libellé): a country can carry more than one bond
 * (e.g. Cameroun's "ECMR 5,6% 2018-2023"), each with its own échéancier.
 * Nothing here is computed from a parametric loan definition (taux/nombre
 * d'échéances, as an earlier version of this module did, mirroring
 * lib/beacAim.ts): every échéance's Encours début, Principal amorti,
 * Intérêts, Annuités and Encours restant is entered directly, one row at a
 * time — the treasury's own échéancier, typed in as-is rather than
 * reconstructed from a formula. Libellé/Émetteur/Montant identify which
 * bond a row belongs to and are repeated on every row of that bond (no
 * separate "obligation header" list exists — see the field-mapping note
 * below), same denormalized-but-simple shape as lib/titres.ts.
 *
 * Backed by the Tresorerie_Obligations SharePoint list inside Power Apps —
 * a flat list (like lib/titres.ts), not a singleton. Outside Power Apps,
 * falls back to localStorage.
 *
 * The list's columns predate this row shape and only offer Title plus
 * field_1 through field_6 (3 number, 3 text, 1 Title/text) — two short of
 * the 9 values a row needs (émetteur, libellé, montant, date, + 5
 * échéance amounts). Two pairs are packed into a single text column and
 * split back out on read (separator "|", never expected in a country name,
 * bond libellé, or a plain number):
 *   Title = "{emetteurPays}|{libelle}", field_5 = "{interets}|{annuite}",
 *   field_1 = date, field_2 = montant, field_3 = encoursDebut,
 *   field_4 = principalAmorti, field_6 = encoursRestant.
 */
import { useEffect, useSyncExternalStore } from 'react'
import { isPowerAppsEnvironment } from './environment'
import { toDateOnlyIso } from './dateColumns'
import { Tresorerie_ObligationsService } from '../generated/services/Tresorerie_ObligationsService'
import type { Tresorerie_ObligationsRead } from '../generated/models/Tresorerie_ObligationsModel'

export interface ObligationRow {
  id: string
  /** One of CEMAC_COUNTRIES (or free text — see cemacCountries.ts's emetteurLabel fallback), or "BDEAC". */
  emetteurPays: string
  /** Free text, e.g. "ECMR 5,6% 2018-2023" — the bond's own name/ticker; identifies which bond this échéance belongs to, alongside emetteurPays. */
  libelle: string
  /** Total issued amount for this bond (repeated on every échéance row of it). */
  montant: number
  /** ISO date of this échéance. */
  date: string
  encoursDebut: number
  principalAmorti: number
  interets: number
  annuite: number
  encoursRestant: number
}

const STORAGE_KEY = 'treasury-obligations'

function loadLocal(): ObligationRow[] {
  if (typeof window === 'undefined') return []
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw) as ObligationRow[]
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

let obligations: ObligationRow[] = isPowerAppsEnvironment() ? [] : loadLocal()
const listeners = new Set<() => void>()

function emit() {
  if (!isPowerAppsEnvironment() && typeof window !== 'undefined') {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(obligations))
  }
  listeners.forEach((listener) => listener())
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

function getSnapshot() {
  return obligations
}

/** Splits a "a|b" packed column back into its two parts — tolerant of a missing separator (treated as the first part, second part empty). */
function splitPacked(value: string): [string, string] {
  const idx = value.indexOf('|')
  return idx === -1 ? [value, ''] : [value.slice(0, idx), value.slice(idx + 1)]
}

function recordToObligationRow(record: Tresorerie_ObligationsRead): ObligationRow | null {
  if (
    record.ID === undefined ||
    !record.Title ||
    !record.field_1 ||
    record.field_2 === undefined ||
    record.field_3 === undefined ||
    record.field_4 === undefined ||
    !record.field_5 ||
    record.field_6 === undefined
  )
    return null
  const [emetteurPays, libelle] = splitPacked(record.Title)
  const [interets, annuite] = splitPacked(record.field_5)
  return {
    id: String(record.ID),
    emetteurPays,
    libelle,
    montant: Number(record.field_2),
    date: toDateOnlyIso(record.field_1),
    encoursDebut: record.field_3,
    principalAmorti: record.field_4,
    interets: Number(interets),
    annuite: Number(annuite),
    encoursRestant: record.field_6,
  }
}

function obligationRowToPayload(input: Omit<ObligationRow, 'id'>) {
  return {
    Title: `${input.emetteurPays}|${input.libelle}`,
    field_1: input.date,
    field_2: String(input.montant),
    field_3: input.encoursDebut,
    field_4: input.principalAmorti,
    field_5: `${input.interets}|${input.annuite}`,
    field_6: input.encoursRestant,
  }
}

let obligationsLoadPromise: Promise<void> | null = null

async function reloadObligationsFromSharePoint(): Promise<void> {
  if (!isPowerAppsEnvironment()) return

  const records: Tresorerie_ObligationsRead[] = []
  let skipToken: string | undefined
  let pageCount = 0
  const MAX_PAGES = 50

  try {
    do {
      // top set explicitly — left to the connector's own default it lands
      // around ~100/page (see editHistoryLoader.ts, where this was first
      // diagnosed), silently truncating any list past that.
      const result = await Tresorerie_ObligationsService.getAll({ top: 5000, skipToken })
      if (!result.success) {
        console.error('Failed to load Tresorerie_Obligations', result.error)
        break
      }
      records.push(...(result.data ?? []))
      skipToken = result.skipToken
      pageCount += 1
    } while (skipToken && pageCount < MAX_PAGES)

    if (skipToken && pageCount >= MAX_PAGES) {
      console.error('Tresorerie_Obligations: aborted pagination after', MAX_PAGES, 'pages — possible stuck skipToken')
    }
  } catch (err) {
    console.error('Failed to load Tresorerie_Obligations', err)
  }

  obligations = records.map(recordToObligationRow).filter((o): o is ObligationRow => o !== null)
  emit()
}

function ensureObligationsLoaded(): Promise<void> {
  if (!isPowerAppsEnvironment()) return Promise.resolve()
  if (!obligationsLoadPromise) obligationsLoadPromise = reloadObligationsFromSharePoint()
  return obligationsLoadPromise
}

void ensureObligationsLoaded()

/** Every obligation échéance row, kept in sync across every component using it. */
export function useObligations(): ObligationRow[] {
  useEffect(() => {
    void ensureObligationsLoaded()
  }, [])
  return useSyncExternalStore(subscribe, getSnapshot, () => [])
}

function generateId(): string {
  return `obl-${Math.random().toString(36).slice(2, 10)}`
}

/** Re-fetches the list from SharePoint — exposed for bulk imports, which pass `skipReload` to upsertObligationRow and call this once at the end instead of after every row. No-op outside Power Apps. */
export async function refreshObligations(): Promise<void> {
  await reloadObligationsFromSharePoint()
}

export async function upsertObligationRow(
  input: Omit<ObligationRow, 'id'> & { id?: string },
  options?: { skipReload?: boolean },
): Promise<void> {
  if (!isPowerAppsEnvironment()) {
    if (input.id) {
      obligations = obligations.map((o) => (o.id === input.id ? { ...o, ...input, id: o.id } : o))
    } else {
      obligations = [...obligations, { ...input, id: generateId() }]
    }
    emit()
    return
  }

  const payload = obligationRowToPayload(input)
  const result = input.id
    ? await Tresorerie_ObligationsService.update(input.id, payload)
    : await Tresorerie_ObligationsService.create(payload)

  if (!result.success) {
    console.error('Tresorerie_Obligations write rejected', result.error)
    throw new Error("L'enregistrement de l'échéance a échoué. Veuillez réessayer.")
  }
  if (!options?.skipReload) await reloadObligationsFromSharePoint()
}

export async function removeObligationRow(id: string): Promise<void> {
  if (!isPowerAppsEnvironment()) {
    obligations = obligations.filter((o) => o.id !== id)
    emit()
    return
  }

  try {
    await Tresorerie_ObligationsService.delete(id)
  } catch (err) {
    console.error('Failed to delete from Tresorerie_Obligations', err)
  }
  await reloadObligationsFromSharePoint()
}
