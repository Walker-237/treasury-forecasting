/**
 * Session resolution.
 *
 * Inside Power Apps, `resolveSessionForCurrentUser` is the real login path:
 * it reads the actual signed-in Microsoft 365 identity from
 * `currentUser.ts` (Office365Users — proof of being an Demo Bank user is
 * simply that the tenant's connector can resolve them) and checks it
 * against the admin-managed allowlist in `rbac.ts`. There is no typing, no
 * form — either the signed-in identity is on the allowlist and active, or
 * it isn't.
 *
 * Outside Power Apps (local dev has no real M365 session to read),
 * `resolveRoleForEmail` — a typed-email lookup against the same allowlist —
 * is kept as the dev-only fallback so the app stays usable without deploying.
 * See `TestLoginPage.tsx`, which is only ever rendered in that dev path.
 *
 * Both resolvers below go through `rbac.ts`'s `findUserByEmail`, which reads
 * from the Tresorerie_Utilisateurs SharePoint list inside Power Apps (local
 * fallback list otherwise) — see that file's header comment.
 */

import { findUserByEmail, getUsersLoadError } from './rbac'
import { getCurrentUser } from './currentUser'
import type { SignatureSlot } from './interbancaire'

/**
 * Le nom d'un rôle. Les quatre rôles intégrés (voir roles.ts) existent toujours ; les autres sont
 * créés dans Gestion des privilèges et ne portent que des droits d'accès aux pages.
 */
export type AppRole = string

export interface Session {
  email: string
  role: AppRole
  displayName: string
  /** Which MT320 signature slot this account may sign — see AppUser.signerActor in rbac.ts. */
  signerActor?: SignatureSlot
  /** Agence à laquelle ce compte est rattaché — see AppUser.agenceCode in rbac.ts. Meaningful only for role 'DA'. */
  agenceCode?: string
}

/** Roles allowed to administer application-wide settings. */
export function isAdministratorRole(role: AppRole): boolean {
  return role === 'Administrateur'
}

const SESSION_STORAGE_KEY = 'treasury-test-session'

export class UnknownUserError extends Error {
  readonly email: string
  readonly displayName?: string
  constructor(email: string, displayName?: string) {
    super(`Aucun rôle trouvé pour "${email}" dans Tresorerie_Utilisateurs.`)
    this.name = 'UnknownUserError'
    this.email = email
    this.displayName = displayName
  }
}

export class InactiveUserError extends Error {
  readonly email: string
  readonly displayName?: string
  constructor(email: string, displayName?: string) {
    super(`Le compte "${email}" a été banni. Contactez un administrateur.`)
    this.name = 'InactiveUserError'
    this.email = email
    this.displayName = displayName
  }
}

/** Thrown when the Office365Users connector itself couldn't resolve a signed-in identity at all (not an allowlist problem). */
export class IdentityUnavailableError extends Error {
  constructor() {
    super("Impossible de déterminer votre identité Microsoft 365. Réessayez, ou contactez un administrateur si le problème persiste.")
    this.name = 'IdentityUnavailableError'
  }
}

/**
 * Thrown when the signed-in identity resolved fine but the allowlist itself
 * (Tresorerie_Utilisateurs) couldn't be read from SharePoint — a connection
 * or permission problem, not a real "not on the list" result. Distinct from
 * UnknownUserError so the "Accès refusé" screen doesn't tell someone they
 * need to be added when they may already be authorized and we just
 * couldn't check.
 */
export class DirectoryUnavailableError extends Error {
  readonly email: string
  readonly displayName?: string
  constructor(email: string, displayName?: string) {
    super(`Impossible de vérifier les autorisations pour "${email}" : la liste Tresorerie_Utilisateurs n'a pas pu être chargée.`)
    this.name = 'DirectoryUnavailableError'
    this.email = email
    this.displayName = displayName
  }
}

/**
 * Resolves an app role for a typed email address.
 *
 * Looks the email up against the same account store shown/edited in
 * "Gestion des utilisateurs" (src/lib/rbac.ts) — so a banned account
 * (`actif: false`) is correctly refused here instead of only being
 * cosmetically greyed out in the admin list.
 *
 * Local-dev-only fallback — see this module's header comment. Kept behind
 * TestLoginPage.tsx, which is only rendered when `!isPowerAppsEnvironment()`.
 */
export async function resolveRoleForEmail(rawEmail: string): Promise<Session> {
  const email = rawEmail.trim().toLowerCase()

  const user = await findUserByEmail(email)
  if (!user) {
    throw new UnknownUserError(email)
  }
  if (!user.actif) {
    throw new InactiveUserError(email)
  }

  return { email: user.email, role: user.role, displayName: user.displayName, signerActor: user.signerActor, agenceCode: user.agenceCode }
}

/**
 * The real login path once deployed inside Power Apps: reads the actual
 * signed-in Microsoft 365 identity (`currentUser.ts`) and checks it
 * against the same admin-managed allowlist as `resolveRoleForEmail`. No
 * typing, no form — either the signed-in identity is on the allowlist and
 * active, or it isn't.
 */
export async function resolveSessionForCurrentUser(): Promise<Session> {
  const current = await getCurrentUser()
  // `mail` is not guaranteed to be populated for every Microsoft 365 account;
  // the UPN is the reliable fallback, and some tenants expose both with
  // different casing/aliases. Try both before refusing access.
  const candidateEmails = [current.mail, current.userPrincipalName]
    .map((value) => (value ?? '').trim().toLowerCase())
    .filter((value, index, values) => value && values.indexOf(value) === index)
  if (candidateEmails.length === 0) {
    throw new IdentityUnavailableError()
  }

  let user
  let matchedEmail = candidateEmails[0]
  for (const candidateEmail of candidateEmails) {
    const candidate = await findUserByEmail(candidateEmail)
    if (candidate) {
      user = candidate
      matchedEmail = candidateEmail
      break
    }
  }
  if (!user) {
    const loadError = getUsersLoadError()
    if (loadError) {
      throw new DirectoryUnavailableError(matchedEmail, current.displayName)
    }
    throw new UnknownUserError(matchedEmail, current.displayName)
  }
  if (!user.actif) {
    throw new InactiveUserError(user.email, current.displayName)
  }

  return { email: user.email, role: user.role, displayName: user.displayName, signerActor: user.signerActor, agenceCode: user.agenceCode }
}

export function saveSession(session: Session): void {
  sessionStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(session))
}

export function loadSession(): Session | null {
  const raw = sessionStorage.getItem(SESSION_STORAGE_KEY)
  if (!raw) return null
  try {
    return JSON.parse(raw) as Session
  } catch {
    return null
  }
}

export function clearSession(): void {
  sessionStorage.removeItem(SESSION_STORAGE_KEY)
}
