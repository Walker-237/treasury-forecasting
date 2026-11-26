import { useEffect, useState } from 'react'
import { AlertTriangleIcon, CheckCheckIcon, HomeIcon, InfoIcon, XIcon } from './icons'
import { dismissToast, useToasts, type ToastEntry, type ToastVariant } from '../lib/toast'

const VARIANT_STYLES: Record<
  ToastVariant,
  { icon: (props: { className?: string }) => React.ReactElement; chip: string; bar: string; border: string }
> = {
  welcome: { icon: HomeIcon, chip: 'bg-brand-red/10 text-brand-red', bar: 'bg-brand-red', border: 'border-brand-red/20' },
  success: { icon: CheckCheckIcon, chip: 'bg-emerald-50 text-emerald-600', bar: 'bg-emerald-500', border: 'border-emerald-200' },
  error: { icon: AlertTriangleIcon, chip: 'bg-red-50 text-red-600', bar: 'bg-red-500', border: 'border-red-200' },
  info: { icon: InfoIcon, chip: 'bg-neutral-100 text-neutral-600', bar: 'bg-neutral-400', border: 'border-neutral-200' },
}

function ToastCard({ toast, closing, onRequestClose }: { toast: ToastEntry; closing: boolean; onRequestClose: () => void }) {
  const { icon: Icon, chip, bar, border } = VARIANT_STYLES[toast.variant]

  useEffect(() => {
    const timer = window.setTimeout(onRequestClose, toast.duration)
    return () => window.clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return (
    <div
      role={toast.variant === 'error' ? 'alert' : 'status'}
      className={`pointer-events-auto relative flex items-start gap-2.5 overflow-hidden rounded-lg border bg-white p-3 pr-7 shadow-[0_10px_30px_rgba(17,17,17,0.16)] ${border} ${
        closing ? '[animation:toast-out_0.2s_ease-in_forwards]' : '[animation:toast-in_0.32s_cubic-bezier(0.16,1,0.3,1)]'
      }`}
    >
      <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-md ${chip}`}>
        <Icon className="h-3.5 w-3.5" />
      </span>
      <div className="min-w-0 flex-1 pt-0.5">
        {toast.title && <p className="text-[11px] font-bold text-neutral-900">{toast.title}</p>}
        <p className="text-[10.5px] leading-snug text-neutral-600">{toast.message}</p>
      </div>
      <button
        type="button"
        onClick={onRequestClose}
        aria-label="Fermer"
        className="absolute right-2 top-2 text-neutral-300 hover:text-neutral-600"
      >
        <XIcon className="h-3 w-3" />
      </button>
      <div className="absolute inset-x-0 bottom-0 h-0.5 bg-neutral-100">
        <div className={`h-full ${bar}`} style={{ animation: `toast-progress ${toast.duration}ms linear forwards` }} />
      </div>
    </div>
  )
}

/** Mount once near the root (see App.tsx). Renders whatever lib/toast.ts's toastSuccess/toastError/etc. push. */
export function ToastContainer() {
  const toasts = useToasts()
  const [closingIds, setClosingIds] = useState<Set<string>>(new Set())

  const requestClose = (id: string) => {
    setClosingIds((prev) => {
      if (prev.has(id)) return prev
      const next = new Set(prev)
      next.add(id)
      return next
    })
    window.setTimeout(() => dismissToast(id), 200)
  }

  if (toasts.length === 0) return null

  return (
    <div className="pointer-events-none fixed right-4 top-16 z-[70] flex w-[340px] max-w-[calc(100vw-2rem)] flex-col gap-2">
      {toasts.map((t) => (
        <ToastCard key={t.id} toast={t} closing={closingIds.has(t.id)} onRequestClose={() => requestClose(t.id)} />
      ))}
    </div>
  )
}
