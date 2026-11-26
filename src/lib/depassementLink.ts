/**
 * Lien de commentaire d'un dépassement d'encaisse — logique pure.
 *
 * Le flux Power Automate qui relance par courriel les agences en dépassement place dans son
 * message un lien vers l'application, sur le modèle du lien de signature MT320 (`?op=<id>`, voir
 * reminders.ts) : `<lien de l'application>&dep=<code agence>&date=<AAAA-MM-JJ>`. À l'ouverture,
 * App.tsx affiche DepassementLinkPage, sans menu ni barre latérale, pour que le responsable
 * saisisse son commentaire sur CETTE agence et CETTE journée ; ce commentaire arrête les relances.
 */

export const PARAM_AGENCE = 'dep'
export const PARAM_DATE = 'date'

export interface LienDepassement {
  /** Code agence sur 5 chiffres, zéros initiaux compris. */
  code: string
  /** Journée du dépassement, AAAA-MM-JJ. */
  date: string
}

/** Ajoute `dep` et `date` au lien de l'application, qu'il porte déjà une requête ou non. */
export function construireLienDepassement(appPlayUrl: string, code: string, date: string): string {
  const separateur = appPlayUrl.includes('?') ? '&' : '?'
  return `${appPlayUrl}${separateur}${PARAM_AGENCE}=${encodeURIComponent(code)}&${PARAM_DATE}=${encodeURIComponent(date)}`
}

type Parametres = Pick<URLSearchParams, 'get'> | Readonly<Record<string, string | undefined>>

const lire = (parametres: Parametres, nom: string): string | null => {
  if (typeof (parametres as Pick<URLSearchParams, 'get'>).get === 'function') return (parametres as Pick<URLSearchParams, 'get'>).get(nom)
  return (parametres as Readonly<Record<string, string | undefined>>)[nom] ?? null
}

/** Une vraie date du calendrier : « 2026-02-30 » est refusée, pas décalée en mars. */
function dateValide(iso: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return false
  const [a, m, j] = iso.split('-').map(Number)
  const d = new Date(Date.UTC(a, m - 1, j))
  return d.getUTCFullYear() === a && d.getUTCMonth() === m - 1 && d.getUTCDate() === j
}

/**
 * Relit le lien depuis les paramètres d'URL (développement local) ou ceux que Power Apps expose
 * (`getContext().app.queryParams`). Null si l'un des deux manque ou est invalide : un lien
 * tronqué ne doit jamais ouvrir la page d'une autre agence ou d'un autre jour.
 */
export function lireLienDepassement(parametres: Parametres): LienDepassement | null {
  const codeBrut = (lire(parametres, PARAM_AGENCE) ?? '').trim()
  const date = (lire(parametres, PARAM_DATE) ?? '').trim()
  if (!/^\d{1,5}$/.test(codeBrut) || !dateValide(date)) return null
  return { code: codeBrut.padStart(5, '0'), date }
}
