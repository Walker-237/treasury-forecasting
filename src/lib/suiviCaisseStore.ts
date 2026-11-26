/**
 * Suivi de caisse — état partagé (encaisses, limites, répertoire des agences).
 *
 * Trois listes SharePoint (créées à partir des CSV de scripts/csv/) dans Power
 * Apps ; hors Power Apps (le développement local n'a pas de connecteur), un
 * stockage localStorage prend le relais pour que l'écran reste utilisable — même
 * schéma que agences.ts / operationsTitres.ts.
 *
 * Les listes ont été créées par import CSV, d'où des noms internes en field_N :
 *
 *   Tresorerie_Encaisse         Title = code, field_1 = agence, field_2 = devise,
 *                               field_3 = montant, field_4 = dateEncaisse (colonne
 *                               TEXTE, on y range AAAA-MM-JJ), field_5 = fichierSource,
 *                               field_6 = commentaire
 *   Tresorerie_Encaisse_Limites Title = code, field_1 = agence, field_2 = limite XAF
 *   Tresorerie_Suivi_Agences    Title = code, field_1 = agence, field_2 = responsable,
 *                               EmailResponsable = adresse du responsable (lue par le flux de relance)
 *
 * Title porte le code agence (texte à 5 chiffres, zéros initiaux compris).
 */

import { useEffect, useMemo, useSyncExternalStore } from 'react'
import { isPowerAppsEnvironment } from './environment'
import { toDateOnlyIso } from './dateColumns'
import { runWithConcurrency } from './runWithConcurrency'
import { toastError } from './toast'
import { AGENCES_INITIALES } from './suiviCaisseSeed'
import { Office365UsersService } from '../generated/services/Office365UsersService'
import { Tresorerie_EncaisseService } from '../generated/services/Tresorerie_EncaisseService'
import { Tresorerie_Encaisse_LimitesService } from '../generated/services/Tresorerie_Encaisse_LimitesService'
import { Tresorerie_Suivi_AgencesService } from '../generated/services/Tresorerie_Suivi_AgencesService'
import type { User } from '../generated/models/Office365UsersModel'
import type { Tresorerie_EncaisseRead } from '../generated/models/Tresorerie_EncaisseModel'
import type { Tresorerie_Encaisse_LimitesRead } from '../generated/models/Tresorerie_Encaisse_LimitesModel'
import type { Tresorerie_Suivi_AgencesRead } from '../generated/models/Tresorerie_Suivi_AgencesModel'
import {
  DEVISES_ETRANGERES,
  DEVISE_XAF,
  fusionnerAgencesImportees,
  reporterCommentaires,
  type AgenceSuivi,
  type Devise,
  type EncaisseLigne,
  type LigneImportee,
  type LimiteAgence,
} from './suiviCaisse'
import type { SoldeDevise } from './suiviCaisseCaisses'

const EN_LIGNE = isPowerAppsEnvironment()
/** Lignes lues par page, écritures simultanées : assez pour ne pas saturer le connecteur SharePoint. */
const PAGE = 5000
const MAX_PAGES = 50
const ECRITURES_SIMULTANEES = 5

// ---------------------------------------------------------------------------
// Mécanique commune
// ---------------------------------------------------------------------------

interface Store<T> {
  get: () => T[]
  set: (next: T[]) => void
  use: () => T[]
  /** Vrai une fois la première lecture terminée (réussie ou non) ; toujours vrai hors Power Apps. */
  usePret: () => boolean
  recharger: () => Promise<void>
}

/**
 * Collection en mémoire. Dans Power Apps elle se charge depuis SharePoint (`distant`)
 * et ne touche jamais localStorage ; ailleurs elle s'appuie sur localStorage. Les
 * instantanés ne changent de référence qu'à l'écriture.
 */
