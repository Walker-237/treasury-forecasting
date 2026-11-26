/**
 * Personal signatures — shared across every browser via two Power Automate
 * flows (see lib/fileUploadFlow.ts): LIRE SIGNATURES reads every saved
 * signature image back at startup (and on tab refocus), ENREGISTRER FICHIER
 * saves a new/redrawn one to the Tresorerie_Signatures library. Outside
 * Power Apps (local dev, no flows to call), falls back to localStorage —
 * same pattern as every other data module in this app.
 */

import { useEffect, useSyncExternalStore } from 'react'
import { isPowerAppsEnvironment } from './environment'
import { readSignatures, uploadFile } from './fileUploadFlow'

export interface StoredSignature {
  email: string
  displayName: string
  /** PNG data URL. */
  dataUrl: string
  createdAt: string
}

const SIGNATURES_STORAGE_KEY = 'treasury-signatures'
/** Signature images are downscaled to this max width (px) before upload — keeps the shared library light. */
const MAX_SIGNATURE_WIDTH = 400

function loadLocalSignatures(): Record<string, StoredSignature> {
  if (typeof window === 'undefined') return {}
  try {
    const raw = window.localStorage.getItem(SIGNATURES_STORAGE_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as Record<string, StoredSignature>
    return typeof parsed === 'object' && parsed !== null ? parsed : {}
  } catch {
    return {}
  }
}

let signatures: Record<string, StoredSignature> = isPowerAppsEnvironment() ? {} : loadLocalSignatures()
/** False only while the very first LIRE SIGNATURES read is in flight inside Power Apps — lets the UI show "loading" instead of "no image on file" during that brief window. Always true outside Power Apps (no flow to wait on). */
let signaturesReady = !isPowerAppsEnvironment()

const listeners = new Set<() => void>()

function emit() {
  if (!isPowerAppsEnvironment() && typeof window !== 'undefined') {
    window.localStorage.setItem(SIGNATURES_STORAGE_KEY, JSON.stringify(signatures))
  }
  listeners.forEach((listener) => listener())
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

function getSnapshot() {
  return signatures
}

let reloadSequence = 0

async function reloadFromFlow(): Promise<void> {
  if (!isPowerAppsEnvironment()) return
  const mySequence = ++reloadSequence
  const result = await readSignatures()
  // A newer reload started (and will finish) after this one — never let a
  // slower, now-stale fetch clobber fresher data.
  if (mySequence !== reloadSequence) return
  if (!result.success) {
    console.error('Failed to load signatures from the LIRE SIGNATURES flow', result.error)
    // Still mark ready — a failed load shouldn't leave the UI showing
    // "loading" forever; it just falls through to "no image on file".
    signaturesReady = true
    emit()
    return
  }
  const next: Record<string, StoredSignature> = {}
  for (const record of result.signatures ?? []) {
    const email = record.email.toLowerCase()
    next[email] = {
      email,
      // The flow only knows the email, not a display name — keep whatever
      // this browser already had cached for that email (e.g. from its own
      // signOperationSlot call), else fall back to the email itself.
      displayName: signatures[email]?.displayName ?? email,
      dataUrl: `data:image/png;base64,${record.content}`,
      createdAt: record.modified,
    }
  }
  signatures = next
  signaturesReady = true
  emit()
}

let loadPromise: Promise<void> | null = null

function ensureLoaded(): Promise<void> {
  if (!isPowerAppsEnvironment()) return Promise.resolve()
  if (!loadPromise) loadPromise = reloadFromFlow()
  return loadPromise
}

void ensureLoaded()

let liveRefreshStarted = false
function ensureLiveRefreshStarted() {
  if (liveRefreshStarted || !isPowerAppsEnvironment() || typeof document === 'undefined') return
  liveRefreshStarted = true
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) void reloadFromFlow()
  })
}

/** All saved signatures, keyed by email — kept in sync across every component using it. */
export function useSignatures(): Record<string, StoredSignature> {
  useEffect(() => {
    void ensureLoaded()
    ensureLiveRefreshStarted()
  }, [])
  return useSyncExternalStore(subscribe, getSnapshot, () => ({}))
}

/** False only while the first LIRE SIGNATURES read is still in flight — lets a "signer known, image not loaded yet" UI show a neutral placeholder instead of jumping straight to "no image on file". */
export function useSignaturesReady(): boolean {
  useEffect(() => {
    void ensureLoaded()
    ensureLiveRefreshStarted()
  }, [])
  return useSyncExternalStore(subscribe, () => signaturesReady, () => !isPowerAppsEnvironment())
}

/** The signed-in user's own saved signature, or undefined if they haven't created one yet. */
export function useSignatureFor(email: string | undefined): StoredSignature | undefined {
  const all = useSignatures()
  return email ? all[email.toLowerCase()] : undefined
}

/** Plain (non-hook) lookup for use outside React (e.g. inside a submit handler). */
export function getSignatureFor(email: string): StoredSignature | undefined {
  return signatures[email.toLowerCase()]
}

/** Downscales a data URL image to at most `maxWidth` px wide, keeping aspect ratio — a no-op if it's already narrower. */
function downscale(dataUrl: string, maxWidth = MAX_SIGNATURE_WIDTH): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => {
      if (img.width <= maxWidth) {
        resolve(dataUrl)
        return
      }
      const scale = maxWidth / img.width
      const canvas = document.createElement('canvas')
      canvas.width = maxWidth
      canvas.height = Math.round(img.height * scale)
      const ctx = canvas.getContext('2d')
      if (!ctx) {
        resolve(dataUrl)
        return
      }
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
      resolve(canvas.toDataURL('image/png'))
    }
    img.onerror = () => reject(new Error("Impossible de charger l'image pour la redimensionner."))
    img.src = dataUrl
  })
}

/**
 * Saves (or redraws) the caller's personal signature. Outside Power Apps
 * this is a local-only save; inside, it downscales the PNG and uploads it
 * via ENREGISTRER FICHIER, only updating the shared store once that
 * succeeds — a failed upload throws, so the caller can show a real error
 * instead of pretending the save worked.
 */
export async function setSignature(email: string, displayName: string, dataUrl: string): Promise<StoredSignature> {
  const normalizedEmail = email.toLowerCase()

  if (!isPowerAppsEnvironment()) {
    const record: StoredSignature = { email: normalizedEmail, displayName, dataUrl, createdAt: new Date().toISOString() }
    signatures = { ...signatures, [normalizedEmail]: record }
    emit()
    return record
  }

  const resized = await downscale(dataUrl)
  const result = await uploadFile({ bibliotheque: 'signature', fileName: `${normalizedEmail}.png`, fileContent: resized })
  if (!result.success) {
    throw new Error(result.error ?? "L'enregistrement de la signature a échoué.")
  }

  const record: StoredSignature = { email: normalizedEmail, displayName, dataUrl: resized, createdAt: new Date().toISOString() }
  signatures = { ...signatures, [normalizedEmail]: record }
  emit()
  return record
}
