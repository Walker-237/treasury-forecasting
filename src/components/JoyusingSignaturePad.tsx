import { forwardRef, useEffect, useImperativeHandle, useState } from 'react'
import {
  clearPadScreen,
  closePadDeviceAndGetSignature,
  closePadDeviceQuietly,
  getPadDeviceInfo,
  openPadDevice,
} from '../lib/joyusingPad'
import type { SignaturePadHandle } from './SignaturePad'

type PadStatus = 'connecting' | 'ready' | 'error'

/**
 * Drives a real Joyusing signature pad (e.g. SP550) through the vendor's
 * local M06SServer bridge (lib/joyusingPad.ts) — implements the same handle
 * as SignaturePad (the mouse/touch canvas) so SignatureModal can swap
 * between them without caring which one is active. Connects and opens the
 * device as soon as this component mounts; "Réessayer" retries the whole
 * connect+open sequence in place, for plugging the pad in or restarting the
 * local service without having to close and reopen the modal.
 */
export const JoyusingSignaturePad = forwardRef<SignaturePadHandle>(function JoyusingSignaturePad(_props, ref) {
  const [status, setStatus] = useState<PadStatus>('connecting')
  const [deviceLabel, setDeviceLabel] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let cancelled = false
    setStatus('connecting')
    setError(null)
    setDeviceLabel(null)

    void (async () => {
      try {
        const info = await getPadDeviceInfo()
        await openPadDevice()
        if (cancelled) return
        setDeviceLabel(`${info.vendor || 'Pad'} ${info.product}`.trim())
        setStatus('ready')
      } catch (err) {
        if (cancelled) return
        setError(err instanceof Error ? err.message : 'Échec de la connexion au pad de signature.')
        setStatus('error')
      }
    })()

    return () => {
      cancelled = true
      closePadDeviceQuietly()
    }
  }, [attempt])

  useImperativeHandle(ref, () => ({
    toDataUrl: async () => {
      try {
        return await closePadDeviceAndGetSignature()
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Échec de la récupération de la signature.')
        setStatus('error')
        return null
      }
    },
    clear: () => {
      void clearPadScreen().catch((err) => {
        setError(err instanceof Error ? err.message : "Échec de l'effacement du pad.")
        setStatus('error')
      })
    },
  }))

  return (
    <div className="flex h-40 flex-col items-center justify-center gap-2 rounded border border-neutral-300 bg-white px-4 text-center">
      {status === 'connecting' && <p className="text-[11px] text-neutral-400">Connexion au pad de signature…</p>}
      {status === 'ready' && (
        <>
          <p className="text-[11px] font-medium text-emerald-700">
            Pad connecté{deviceLabel ? ` — ${deviceLabel}` : ''}
          </p>
          <p className="text-[10.5px] text-neutral-400">Signez sur l'écran du pad, puis validez ci-dessous.</p>
        </>
      )}
      {status === 'error' && (
        <>
          <p className="text-[11px] text-red-600">{error}</p>
          <button
            type="button"
            onClick={() => setAttempt((n) => n + 1)}
            className="rounded border border-neutral-300 px-3 py-1.5 text-[10.5px] font-medium text-neutral-600 hover:bg-neutral-50"
          >
            Réessayer
          </button>
        </>
      )}
    </div>
  )
})
