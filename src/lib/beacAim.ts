/**
 * Emprunts BEAC AIM — plusieurs types d'emprunt nommés (ex. "AIM Trésorerie",
 * "AIM Investissement"), chacun portant son propre emprunt à annuités
 * (trimestrialités) constantes, modelé sur la feuille "Emprunt beac AIM" de
 * du classeur source : une ligne par mois, le capital/intérêt/
 * trimestrialité ne sont renseignés que les mois de fin de trimestre, les
 * mois intercalaires ne font que reporter le restant dû.
 *
 * Taux trimestriel = taux annuel / 4.
 *
 * Backed by the Tresorerie_Emprunt_BEAC_AIM SharePoint list inside Power
 * Apps (same pattern as lib/rbac.ts's users store) — one item per named AIM
 * type. `Title` holds the type's name; field_1=Montant, field_2=TauxAnnuelPct,
 * field_3=DateDepart, field_4=NombreTrimestres, field_5=Trimestrialite. A
 * type can exist with its loan terms still undefined (just created by name),
 * in which case field_1..field_5 are absent and `loan` is null. Outside
 * Power Apps, falls back to localStorage.
 */

import { useEffect, useSyncExternalStore } from 'react'
import { isPowerAppsEnvironment } from './environment'
import { toDateOnlyIso } from './dateColumns'
import { Tresorerie_Emprunt_BEAC_AIMService } from '../generated/services/Tresorerie_Emprunt_BEAC_AIMService'
import type { Tresorerie_Emprunt_BEAC_AIMRead } from '../generated/models/Tresorerie_Emprunt_BEAC_AIMModel'
import {
  computeEcheancierAim,
  computeTotauxAim,
  tauxTrimestriel,
  trimestrialiteConstante,
  type TotauxAim,
} from './formulas/empruntAim'

export interface AimLoan {
  montant: number
  tauxAnnuelPct: number
  dateDepart: string
  nombreTrimestres: number
  /**
   * C — trimestrialité. Saisie en dur dans la feuille ; laissée optionnelle
   * ici pour pouvoir la recalculer (cf. suggestTrimestrialite).
   */
  trimestrialite?: number
  /** Exact schedule rows read from an imported BEAC AIM workbook, when present. */
  importedSchedule?: AimScheduleRow[]
}

/** A named AIM loan type — e.g. "AIM Trésorerie". `loan` is null until its terms are defined. */
export interface AimType {
  id: string
  nom: string
  loan: AimLoan | null
}

export interface AimScheduleRow {
  date: string
  numeroEcheance: number | null
  trimestrialite: number | null
  capital: number | null
  interet: number | null
  restantDu: number
}

const AIM_STORAGE_KEY = 'treasury-beac-aim-types'

function loadLocalAimTypes(): AimType[] {
  if (typeof window === 'undefined') return []
  try {
    const raw = window.localStorage.getItem(AIM_STORAGE_KEY)
    if (!raw) return []
    return JSON.parse(raw) as AimType[]
  } catch {
    return []
  }
}

function generateId(): string {
  return `aim-${Math.random().toString(36).slice(2, 10)}`
}

let aimTypes: AimType[] = isPowerAppsEnvironment() ? [] : loadLocalAimTypes()

const aimListeners = new Set<() => void>()

function emitAimTypes() {
  if (!isPowerAppsEnvironment() && typeof window !== 'undefined') {
    window.localStorage.setItem(AIM_STORAGE_KEY, JSON.stringify(aimTypes))
  }
  aimListeners.forEach((listener) => listener())
}

function subscribeAimTypes(listener: () => void) {
  aimListeners.add(listener)
  return () => aimListeners.delete(listener)
}

function getAimTypesSnapshot() {
  return aimTypes
}

function recordToAimType(record: Tresorerie_Emprunt_BEAC_AIMRead): AimType | null {
  if (record.ID === undefined) return null
  const hasLoan = record.field_1 !== undefined && record.field_3 !== undefined && record.field_4 !== undefined
  return {
    id: String(record.ID),
    nom: record.Title ?? '',
    loan: hasLoan
      ? {
          montant: record.field_1 ?? 0,
          tauxAnnuelPct: record.field_2 ?? 0,
          // field_3 is a real date-time column on the live list — it round-trips
          // as a full ISO datetime ("2026-08-20T00:00:00Z"), which breaks every
          // date util in this app that assumes plain YYYY-MM-DD.
          dateDepart: toDateOnlyIso(record.field_3),
          nombreTrimestres: record.field_4 ?? 0,
          trimestrialite: record.field_5,
        }
      : null,
  }
}

let aimTypesLoadPromise: Promise<void> | null = null

