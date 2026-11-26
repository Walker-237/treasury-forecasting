/**
 * Role-based access control.
 *
 * Two small stores live here, both kept in sync across every component that
 * reads them (App.tsx, GestionUtilisateursPage, GestionPrivilegesPage):
 *
 *  - "users": the applicative accounts shown/edited in GestionUtilisateursPage,
 *    backed by the Tresorerie_Utilisateurs SharePoint list inside Power Apps.
 *    Outside Power Apps (local dev has no connector to reach), the same
 *    public surface (useUsers, findUserByEmail, upsertUser, removeUser,
 *    setUserActive) falls back to a local/localStorage test store so the UI
 *    keeps working undeployed.
 *  - "privileges": which page ids each role is allowed to see — the four built-in
 *    roles plus any role created in GestionPrivilegesPage (a role is just a name and
 *    its pages, see roles.ts). Edited there and consumed by App.tsx / Sidebar for
 *    gating. Backed by the Tresorerie_Privileges SharePoint list inside Power Apps
 *    (one row per role: Title = role name, field_1 = page ids joined by commas), so an
 *    admin's changes reach every user. Outside Power Apps it falls back to localStorage.
 */

import { useEffect, useMemo, useSyncExternalStore } from 'react'
import type { AppRole } from './auth'
import { isPowerAppsEnvironment } from './environment'
import { Tresorerie_UtilisateursService } from '../generated/services/Tresorerie_UtilisateursService'
import type { Tresorerie_UtilisateursRead } from '../generated/models/Tresorerie_UtilisateursModel'
import { Tresorerie_PrivilegesService } from '../generated/services/Tresorerie_PrivilegesService'
import type { Tresorerie_PrivilegesRead } from '../generated/models/Tresorerie_PrivilegesModel'
import { toastError } from './toast'
import { cleRole, estRoleIntegre, fusionnerPrivileges, nomCanonique, ordonnerRoles, pagesDepuisTexte, pagesVersTexte, validerNomRole } from './roles'
import type { SignatureSlot } from './interbancaire'

export type { AppRole }

export interface AppUser {
  id: string
  email: string
  displayName: string
  role: AppRole
  actif: boolean
  /**
   * Which MT320 signature slot (Opérateur/Vérificateur/Autorisation/Back
   * office — see lib/interbancaire.ts's SignatureSlot) this Trésorier is
   * allowed to sign — each treasurer signs only their own part, never any
   * slot. Meaningful only for role 'Tresorier'. Persisted via
   * Tresorerie_Utilisateurs' field_4 (previously unused — see recordToUser).
   */
  signerActor?: SignatureSlot
  /**
   * Code agence (5 chiffres, voir lib/suiviCaisse.ts's EncaisseLigne.code) à
   * laquelle ce compte est rattaché — meaningful only for role 'DA'
   * (Directeur d'Agence) : filtre Devise et Suivi de caisse à cette seule
   * agence. Persisté via Tresorerie_Utilisateurs' field_5 (jusqu'ici inutilisé).
   */
  agenceCode?: string
}

export { ROLES_INTEGRES } from './roles'

/** Every navigable page id, in the same order as the sidebar. */
export const PAGE_IDS = [
  'dashboard',
  'projection',
  'rapport-general',
  'suivi-decision',
  'saisie-agences',
  'validation-tresorerie',
  'suivi-caisse',
  'releves-beac',
  'portefeuille-titres',
  'swap-titres',
  'achat-vente-titres',
  'pension-livree',
  'remboursement-titres',
  'reporting-titres',
  'obligations',
  'reserves-obligatoires',
  'emprunts',
  'mes-signatures',
  'amortissement',
  'emprunts-autres-institutions',
  'controle-mt320',
  'devise',
  'devise-disponibilite',
  'journal-activite',
  'gestion-utilisateurs',
  'gestion-privileges',
] as const

export type PageId = (typeof PAGE_IDS)[number]

const USERS_STORAGE_KEY = 'treasury-rbac-users'
const PRIVILEGES_STORAGE_KEY = 'treasury-rbac-privileges'

