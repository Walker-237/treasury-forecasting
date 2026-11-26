/**
 * Agences — backed by the Tresorerie_Agences SharePoint list inside Power
 * Apps (same pattern as lib/rbac.ts's users store). Outside Power Apps
 * (local dev has no connector to reach), falls back to a localStorage store
 * so the UI keeps working undeployed.
 *
 * An "agence" here is purely an organizational label attached to a user in
 * Gestion des utilisateurs — it does not scope or filter any data (Saisie
 * agences, Validation trésorerie, etc. are unaffected; see AgenceUnite /
 * SUBMITTER_UNIT = 'DFT' in SaisieAgencesPage.tsx, which stays as-is).
 *
 * Tresorerie_Agences' columns are plain text on the live list (generic
 * SharePoint field_N internal names except Nom, which came through clean) —
 * see rbac.ts's recordToUser comment for how that pattern was confirmed.
 * Nom=Nom, field_1=Actif.
 */

import { useEffect, useSyncExternalStore } from 'react'
import { isPowerAppsEnvironment } from './environment'
import { Tresorerie_AgencesService } from '../generated/services/Tresorerie_AgencesService'
import type { Tresorerie_AgencesRead } from '../generated/models/Tresorerie_AgencesModel'

export interface Agence {
  id: string
  nom: string
  actif: boolean
}

const AGENCES_STORAGE_KEY = 'treasury-rbac-agences'

const DEFAULT_AGENCES: Agence[] = []

function loadLocalAgences(): Agence[] {
  if (typeof window === 'undefined') return DEFAULT_AGENCES
  try {
    const raw = window.localStorage.getItem(AGENCES_STORAGE_KEY)
    if (!raw) return DEFAULT_AGENCES
    const parsed = JSON.parse(raw) as Agence[]
    return Array.isArray(parsed) ? parsed : DEFAULT_AGENCES
  } catch {
    return DEFAULT_AGENCES
  }
}

let agences: Agence[] = isPowerAppsEnvironment() ? [] : loadLocalAgences()

const agenceListeners = new Set<() => void>()

function emitAgences() {
  if (!isPowerAppsEnvironment() && typeof window !== 'undefined') {
    window.localStorage.setItem(AGENCES_STORAGE_KEY, JSON.stringify(agences))
  }
  agenceListeners.forEach((listener) => listener())
}

function subscribeAgences(listener: () => void) {
  agenceListeners.add(listener)
  return () => agenceListeners.delete(listener)
}

function getAgencesSnapshot() {
  return agences
}

function recordToAgence(record: Tresorerie_AgencesRead): Agence | null {
  if (record.ID === undefined || !record.Nom) return null
  return {
    id: String(record.ID),
    nom: record.Nom,
    actif: record.field_1 === 'Yes',
  }
}

let agencesLoadPromise: Promise<void> | null = null

async function reloadAgencesFromSharePoint(): Promise<void> {
  if (!isPowerAppsEnvironment()) return

  const records: Tresorerie_AgencesRead[] = []
  let skipToken: string | undefined
  let pageCount = 0
  const MAX_PAGES = 50

  try {
    do {
      const result = await Tresorerie_AgencesService.getAll({ skipToken })
      if (!result.success) {
        console.error('Failed to load Tresorerie_Agences', result.error)
        break
      }
      records.push(...(result.data ?? []))
      skipToken = result.skipToken
      pageCount += 1
    } while (skipToken && pageCount < MAX_PAGES)

    if (skipToken && pageCount >= MAX_PAGES) {
      console.error('Tresorerie_Agences: aborted pagination after', MAX_PAGES, 'pages — possible stuck skipToken')
    }
  } catch (err) {
    console.error('Failed to load Tresorerie_Agences', err)
  }

  agences = records.map(recordToAgence).filter((a): a is Agence => a !== null)
  emitAgences()
}

function ensureAgencesLoaded(): Promise<void> {
  if (!isPowerAppsEnvironment()) return Promise.resolve()
  if (!agencesLoadPromise) agencesLoadPromise = reloadAgencesFromSharePoint()
  return agencesLoadPromise
}

void ensureAgencesLoaded()

/** All agences, kept in sync across every component using it. */
export function useAgences(): Agence[] {
  useEffect(() => {
    void ensureAgencesLoaded()
  }, [])
  return useSyncExternalStore(subscribeAgences, getAgencesSnapshot, () => DEFAULT_AGENCES)
}

function generateId(): string {
  return `ag-${Math.random().toString(36).slice(2, 10)}`
}

export async function upsertAgence(input: { id?: string; nom: string; actif?: boolean }): Promise<Agence> {
  const nom = input.nom.trim()

  if (!isPowerAppsEnvironment()) {
    if (input.id) {
      agences = agences.map((a) => (a.id === input.id ? { ...a, nom, actif: input.actif ?? a.actif } : a))
      emitAgences()
      return agences.find((a) => a.id === input.id)!
    }
    const created: Agence = { id: generateId(), nom, actif: input.actif ?? true }
    agences = [...agences, created]
    emitAgences()
    return created
  }

  const actif = input.actif ?? true
  const payload = { Nom: nom, field_1: actif ? 'Yes' : 'No' }

  const result = input.id
    ? await Tresorerie_AgencesService.update(input.id, payload)
    : await Tresorerie_AgencesService.create(payload)

  if (!result.success) {
    console.error('Tresorerie_Agences write rejected', result.error)
    throw new Error("L'enregistrement de l'agence a échoué. Veuillez réessayer.")
  }

  await reloadAgencesFromSharePoint()
  const id = input.id ?? (result.data?.ID !== undefined ? String(result.data.ID) : undefined)
  const saved = id ? agences.find((a) => a.id === id) : undefined
  return saved ?? { id: id ?? generateId(), nom, actif }
}

export async function setAgenceActive(id: string, actif: boolean): Promise<void> {
  if (!isPowerAppsEnvironment()) {
    agences = agences.map((a) => (a.id === id ? { ...a, actif } : a))
    emitAgences()
    return
  }

  const result = await Tresorerie_AgencesService.update(id, { field_1: actif ? 'Yes' : 'No' })
  if (!result.success) {
    console.error('Tresorerie_Agences write rejected', result.error)
    throw new Error("La mise à jour de l'agence a échoué. Veuillez réessayer.")
  }
  await reloadAgencesFromSharePoint()
}
