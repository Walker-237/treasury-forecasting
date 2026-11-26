/**
 * Tracks whether the "Annuel" tab's forecast has ever been materialized into
 * the real plan (see AnnualExploitationForecastPanel's "Importer les valeurs
 * prévues"). Deliberately a ONE-TIME action, restricted to Administrateur:
 * the live purple predictions already show the forecast continuously in
 * "Vue détaillée" without needing an import, so the import itself only
 * exists to lock in a reviewed baseline once — repeating it would silently
 * overwrite whatever the treasury has entered/corrected since.
 *
 * Backed by the Tresorerie_Annual_Forecast_Import SharePoint list inside
 * Power Apps (same pattern as lib/beacAim.ts) — only ever holds 0 or 1 item.
 * Outside Power Apps, falls back to localStorage. field_1=ImportedAt,
 * field_2=ImportedBy.
 */
import { useEffect, useSyncExternalStore } from 'react'
import { isPowerAppsEnvironment } from './environment'
import { Tresorerie_Annual_Forecast_ImportService } from '../generated/services/Tresorerie_Annual_Forecast_ImportService'

const STORAGE_KEY = 'treasury-annual-forecast-import-status'

export interface AnnualForecastImportStatus {
  importedAt: string
  importedBy: string
}

function loadLocalStatus(): AnnualForecastImportStatus | null {
  if (typeof window === 'undefined') return null
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) return null
    return JSON.parse(raw) as AnnualForecastImportStatus
  } catch {
    return null
  }
}

let status: AnnualForecastImportStatus | null = isPowerAppsEnvironment() ? null : loadLocalStatus()
/** The live list's item id backing `status`, if any — there should only ever be one row. */
let statusRecordId: string | null = null

const listeners = new Set<() => void>()

function emit() {
  if (!isPowerAppsEnvironment() && typeof window !== 'undefined') {
    if (status) window.localStorage.setItem(STORAGE_KEY, JSON.stringify(status))
    else window.localStorage.removeItem(STORAGE_KEY)
  }
  listeners.forEach((listener) => listener())
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

function getSnapshot() {
  return status
}

let statusLoadPromise: Promise<void> | null = null

async function reloadStatusFromSharePoint(): Promise<void> {
  if (!isPowerAppsEnvironment()) return

  try {
    const result = await Tresorerie_Annual_Forecast_ImportService.getAll({ top: 1 })
    if (!result.success) {
      console.error('Failed to load Tresorerie_Annual_Forecast_Import', result.error)
      return
    }
    const record = result.data?.[0]
    if (!record || record.ID === undefined || !record.field_1 || !record.field_2) {
      status = null
      statusRecordId = null
    } else {
      statusRecordId = String(record.ID)
      status = { importedAt: record.field_1, importedBy: record.field_2 }
    }
  } catch (err) {
    console.error('Failed to load Tresorerie_Annual_Forecast_Import', err)
  }
  emit()
}

function ensureStatusLoaded(): Promise<void> {
  if (!isPowerAppsEnvironment()) return Promise.resolve()
  if (!statusLoadPromise) statusLoadPromise = reloadStatusFromSharePoint()
  return statusLoadPromise
}

void ensureStatusLoaded()

/** null = never imported yet; otherwise who/when the one-time import already happened. */
export function useAnnualForecastImportStatus(): AnnualForecastImportStatus | null {
  useEffect(() => {
    void ensureStatusLoaded()
  }, [])
  return useSyncExternalStore(subscribe, getSnapshot, () => null)
}

/**
 * Records the one-time import. Callers must already have checked
 * isAdmin && status === null AND that the import actually succeeded (see
 * AnnualExploitationForecastPanel's handleImport) — this itself doesn't
 * re-check either, it just records.
 */
export async function markAnnualForecastImported(importedBy: string): Promise<void> {
  const importedAt = new Date().toISOString()

  if (!isPowerAppsEnvironment()) {
    status = { importedAt, importedBy }
    emit()
    return
  }

  const payload = { Title: importedAt, field_1: importedAt, field_2: importedBy }
  const result = statusRecordId
    ? await Tresorerie_Annual_Forecast_ImportService.update(statusRecordId, payload)
    : await Tresorerie_Annual_Forecast_ImportService.create(payload)

  if (!result.success) {
    console.error('Tresorerie_Annual_Forecast_Import write rejected', result.error)
    throw new Error("L'enregistrement du statut d'import a échoué. Veuillez réessayer.")
  }
  await reloadStatusFromSharePoint()
}
