/**
 * Control-department documents (PDFs attached once an MT320 dossier is
 * complete) — one row per file in the Tresorerie_Documents_Controle
 * SharePoint document library, keyed by OperationId. The actual PDF bytes
 * live in SharePoint (uploaded via the ENREGISTRER FICHIER flow, see
 * lib/fileUploadFlow.ts), shared across every browser instead of trapped in
 * whichever one uploaded it. Outside Power Apps (local dev), falls back to
 * localStorage, same pattern as every other data module in this app.
 */

import { useEffect, useSyncExternalStore } from 'react'
import { isPowerAppsEnvironment } from './environment'
import { Tresorerie_Documents_ControleService } from '../generated/services/Tresorerie_Documents_ControleService'
import type { Tresorerie_Documents_ControleRead } from '../generated/models/Tresorerie_Documents_ControleModel'
import { uploadFile, type FlowResult } from './fileUploadFlow'

export interface ControlDocument {
  id: string
  operationId: number
  name: string
  deposePar: string
  createdAt: string
  link: string
}

const STORAGE_KEY = 'treasury-control-documents'

function loadLocal(): ControlDocument[] {
  if (typeof window === 'undefined') return []
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw) as ControlDocument[]
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

let documents: ControlDocument[] = isPowerAppsEnvironment() ? [] : loadLocal()
const listeners = new Set<() => void>()

function emit() {
  if (!isPowerAppsEnvironment() && typeof window !== 'undefined') {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(documents))
  }
  listeners.forEach((listener) => listener())
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

function getSnapshot() {
  return documents
}

function recordToDocument(record: Tresorerie_Documents_ControleRead): ControlDocument | null {
  if (record.ID === undefined || record.OperationId === undefined) return null
  return {
    id: String(record.ID),
    operationId: record.OperationId,
    name: record['{FilenameWithExtension}'] ?? record.Title ?? 'document.pdf',
    deposePar: record.DeposePar ?? '',
    createdAt: record.Created ?? '',
    link: record['{Link}'] ?? '',
  }
}

let reloadSequence = 0

async function reloadFromSharePoint(): Promise<void> {
  if (!isPowerAppsEnvironment()) return
  const mySequence = ++reloadSequence
  const records: Tresorerie_Documents_ControleRead[] = []
  let skipToken: string | undefined
  let pageCount = 0
  const MAX_PAGES = 50
  let failed = false

  try {
    do {
      const result = await Tresorerie_Documents_ControleService.getAll({ top: 5000, skipToken })
      if (!result.success) {
        console.error('Failed to load Tresorerie_Documents_Controle', result.error)
        failed = true
        break
      }
      records.push(...(result.data ?? []))
      skipToken = result.skipToken
      pageCount += 1
    } while (skipToken && pageCount < MAX_PAGES)

    if (skipToken && pageCount >= MAX_PAGES) {
      console.error('Tresorerie_Documents_Controle: aborted pagination after', MAX_PAGES, 'pages — possible stuck skipToken')
      failed = true
    }
  } catch (err) {
    console.error('Failed to load Tresorerie_Documents_Controle', err)
    failed = true
  }

  // A newer reload started (and will finish) after this one, or this one
  // failed/partially loaded — either way, never clobber a good snapshot.
  if (mySequence !== reloadSequence || failed) return

  documents = records.map(recordToDocument).filter((d): d is ControlDocument => d !== null)
  emit()
}

let loadPromise: Promise<void> | null = null

function ensureLoaded(): Promise<void> {
  if (!isPowerAppsEnvironment()) return Promise.resolve()
  if (!loadPromise) loadPromise = reloadFromSharePoint()
  return loadPromise
}

void ensureLoaded()

let liveRefreshStarted = false
function ensureLiveRefreshStarted() {
  if (liveRefreshStarted || !isPowerAppsEnvironment() || typeof window === 'undefined') return
  liveRefreshStarted = true
  const refresh = () => void reloadFromSharePoint()
  window.addEventListener('focus', refresh)
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) refresh()
  })
  window.setInterval(() => {
    if (!document.hidden) refresh()
  }, 60_000)
}

/** Every control document across every operation, kept in sync across every component using it. */
export function useControlDocuments(): ControlDocument[] {
  useEffect(() => {
    void ensureLoaded()
    ensureLiveRefreshStarted()
  }, [])
  return useSyncExternalStore(subscribe, getSnapshot, () => [])
}

/** Filters a list of control documents down to one operation's — `operationId` is the operation's SharePoint list ID as a string, same as OperationInterbancaire.id. */
export function documentsForOperation(docs: ControlDocument[], operationId: string): ControlDocument[] {
  const numericId = Number(operationId)
  return docs.filter((d) => d.operationId === numericId)
}

/** Uploads a control PDF for the given operation via the ENREGISTRER FICHIER flow, then refreshes the shared list. */
export async function uploadControlDocument(
  operationId: string,
  file: { name: string; dataUrl: string },
  deposePar: string,
): Promise<FlowResult> {
  if (!isPowerAppsEnvironment()) {
    const doc: ControlDocument = {
      id: `local-${Math.random().toString(36).slice(2, 10)}`,
      operationId: Number(operationId),
      name: file.name,
      deposePar,
      createdAt: new Date().toISOString(),
      link: file.dataUrl,
    }
    documents = [...documents, doc]
    emit()
    return { success: true }
  }

  const result = await uploadFile({
    bibliotheque: 'controle',
    fileName: file.name,
    fileContent: file.dataUrl,
    operationId: Number(operationId),
    deposePar,
  })
  if (result.success) await reloadFromSharePoint()
  return result
}
