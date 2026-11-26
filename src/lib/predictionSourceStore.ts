/**
 * Persists the uploaded "PLAN DE TRESORERIE" workbook (parsed, not the raw
 * file — see parseTresorerieXlsx.ts) so the prediction page survives a
 * refresh without re-uploading. Same local/mock-mode pattern as
 * lib/localMovements.ts and lib/rbac.ts: localStorage-backed, reactive via
 * useSyncExternalStore.
 *
 * This is single-browser storage, not shared across users/devices. Sharing
 * it across the team (e.g. writing through to a SharePoint list) needs that
 * list provisioned in the actual Power Platform environment first — there's
 * no generated service for it yet (see src/generated/services) — so this
 * store is the honest "local" half of that; the "online" half is a
 * follow-up, not something a code change alone can stand up.
 */
import { useSyncExternalStore } from 'react'
import type { ParsedTresorerieWorkbook } from './forecast/parseTresorerieXlsx'

export interface StoredPredictionSource {
  fileName: string
  uploadedAt: string
  workbook: ParsedTresorerieWorkbook
}

const STORAGE_KEY = 'treasury-prediction-source'

function load(): StoredPredictionSource | null {
  if (typeof window === 'undefined') return null
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as StoredPredictionSource
    if (!parsed?.workbook?.dates || !parsed?.workbook?.rows) return null
    return parsed
  } catch {
    return null
  }
}

let current: StoredPredictionSource | null = load()
const listeners = new Set<() => void>()

function emit() {
  if (typeof window !== 'undefined') {
    if (current) window.localStorage.setItem(STORAGE_KEY, JSON.stringify(current))
    else window.localStorage.removeItem(STORAGE_KEY)
  }
  listeners.forEach((listener) => listener())
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

function getSnapshot() {
  return current
}

/** The last-uploaded prediction source, if any — reactive across every component reading it. */
export function usePredictionSource(): StoredPredictionSource | null {
  return useSyncExternalStore(subscribe, getSnapshot, () => null)
}

export function savePredictionSource(fileName: string, workbook: ParsedTresorerieWorkbook): void {
  current = { fileName, uploadedAt: new Date().toISOString(), workbook }
  emit()
}

export function clearPredictionSource(): void {
  current = null
  emit()
}
