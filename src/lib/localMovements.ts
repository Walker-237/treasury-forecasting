/**
 * Phase 1 (local/mock mode) stand-in for Tresorerie_Historique.
 *
 * In PowerApps mode, a validated agency submission and a direct matrix edit
 * both land in the same Tresorerie_Historique list and get folded together
 * by timestamp — see useCashFlowData.ts. Locally there's no SharePoint to
 * write through to, so useValidationQueue's approve() had nothing to write
 * at all (it just dropped the item from the pending queue) and the
 * Projection matrix never reflected a validation. This is the shared,
 * reactive, localStorage-backed store that closes that gap, so approving a
 * submission is actually visible on the Projection page — and, per
 * useValidationQueue's approve(), additive rather than overwriting.
 */

import { useSyncExternalStore } from 'react'

export interface LocalMovement {
  rowId: string
  date: string
  value: number
  modifiedBy: string
  modifiedAt: string
}

const STORAGE_KEY = 'treasury-local-movements'

function load(): LocalMovement[] {
  if (typeof window === 'undefined') return []
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    const parsed = raw ? (JSON.parse(raw) as LocalMovement[]) : []
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

let movements: LocalMovement[] = load()
const listeners = new Set<() => void>()

function emit() {
  if (typeof window !== 'undefined') {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(movements))
  }
  listeners.forEach((listener) => listener())
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

function getSnapshot() {
  return movements
}

/** Every locally-recorded movement, append-only, reactive across every component reading it. */
export function useLocalMovements(): LocalMovement[] {
  return useSyncExternalStore(subscribe, getSnapshot, () => [])
}

/** Most recent locally-recorded value for one cell, or `undefined` if nothing's been recorded yet. */
export function currentLocalValue(rowId: string, date: string): number | undefined {
  for (let i = movements.length - 1; i >= 0; i--) {
    const m = movements[i]
    if (m.rowId === rowId && m.date === date) return m.value
  }
  return undefined
}

/** Appends a new absolute value for (rowId, date) — callers compute the sum themselves before calling this. */
export function recordLocalMovement(rowId: string, date: string, value: number, modifiedBy: string): void {
  movements = [...movements, { rowId, date, value, modifiedBy, modifiedAt: new Date().toISOString() }]
  emit()
}
