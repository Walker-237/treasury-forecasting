/**
 * Régularisation des rétrocessions de swap.
 *
 * Un titre donné en swap voit sa ligne de portefeuille réduite du montant
 * engagé dès l'enregistrement de l'opération. À la date de rétrocession, le
 * montant doit revenir et la ligne porter cette date en « Nouvelle date de
 * valeur ».
 *
 * Power Apps n'offre aucun ordonnanceur : il n'existe pas de traitement qui
 * s'exécuterait le jour dit. Le retour est donc régularisé paresseusement, au
 * chargement de l'application — la première personne qui l'ouvre après la date
 * déclenche les retours échus. Personne ne voit la différence, à ceci près que
 * si l'application n'est pas ouverte, rien ne bouge : c'est une opération
 * différée, pas une opération planifiée.
 *
 * Le champ `denouee` porté par l'opération est ce qui rend le traitement
 * idempotent. Sans lui, chaque ouverture recréditerait le montant.
 *
 * Périmètre volontairement restreint au swap. Une vente définitive ne revient
 * jamais ; une pension ne réduit pas la ligne, elle la marque seulement.
 */
import { todayIso } from './dateColumns'
import { upsertTitre, type Titre } from './titres'
import {
  SENS_META,
  refreshOperationsTitres,
  upsertOperationTitre,
  type OperationTitre,
} from './operationsTitres'

/** Opérations dont le titre doit revenir au portefeuille à la date d'exécution. */
export function retrocessionsEchues(
  operations: readonly OperationTitre[],
  dateIso: string,
): OperationTitre[] {
  return operations.filter((op) => {
    if (op.denouee) return false
    if (SENS_META[op.sens].famille !== 'swap') return false
    // Seul le sens sortant a réduit la ligne ; le titre reçu, lui, a créé la
    // sienne et n'a rien à rendre ici.
    if (op.sens !== 'VENTE TEMPORAIRE') return false
    return !!op.dateRetrocession && op.dateRetrocession <= dateIso
  })
}

export interface ResultatRegularisation {
  appliquees: number
  ignorees: number
}

/**
 * Applique les retours échus. Deux écritures par opération, dans cet ordre :
 * le portefeuille d'abord — le montant revient et la nouvelle date de valeur
 * est posée — puis l'opération, marquée dénouée.
 *
 * Si la seconde échoue, le montant est revenu mais l'opération reste non
 * dénouée : la prochaine ouverture recréditerait une seconde fois. C'est le
 * risque inverse de celui qu'on prendrait en marquant d'abord, où un échec
 * ferait disparaître le montant pour de bon. Entre les deux, une ligne trop
 * haute se voit et se corrige ; une ligne trop basse passe inaperçue. D'où cet
 * ordre.
 */
export async function regulariserRetrocessions(
  operations: readonly OperationTitre[],
  titres: readonly Titre[],
  dateIso: string = todayIso(),
): Promise<ResultatRegularisation> {
  const echues = retrocessionsEchues(operations, dateIso)
  if (echues.length === 0) return { appliquees: 0, ignorees: 0 }

  const parCode = new Map<string, Titre>()
  for (const t of titres) {
    const cle = t.codeIsin.trim().toUpperCase()
    if (!parCode.has(cle)) parCode.set(cle, t)
  }

  let appliquees = 0
  let ignorees = 0

  for (const op of echues) {
    const titre = parCode.get(op.codeValeur.trim().toUpperCase())
    if (!titre) {
      // La ligne a été supprimée depuis l'opération : rien à recréditer. On ne
      // marque pas l'opération dénouée, pour que le cas reste visible.
      ignorees += 1
      continue
    }

    try {
      await upsertTitre(
        {
          ...titre,
          montant: titre.montant + op.montant,
          nouvelleDateValeur: op.dateRetrocession,
        },
        { skipReload: true },
      )
      await upsertOperationTitre({ ...op, denouee: true }, { skipReload: true })
      // L'index local suit, au cas où deux opérations portent le même code.
      parCode.set(titre.codeIsin.trim().toUpperCase(), {
        ...titre,
        montant: titre.montant + op.montant,
      })
      appliquees += 1
    } catch (err) {
      console.error('Régularisation de rétrocession échouée', op.id, err)
      ignorees += 1
    }
  }

  if (appliquees > 0) await refreshOperationsTitres()
  return { appliquees, ignorees }
}
