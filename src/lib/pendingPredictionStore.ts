/**
 * Persists the "Plan de Trésorerie Détaillé" page's staged-but-not-yet-saved
 * prediction changes (per-cell overrides of a purple forecast cell, and/or a
 * freshly uploaded/refreshed "PLAN DE TRESORERIE" workbook awaiting
 * confirmation) — see DetailedCashPlanPage's "Enregistrer / Annuler"
 * workflow (added alongside allowPredictedEdit).
 *
 * Before this store existed, that staged state lived in plain useState: a
 * page refresh, tab close, or session hiccup before clicking "Enregistrer"
 * silently discarded it with no warning — indistinguishable, from the
 * treasury's point of view, from the projection simply "disappearing". This
 * mirrors lib/predictionSourceStore.ts's local/mock-mode pattern
 * (localStorage-backed, reactive via useSyncExternalStore, single-browser —
 * there's no SharePoint list for this, same as that store) so the pending
 * state survives a reload and "Annuler" becomes the only way to actually
 * discard it.
 */
import { useSyncExternalStore } from 'react'
import type { ParsedTresorerieWorkbook } from './forecast/parseTresorerieXlsx'

export type PendingWorkbook = ParsedTresorerieWorkbook & { fileName: string }

export interface PendingPredictionState {
  /** `${rowId}:${date}` -> amount, mirrors DetailedCashPlanPage's own key shape. */
  edits: Record<string, number>
  workbook: PendingWorkbook | null
}

const EMPTY_STATE: PendingPredictionState = { edits: {}, workbook: null }
const STORAGE_KEY = 'treasury-pending-prediction-state'

function load(): PendingPredictionState {
  if (typeof window === 'undefined') return EMPTY_STATE
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) return EMPTY_STATE
    const parsed = JSON.parse(raw) as Partial<PendingPredictionState>
    return { edits: parsed.edits ?? {}, workbook: parsed.workbook ?? null }
  } catch {
    return EMPTY_STATE
  }
}

let current: PendingPredictionState = load()
const listeners = new Set<() => void>()

function emit() {
  if (typeof window !== 'undefined') {
    if (current.workbook === null && Object.keys(current.edits).length === 0) {
      window.localStorage.removeItem(STORAGE_KEY)
    } else {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(current))
    }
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

/** Reactive view of the staged prediction edits/workbook — survives a reload until explicitly saved or cancelled. */
export function usePendingPredictionState(): PendingPredictionState {
  return useSyncExternalStore(subscribe, getSnapshot, () => EMPTY_STATE)
}

export function setPendingPredictionEdit(rowId: string, date: string, amount: number): void {
  current = { ...current, edits: { ...current.edits, [`${rowId}:${date}`]: amount } }
  emit()
}

export function setPendingWorkbook(workbook: PendingWorkbook | null): void {
  current = { ...current, workbook }
  emit()
}

/** "Annuler" — the only path that actually discards staged changes (a reload no longer does). */
export function clearPendingPredictionState(): void {
  current = EMPTY_STATE
  emit()
}
