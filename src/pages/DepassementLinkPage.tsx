import { useMemo, useState } from 'react'
import { AlertTriangleIcon, CheckCheckIcon } from '../components/icons'
import { formatAmount, formatDateFr } from '../components/treasury/format'
import { toastSuccess } from '../lib/toast'
import { construireTableauXaf } from '../lib/suiviCaisse'
import { definirCommentaireXaf, useAgencesSuivi, useEncaisses, useLimites, usePretSuiviCaisse } from '../lib/suiviCaisseStore'
import type { LienDepassement } from '../lib/depassementLink'
import type { Session } from '../lib/auth'
import bankLogo from '../assets/brand/logo.svg'

/** La colonne Commentaire de la liste est une colonne texte : au-delà, SharePoint refuse l'écriture. */
const LONGUEUR_MAX_COMMENTAIRE = 255

/**
 * Page minimale, sans menu, ouverte depuis le lien du courriel de relance d'un dépassement d'encaisse
 * (`&dep=<code agence>&date=<AAAA-MM-JJ>` — voir depassementLink.ts et App.tsx). Comme la page de
 * signature MT320, elle évite tout le décor de l'application : la personne relancée veut voir CE
 * dépassement et le commenter. Enregistrer un commentaire est ce qui arrête les relances, qui
 * continuent tant que la colonne Commentaire de l'encaisse du jour est vide.
 */