function creerStore<T>(cle: string, initial: () => T[], distant: () => Promise<T[]>, libelle: string): Store<T> {
  const chargerLocal = (): T[] => {
    if (typeof window === 'undefined') return initial()
    try {
      const brut = window.localStorage.getItem(cle)
      if (brut === null) return initial()
      const parse = JSON.parse(brut) as unknown
      return Array.isArray(parse) ? (parse as T[]) : initial()
    } catch {
      return initial()
    }
  }

  let valeur: T[] = EN_LIGNE ? [] : chargerLocal()
  let chargement: Promise<void> | null = null
  let charge = !EN_LIGNE
  const ecouteurs = new Set<() => void>()
  const emettre = () => ecouteurs.forEach((fn) => fn())
  const subscribe = (fn: () => void) => {
    ecouteurs.add(fn)
    return () => {
      ecouteurs.delete(fn)
    }
  }

  const recharger = async () => {
    if (!EN_LIGNE) return
    try {
      valeur = await distant()
      emettre()
    } catch (err) {
      console.error(`Suivi de caisse : lecture impossible (${libelle})`, err)
      toastError(`Impossible de charger ${libelle}. Rechargez la page.`, { title: 'Suivi de caisse' })
    } finally {
      charge = true
      emettre()
    }
  }

  const assurerCharge = () => {
    if (EN_LIGNE && chargement === null) chargement = recharger()
  }
  assurerCharge()

  return {
    get: () => valeur,
    set: (next) => {
      valeur = next
      if (!EN_LIGNE) {
        try {
          window.localStorage.setItem(cle, JSON.stringify(next))
        } catch (err) {
          // Quota dépassé ou stockage bloqué : l'état en mémoire reste juste pour la session.
          console.error(`Suivi de caisse : écriture locale impossible (${cle})`, err)
        }
      }
      emettre()
    },
    use: () => {
      useEffect(assurerCharge, [])
      return useSyncExternalStore(subscribe, () => valeur, () => [] as T[])
    },
    usePret: () => useSyncExternalStore(subscribe, () => charge, () => true),
    recharger,
  }
}

interface ResultatPage<R> {
  success: boolean
  data?: R[]
  error?: unknown
  skipToken?: string
}

/** Lit toutes les pages d'une liste ; échoue plutôt que de renvoyer une lecture tronquée. */
async function lireTout<R>(nom: string, page: (options: { top: number; skipToken?: string }) => Promise<ResultatPage<R>>): Promise<R[]> {
  const lignes: R[] = []
  let skipToken: string | undefined
  let pages = 0
  do {
    const resultat = await page({ top: PAGE, skipToken })
    if (!resultat.success) throw new Error(`Lecture de ${nom} refusée : ${texteErreur(resultat.error)}`)
    lignes.push(...(resultat.data ?? []))
    skipToken = resultat.skipToken
    pages += 1
  } while (skipToken && pages < MAX_PAGES)
  if (skipToken) throw new Error(`${nom} : pagination interrompue après ${MAX_PAGES} pages`)
  return lignes
}

/**
 * Le texte d'une erreur du connecteur. `String(erreur)` donnait « [object Object] » et cachait la
 * vraie raison (colonne inconnue, type refusé, droit manquant…) : on prend le message quand il
 * existe, sinon l'objet sérialisé.
 */
function texteErreur(erreur: unknown): string {
  if (erreur instanceof Error) return erreur.message
  if (typeof erreur === 'string') return erreur
  if (erreur && typeof erreur === 'object') {
    const message = (erreur as { message?: unknown }).message
    if (typeof message === 'string' && message !== '') return message
    try {
      return JSON.stringify(erreur)
    } catch {
      return String(erreur)
    }
  }
  return String(erreur)
}

function verifier(resultat: { success: boolean; error?: unknown }, contexte: string): void {
  if (!resultat.success) throw new Error(`${contexte} : ${texteErreur(resultat.error)}`)
}

function signalerEchec(message: string, err: unknown): void {
  console.error(message, err)
  toastError(message, { title: 'Suivi de caisse' })
}

const genererId = (prefixe: string) => `${prefixe}-${Math.random().toString(36).slice(2, 10)}`

/** Un code saisi hors du fichier (ou une colonne convertie en nombre) peut avoir perdu ses zéros. */
const normaliserCode = (code: string) => (/^\d{1,5}$/.test(code.trim()) ? code.trim().padStart(5, '0') : code.trim())