/** Local-dev-only fallback accounts (no SharePoint connector to reach outside Power Apps). */
const DEFAULT_USERS: AppUser[] = [
  {
    id: 'u-super-tresorier',
    email: 'super.tresorier@demobank.example',
    displayName: 'Super Trésorier (test)',
    role: 'SuperTresorier',
    actif: true,
  },
  { id: 'u-admin', email: 'admin@demobank.example', displayName: 'Admin (test)', role: 'Administrateur', actif: true },
  { id: 'u-admin-i', email: 'agent_dri_04@demobank.example', displayName: 'Agent 04', role: 'Administrateur', actif: true },
  { id: 'u-admin-iii', email: 'agent_dri_03@demobank.example', displayName: 'Agent 03', role: 'Administrateur', actif: true },
  { id: 'u-admin-ii', email: 'admin02@demobank.example', displayName: 'Admin 02 (test)', role: 'Administrateur', actif: true },
  { id: 'u-tresorier', email: 'tresorier@demobank.example', displayName: 'Trésorier (test)', role: 'Tresorier', actif: true },
  { id: 'u-agent', email: 'agent@demobank.example', displayName: 'Agent (test)', role: 'Agent', actif: true },
  { id: 'u-controleur', email: 'controleur@demobank.example', displayName: 'Contrôleur (test)', role: 'Controleur', actif: true },
]

/**
 * Le Super Trésorier garde toujours un accès complet, pour éviter de se
 * verrouiller hors de l'application — c'est désormais le rôle qui hérite de
 * ce qu'était l'accès complet de l'Administrateur. L'Administrateur, lui, est
 * volontairement limité : un rôle technique (tableau de bord + devise) plutôt
 * que le rôle qui pilote la trésorerie au quotidien.
 */
const DEFAULT_PRIVILEGES: Record<string, PageId[]> = {
  SuperTresorier: [...PAGE_IDS],
  Administrateur: ['dashboard', 'devise', 'devise-disponibilite'],
  // Rôle technique créé pour ce seul écran : ne voit QUE la disponibilité
  // (sans montant) des devises par agence — voir DeviseDisponibilitePage et
  // lib/deviseDisponibilite.ts. Pas de tableau de bord, pas d'autre page :
  // c'est le point de la demande qui a créé ce rôle. Un rôle "personnalisé"
  // au sens de roles.ts (absent de ROLES_INTEGRES), seedé ici comme les
  // built-ins pour exister dès le premier démarrage plutôt que de dépendre
  // d'un admin qui le crée à la main dans Gestion des privilèges.
  Devise: ['devise-disponibilite'],
  // Directeur d'Agence : voit Devise et Suivi de caisse comme tout le monde,
  // mais lecture seule et filtrés à sa SEULE agence (AppUser.agenceCode) —
  // voir DevisePage.tsx et SuiviCaissePage.tsx, qui font le filtrage. Pas de
  // "devise-disponibilite" : ce rôle voit déjà les vrais montants de sa
  // propre agence, la version "sans montant" (pour un autre public) n'a rien
  // à lui apporter.
  DA: ['devise', 'suivi-caisse'],
  Tresorier: [
    'dashboard',
    'projection',
    'rapport-general',
    'suivi-decision',
    'validation-tresorerie',
    'suivi-caisse',
    'releves-beac',
    'portefeuille-titres',
    'swap-titres',
    'achat-vente-titres',
    'pension-livree',
    'remboursement-titres',
    'reporting-titres',
    'obligations',
    'reserves-obligatoires',
    'emprunts',
    'mes-signatures',
    'amortissement',
    'emprunts-autres-institutions',
    'devise',
  ],
  Agent: ['dashboard', 'projection', 'rapport-general', 'suivi-decision', 'saisie-agences'],
  // Le Contrôleur ne voit que le tableau de bord et les dossiers MT320
  // complets — jamais les dossiers en cours, ni les autres écrans de trésorerie.
  Controleur: ['dashboard', 'rapport-general', 'suivi-decision', 'controle-mt320'],
}

function loadLocalUsers(): AppUser[] {
  if (typeof window === 'undefined') return DEFAULT_USERS
  try {
    const raw = window.localStorage.getItem(USERS_STORAGE_KEY)
    if (!raw) return DEFAULT_USERS
    const parsed = JSON.parse(raw) as AppUser[]
    if (!Array.isArray(parsed) || parsed.length === 0) return DEFAULT_USERS
    // Merge in any default test account not already present — e.g. a role
    // added after this browser already had a saved user list (like
    // Controleur) — without touching anything an admin already edited.
    const existingEmails = new Set(parsed.map((u) => u.email.toLowerCase()))
    const missingDefaults = DEFAULT_USERS.filter((u) => !existingEmails.has(u.email.toLowerCase()))
    return missingDefaults.length > 0 ? [...parsed, ...missingDefaults] : parsed
  } catch {
    return DEFAULT_USERS
  }
}

