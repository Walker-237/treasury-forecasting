import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { resolveRoleForEmail, saveSession, type Session } from '../lib/auth'
import { LockIcon, UsersIcon } from '../components/icons'
import { toastError } from '../lib/toast'
import lavisPapierAEntete from '../assets/brand/lavis-papier-a-entete.svg'
import logo from '../assets/brand/logo.svg'
import motifHuts from '../assets/brand/motif-huts.svg'
import motifMasqueBouclier from '../assets/brand/motif-masque-bouclier.svg'

// Local-dev-only login: rendered exclusively when !isPowerAppsEnvironment()
// (see App.tsx). Once deployed inside Power Apps, the real signed-in
// Microsoft 365 identity is used automatically instead — see
// resolveSessionForCurrentUser in src/lib/auth.ts.

interface TestLoginPageProps {
  onLoggedIn: (session: Session) => void
}

function todayLabel(): string {
  return new Date().toLocaleDateString('fr-FR', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  })
}

/**
 * Écran « Identification », calé sur le gabarit de connexion Demo Bank
 * (design system §8.6) : fond patrimonial désaturé plein cadre, carte
 * centrée, titre rouge, champs à pastille d'icône, bouton rouge pleine
 * largeur, date sous la carte, et l'avertissement anti-fraude — élément
 * obligatoire sur toute surface d'authentification.
 */
export function TestLoginPage({ onLoggedIn }: TestLoginPageProps) {
  const { t } = useTranslation()
  const [email, setEmail] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!email.trim()) return

    setIsSubmitting(true)
    setError(null)
    try {
      const session = await resolveRoleForEmail(email)
      saveSession(session)
      onLoggedIn(session)
    } catch (err) {
      const message = err instanceof Error ? err.message : t('login.unknownError')
      setError(message)
      toastError(message, { title: t('login.connectionFailedTitle') })
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <div className="relative flex h-screen w-screen flex-col items-center justify-center overflow-auto bg-neutral-300 px-4 py-8">
      {/* Fond patrimonial plein cadre : composite masque, bouclier et lances,
          désaturé en niveaux de gris pour que la carte blanche et le bouton
          rouge ressortent (§8.6). */}
      <div
        className="pointer-events-none absolute inset-0 bg-cover bg-center opacity-70 grayscale"
        style={{ backgroundImage: `url("${lavisPapierAEntete}")` }}
        aria-hidden
      />
      <div
        className="pointer-events-none absolute inset-0 bg-[length:auto_115%] bg-center bg-no-repeat opacity-[0.18] grayscale"
        style={{ backgroundImage: `url("${motifMasqueBouclier}")` }}
        aria-hidden
      />
      <div className="pointer-events-none absolute inset-0 bg-gradient-to-b from-white/50 via-white/20 to-white/50" aria-hidden />

      {/* Tuiles patrimoniales en pleine couleur, posées au bas de la page de part
          et d'autre du bloc de mention. Elles restent dans les marges : la charte
          n'admet la couleur que lorsque le motif est le sujet, jamais derrière du
          texte (§5). Masquées sous 1280 px, où la place manque. */}
      <img
        src={motifHuts}
        alt=""
        aria-hidden
        className="pointer-events-none absolute bottom-[2vh] left-[8vw] hidden w-[16vw] max-w-[260px] min-w-[190px] select-none xl:block"
      />
      <img
        src={motifMasqueBouclier}
        alt=""
        aria-hidden
        className="pointer-events-none absolute bottom-[2vh] right-[8vw] hidden w-[16vw] max-w-[260px] min-w-[190px] select-none xl:block"
      />

      <div className="relative w-full max-w-[380px]">
        <img
          src={logo}
          alt="Demo Bank"
          className="mx-auto mb-6 h-12 w-auto object-contain"
        />

        <div className="overflow-hidden rounded-lg border border-line bg-white/95 shadow-[0_6px_36px_rgba(17,17,17,0.24)] backdrop-blur-sm">
          <div className="heritage-rule h-[9px]" aria-hidden />

          <div className="px-7 pb-7 pt-6">
            <h1 className="text-center text-[15px] font-bold uppercase tracking-[0.14em] text-brand-red">
              {t('login.title')}
            </h1>
            <p className="mt-1 text-center text-[10.5px] text-neutral-500">{t('login.subtitle')}</p>

            <div className="mt-5 rounded border border-amber-200 bg-amber-50 px-3 py-2 text-[10.5px] leading-snug text-amber-800">
              {t('login.devModeNotice')}
            </div>

            <form onSubmit={handleSubmit} className="mt-5 flex flex-col gap-3">
              <label className="flex flex-col gap-1.5">
                <span className="text-[10px] font-bold uppercase tracking-wide text-neutral-600">
                  {t('login.identifierLabel')}
                </span>
                <div className="flex items-stretch overflow-hidden rounded border border-neutral-300 focus-within:border-brand-red">
                  <span className="flex w-9 shrink-0 items-center justify-center border-r border-neutral-200 bg-neutral-50 text-neutral-400">
                    <UsersIcon className="h-3.5 w-3.5" aria-hidden />
                  </span>
                  <input
                    type="email"
                    required
                    autoFocus
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder={t('login.identifierPlaceholder')}
                    className="w-full px-3 py-2 text-[12px] text-neutral-900 outline-none"
                  />
                </div>
              </label>

              {error && (
                <p role="alert" className="rounded bg-red-50 px-3 py-2 text-[10.5px] text-red-700">
                  {error}
                </p>
              )}

              <button
                type="submit"
                disabled={isSubmitting}
                className="mt-1 flex w-full items-center justify-center gap-2 rounded bg-brand-red px-4 py-2.5 text-[12px] font-bold uppercase tracking-wide text-white transition hover:bg-brand-red-dark focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-red disabled:cursor-not-allowed disabled:opacity-60"
              >
                <LockIcon className="h-3.5 w-3.5" aria-hidden />
                {isSubmitting ? t('login.submitting') : t('login.submit')}
              </button>
            </form>
          </div>
        </div>

        <p className="mt-3 text-center text-[10.5px] capitalize text-neutral-500">{todayLabel()}</p>

        {/* Mention d'accès. Le §8.6 prescrit un avertissement anti-fraude sur les
            surfaces d'authentification, mais ce message vise la clientèle : il
            n'a pas de sens sur un outil interne. On garde le principe — une
            mention de sécurité en pied de page — avec le contenu qui s'applique
            ici : accès restreint, traçabilité, secret professionnel. */}
        <div className="mt-5 rounded border-l-[3px] border-brand-red bg-white/85 px-4 py-3 backdrop-blur-sm">
          <h2 className="text-[11px] font-bold uppercase tracking-wide text-brand-black">
            {t('login.restrictedAccessTitle')}
          </h2>
          <p className="mt-1.5 text-[10.5px] leading-relaxed text-neutral-700">{t('login.restrictedAccessBody')}</p>
        </div>
      </div>
    </div>
  )
}