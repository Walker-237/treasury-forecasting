import { useEffect } from 'react'
import type { ReactNode } from 'react'
import { XIcon } from './icons'

interface SidePanelProps {
  open: boolean
  onClose: () => void
  title: string
  children: ReactNode
  widthClassName?: string
}

/**
 * Generic side-panel shell: dimmed backdrop + a full-height panel sliding
 * in from the right edge, for forms/detail views that read better as a
 * dedicated workspace than a centered dialog (e.g. Portefeuille titres'
 * titre form). Same props/behavior as Modal — closes on Escape or backdrop
 * click — so it's a drop-in swap wherever a modal feels too cramped.
 */
export function SidePanel({ open, onClose, title, children, widthClassName = 'w-[480px]' }: SidePanelProps) {
  useEffect(() => {
    if (!open) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, onClose])

  if (!open) return null

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <button
        type="button"
        aria-label="Fermer"
        onClick={onClose}
        className="absolute inset-0 bg-black/40 [animation:overlay-in_0.18s_ease-out]"
      />
      <div
        role="dialog"
        aria-modal="true"
        className={`relative flex h-full max-w-full flex-col overflow-hidden bg-white shadow-2xl [animation:panel-in-from-right_0.24s_cubic-bezier(0.16,1,0.3,1)] ${widthClassName}`}
      >
        <div className="flex items-center justify-between border-b border-neutral-200 px-4 py-3">
          <h2 className="text-[12px] font-bold uppercase tracking-wide text-neutral-900">{title}</h2>
          <button type="button" onClick={onClose} className="text-neutral-400 hover:text-neutral-700">
            <XIcon className="h-3.5 w-3.5" />
          </button>
        </div>
        {/* flex-1 + min-h-0 is what actually makes overflow-y-auto work here:
            without a bounded height, a flex child just renders at its full
            natural height, and any content taller than the panel gets
            silently clipped by the parent's overflow-hidden above instead of
            scrolling — exactly what was happening to longer content (e.g. an
            obligation's amortization table) below the fold. */}
        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">{children}</div>
      </div>
    </div>
  )
}