function loadPrivileges(): Record<string, string[]> {
  if (typeof window === 'undefined') return DEFAULT_PRIVILEGES
  try {
    const raw = window.localStorage.getItem(PRIVILEGES_STORAGE_KEY)
    if (!raw) return DEFAULT_PRIVILEGES
    const parsed = JSON.parse(raw) as Record<string, string[]>
    return { ...DEFAULT_PRIVILEGES, ...parsed, SuperTresorier: [...PAGE_IDS] }
  } catch {
    return DEFAULT_PRIVILEGES
  }
}

let users: AppUser[] = isPowerAppsEnvironment() ? [] : loadLocalUsers()
let privileges: Record<string, string[]> = isPowerAppsEnvironment() ? { ...DEFAULT_PRIVILEGES } : loadPrivileges()
/** Identifiant SharePoint de la ligne de chaque rôle dans Tresorerie_Privileges (Power Apps seulement). */
let privilegeIds = new Map<string, string>()
/**
 * Dans Power Apps, faux jusqu'à la première lecture de Tresorerie_Privileges : sans cela, un
 * utilisateur d'un rôle personnalisé verrait « aucun accès » le temps du chargement.
 */
let privilegesLoaded = !isPowerAppsEnvironment()

const userListeners = new Set<() => void>()
const privilegeListeners = new Set<() => void>()

function emitUsers() {
  if (!isPowerAppsEnvironment() && typeof window !== 'undefined') {
    window.localStorage.setItem(USERS_STORAGE_KEY, JSON.stringify(users))
  }
  userListeners.forEach((listener) => listener())
}

function emitPrivileges() {
  if (!isPowerAppsEnvironment() && typeof window !== 'undefined') {
    window.localStorage.setItem(PRIVILEGES_STORAGE_KEY, JSON.stringify(privileges))
  }
  privilegeListeners.forEach((listener) => listener())
}

function subscribeUsers(listener: () => void) {
  userListeners.add(listener)
  return () => userListeners.delete(listener)
}

function subscribePrivileges(listener: () => void) {
  privilegeListeners.add(listener)
  return () => privilegeListeners.delete(listener)
}

function getUsersSnapshot() {
  return users
}

function getPrivilegesSnapshot() {
  return privileges
}

/**
 * Rows typed directly into the SharePoint grid (rather than through
 * GestionUtilisateursPage) tend to leave Title as just the row number
 * ("1", "2" — SharePoint's own default), not a real name. So displayName is
 * always derived from the Utilisateur email's local part instead of trusting
 * Title: "agent_dri_04@demobank.example" -> "Agent Dri 04".
 */
function formatDisplayNameFromEmail(email: string): string {
  const localPart = email.split('@')[0] ?? email
  return localPart
    .split(/[._-]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase())
    .join(' ')
}

// The live Tresorerie_Utilisateurs list has Utilisateur/Role/Actif as plain
// text columns (SharePoint generic "field_N" internal names, not Person/
// Choice types) — see the connection-fix conversation for how that was
// confirmed. field_1=Utilisateur (email), field_2=Role, field_3=Actif,
// field_4=SignerActor, field_5=AgenceCode (previously unused — the generated
// model has it and field_5 available on the live list; field_4 now carries
// signerActor's SignatureSlot id, field_5 the DA's agency code, or empty
// when unset).
function textFieldValue(value: unknown): string {
  if (typeof value === 'string') return value.trim()
  if (typeof value === 'number') return String(value)
  if (value && typeof value === 'object') {
    const candidate = value as Record<string, unknown>
    for (const key of ['Email', 'Value', 'value', 'DisplayValue']) {
      if (typeof candidate[key] === 'string') return candidate[key].trim()
    }
  }
  return ''
}

function activeFieldValue(value: unknown): boolean {
  if (value === true || value === 1) return true
  const normalized = textFieldValue(value).toLowerCase()
  return normalized === 'yes' || normalized === 'true' || normalized === '1' || normalized === 'oui'
}

function recordToUser(record: Tresorerie_UtilisateursRead): AppUser | null {
  // Depending on how the SharePoint columns were created, the connector can
  // return plain text, a Choice value, a Person value, or a native Boolean.
  // Keep login tolerant of all four representations.
  const email = textFieldValue(record.field_1)
  const role = textFieldValue(record.field_2)
  if (record.ID === undefined || !email || !role) return null
  return {
    id: String(record.ID),
    email,
    displayName: formatDisplayNameFromEmail(email),
    // SharePoint may contain the display form "Super Trésorier" while the
    // application uses the stable key "SuperTresorier" for permissions.
    role: nomCanonique(role) as AppRole,
    actif: activeFieldValue(record.field_3),
    signerActor: (textFieldValue(record.field_4) || undefined) as SignatureSlot | undefined,
    agenceCode: textFieldValue(record.field_5) || undefined,
  }
}

