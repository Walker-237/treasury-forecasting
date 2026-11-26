import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { LockIcon } from '../components/icons'
import lavisPapierAEntete from '../assets/brand/lavis-papier-a-entete.svg'
import logo from '../assets/brand/logo.svg'
import motifHuts from '../assets/brand/motif-huts.svg'
import motifMasqueBouclier from '../assets/brand/motif-masque-bouclier.svg'
import { logImageError, checkImage } from '../lib/imageDiagnostics'

interface AccessDeniedPageProps {
  /** The already-known Microsoft 365 identity (name/email), when the identity itself resolved but isn't authorized. */
  identity?: { displayName?: string; email?: string }
  /** Human-readable reason ("not on the allowlist" vs. "banned" vs. "identity unavailable"). */
  message: string
  onRetry: () => void
  isRetrying: boolean
}

/**
 * Shown once the real signed-in Microsoft 365 identity has been resolved
 * but isn't authorized to use the app (not on the allowlist, or banned) —
 * see `resolveSessionForCurrentUser` in lib/auth.ts. There's nothing to log
 * into here: the identity is already known, it's an authorization problem,
 * not an authentication one, so this reuses TestLoginPage's Demo Bank-branded
 * card layout without a login form.
 */
export function AccessDeniedPage({ identity, message, onRetry, isRetrying }: AccessDeniedPageProps) {
  const { t } = useTranslation()
  useEffect(() => {
    checkImage('AccessDeniedPage: lavisPapierAEntete (background)', lavisPapierAEntete)
    checkImage('AccessDeniedPage: motifMasqueBouclier (background)', motifMasqueBouclier)
  }, [])
  return (
    <div className="relative flex h-screen w-screen flex-col items-center justify-center overflow-auto bg-neutral-300 px-4 py-8">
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

      <img
        src={motifHuts}
        alt=""
        aria-hidden
        onError={logImageError('AccessDeniedPage: motifHuts')}
        className="pointer-events-none absolute bottom-[2vh] left-[8vw] hidden w-[16vw] max-w-[260px] min-w-[190px] select-none xl:block"
      />
      <img
        src={motifMasqueBouclier}
        alt=""
        aria-hidden
        onError={logImageError('AccessDeniedPage: motifMasqueBouclier (img)')}
        className="pointer-events-none absolute bottom-[2vh] right-[8vw] hidden w-[16vw] max-w-[260px] min-w-[190px] select-none xl:block"
      />

      <div className="relative w-full max-w-[380px]">
        <img
          src={logo}
          alt="Demo Bank"
          onError={logImageError('AccessDeniedPage: logo')}
          className="mx-auto mb-6 h-12 w-auto object-contain"
        />

        <div className="overflow-hidden rounded-lg border border-line bg-white/95 shadow-[0_6px_36px_rgba(17,17,17,0.24)] backdrop-blur-sm">
          <div className="heritage-rule h-[9px]" aria-hidden />

          <div className="px-7 pb-7 pt-6">
            <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-full bg-brand-red/10 text-brand-red">
              <LockIcon className="h-5 w-5" aria-hidden />
            </div>
            <h1 className="mt-3 text-center text-[15px] font-bold uppercase tracking-[0.14em] text-brand-red">
              {t('accessDenied.title')}
            </h1>
            <p className="mt-1 text-center text-[10.5px] text-neutral-500">{t('accessDenied.subtitle')}</p>

            {identity && (identity.displayName || identity.email) && (
              <div className="mt-5 rounded border border-neutral-200 bg-neutral-50 px-3 py-2 text-center text-[11px] text-neutral-700">
                {t('accessDenied.connectedAs')}
                <div className="mt-0.5 font-semibold text-neutral-900">{identity.displayName ?? identity.email}</div>
                {identity.email && identity.displayName && (
                  <div className="text-[10px] text-neutral-500">{identity.email}</div>
                )}
              </div>
            )}

            <p className="mt-4 text-center text-[11px] leading-relaxed text-neutral-700">{message}</p>

            <button
              type="button"
              onClick={onRetry}
              disabled={isRetrying}
              className="mt-5 flex w-full items-center justify-center gap-2 rounded bg-brand-red px-4 py-2.5 text-[12px] font-bold uppercase tracking-wide text-white transition hover:bg-brand-red-dark focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-red disabled:cursor-not-allowed disabled:opacity-60"
            >
              {isRetrying ? t('accessDenied.retrying') : t('accessDenied.retry')}
            </button>
          </div>
        </div>

        <div className="mt-5 rounded border-l-[3px] border-brand-red bg-white/85 px-4 py-3 backdrop-blur-sm">
          <h2 className="text-[11px] font-bold uppercase tracking-wide text-brand-black">
            {t('accessDenied.restrictedAccessTitle')}
          </h2>
          <p className="mt-1.5 text-[10.5px] leading-relaxed text-neutral-700">{t('accessDenied.restrictedAccessBody')}</p>
        </div>
      </div>
    </div>
  )
}
