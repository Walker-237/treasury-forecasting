/**
 * Resolves the identity of the person currently using the app, for stamping
 * edit-history / submission / validation entries (SaisiePar, ValidePar,
 * ModifiePar, etc.).
 *
 * Backed by the `shared_office365users` connection (added via
 * `pac code add-data-source`) through the generated Office365UsersService.
 * Falls back to a local placeholder if the call fails (e.g. offline preview,
 * connection not yet authorized) so the rest of the app keeps working.
 */

import { Office365UsersService } from '../generated/services/Office365UsersService'
import { isPowerAppsEnvironment } from './environment'

const FALLBACK_NAME = 'Utilisateur local'

export interface CurrentUser {
  displayName: string
  mail: string | null
  userPrincipalName: string | null
  id: string | null
}

let cachedUser: CurrentUser | null = null
let inFlight: Promise<CurrentUser> | null = null

async function resolveCurrentUser(): Promise<CurrentUser> {
  // Outside Power Apps, this connector call has nothing to reach — skip it
  // instead of waiting on a call that's guaranteed to fail.
  if (!(await isPowerAppsEnvironment())) {
    return { displayName: FALLBACK_NAME, mail: null, userPrincipalName: null, id: null }
  }

  try {
    const result = await Office365UsersService.MyProfile_V2(
      'displayName,mail,userPrincipalName,id',
    )
    if (!result.success || !result.data) {
      console.error('Failed to load current user profile', result.error)
      return { displayName: FALLBACK_NAME, mail: null, userPrincipalName: null, id: null }
    }
    const { displayName, mail, userPrincipalName, id } = result.data
    return {
      displayName: displayName ?? FALLBACK_NAME,
      mail: mail ?? null,
      userPrincipalName: userPrincipalName ?? null,
      id: id ?? null,
    }
  } catch (err) {
    console.error('Failed to load current user profile', err)
    return { displayName: FALLBACK_NAME, mail: null, userPrincipalName: null, id: null }
  }
}

/**
 * Returns the full current-user profile (name, mail, UPN, id), cached for
 * the session so we only hit the connector once regardless of how many
 * hooks call this.
 */
export async function getCurrentUser(): Promise<CurrentUser> {
  if (cachedUser) return cachedUser
  if (!inFlight) {
    inFlight = resolveCurrentUser().then((user) => {
      cachedUser = user
      return user
    })
  }
  return inFlight
}

/**
 * Convenience wrapper for the common case (existing hooks only need the
 * display name for SaisiePar / ValidePar / ModifiePar stamps).
 */
export async function getCurrentUserName(): Promise<string> {
  const user = await getCurrentUser()
  return user.displayName
}