let usersLoadPromise: Promise<void> | null = null

/**
 * Set when the last SharePoint fetch of Tresorerie_Utilisateurs failed
 * outright (permission/connection error, thrown exception, or a paginated
 * request that never completed) — distinct from a real "this email isn't in
 * the list" result. auth.ts uses this to tell the two situations apart on
 * the "Accès refusé" screen instead of showing the same message for both.
 */
let usersLoadError: string | null = null

export function getUsersLoadError(): string | null {
  return usersLoadError
}

/** Loads (or reloads) the users list from Tresorerie_Utilisateurs. No-op outside Power Apps. */
async function reloadUsersFromSharePoint(): Promise<void> {
  if (!isPowerAppsEnvironment()) return

  const records: Tresorerie_UtilisateursRead[] = []
  let skipToken: string | undefined
  // Safety cap so this can never hang forever on a skipToken that doesn't advance.
  let pageCount = 0
  const MAX_PAGES = 50
  let failed = false

  try {
    do {
      // top set explicitly — left to the connector's own default it lands
      // around ~100/page (see editHistoryLoader.ts, where this was first
      // diagnosed), silently truncating any list past that.
      const result = await Tresorerie_UtilisateursService.getAll({ top: 5000, skipToken })
      if (!result.success) {
        console.error('Failed to load Tresorerie_Utilisateurs', result.error)
        failed = true
        break
      }
      records.push(...(result.data ?? []))
      skipToken = result.skipToken
      pageCount += 1
    } while (skipToken && pageCount < MAX_PAGES)

    if (skipToken && pageCount >= MAX_PAGES) {
      console.error('Tresorerie_Utilisateurs: aborted pagination after', MAX_PAGES, 'pages — possible stuck skipToken')
      failed = true
    }
  } catch (err) {
    console.error('Failed to load Tresorerie_Utilisateurs', err)
    failed = true
  }

  usersLoadError = failed
    ? "Impossible de charger la liste des utilisateurs autorisés (Tresorerie_Utilisateurs) — vérifiez la connexion SharePoint."
    : null
  users = records.map(recordToUser).filter((u): u is AppUser => u !== null)
  emitUsers()
}

/** Ensures the SharePoint-backed list has been fetched at least once. No-op outside Power Apps. */
function ensureUsersLoaded(): Promise<void> {
  if (!isPowerAppsEnvironment()) return Promise.resolve()
  if (!usersLoadPromise) usersLoadPromise = reloadUsersFromSharePoint()
  return usersLoadPromise
}

void ensureUsersLoaded()

/** All applicative accounts, kept in sync across every component using it. */
export function useUsers(): AppUser[] {
  useEffect(() => {
    void ensureUsersLoaded()
  }, [])
  return useSyncExternalStore(subscribeUsers, getUsersSnapshot, () => DEFAULT_USERS)
}

/**
 * Plain (non-hook) lookup used outside React, e.g. by lib/auth.ts to decide
 * whether a typed/signed-in email is known and still allowed to log in.
 * Awaits the initial SharePoint fetch so a cold app start doesn't race a
 * real login attempt into a false "unknown user".
 */
export async function findUserByEmail(email: string): Promise<AppUser | undefined> {
  await ensureUsersLoaded()
  const normalized = email.trim().toLowerCase()
  return users.find((u) => u.email.toLowerCase() === normalized)
}

/** Page ids each role is allowed to reach. */
export function usePrivileges(): Record<string, string[]> {
  useEffect(() => {
    void ensurePrivilegesLoaded()
  }, [])
  return useSyncExternalStore(subscribePrivileges, getPrivilegesSnapshot, () => DEFAULT_PRIVILEGES)
}

/** Faux tant que les privilèges n'ont pas été lus dans SharePoint : l'application attend avant de décider qui voit quoi. */
export function usePrivilegesReady(): boolean {
  useEffect(() => {
    void ensurePrivilegesLoaded()
  }, [])
  return useSyncExternalStore(subscribePrivileges, () => privilegesLoaded, () => true)
}

/** Every role that exists, built-in ones first. */
export function useRoles(): string[] {
  const p = usePrivileges()
  return useMemo(() => ordonnerRoles(Object.keys(p)), [p])
}