// ---------------------------------------------------------------------------
// Encaisses (XAF importé + devises saisies)
// ---------------------------------------------------------------------------

function recordToEncaisse(r: Tresorerie_EncaisseRead): EncaisseLigne | null {
  if (r.ID === undefined || !r.Title || !r.field_4) return null
  const devise = (r.field_2 || DEVISE_XAF) as Devise
  if (devise !== DEVISE_XAF && !(DEVISES_ETRANGERES as readonly string[]).includes(devise)) return null
  return {
    id: String(r.ID),
    code: normaliserCode(r.Title),
    agence: r.field_1 ?? '',
    devise,
    montant: r.field_3 ?? 0,
    dateEncaisse: toDateOnlyIso(r.field_4),
    fichierSource: r.field_5 ?? '',
    commentaire: r.field_6 ? r.field_6 : undefined,
  }
}

const encaisseToPayload = (l: EncaisseLigne) => ({
  Title: l.code,
  field_1: l.agence,
  field_2: l.devise,
  field_3: l.montant,
  field_4: l.dateEncaisse,
  field_5: l.fichierSource,
  field_6: l.commentaire ?? '',
})

const encaisses = creerStore<EncaisseLigne>(
  'treasury-suivi-caisse-encaisse',
  () => [],
  async () =>
    (await lireTout('Tresorerie_Encaisse', (o) => Tresorerie_EncaisseService.getAll(o)))
      .map(recordToEncaisse)
      .filter((l): l is EncaisseLigne => l !== null),
  'les encaisses',
)

export const useEncaisses = encaisses.use

/** Crée les lignes dans SharePoint ; au premier échec, défait ce qui a été créé pour ne pas laisser un import à moitié fait. */
async function creerEncaisses(lignes: readonly EncaisseLigne[]): Promise<EncaisseLigne[]> {
  const crees: EncaisseLigne[] = []
  const echecs: unknown[] = []
  await runWithConcurrency(lignes, ECRITURES_SIMULTANEES, async (ligne) => {
    if (echecs.length > 0) return
    try {
      const resultat = await Tresorerie_EncaisseService.create(encaisseToPayload(ligne))
      verifier(resultat, 'Création refusée')
      if (resultat.data?.ID === undefined) throw new Error('Création sans identifiant')
      crees.push({ ...ligne, id: String(resultat.data.ID) })
    } catch (err) {
      echecs.push(err)
    }
  })
  if (echecs.length > 0) {
    console.error('Tresorerie_Encaisse : création interrompue', echecs[0])
    await runWithConcurrency(crees, ECRITURES_SIMULTANEES, async (c) => {
      try {
        await Tresorerie_EncaisseService.delete(c.id)
      } catch (err) {
        console.error('Tresorerie_Encaisse : annulation partielle impossible', c.id, err)
      }
    })
    throw new Error("L'import a échoué : aucune donnée n'a été modifiée. Réessayez.")
  }
  return crees
}

async function supprimerEncaisses(lignes: readonly EncaisseLigne[], contexte: 'remplacement' | 'suppression' = 'remplacement'): Promise<void> {
  let echecs = 0
  await runWithConcurrency(lignes, ECRITURES_SIMULTANEES, async (l) => {
    try {
      await Tresorerie_EncaisseService.delete(l.id)
    } catch (err) {
      echecs += 1
      console.error('Tresorerie_Encaisse : suppression impossible', l.id, err)
    }
  })
  if (echecs > 0) {
    await encaisses.recharger()
    throw new Error(
      contexte === 'remplacement'
        ? `${echecs} ancienne(s) ligne(s) n'ont pas pu être supprimées : la journée peut apparaître en double. Réimportez le même fichier pour la corriger.`
        : `${echecs} ligne(s) n'ont pas pu être supprimées. La liste a été rechargée : vérifiez ce qui reste et réessayez.`,
    )
  }
}

