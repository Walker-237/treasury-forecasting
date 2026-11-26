/**
 * Paramètres du suivi de caisse : pour l'instant, l'interrupteur des relances automatiques.
 *
 * Le flux Power Automate qui relance par courriel les agences en dépassement tourne HORS de
 * l'application : il ne peut lire que SharePoint. L'interrupteur est donc enregistré dans la liste
 * `Tresorerie_Parametres` (Title = clé, field_1 = valeur), ligne `RelanceDepassementActive` valant
 * « Yes » ou « No ». Le flux doit lire cette ligne à chaque exécution et s'arrêter si elle ne vaut
 * pas « Yes ». Hors Power Apps (développement local), la valeur est gardée dans le navigateur,
 * pour essayer l'écran.
 *
 * Une ligne absente vaut « activé » : c'est le comportement du flux avant l'interrupteur ; la ligne
 * est créée au premier changement. Si la lecture échoue, on ne sait pas dans quel état est le
 * réglage : l'interrupteur est verrouillé et le dit, plutôt que d'afficher une valeur inventée.
 */

import { useSyncExternalStore } from 'react'
import { isPowerAppsEnvironment } from './environment'
import { Tresorerie_ParametresService } from '../generated/services/Tresorerie_ParametresService'

/** Clé de la ligne de Tresorerie_Parametres lue par le flux de relance. */
export const CLE_RELANCE_DEPASSEMENT = 'RelanceDepassementActive'

const EN_LIGNE = isPowerAppsEnvironment()
const STOCKAGE_LOCAL = 'treasury-parametre-relances-depassement'

/** Seul « No » coupe : une valeur vide ou inattendue ne doit pas désactiver des alertes par accident. */
export function valeurVersActif(valeur: string | undefined | null): boolean {
  return (valeur ?? '').trim().toLowerCase() !== 'no'
}

function lireLocal(): boolean {
  if (typeof window === 'undefined') return true
  try {
    return valeurVersActif(window.localStorage.getItem(STOCKAGE_LOCAL))
  } catch {
    return true
  }
}

export interface EtatRelances {
  actif: boolean
  /** Faux tant que le réglage n'est pas lu, ou si sa lecture a échoué : l'interrupteur est verrouillé. */
  modifiable: boolean
  /** Première lecture terminée (réussie ou non) ; toujours vrai hors Power Apps. */
  pret: boolean
  /** La lecture de Tresorerie_Parametres a échoué. */
  erreur: boolean
}

let etat: EtatRelances = EN_LIGNE
  ? { actif: true, modifiable: false, pret: false, erreur: false }
  : { actif: lireLocal(), modifiable: true, pret: true, erreur: false }

/** Identifiant SharePoint de la ligne du réglage, quand elle existe déjà. */
let idLigne: string | null = null

const ecouteurs = new Set<() => void>()

function changer(suivant: EtatRelances) {
  etat = suivant
  ecouteurs.forEach((fn) => fn())
}

function subscribe(fn: () => void) {
  ecouteurs.add(fn)
  return () => {
    ecouteurs.delete(fn)
  }
}

async function charger(): Promise<void> {
  try {
    const resultat = await Tresorerie_ParametresService.getAll({ top: 100 })
    if (!resultat.success) throw new Error(String(resultat.error))
    const ligne = (resultat.data ?? []).find((r) => (r.Title ?? '').trim() === CLE_RELANCE_DEPASSEMENT)
    if (ligne?.ID !== undefined) idLigne = String(ligne.ID)
    changer({ actif: valeurVersActif(ligne?.field_1), modifiable: true, pret: true, erreur: false })
  } catch (err) {
    console.error('Failed to load Tresorerie_Parametres', err)
    changer({ actif: true, modifiable: false, pret: true, erreur: true })
  }
}

if (EN_LIGNE) void charger()

export function useRelancesDepassement(): EtatRelances {
  return useSyncExternalStore(subscribe, () => etat, () => etat)
}

/**
 * Active ou coupe les relances. Vrai si la valeur est bien enregistrée là où le flux la lit.
 *
 * `autorise` doit venir du rôle de la session courante. Le contrôle est répété ici,
 * en plus du masquage de l'interface, afin qu'un appel direct à cette fonction ne
 * puisse pas modifier le paramètre par inadvertance.
 */
export async function definirRelancesDepassement(actif: boolean, autorise = false): Promise<boolean> {
  if (!autorise || !etat.modifiable) return false

  if (EN_LIGNE) {
    try {
      const donnees = { Title: CLE_RELANCE_DEPASSEMENT, field_1: actif ? 'Yes' : 'No' }
      const resultat = idLigne
        ? await Tresorerie_ParametresService.update(idLigne, donnees)
        : await Tresorerie_ParametresService.create(donnees)
      if (!resultat.success) throw new Error(String(resultat.error))
      if (!idLigne && resultat.data?.ID !== undefined) idLigne = String(resultat.data.ID)
    } catch (err) {
      console.error('Failed to write Tresorerie_Parametres', err)
      return false
    }
  } else {
    try {
      window.localStorage.setItem(STOCKAGE_LOCAL, actif ? 'Yes' : 'No')
    } catch {
      // Stockage bloqué : la valeur reste valable pour la session.
    }
  }

  changer({ ...etat, actif })
  return true
}
