/**
 * Local-mode (outside Power Apps) persistence for the cash-flow edit
 * history — every manual edit and imported cell, so a page reload doesn't
 * lose them and fall back to the old demo fixture (lib/mockFixtures.ts,
 * still used by Saisie agences / Validation trésorerie, but no longer by the
 * Projection matrix). Same localStorage-backed pattern as
 * localMovements.ts / predictionSourceStore.ts, but not reactive
 * (no useSyncExternalStore): only useCashFlowData reads/writes it, from its
 * own React state, so cross-component reactivity isn't needed here.
 */
import type { EditRecord } from '../components/treasury/types'

const STORAGE_KEY = 'treasury-local-historique'

export function loadLocalHistorique(): EditRecord[] {
  if (typeof window === 'undefined') return []
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    const parsed = raw ? (JSON.parse(raw) as EditRecord[]) : []
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

function save(entries: EditRecord[]): void {
  if (typeof window === 'undefined') return
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(entries))
}

export function appendLocalHistorique(entry: EditRecord): void {
  save([...loadLocalHistorique(), entry])
}

/** Same as appendLocalHistorique but one read/write for the whole batch — used by bulk import, which can add thousands of entries at once. */
export function appendManyLocalHistorique(entries: EditRecord[]): void {
  if (entries.length === 0) return
  save([...loadLocalHistorique(), ...entries])
}

export function clearLocalHistorique(): void {
  save([])
}

/** Removes specific entries by id — used by "Effacer la prédiction" to drop a manual override back to the live forecast. */
export function removeFromLocalHistorique(ids: readonly string[]): void {
  if (ids.length === 0) return
  const idSet = new Set(ids)
  save(loadLocalHistorique().filter((entry) => !idSet.has(entry.id)))
}