async function reloadAimTypesFromSharePoint(): Promise<void> {
  if (!isPowerAppsEnvironment()) return

  try {
    const result = await Tresorerie_Emprunt_BEAC_AIMService.getAll({ top: 5000 })
    if (!result.success) {
      console.error('Failed to load Tresorerie_Emprunt_BEAC_AIM', result.error)
      return
    }
    aimTypes = (result.data ?? [])
      .map(recordToAimType)
      .filter((t): t is AimType => t !== null)
      .sort((a, b) => a.nom.localeCompare(b.nom))
  } catch (err) {
    console.error('Failed to load Tresorerie_Emprunt_BEAC_AIM', err)
  }
  emitAimTypes()
}

function ensureAimTypesLoaded(): Promise<void> {
  if (!isPowerAppsEnvironment()) return Promise.resolve()
  if (!aimTypesLoadPromise) aimTypesLoadPromise = reloadAimTypesFromSharePoint()
  return aimTypesLoadPromise
}

void ensureAimTypesLoaded()

/** Every named AIM loan type currently defined. */
export function useAimTypes(): AimType[] {
  useEffect(() => {
    void ensureAimTypesLoaded()
  }, [])
  return useSyncExternalStore(subscribeAimTypes, getAimTypesSnapshot, () => [])
}

/** Creates a new AIM type by name only — its loan terms are defined afterwards via setAimTypeLoan. */
export async function createAimType(nom: string): Promise<AimType> {
  const trimmed = nom.trim()
  if (!trimmed) throw new Error('Le nom est obligatoire.')

  if (!isPowerAppsEnvironment()) {
    const newType: AimType = { id: generateId(), nom: trimmed, loan: null }
    aimTypes = [...aimTypes, newType].sort((a, b) => a.nom.localeCompare(b.nom))
    emitAimTypes()
    return newType
  }

  const result = await Tresorerie_Emprunt_BEAC_AIMService.create({ Title: trimmed })
  if (!result.success) {
    console.error('Tresorerie_Emprunt_BEAC_AIM create rejected', result.error)
    throw new Error("La création du type d'AIM a échoué. Veuillez réessayer.")
  }
  await reloadAimTypesFromSharePoint()
  const created = aimTypes.find((t) => t.id === String(result.data?.ID))
  if (!created) throw new Error("Le type d'AIM a été créé mais n'a pas pu être retrouvé.")
  return created
}

/** Renames an existing AIM type. */
export async function renameAimType(id: string, nom: string): Promise<void> {
  const trimmed = nom.trim()
  if (!trimmed) throw new Error('Le nom est obligatoire.')

  if (!isPowerAppsEnvironment()) {
    aimTypes = aimTypes.map((t) => (t.id === id ? { ...t, nom: trimmed } : t)).sort((a, b) => a.nom.localeCompare(b.nom))
    emitAimTypes()
    return
  }

  const result = await Tresorerie_Emprunt_BEAC_AIMService.update(id, { Title: trimmed })
  if (!result.success) {
    console.error('Tresorerie_Emprunt_BEAC_AIM rename rejected', result.error)
    throw new Error('Le renommage a échoué. Veuillez réessayer.')
  }
  await reloadAimTypesFromSharePoint()
}

/** Defines or updates the loan terms of an existing AIM type. */
export async function setAimTypeLoan(id: string, loan: AimLoan): Promise<void> {
  if (!isPowerAppsEnvironment()) {
    aimTypes = aimTypes.map((t) => (t.id === id ? { ...t, loan } : t))
    emitAimTypes()
    return
  }

  const payload = {
    field_1: loan.montant,
    field_2: loan.tauxAnnuelPct,
    field_3: loan.dateDepart,
    field_4: loan.nombreTrimestres,
    field_5: loan.trimestrialite,
  }
  const result = await Tresorerie_Emprunt_BEAC_AIMService.update(id, payload)
  if (!result.success) {
    console.error('Tresorerie_Emprunt_BEAC_AIM write rejected', result.error)
    throw new Error("L'enregistrement de l'emprunt a échoué. Veuillez réessayer.")
  }
  await reloadAimTypesFromSharePoint()
}

/** Clears an AIM type's loan terms, keeping the type itself (its name). */
export async function clearAimTypeLoan(id: string): Promise<void> {
  if (!isPowerAppsEnvironment()) {
    aimTypes = aimTypes.map((t) => (t.id === id ? { ...t, loan: null } : t))
    emitAimTypes()
    return
  }

  // SharePoint needs an actual `null` to clear a cell — `undefined` would just omit the
  // key and leave the existing value untouched — which the generated Write type doesn't
  // model, hence the cast.
  const clearPayload = { field_1: null, field_2: null, field_3: null, field_4: null, field_5: null } as unknown as Partial<
    Omit<Tresorerie_Emprunt_BEAC_AIMRead, 'ID'>
  >
  const result = await Tresorerie_Emprunt_BEAC_AIMService.update(id, clearPayload)
  if (!result.success) {
    console.error('Tresorerie_Emprunt_BEAC_AIM clear rejected', result.error)
    throw new Error("La suppression de l'emprunt a échoué. Veuillez réessayer.")
  }
  await reloadAimTypesFromSharePoint()
}

