/**
 * Global toast notifications. Same persistence-free pattern as the other
 * module-level stores in this app (lib/rbac.ts, lib/titres.ts): plain module
 * state + useSyncExternalStore, so any page/hook/callback can push a toast
 * with a single function call — `toastSuccess(...)`, `toastError(...)` —
 * without needing a Context provider threaded through the tree.
 *
 * Mount <ToastContainer /> once (see App.tsx) to render whatever is pushed.
 */

import { useSyncExternalStore } from 'react'

export type ToastVariant = 'welcome' | 'success' | 'error' | 'info'

export interface ToastEntry {
  id: string
  variant: ToastVariant
  title?: string
  message: string
  duration: number
}

let toasts: ToastEntry[] = []
const listeners = new Set<() => void>()

function emit() {
  listeners.forEach((listener) => listener())
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

function getSnapshot() {
  return toasts
}

/** All active toasts, kept in sync across every component using it — normally just <ToastContainer />. */
export function useToasts(): ToastEntry[] {
  return useSyncExternalStore(subscribe, getSnapshot, () => [])
}

function generateId(): string {
  return `toast-${Math.random().toString(36).slice(2, 10)}`
}

const DEFAULT_DURATION: Record<ToastVariant, number> = {
  welcome: 5000,
  success: 4000,
  error: 6500,
  info: 4500,
}

function push(variant: ToastVariant, message: string, opts?: { title?: string; duration?: number }): string {
  const id = generateId()
  toasts = [...toasts, { id, variant, title: opts?.title, message, duration: opts?.duration ?? DEFAULT_DURATION[variant] }]
  emit()
  return id
}

/** Removes a toast immediately — normally called by <ToastContainer /> after its exit animation finishes. */
export function dismissToast(id: string): void {
  toasts = toasts.filter((t) => t.id !== id)
  emit()
}

export function toastWelcome(message: string, opts?: { title?: string }): string {
  return push('welcome', message, opts)
}

export function toastSuccess(message: string, opts?: { title?: string }): string {
  return push('success', message, opts)
}

export function toastError(message: string, opts?: { title?: string }): string {
  return push('error', message, opts)
}

export function toastInfo(message: string, opts?: { title?: string }): string {
  return push('info', message, opts)
}
