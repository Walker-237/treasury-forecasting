import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import avatar from '../../assets/avatar.svg'
import { logImageError } from '../../lib/imageDiagnostics'
import { BellIcon, ChevronDownIcon, LockIcon, PenIcon } from '../icons'
import { SignatureModal } from '../SignatureModal'
import { GlobalSearch } from './GlobalSearch'
import { LanguageSwitcher } from './LanguageSwitcher'

interface TopBarProps {
  section: string
  page: string
  userName: string
  userRole: string
  userEmail?: string
  /** Whether the logged-in user is Administrateur — the one role exempt from the "already used" signature redraw lock (see SignatureModal). */
  isAdministrator?: boolean
  onLogout?: () => void
  /** Page ids the current role can reach, and their titles — feeds GlobalSearch's "go to page" results. Optional so TopBar still renders (search just does nothing) if a caller doesn't have this handy yet. */
  allowedPageIds?: string[]
  pageTitles?: Record<string, string>
  onNavigate?: (pageId: string) => void
  /** Operations still awaiting this specific person's signature — see App.tsx's myPendingOps. */
  notifications?: { id: string; label: string }[]
  /** Opens "Mes signatures" when a notification (or "see all") is clicked. Omitted entirely if that page isn't in the user's own privileges. */
  onOpenNotification?: () => void
  /** Opens the MT320 signing page of the clicked operation. Falls back to onOpenNotification when omitted. */
  onOpenNotificationItem?: (operationId: string) => void
}