/**
 * Lit Tresorerie_Privileges. En cas d'échec, les privilèges par défaut restent en place (comme avant
 * ce stockage partagé) et l'utilisateur en est averti : mieux vaut le savoir que croire que les
 * droits configurés s'appliquent.
 */
async function reloadPrivilegesFromSharePoint(): Promise<void> {
  if (!isPowerAppsEnvironment()) return

  const records: Tresorerie_PrivilegesRead[] = []
  let skipToken: string | undefined
  let pageCount = 0
  const MAX_PAGES = 50
  let failed = false

  try {
    do {
      const result = await Tresorerie_PrivilegesService.getAll({ top: 5000, skipToken })
      if (!result.success) {
        console.error('Failed to load Tresorerie_Privileges', result.error)
        failed = true
        break
      }
      records.push(...(result.data ?? []))
      skipToken = result.skipToken
      pageCount += 1
    } while (skipToken && pageCount < MAX_PAGES)
    if (skipToken && pageCount >= MAX_PAGES) failed = true
  } catch (err) {
    console.error('Failed to load Tresorerie_Privileges', err)
    failed = true
  }

  if (failed) {
    toastError("Impossible de charger les privilèges (Tresorerie_Privileges) : les droits par défaut s'appliquent.", { title: 'Privilèges' })
  } else {
    const lignes = records
      .filter((r): r is Tresorerie_PrivilegesRead & { ID: number; Title: string } => r.ID !== undefined && !!r.Title)
      .sort((a, b) => a.ID - b.ID)
      .map((r) => ({ id: String(r.ID), role: r.Title, pages: pagesDepuisTexte(r.field_1, PAGE_IDS) }))
    const fusion = fusionnerPrivileges(DEFAULT_PRIVILEGES, lignes, PAGE_IDS)
    privileges = fusion.privileges
    privilegeIds = fusion.ids
  }
  privilegesLoaded = true
  emitPrivileges()
}

let privilegesLoadPromise: Promise<void> | null = null

function ensurePrivilegesLoaded(): Promise<void> {
  if (!isPowerAppsEnvironment()) return Promise.resolve()
  if (!privilegesLoadPromise) privilegesLoadPromise = reloadPrivilegesFromSharePoint()
  return privilegesLoadPromise
}

void ensurePrivilegesLoaded()

function generateId(): string {
  return `u-${Math.random().toString(36).slice(2, 10)}`
}

export interface UpsertUserResult {
  success: boolean
  error?: string
}

export async function upsertUser(input: {
  id?: string
  email: string
  displayName: string
  role: AppRole
  actif: boolean
  signerActor?: SignatureSlot
  agenceCode?: string
}): Promise<UpsertUserResult> {
  const email = input.email.trim()
  const displayName = input.displayName.trim() || email

  if (!isPowerAppsEnvironment()) {
    if (input.id) {
      users = users.map((u) =>
        u.id === input.id
          ? { ...u, email, displayName, role: input.role, actif: input.actif, signerActor: input.signerActor, agenceCode: input.agenceCode }
          : u,
      )
    } else {
      users = [
        ...users,
        { id: generateId(), email, displayName, role: input.role, actif: input.actif, signerActor: input.signerActor, agenceCode: input.agenceCode },
      ]
    }
    emitUsers()
    return { success: true }
  }

  try {
    const payload = {
      Title: displayName,
      field_1: email,
      field_2: input.role,
      field_3: input.actif ? 'Yes' : 'No',
      field_4: input.signerActor ?? '',
      field_5: input.agenceCode ?? '',
    }

    const result = input.id
      ? await Tresorerie_UtilisateursService.update(input.id, payload)
      : await Tresorerie_UtilisateursService.create(payload)

    if (!result.success) {
      console.error('Tresorerie_Utilisateurs write rejected', result.error)
      return { success: false, error: "L'enregistrement a échoué. Veuillez réessayer." }
    }

    await reloadUsersFromSharePoint()
    return { success: true }
  } catch (err) {
    console.error('Failed to write to Tresorerie_Utilisateurs', err)
    return { success: false, error: "L'enregistrement a échoué. Veuillez réessayer." }
  }
}

export async function removeUser(id: string): Promise<void> {
  if (!isPowerAppsEnvironment()) {
    users = users.filter((u) => u.id !== id)
    emitUsers()
    return
  }

  try {
    await Tresorerie_UtilisateursService.delete(id)
    await reloadUsersFromSharePoint()
  } catch (err) {
    console.error('Failed to delete from Tresorerie_Utilisateurs', err)
  }
}