/**
 * Remplace le solde XAF d'une journée par le contenu du fichier : rejouer
 * l'import d'une même date corrige la journée au lieu de la doubler. Les lignes
 * en devise de cette date ne sont pas touchées, et les commentaires déjà saisis
 * sur la journée sont conservés. Toute agence du fichier est aussi enregistrée
 * dans le répertoire des agences (voir enregistrerAgencesImportees).
 *
 * Dans SharePoint, les nouvelles lignes sont créées AVANT de supprimer les
 * anciennes : un échec en cours de route laisse la journée intacte au lieu de la
 * vider. Lève une Error au message affichable si l'import n'a pas abouti.
 */
export async function remplacerEncaisseXaf(
  dateEncaisse: string,
  lignes: readonly LigneImportee[],
  fichierSource: string,
): Promise<{ importees: number; remplacees: number; nouvellesAgences: number }> {
  const courant = encaisses.get()
  const estDuJour = (l: EncaisseLigne) => l.devise === DEVISE_XAF && l.dateEncaisse === dateEncaisse
  const anciennes = courant.filter(estDuJour)
  const gardees = courant.filter((l) => !estDuJour(l))
  const nouvelles: EncaisseLigne[] = reporterCommentaires(
    anciennes,
    lignes.map((l) => ({
      id: genererId('enc'),
      code: l.code,
      agence: l.agence,
      devise: DEVISE_XAF,
      montant: l.montant,
      dateEncaisse,
      fichierSource,
    })),
  )

  let finales = nouvelles
  if (EN_LIGNE) {
    finales = await creerEncaisses(nouvelles)
    await supprimerEncaisses(anciennes)
  }
  encaisses.set([...gardees, ...finales])

  const { nouvelles: nouvellesAgences } = await enregistrerAgencesImportees(lignes)
  return { importees: finales.length, remplacees: anciennes.length, nouvellesAgences }
}

/**
 * Remplace les soldes en devise d'une journée par ceux du fichier des caisses. Le
 * fichier fait foi pour la journée : les soldes saisis à la main à cette date sont
 * remplacés aussi, et une agence sans solde dans le fichier n'a plus de ligne (absent
 * = 0). Les lignes XAF ne sont pas touchées. Même ordre d'écriture que
 * remplacerEncaisseXaf : créer, puis supprimer, pour qu'un échec laisse la journée intacte.
 */
export async function remplacerEncaisseDevises(
  dateEncaisse: string,
  soldes: readonly SoldeDevise[],
  fichierSource: string,
): Promise<{ importees: number; remplacees: number }> {
  const courant = encaisses.get()
  const estDuJour = (l: EncaisseLigne) => l.devise !== DEVISE_XAF && l.dateEncaisse === dateEncaisse
  const anciennes = courant.filter(estDuJour)
  const gardees = courant.filter((l) => !estDuJour(l))
  const nouvelles: EncaisseLigne[] = soldes.map((sol) => ({
    id: genererId('enc'),
    code: sol.code,
    agence: sol.agence,
    devise: sol.devise,
    montant: sol.montant,
    dateEncaisse,
    fichierSource,
  }))

  let finales = nouvelles
  if (EN_LIGNE) {
    finales = await creerEncaisses(nouvelles)
    await supprimerEncaisses(anciennes)
  }
  encaisses.set([...gardees, ...finales])
  return { importees: finales.length, remplacees: anciennes.length }
}

/**
 * Supprime des lignes d'encaisse (XAF ou devise) par identifiant — une seule ou une
 * sélection entière. Lève une Error au message affichable si SharePoint refuse ; la liste
 * est alors relue pour refléter ce qui a réellement été supprimé.
 */
export async function supprimerLignesEncaisse(ids: readonly string[]): Promise<number> {
  const aSupprimer = new Set(ids)
  const cibles = encaisses.get().filter((l) => aSupprimer.has(l.id))
  if (cibles.length === 0) return 0
  if (EN_LIGNE) await supprimerEncaisses(cibles, 'suppression')
  encaisses.set(encaisses.get().filter((l) => !aSupprimer.has(l.id)))
  return cibles.length
}

