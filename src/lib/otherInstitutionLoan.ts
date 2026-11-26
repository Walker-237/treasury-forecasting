/**
 * Emprunts auprès d'autres institutions — plusieurs emprunts nommés (ex. « Emprunt BAD »,
 * « Emprunt Afreximbank »), chacun avec ses propres conditions et son échéancier à annuités
 * (trimestrialités) constantes. Même fonctionnement que les emprunts BEAC AIM (lib/beacAim.ts),
 * dont c'est la copie conforme pour une autre institution prêteuse. Les types et les calculs purs
 * vivent dans otherInstitutionCalc.ts (réexportés ici) ; ce fichier ne porte que le stockage.
 *
 * Backed by the Tresorerie_Emprunts_Autres_Institutions SharePoint list inside Power Apps
 * (same pattern as lib/beacAim.ts) — one item per named loan. `Title` holds the loan's name;
 * `Montant` came through with a clean column name, the rest are generic field_N —
 * field_1=TauxAnnuelPct, field_2=DateDepart (text column), field_3=NombreTrimestres,
 * field_4=Trimestrialite. A loan can exist with its terms still undefined (just created by
 * name), in which case those columns are empty and `loan` is null. The list used to hold at
 * most one item (titled "Emprunt autre institution <date>"): it simply shows up as the first
 * named loan and can be renamed. Outside Power Apps, falls back to localStorage.
 */

import { useEffect, useSyncExternalStore } from 'react'
import { isPowerAppsEnvironment } from './environment'
import { toDateOnlyIso } from './dateColumns'
import { Tresorerie_Emprunts_Autres_InstitutionsService } from '../generated/services/Tresorerie_Emprunts_Autres_InstitutionsService'
import type { Tresorerie_Emprunts_Autres_InstitutionsRead } from '../generated/models/Tresorerie_Emprunts_Autres_InstitutionsModel'
import type { OtherInstitutionLoan, OtherInstitutionType } from './otherInstitutionCalc'

export * from './otherInstitutionCalc'

const TYPES_STORAGE_KEY = 'treasury-other-institution-types'
/** Ancienne clé, quand l'application ne gérait qu'un seul emprunt : reprise une fois, à la première lecture locale. */
const LEGACY_LOAN_STORAGE_KEY = 'treasury-other-institution-loan'
const LEGACY_LOAN_NAME = 'Emprunt autre institution'

function loadLocalTypes(): OtherInstitutionType[] {
  if (typeof window === 'undefined') return []
  try {
    const raw = window.localStorage.getItem(TYPES_STORAGE_KEY)
    if (raw) return JSON.parse(raw) as OtherInstitutionType[]

    const legacy = window.localStorage.getItem(LEGACY_LOAN_STORAGE_KEY)
    if (legacy) {
      const loan = JSON.parse(legacy) as OtherInstitutionLoan
      return [{ id: generateId(), nom: LEGACY_LOAN_NAME, loan }]
    }
    return []
  } catch {
    return []
  }
}

function generateId(): string {
  return `oi-${Math.random().toString(36).slice(2, 10)}`
}

let types: OtherInstitutionType[] = isPowerAppsEnvironment() ? [] : loadLocalTypes()

const listeners = new Set<() => void>()

function emitTypes() {
  if (!isPowerAppsEnvironment() && typeof window !== 'undefined') {
    window.localStorage.setItem(TYPES_STORAGE_KEY, JSON.stringify(types))
  }
  listeners.forEach((listener) => listener())
}