export async function setUserActive(id: string, actif: boolean): Promise<UpsertUserResult> {
  if (!isPowerAppsEnvironment()) {
    users = users.map((u) => (u.id === id ? { ...u, actif } : u))
    emitUsers()
    return { success: true }
  }

  try {
    const result = await Tresorerie_UtilisateursService.update(id, { field_3: actif ? 'Yes' : 'No' })
    if (!result.success) {
      console.error('Tresorerie_Utilisateurs write rejected', result.error)
      return { success: false, error: "La mise à jour du statut a échoué. Veuillez réessayer." }
    }
    await reloadUsersFromSharePoint()
    return { success: true }
  } catch (err) {
    console.error('Failed to update Actif on Tresorerie_Utilisateurs', err)
    return { success: false, error: "La mise à jour du statut a échoué. Veuillez réessayer." }
  }
}

export interface ResultatRole {
  success: boolean
  error?: string
}

/** Écrit (crée ou met à jour) la ligne d'un rôle puis met le magasin à jour. */
async function ecrireRole(role: string, pageIds: readonly string[]): Promise<ResultatRole> {
  const pages = [...new Set(pageIds)].filter((p) => (PAGE_IDS as readonly string[]).includes(p))

  if (isPowerAppsEnvironment()) {
    try {
      const id = privilegeIds.get(role)
      const payload = { Title: role, field_1: pagesVersTexte(pages) }
      const result = id ? await Tresorerie_PrivilegesService.update(id, payload) : await Tresorerie_PrivilegesService.create(payload)
      if (!result.success) {
        console.error('Tresorerie_Privileges write rejected', result.error)
        return { success: false, error: "L'enregistrement des privilèges a échoué. Veuillez réessayer." }
      }
      if (!id && result.data?.ID !== undefined) privilegeIds = new Map(privilegeIds).set(role, String(result.data.ID))
    } catch (err) {
      console.error('Failed to write to Tresorerie_Privileges', err)
      return { success: false, error: "L'enregistrement des privilèges a échoué. Veuillez réessayer." }
    }
  }

  privileges = { ...privileges, [role]: pages }
  emitPrivileges()
  return { success: true }
}

/** Replaces the allowed page ids for a role. SuperTresorier is protected against lockout. */
export async function setRolePrivileges(role: AppRole, pageIds: string[]): Promise<ResultatRole> {
  if (role === 'SuperTresorier') return { success: true }
  return ecrireRole(role, pageIds)
}

/**
 * Crée un rôle personnalisé : un nom et les pages qu'il ouvre, rien d'autre. Le nom est refusé s'il
 * ressemble à un rôle existant (intégrés compris, sans tenir compte des accents ni de la casse).
 */
export async function createRole(nom: string, pageIds: readonly string[]): Promise<ResultatRole & { role?: string }> {
  const erreur = validerNomRole(nom, Object.keys(privileges))
  if (erreur) return { success: false, error: erreur }
  const role = nomCanonique(nom)
  const resultat = await ecrireRole(role, pageIds)
  return { ...resultat, role: resultat.success ? role : undefined }
}

/**
 * Supprime un rôle personnalisé. Refusé pour un rôle intégré, et tant qu'un utilisateur le porte : le
 * supprimer le priverait de toute page à sa prochaine connexion.
 */
export async function deleteRole(role: AppRole): Promise<ResultatRole> {
  if (estRoleIntegre(role)) return { success: false, error: 'Un rôle intégré ne peut pas être supprimé.' }
  const porteurs = users.filter((u) => cleRole(u.role) === cleRole(role)).length
  if (porteurs > 0) {
    return { success: false, error: `${porteurs} utilisateur(s) ont encore ce rôle : changez d'abord leur rôle dans Gestion des utilisateurs.` }
  }

  if (isPowerAppsEnvironment()) {
    try {
      const id = privilegeIds.get(role)
      if (id) await Tresorerie_PrivilegesService.delete(id)
      privilegeIds = new Map([...privilegeIds].filter(([r]) => r !== role))
    } catch (err) {
      console.error('Failed to delete from Tresorerie_Privileges', err)
      return { success: false, error: 'La suppression du rôle a échoué. Veuillez réessayer.' }
    }
  }

  privileges = Object.fromEntries(Object.entries(privileges).filter(([r]) => r !== role))
  emitPrivileges()
  return { success: true }
}