/** Supprime des journées entières (XAF, devises et commentaires compris) : une ou plusieurs à la fois. */
export async function supprimerJournees(dates: readonly string[]): Promise<{ journees: number; lignes: number }> {
  const jours = new Set(dates)
  const ids = encaisses.get().filter((l) => jours.has(l.dateEncaisse)).map((l) => l.id)
  const lignes = await supprimerLignesEncaisse(ids)
  return { journees: jours.size, lignes }
}

/**
 * Commentaire sur l'encaisse XAF d'une agence pour une journée ; vide = commentaire effacé. Rend vrai si
 * le commentaire est bien enregistré (la page ouverte depuis le courriel de relance en a besoin pour dire
 * si les relances vont s'arrêter), faux sinon — la ligne est introuvable, ou SharePoint a refusé l'écriture
 * (un message est alors affiché).
 */
export async function definirCommentaireXaf(code: string, dateEncaisse: string, commentaire: string): Promise<boolean> {
  const texte = commentaire.trim()
  const cible = encaisses.get().find((l) => l.devise === DEVISE_XAF && l.code === code && l.dateEncaisse === dateEncaisse)
  if (!cible) return false
  try {
    if (EN_LIGNE) verifier(await Tresorerie_EncaisseService.update(cible.id, { field_6: texte }), 'Écriture refusée')
    encaisses.set(encaisses.get().map((l) => (l.id === cible.id ? { ...l, commentaire: texte === '' ? undefined : texte } : l)))
    return true
  } catch (err) {
    signalerEchec("Le commentaire n'a pas pu être enregistré.", err)
    return false
  }
}

/** Saisie manuelle d'un solde en devise ; `montant === null` efface la saisie. */
export async function enregistrerEncaisseDevise(
  ref: { code: string; agence: string },
  devise: Exclude<Devise, 'XAF'>,
  dateEncaisse: string,
  montant: number | null,
): Promise<void> {
  const courant = encaisses.get()
  const existante = courant.find((l) => l.code === ref.code && l.devise === devise && l.dateEncaisse === dateEncaisse)
  try {
    if (montant === null) {
      if (!existante) return
      if (EN_LIGNE) await Tresorerie_EncaisseService.delete(existante.id)
      encaisses.set(courant.filter((l) => l !== existante))
      return
    }

    const ligne: EncaisseLigne = {
      id: existante?.id ?? genererId('enc'),
      code: ref.code,
      agence: ref.agence,
      devise,
      montant,
      dateEncaisse,
      fichierSource: '',
    }
    if (EN_LIGNE) {
      if (existante) {
        verifier(await Tresorerie_EncaisseService.update(existante.id, encaisseToPayload(ligne)), 'Écriture refusée')
      } else {
        const resultat = await Tresorerie_EncaisseService.create(encaisseToPayload(ligne))
        verifier(resultat, 'Création refusée')
        if (resultat.data?.ID !== undefined) ligne.id = String(resultat.data.ID)
      }
    }
    encaisses.set([...courant.filter((l) => l !== existante), ligne])
  } catch (err) {
    signalerEchec(`Le solde ${devise} n'a pas pu être enregistré.`, err)
  }
}

// ---------------------------------------------------------------------------
// Limites d'encaisse XAF (une par agence, indexée par code)
// ---------------------------------------------------------------------------

const limites = creerStore<LimiteAgence>(
  'treasury-suivi-caisse-limites',
  // Hors Power Apps : les limites du classeur d'origine. Dans SharePoint, la liste
  // a été amorcée avec ces mêmes valeurs (scripts/csv/Tresorerie_Encaisse_Limites.csv).
  () => AGENCES_INITIALES.flatMap((a) => (a.limite === null ? [] : [{ code: a.code, agence: a.agence, limite: a.limite }])),
  async () =>
    (await lireTout('Tresorerie_Encaisse_Limites', (o) => Tresorerie_Encaisse_LimitesService.getAll(o)))
      .map((r: Tresorerie_Encaisse_LimitesRead): LimiteAgence | null =>
        r.ID === undefined || !r.Title || r.field_2 === undefined
          ? null
          : { id: String(r.ID), code: normaliserCode(r.Title), agence: r.field_1 ?? '', limite: r.field_2 },
      )
      .filter((l): l is LimiteAgence => l !== null),
  'les limites',
)