export function TopBar({
  section,
  page,
  userName,
  userRole,
  userEmail,
  isAdministrator = false,
  onLogout,
  allowedPageIds,
  pageTitles,
  onNavigate,
  notifications,
  onOpenNotification,
  onOpenNotificationItem,
}: TopBarProps) {
  const { t } = useTranslation()
  const [notifOpen, setNotifOpen] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const [signatureOpen, setSignatureOpen] = useState(false)
  const notifRef = useRef<HTMLDivElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!notifOpen && !menuOpen) return

    function onPointerDown(event: MouseEvent) {
      const target = event.target as Node
      if (notifRef.current && !notifRef.current.contains(target)) setNotifOpen(false)
      if (menuRef.current && !menuRef.current.contains(target)) setMenuOpen(false)
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setNotifOpen(false)
        setMenuOpen(false)
      }
    }

    document.addEventListener('mousedown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('mousedown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [notifOpen, menuOpen])

  return (
    <header className="flex h-11 shrink-0 items-center gap-6 border-b border-neutral-200 bg-white px-5">
      <nav className="flex items-center gap-1.5 text-[11px] text-neutral-500">
        <span>{section}</span>
        <span className="text-neutral-300">›</span>
        <span className="font-medium text-neutral-800">{page}</span>
      </nav>

      <GlobalSearch allowedPageIds={allowedPageIds ?? []} pageTitles={pageTitles ?? {}} onNavigate={onNavigate ?? (() => {})} />

      <LanguageSwitcher />

      <div ref={notifRef} className="relative">
        <button
          type="button"
          aria-label={t('topbar.notifications')}
          aria-expanded={notifOpen}
          onClick={() => {
            setNotifOpen((open) => !open)
            setMenuOpen(false)
          }}
          className="relative flex h-8 w-8 items-center justify-center rounded-full text-neutral-500 hover:bg-neutral-100"
        >
          <BellIcon className="h-4 w-4" />
          {!!notifications?.length && (
            <span className="absolute right-0.5 top-0.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-brand-red px-1 text-[9px] font-bold leading-none text-white">
              {notifications.length}
            </span>
          )}
        </button>

        {notifOpen && (
          <div className="absolute right-0 top-[calc(100%+8px)] z-30 w-72 overflow-hidden rounded-lg border border-neutral-200 bg-white shadow-[0_8px_28px_rgba(17,17,17,0.14)] [animation:flash-in_0.15s_ease-out]">
            <div className="border-b border-neutral-100 px-3.5 py-2.5">
              <h3 className="text-[11px] font-bold uppercase tracking-wide text-neutral-900">{t('topbar.notifications')}</h3>
            </div>
            {!notifications?.length ? (
              <div className="px-3.5 py-6 text-center text-[10.5px] text-neutral-400">{t('topbar.noNotifications')}</div>
            ) : (
              <>
                <ul className="max-h-64 divide-y divide-neutral-100 overflow-y-auto">
                  {notifications.map((n) => (
                    <li key={n.id}>
                      <button
                        type="button"
                        onClick={() => {
                          setNotifOpen(false)
                          if (onOpenNotificationItem) onOpenNotificationItem(n.id)
                          else onOpenNotification?.()
                        }}
                        className="flex w-full items-start gap-2 px-3.5 py-2.5 text-left text-[10.5px] text-neutral-700 hover:bg-neutral-50"
                      >
                        <PenIcon className="mt-0.5 h-3 w-3 shrink-0 text-brand-red" />
                        <span>
                          {t('topbar.pendingSignature')} <span className="font-semibold text-neutral-900">{n.label}</span>
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
                {onOpenNotification && (
                  <button
                    type="button"
                    onClick={() => {
                      setNotifOpen(false)
                      onOpenNotification()
                    }}
                    className="block w-full border-t border-neutral-100 px-3.5 py-2 text-center text-[10.5px] font-semibold text-brand-red hover:bg-neutral-50"
                  >
                    {t('topbar.viewAllSignatures')}
                  </button>
                )}
              </>
            )}
          </div>
        )}
      </div>

      <div ref={menuRef} className="relative">
        <button
          type="button"
          aria-expanded={menuOpen}
          onClick={() => {
            setMenuOpen((open) => !open)
            setNotifOpen(false)
          }}
          className="flex items-center gap-2.5 rounded-full py-1 pl-1 pr-2 hover:bg-neutral-100"
        >
          <img src={avatar} alt="" onError={logImageError('TopBar: avatar')} className="h-7 w-7 rounded-full object-cover" />
          <span className="text-left leading-tight">
            <span className="block text-[11px] font-semibold text-neutral-800">{userName}</span>
            <span className="block text-[10px] text-neutral-500">{userRole}</span>
          </span>
          <ChevronDownIcon className={`h-3.5 w-3.5 text-neutral-400 transition-transform ${menuOpen ? 'rotate-180' : ''}`} />
        </button>

        {menuOpen && (
          <div className="absolute right-0 top-[calc(100%+8px)] z-30 w-56 overflow-hidden rounded-lg border border-neutral-200 bg-white shadow-[0_8px_28px_rgba(17,17,17,0.14)] [animation:flash-in_0.15s_ease-out]">
            <div className="flex items-center gap-2.5 border-b border-neutral-100 px-3.5 py-3">
              <img src={avatar} alt="" onError={logImageError('TopBar: avatar (menu)')} className="h-8 w-8 rounded-full object-cover" />
              <span className="text-left leading-tight">
                <span className="block text-[11px] font-semibold text-neutral-800">{userName}</span>
                <span className="block text-[10px] text-neutral-500">{userRole}</span>
              </span>
            </div>
            {userEmail && (
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false)
                  setSignatureOpen(true)
                }}
                className="flex w-full items-center gap-2 px-3.5 py-2.5 text-left text-[11px] font-medium text-neutral-600 hover:bg-neutral-50 hover:text-brand-red"
              >
                <PenIcon className="h-3.5 w-3.5" />
                {t('topbar.mySignature')}
              </button>
            )}
            {onLogout && (
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false)
                  onLogout()
                }}
                className="flex w-full items-center gap-2 px-3.5 py-2.5 text-left text-[11px] font-medium text-neutral-600 hover:bg-neutral-50 hover:text-brand-red"
              >
                <LockIcon className="h-3.5 w-3.5" />
                {t('topbar.logout')}
              </button>
            )}
          </div>
        )}
      </div>

      {userEmail && (
        <SignatureModal
          open={signatureOpen}
          onClose={() => setSignatureOpen(false)}
          email={userEmail}
          displayName={userName}
          isAdministrator={isAdministrator}
        />
      )}
    </header>
  )
}