function subscribeTypes(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

function getTypesSnapshot() {
  return types
}

const byName = (a: OtherInstitutionType, b: OtherInstitutionType) => a.nom.localeCompare(b.nom)

function recordToType(record: Tresorerie_Emprunts_Autres_InstitutionsRead): OtherInstitutionType | null {
  if (record.ID === undefined) return null
  // `!= null` : une cellule vidée par clearOtherInstitutionTypeLoan revient absente ou null selon le connecteur.
  const hasLoan = record.Montant != null && record.field_2 != null && record.field_3 != null
  return {
    id: String(record.ID),
    nom: record.Title ?? '',
    loan: hasLoan
      ? {
          montant: record.Montant ?? 0,
          tauxAnnuelPct: record.field_1 ?? 0,
          // field_2 est une colonne texte ; toDateOnlyIso couvre aussi une colonne convertie en date (ISO complet).
          dateDepart: toDateOnlyIso(record.field_2),
          nombreTrimestres: record.field_3 ?? 0,
          trimestrialite: record.field_4 ?? undefined,
        }
      : null,
  }
}

let typesLoadPromise: Promise<void> | null = null

async function reloadTypesFromSharePoint(): Promise<void> {
  if (!isPowerAppsEnvironment()) return

  try {
    // top explicite : laissé au défaut du connecteur, la lecture tronque silencieusement autour de la centaine de lignes.
    const result = await Tresorerie_Emprunts_Autres_InstitutionsService.getAll({ top: 5000 })
    if (!result.success) {
      console.error('Failed to load Tresorerie_Emprunts_Autres_Institutions', result.error)
      return
    }
    types = (result.data ?? []).map(recordToType).filter((t): t is OtherInstitutionType => t !== null).sort(byName)
  } catch (err) {
    console.error('Failed to load Tresorerie_Emprunts_Autres_Institutions', err)
  }
  emitTypes()
}

function ensureTypesLoaded(): Promise<void> {
  if (!isPowerAppsEnvironment()) return Promise.resolve()
  if (!typesLoadPromise) typesLoadPromise = reloadTypesFromSharePoint()
  return typesLoadPromise
}

void ensureTypesLoaded()

/** Every named "other institution" loan currently defined. */
export function useOtherInstitutionTypes(): OtherInstitutionType[] {
  useEffect(() => {
    void ensureTypesLoaded()
  }, [])
  return useSyncExternalStore(subscribeTypes, getTypesSnapshot, () => [])
}

/** Creates a new loan by name only — its terms are defined afterwards via setOtherInstitutionTypeLoan. */
export async function createOtherInstitutionType(nom: string): Promise<OtherInstitutionType> {
  const trimmed = nom.trim()
  if (!trimmed) throw new Error('Le nom est obligatoire.')

  if (!isPowerAppsEnvironment()) {
    const created: OtherInstitutionType = { id: generateId(), nom: trimmed, loan: null }
    types = [...types, created].sort(byName)
    emitTypes()
    return created
  }

  const result = await Tresorerie_Emprunts_Autres_InstitutionsService.create({ Title: trimmed })
  if (!result.success) {
    console.error('Tresorerie_Emprunts_Autres_Institutions create rejected', result.error)
    throw new Error("La création de l'emprunt a échoué. Veuillez réessayer.")
  }
  await reloadTypesFromSharePoint()
  const created = types.find((t) => t.id === String(result.data?.ID))
  if (!created) throw new Error("L'emprunt a été créé mais n'a pas pu être retrouvé.")
  return created
}

/** Renames an existing loan. */
export async function renameOtherInstitutionType(id: string, nom: string): Promise<void> {
  const trimmed = nom.trim()
  if (!trimmed) throw new Error('Le nom est obligatoire.')

  if (!isPowerAppsEnvironment()) {
    types = types.map((t) => (t.id === id ? { ...t, nom: trimmed } : t)).sort(byName)
    emitTypes()
    return
  }

  const result = await Tresorerie_Emprunts_Autres_InstitutionsService.update(id, { Title: trimmed })
  if (!result.success) {
    console.error('Tresorerie_Emprunts_Autres_Institutions rename rejected', result.error)
    throw new Error('Le renommage a échoué. Veuillez réessayer.')
  }
  await reloadTypesFromSharePoint()
}

/** Defines or updates the terms of an existing loan. */
export async function setOtherInstitutionTypeLoan(id: string, loan: OtherInstitutionLoan): Promise<void> {
  if (!isPowerAppsEnvironment()) {
    types = types.map((t) => (t.id === id ? { ...t, loan } : t))
    emitTypes()
    return
  }

  const payload = {
    Montant: loan.montant,
    field_1: loan.tauxAnnuelPct,
    field_2: loan.dateDepart,
    field_3: loan.nombreTrimestres,
    field_4: loan.trimestrialite,
  }
  const result = await Tresorerie_Emprunts_Autres_InstitutionsService.update(id, payload)
  if (!result.success) {
    console.error('Tresorerie_Emprunts_Autres_Institutions write rejected', result.error)
    throw new Error("L'enregistrement de l'emprunt a échoué. Veuillez réessayer.")
  }
  await reloadTypesFromSharePoint()
}

/** Clears a loan's terms, keeping the loan itself (its name). */
export async function clearOtherInstitutionTypeLoan(id: string): Promise<void> {
  if (!isPowerAppsEnvironment()) {
    types = types.map((t) => (t.id === id ? { ...t, loan: null } : t))
    emitTypes()
    return
  }

  // SharePoint needs an actual `null` to clear a cell — `undefined` would just omit the
  // key and leave the existing value untouched — which the generated Write type doesn't
  // model, hence the cast.
  const clearPayload = { Montant: null, field_1: null, field_2: null, field_3: null, field_4: null } as unknown as Partial<
    Omit<Tresorerie_Emprunts_Autres_InstitutionsRead, 'ID'>
  >
  const result = await Tresorerie_Emprunts_Autres_InstitutionsService.update(id, clearPayload)
  if (!result.success) {
    console.error('Tresorerie_Emprunts_Autres_Institutions clear rejected', result.error)
    throw new Error("La suppression de l'emprunt a échoué. Veuillez réessayer.")
  }
  await reloadTypesFromSharePoint()
}

/** Deletes a loan entirely. */
export async function removeOtherInstitutionType(id: string): Promise<void> {
  if (!isPowerAppsEnvironment()) {
    types = types.filter((t) => t.id !== id)
    emitTypes()
    return
  }

  try {
    await Tresorerie_Emprunts_Autres_InstitutionsService.delete(id)
  } catch (err) {
    console.error('Failed to delete from Tresorerie_Emprunts_Autres_Institutions', err)
  }
  await reloadTypesFromSharePoint()
}