/** Limites par code, en Map pour la jointure avec les lignes du jour. */
export function useLimites(): Map<string, number> {
  const liste = limites.use()
  return useMemo(() => new Map(liste.map((l) => [l.code, l.limite])), [liste])
}

/** `limite === null` retire la limite de l'agence (plus de contrôle de respect pour elle). */
export async function definirLimite(ref: { code: string; agence: string }, limite: number | null): Promise<void> {
  const courant = limites.get()
  const existante = courant.find((l) => l.code === ref.code)
  try {
    if (limite === null) {
      if (!existante) return
      if (EN_LIGNE && existante.id) await Tresorerie_Encaisse_LimitesService.delete(existante.id)
      limites.set(courant.filter((l) => l !== existante))
      return
    }

    let id = existante?.id
    if (EN_LIGNE) {
      const payload = { Title: ref.code, field_1: ref.agence, field_2: limite }
      if (existante?.id) {
        verifier(await Tresorerie_Encaisse_LimitesService.update(existante.id, payload), 'Écriture refusée')
      } else {
        const resultat = await Tresorerie_Encaisse_LimitesService.create(payload)
        verifier(resultat, 'Création refusée')
        if (resultat.data?.ID !== undefined) id = String(resultat.data.ID)
      }
    }
    limites.set([...courant.filter((l) => l !== existante), { id, code: ref.code, agence: ref.agence, limite }])
  } catch (err) {
    signalerEchec(`La limite de ${ref.agence} n'a pas pu être enregistrée.`, err)
  }
}

// ---------------------------------------------------------------------------
// Répertoire des agences (onglet Agences)
// ---------------------------------------------------------------------------

const agencesSuivi = creerStore<AgenceSuivi>(
  'treasury-suivi-caisse-agences',
  () => [],
  async () =>
    (await lireTout('Tresorerie_Suivi_Agences', (o) => Tresorerie_Suivi_AgencesService.getAll(o)))
      .map((r: Tresorerie_Suivi_AgencesRead): AgenceSuivi | null =>
        r.ID === undefined || !r.Title
          ? null
          : {
              id: String(r.ID),
              code: normaliserCode(r.Title),
              agence: r.field_1 ?? '',
              responsable: r.field_2 ?? '',
              email: r.EmailResponsable ?? '',
            },
      )
      .filter((a): a is AgenceSuivi => a !== null),
  'les agences',
)

export const useAgencesSuivi = agencesSuivi.use

/**
 * Enregistre les agences d'un fichier importé ; les agences déjà connues gardent leur
 * responsable et seul leur libellé suit le fichier. Un échec ici ne fait pas échouer
 * l'import des encaisses : il est signalé et le répertoire est relu.
 */
export async function enregistrerAgencesImportees(
  lignes: readonly { code: string; agence: string; responsable?: string }[],
): Promise<{ nouvelles: number }> {
  const enrichies = await Promise.all(
    lignes.map(async (ligne) => {
      const nom = (ligne.responsable ?? '').trim()
      if (!nom) return { ...ligne, email: '' }
      try {
        const reponse = await Office365UsersService.SearchUserV2(nom, 10)
        const resultat: User[] = reponse.success && reponse.data?.value ? (reponse.data.value as User[]) : []
        const match = resultat.find((u: User) => (u.DisplayName ?? '').trim().toLowerCase() === nom.toLowerCase()) ?? resultat[0]
        const email = (match?.Mail ?? match?.UserPrincipalName ?? '').trim()
        return { ...ligne, responsable: nom, email }
      } catch (err) {
        console.warn('Aucun responsable trouvé dans l’annuaire pour l’import d’agences', err)
        return { ...ligne, responsable: nom, email: '' }
      }
    }),
  )

  const avant = agencesSuivi.get()
  const { agences, nouvelles } = fusionnerAgencesImportees(avant, enrichies)

  if (!EN_LIGNE) {
    agencesSuivi.set(agences)
    return { nouvelles }
  }

  const avantParCode = new Map(avant.map((a) => [a.code, a]))
  const aCreer = agences.filter((a) => !avantParCode.has(a.code))
  const aRenommer = agences.filter((a) => {
    const ancienne = avantParCode.get(a.code)
    return ancienne !== undefined && ancienne.agence !== a.agence && ancienne.id !== undefined
  })

  try {
    const ids = new Map<string, string>()
    await runWithConcurrency(aCreer, ECRITURES_SIMULTANEES, async (a) => {
      const resultat = await Tresorerie_Suivi_AgencesService.create({
        Title: a.code,
        field_1: a.agence,
        field_2: a.responsable,
        EmailResponsable: a.email,
      })
      verifier(resultat, 'Création refusée')
      if (resultat.data?.ID !== undefined) ids.set(a.code, String(resultat.data.ID))
    })
    await runWithConcurrency(aRenommer, ECRITURES_SIMULTANEES, async (a) => {
      verifier(await Tresorerie_Suivi_AgencesService.update(a.id as string, { field_1: a.agence }), 'Écriture refusée')
    })
    agencesSuivi.set(agences.map((a) => ({ ...a, id: a.id ?? ids.get(a.code) })))
  } catch (err) {
    signalerEchec("Les agences du fichier n'ont pas toutes pu être enregistrées dans l'onglet Agences.", err)
    await agencesSuivi.recharger()
  }
  return { nouvelles }
}