export function DepassementLinkPage({
  session,
  lien,
  onOpenFullApp,
}: {
  session: Session
  lien: LienDepassement
  /** Quitte cette page pour l'application complète, en état React et non par rechargement : le lien vit dans les paramètres de l'hôte Power Apps, un rechargement reviendrait ici. */
  onOpenFullApp: () => void
}) {
  const pret = usePretSuiviCaisse()
  const encaisses = useEncaisses()
  const limites = useLimites()
  const agences = useAgencesSuivi()

  const tableau = useMemo(() => construireTableauXaf(encaisses, limites, lien.date), [encaisses, limites, lien.date])
  const ligne = tableau.lignes.find((l) => l.code === lien.code)
  const responsable = agences.find((a) => a.code === lien.code)

  // null = l'utilisateur n'a rien tapé : on montre le commentaire déjà enregistré, s'il y en a un.
  const [saisie, setSaisie] = useState<string | null>(null)
  const [enCours, setEnCours] = useState(false)
  const texte = saisie ?? ligne?.commentaire ?? ''
  const enregistre = (ligne?.commentaire ?? '').trim()
  const modifie = texte.trim() !== enregistre
  const peutEnregistrer = !enCours && texte.trim() !== '' && modifie

  const enregistrer = async () => {
    setEnCours(true)
    try {
      const ok = await definirCommentaireXaf(lien.code, lien.date, texte)
      if (ok) {
        setSaisie(null)
        toastSuccess('Votre commentaire est enregistré : les relances sont arrêtées pour cette agence.', { title: "Dépassement d'encaisse" })
      }
    } finally {
      setEnCours(false)
    }
  }

  const enDepassement = ligne?.respect === 'Dépassement'

  return (
    <div className="flex min-h-screen w-screen justify-center overflow-y-auto bg-neutral-100 p-6">
      <div className="w-full max-w-2xl">
        <div className="mb-4 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <img src={bankLogo} alt="Demo Bank" className="h-8 w-auto" />
            <span className="text-[12px] font-bold uppercase tracking-wide text-neutral-900">Dépassement d'encaisse</span>
          </div>
          <button
            type="button"
            onClick={onOpenFullApp}
            className="text-[10.5px] font-medium text-neutral-500 underline hover:text-brand-red"
          >
            Ouvrir l'application complète
          </button>
        </div>

        {!pret ? (
          <div className="rounded border border-neutral-200 bg-white p-6 text-center text-[11px] text-neutral-500">Chargement…</div>
        ) : !ligne ? (
          <div className="rounded border border-neutral-200 bg-white p-6 text-center">
            <p className="text-[12px] font-semibold text-neutral-700">Encaisse introuvable.</p>
            <p className="mt-1 text-[10.5px] text-neutral-400">
              Aucun encaisse XAF pour l'agence {lien.code} au {formatDateFr(lien.date)}. Le fichier de cette journée n'a pas
              été importé, ou il a été supprimé. Ouvrez l'application complète pour vérifier.
            </p>
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            <div className="rounded border border-neutral-200 bg-white p-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h1 className="text-[14px] font-bold text-neutral-900">{ligne.agence}</h1>
                  <p className="text-[10.5px] text-neutral-500">
                    Agence {ligne.code} · journée du {formatDateFr(lien.date)}
                  </p>
                </div>
                {enDepassement ? (
                  <span className="flex items-center gap-1 rounded-[3px] border border-red-200 bg-red-50 px-2 py-1 text-[10px] font-semibold text-red-700">
                    <AlertTriangleIcon className="h-3 w-3" />
                    Dépassement
                  </span>
                ) : (
                  <span className="rounded-[3px] border border-emerald-200 bg-emerald-50 px-2 py-1 text-[10px] font-semibold text-emerald-700">
                    {ligne.respect === 'OK' ? 'Dans la limite' : 'Aucune limite définie'}
                  </span>
                )}
              </div>

              <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 text-[11px] sm:grid-cols-4">
                <div>
                  <dt className="text-[9.5px] uppercase tracking-wide text-neutral-500">Encaisse du jour</dt>
                  <dd className="font-semibold tabular-nums text-neutral-900">{formatAmount(ligne.encaisse)}</dd>
                </div>
                <div>
                  <dt className="text-[9.5px] uppercase tracking-wide text-neutral-500">Limite</dt>
                  <dd className="font-semibold tabular-nums text-neutral-900">{ligne.limite === null ? '—' : formatAmount(ligne.limite)}</dd>
                </div>
                <div>
                  <dt className="text-[9.5px] uppercase tracking-wide text-neutral-500">Dépassement</dt>
                  <dd className={`font-semibold tabular-nums ${enDepassement ? 'text-red-700' : 'text-neutral-900'}`}>
                    {ligne.depassement === null ? '—' : formatAmount(ligne.depassement)}
                  </dd>
                </div>
                <div>
                  <dt className="text-[9.5px] uppercase tracking-wide text-neutral-500">Veille</dt>
                  <dd className="tabular-nums text-neutral-700">{ligne.precedent === null ? '—' : formatAmount(ligne.precedent)}</dd>
                </div>
              </dl>

              {ligne.action !== '' && ligne.montant !== null && (
                <p className="mt-3 rounded bg-neutral-50 px-3 py-2 text-[10.5px] text-neutral-700">
                  Plan d'action recommandé :{' '}
                  <span className="font-semibold">
                    {ligne.action} de {formatAmount(Math.abs(ligne.montant))} XAF
                  </span>
                </p>
              )}

              {responsable?.responsable && (
                <p className="mt-2 text-[10px] text-neutral-500">
                  Responsable désigné : <span className="font-medium text-neutral-700">{responsable.responsable}</span>
                  {responsable.email && responsable.email.toLowerCase() !== session.email.toLowerCase() && (
                    <span className="text-neutral-400"> — vous êtes connecté(e) en tant que {session.displayName}.</span>
                  )}
                </p>
              )}
            </div>

            <div className="rounded border border-neutral-200 bg-white p-4">
              <label htmlFor="commentaire-depassement" className="text-[11px] font-semibold text-neutral-800">
                Commentaire sur ce dépassement
              </label>
              <p className="mt-0.5 text-[10px] text-neutral-500">
                Expliquez le dépassement et ce qui est prévu (retrait, versement, date). Les relances par courriel continuent
                tant qu'aucun commentaire n'est saisi.
              </p>
              <textarea
                id="commentaire-depassement"
                value={texte}
                onChange={(e) => setSaisie(e.target.value)}
                maxLength={LONGUEUR_MAX_COMMENTAIRE}
                rows={4}
                placeholder="Ex. Retrait prévu lundi 8 h — convoi de fonds confirmé."
                className="mt-2 w-full resize-y rounded border border-neutral-300 bg-white px-2 py-1.5 text-[11.5px] outline-none focus:border-brand-red"
              />
              <div className="mt-1 flex flex-wrap items-center justify-between gap-2">
                <span className="text-[9.5px] tabular-nums text-neutral-400">
                  {texte.length}/{LONGUEUR_MAX_COMMENTAIRE}
                </span>
                <div className="flex items-center gap-3">
                  {enregistre !== '' && !modifie && (
                    <span className="flex items-center gap-1 text-[10.5px] font-medium text-emerald-700">
                      <CheckCheckIcon className="h-3 w-3" />
                      Commentaire enregistré — relances arrêtées
                    </span>
                  )}
                  <button
                    type="button"
                    disabled={!peutEnregistrer}
                    onClick={() => void enregistrer()}
                    className="rounded bg-brand-red px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-brand-red-dark disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {enCours ? 'Enregistrement…' : enregistre !== '' ? 'Mettre à jour le commentaire' : 'Enregistrer le commentaire'}
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