/** Deletes an AIM type entirely. */
export async function removeAimType(id: string): Promise<void> {
  if (!isPowerAppsEnvironment()) {
    aimTypes = aimTypes.filter((t) => t.id !== id)
    emitAimTypes()
    return
  }

  try {
    await Tresorerie_Emprunt_BEAC_AIMService.delete(id)
  } catch (err) {
    console.error('Failed to delete from Tresorerie_Emprunt_BEAC_AIM', err)
  }
  await reloadAimTypesFromSharePoint()
}

/**
 * Échéancier de l'emprunt, délégué aux formules de la feuille
 * « Emprunt beac AIM ». La trimestrialité stockée sur l'emprunt prime ; à
 * défaut, elle est reconstituée par la formule d'annuité constante — qui
 * retrouve à l'unité près la valeur saisie dans la feuille de référence.
 */
export function computeAimSchedule(loan: AimLoan): AimScheduleRow[] {
  return computeEcheancierAim({
    montant: loan.montant,
    tauxAnnuel: loan.tauxAnnuelPct / 100,
    dateDepart: loan.dateDepart,
    nombreTrimestres: loan.nombreTrimestres,
    trimestrialite: loan.trimestrialite,
  })
}

/** Totaux de l'échéancier, dont le contrôle de solde final. */
export function computeAimTotals(rows: readonly AimScheduleRow[]): TotauxAim {
  return computeTotauxAim(rows)
}

/**
 * L'échéancier qui doit réellement piloter le prêt partout où l'app le
 * consomme : celui importé tel quel depuis le fichier BEAC (`importedSchedule`,
 * voir parseAimLoanFromFile) quand il existe, sinon celui recalculé par la
 * formule d'annuité constante. Avant ce correctif, seule la page "Emprunts
 * BEAC AIM" elle-même préférait le fichier importé — le Plan de Trésorerie
 * (computeAimDerivedCells), le Dashboard, le Rapport Général et Suivi
 * Décision (combinedAimSchedule/combinedAimTotals) recalculaient tous
 * silencieusement, pouvant diverger du fichier réel (taux qui a changé,
 * remboursement anticipé, arrondi manuel de la banque).
 */
export function effectiveAimSchedule(loan: AimLoan): AimScheduleRow[] {
  return loan.importedSchedule ?? computeAimSchedule(loan)
}

/** Trimestrialité proposée par défaut à la création d'un emprunt. */
export function suggestTrimestrialite(loan: Omit<AimLoan, 'trimestrialite'>): number {
  return trimestrialiteConstante(loan.montant, tauxTrimestriel(loan.tauxAnnuelPct / 100), loan.nombreTrimestres)
}

/** Pools every AIM type's échéancier into one combined, date-sorted list — used wherever the app needs a single "Emprunt BEAC AIM" view across all types (dashboard, rapports). */
export function combinedAimSchedule(types: readonly AimType[]): AimScheduleRow[] {
  return types
    .filter((t): t is AimType & { loan: AimLoan } => t.loan !== null)
    .flatMap((t) => effectiveAimSchedule(t.loan))
    .sort((a, b) => a.date.localeCompare(b.date))
}

/** Sum of each defined AIM type's own totals (capital, intérêts, trimestrialités, solde final) — NOT the totals of the pooled/interleaved schedule, since restant dû doesn't sum meaningfully across loans at a single point in time otherwise. */
export function combinedAimTotals(types: readonly AimType[]): TotauxAim {
  return types
    .filter((t): t is AimType & { loan: AimLoan } => t.loan !== null)
    .reduce<TotauxAim>(
      (acc, t) => {
        const totals = computeAimTotals(effectiveAimSchedule(t.loan))
        return {
          totalCapital: acc.totalCapital + totals.totalCapital,
          totalInterets: acc.totalInterets + totals.totalInterets,
          totalTrimestrialites: acc.totalTrimestrialites + totals.totalTrimestrialites,
          soldeFinal: acc.soldeFinal + totals.soldeFinal,
        }
      },
      { totalCapital: 0, totalInterets: 0, totalTrimestrialites: 0, soldeFinal: 0 },
    )
}

/** A synthetic aggregate loan for display purposes (total montant, earliest date de départ) — null when no type has its terms defined yet. Only `.montant` and truthiness are meant to be read from it; tauxAnnuelPct/nombreTrimestres aren't meaningful once combined across types. */
export function combinedAimLoan(types: readonly AimType[]): AimLoan | null {
  const defined = types.filter((t): t is AimType & { loan: AimLoan } => t.loan !== null)
  if (defined.length === 0) return null
  return {
    montant: defined.reduce((sum, t) => sum + t.loan.montant, 0),
    tauxAnnuelPct: 0,
    dateDepart: [...defined.map((t) => t.loan.dateDepart)].sort()[0],
    nombreTrimestres: 0,
  }
}