/**
 * Responsable d'une agence : son nom ET son adresse e-mail, écrits ensemble (le nom sans
 * l'adresse ne servirait à rien au flux de relance, qui ne résout aucun nom). Les deux sont
 * nettoyés ; vide = effacé. Une adresse vide est normale pour un nom saisi hors annuaire.
 */
export async function definirResponsable(code: string, responsable: string, email: string): Promise<void> {
  const nom = responsable.trim()
  const adresse = email.trim()
  const cible = agencesSuivi.get().find((a) => a.code === code)
  if (!cible) return
  try {
    if (EN_LIGNE && cible.id) {
      verifier(await Tresorerie_Suivi_AgencesService.update(cible.id, { field_2: nom, EmailResponsable: adresse }), 'Écriture refusée')
    }
    agencesSuivi.set(agencesSuivi.get().map((a) => (a.code === code ? { ...a, responsable: nom, email: adresse } : a)))
  } catch (err) {
    signalerEchec(`Le responsable de ${cible.agence} n'a pas pu être enregistré.`, err)
  }
}

/**
 * Retire des agences du répertoire (avec leur responsable) — une seule ou une sélection.
 * Une agence encore présente dans un fichier réimporté y est ré-enregistrée, sans responsable.
 */
export async function supprimerAgencesSuivi(codes: readonly string[]): Promise<number> {
  const aSupprimer = new Set(codes)
  const cibles = agencesSuivi.get().filter((a) => aSupprimer.has(a.code))
  if (cibles.length === 0) return 0

  if (EN_LIGNE) {
    let echecs = 0
    await runWithConcurrency(cibles, ECRITURES_SIMULTANEES, async (a) => {
      try {
        if (!a.id) throw new Error('Agence sans identifiant SharePoint')
        await Tresorerie_Suivi_AgencesService.delete(a.id)
      } catch (err) {
        echecs += 1
        console.error('Tresorerie_Suivi_Agences : suppression impossible', a.code, err)
      }
    })
    if (echecs > 0) {
      await agencesSuivi.recharger()
      throw new Error(`${echecs} agence(s) n'ont pas pu être supprimées. La liste a été rechargée : réessayez.`)
    }
  }
  agencesSuivi.set(agencesSuivi.get().filter((a) => !aSupprimer.has(a.code)))
  return cibles.length
}

/**
 * Vrai quand les encaisses, les limites et les agences ont fini de se charger. Une page ouverte par un lien
 * direct doit attendre ce moment : avant, « agence introuvable » serait un faux constat, pas une réponse.
 */
export function usePretSuiviCaisse(): boolean {
  const encaissesPretes = encaisses.usePret()
  const limitesPretes = limites.usePret()
  const agencesPretes = agencesSuivi.usePret()
  return encaissesPretes && limitesPretes && agencesPretes
}
