/**
 * Rôles — logique pure (aucun état, aucun accès stockage).
 *
 * Un rôle est un simple NOM auquel est attachée une liste de pages accessibles. Les cinq
 * rôles historiques (SuperTresorier, Administrateur, Trésorier, Agent, Contrôleur) sont
 * « intégrés » : ils existent toujours et gardent leurs comportements propres (l'Agent est en
 * lecture seule sur la projection, le Trésorier signe un créneau MT320, le Super Trésorier a
 * tout et ne peut pas se verrouiller dehors — l'Administrateur, lui, est volontairement limité
 * au tableau de bord et à l'onglet Devise, un rôle technique plutôt qu'un rôle métier). Tout
 * autre rôle est « personnalisé » : il n'ouvre que les pages qu'on lui a cochées, sans aucun
 * autre comportement.
 */

export const ROLES_INTEGRES = ['SuperTresorier', 'Administrateur', 'Tresorier', 'Agent', 'Controleur'] as const

/** Sans accents ni casse ni espaces multiples : « Trésorier » et « tresorier  » sont le même rôle. */
export function cleRole(nom: string): string {
  return nom
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()
}

export function estRoleIntegre(role: string): boolean {
  return ROLES_INTEGRES.some((r) => cleRole(r) === cleRole(role))
}

/** Le nom canonique d'un rôle intégré (« tresorier » → « Tresorier »), sinon le nom nettoyé. */
export function nomCanonique(nom: string): string {
  const propre = nom.replace(/\s+/g, ' ').trim()
  return ROLES_INTEGRES.find((r) => cleRole(r) === cleRole(propre)) ?? propre
}

export const LONGUEUR_MIN_ROLE = 2
export const LONGUEUR_MAX_ROLE = 40

/**
 * Message d'erreur si `nom` ne peut pas devenir un nouveau rôle, sinon null. Un nom déjà pris
 * (rôles intégrés compris, sans tenir compte des accents ni de la casse) est refusé : deux rôles
 * aux noms presque identiques seraient une source d'erreurs d'attribution.
 */
export function validerNomRole(nom: string, existants: readonly string[]): string | null {
  const propre = nom.replace(/\s+/g, ' ').trim()
  if (propre.length < LONGUEUR_MIN_ROLE) return `Le nom du rôle doit faire au moins ${LONGUEUR_MIN_ROLE} caractères.`
  if (propre.length > LONGUEUR_MAX_ROLE) return `Le nom du rôle ne peut pas dépasser ${LONGUEUR_MAX_ROLE} caractères.`
  if (/[|;,\\/<>]/.test(propre)) return 'Le nom du rôle ne peut pas contenir | ; , / \\ < >.'
  if (existants.some((r) => cleRole(r) === cleRole(propre))) return 'Un rôle porte déjà ce nom.'
  return null
}

/** Administrateur d'abord, puis les autres rôles intégrés, puis les rôles personnalisés par ordre alphabétique. */
export function ordonnerRoles(roles: readonly string[]): string[] {
  const rang = (r: string) => {
    const i = ROLES_INTEGRES.findIndex((x) => cleRole(x) === cleRole(r))
    return i === -1 ? ROLES_INTEGRES.length : i
  }
  return [...roles].sort((a, b) => rang(a) - rang(b) || a.localeCompare(b, 'fr'))
}

// --- Correspondance avec la colonne « Pages » de la liste -------------------------------

/** Les ids de pages sont stockés dans une seule colonne texte, séparés par des virgules. */
export function pagesVersTexte(pages: readonly string[]): string {
  return [...new Set(pages)].join(',')
}

/** Relit la colonne ; un id inconnu (page renommée ou retirée depuis) est ignoré plutôt que de bloquer le chargement. */
export function pagesDepuisTexte(texte: string | undefined | null, pagesConnues: readonly string[]): string[] {
  const connues = new Set(pagesConnues)
  return [
    ...new Set(
      (texte ?? '')
        .split(/[,;\n]/)
        .map((p) => p.trim())
        .filter((p) => connues.has(p)),
    ),
  ]
}

export interface LignePrivileges {
  /** Identifiant SharePoint de la ligne ; absent en stockage local. */
  id?: string
  role: string
  pages: string[]
}

/**
 * Assemble les privilèges de tous les rôles :
 *   - les rôles intégrés partent de leurs valeurs par défaut, qu'une ligne enregistrée remplace ;
 *   - le Super Trésorier a TOUJOURS toutes les pages, quoi qu'une ligne en dise (pas de verrouillage) ;
 *   - toute autre ligne crée un rôle personnalisé.
 * Deux lignes pour le même rôle : la dernière l'emporte (l'appelant les fournit triées par id).
 */
export function fusionnerPrivileges(
  defauts: Readonly<Record<string, readonly string[]>>,
  lignes: readonly LignePrivileges[],
  toutesPages: readonly string[],
): { privileges: Record<string, string[]>; ids: Map<string, string> } {
  const privileges: Record<string, string[]> = Object.fromEntries(Object.entries(defauts).map(([r, p]) => [r, [...p]]))
  const ids = new Map<string, string>()
  const pagesValides = new Set(toutesPages)

  for (const ligne of lignes) {
    const role = nomCanonique(ligne.role)
    if (role === '') continue
    privileges[role] = ligne.pages.filter((p) => pagesValides.has(p))
    if (ligne.id) ids.set(role, ligne.id)
  }
  privileges.SuperTresorier = [...toutesPages]
  return { privileges, ids }
}
