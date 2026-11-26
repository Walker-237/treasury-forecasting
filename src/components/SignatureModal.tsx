import { useMemo, useRef, useState } from 'react'
import { Modal } from './Modal'
import { SignaturePad, type SignaturePadHandle } from './SignaturePad'
import { JoyusingSignaturePad } from './JoyusingSignaturePad'
import { setSignature, useSignatureFor, type StoredSignature } from '../lib/signatures'
import { useOperations } from '../lib/interbancaire'
import { toastError, toastSuccess } from '../lib/toast'
import { isPowerAppsEnvironment } from '../lib/environment'

type InputMode = 'canvas' | 'pad'

interface SignatureModalProps {
  open: boolean
  onClose: () => void
  email: string
  displayName: string
  /** Super Trésorier may always redraw, bypassing the "already used" lock below — same exemption as everywhere else. */
  isAdministrator?: boolean
  /** Called once the signature is saved (also fires when the user just confirms their existing one). */
  onSaved?: (signature: StoredSignature) => void
}

/**
 * Lets a treasury user create, view, or (once, if unused) redraw their
 * personal signature. Shown either from the "Ma signature" entry in the top
 * bar (manage anytime) or inline the first time SignatureButton needs one to
 * sign a document.
 *
 * There is no delete action — a signature, once created, stays on file
 * forever (the shared library has no delete flow). Redrawing is only
 * allowed if this email has never actually signed an operation yet (checked
 * against every operation's `signers`), or for Super Trésorier — once a
 * signature has been used to sign something real, it can't be swapped out
 * from under that signed record.
 */
export function SignatureModal({ open, onClose, email, displayName, isAdministrator = false, onSaved }: SignatureModalProps) {
  const existing = useSignatureFor(email)
  const operations = useOperations()
  const hasBeenUsed = useMemo(() => {
    const normalizedEmail = email.toLowerCase()
    return operations.some((op) => Object.values(op.signers ?? {}).some((signer) => signer?.email === normalizedEmail))
  }, [operations, email])
  const canRedraw = isAdministrator || !hasBeenUsed

  const [mode, setMode] = useState<'view' | 'draw'>(existing ? 'view' : 'draw')
  const [inputMode, setInputMode] = useState<InputMode>('canvas')
  const [hasInk, setHasInk] = useState(false)
  const [isSaving, setIsSaving] = useState(false)
  const padRef = useRef<SignaturePadHandle>(null)

  const startDraw = () => {
    if (!canRedraw) return
    setMode('draw')
    setHasInk(false)
  }

  const save = async () => {
    setIsSaving(true)
    try {
      const dataUrl = await padRef.current?.toDataUrl()
      if (!dataUrl) {
        if (inputMode === 'pad') toastError('Aucune signature récupérée depuis le pad.', { title: 'Signature' })
        return
      }
      const record = await setSignature(email, displayName, dataUrl)
      setMode('view')
      toastSuccess('Votre signature a été enregistrée.', { title: 'Signature' })
      onSaved?.(record)
    } catch (err) {
      console.error('Failed to save signature', err)
      toastError(err instanceof Error ? err.message : "L'enregistrement de la signature a échoué.", { title: 'Signature' })
    } finally {
      setIsSaving(false)
    }
  }

  const useExisting = () => {
    if (existing) onSaved?.(existing)
  }

  const close = () => {
    setMode(existing ? 'view' : 'draw')
    onClose()
  }

  return (
    <Modal open={open} onClose={close} title="Ma signature" widthClassName="w-[440px]">
      <div className="flex flex-col gap-3">
        <p className="text-[10.5px] text-neutral-500">
          Cette signature est personnelle : une fois enregistrée, elle sera proposée à chaque document que vous
          devrez signer, sans avoir à la redessiner.
        </p>

        {mode === 'view' && existing ? (
          <div className="flex flex-col gap-3">
            <div className="flex items-center justify-center rounded border border-neutral-300 bg-white p-3">
              <img src={existing.dataUrl} alt="Votre signature" className="h-24 object-contain" />
            </div>
            <p className="text-[9.5px] text-neutral-400">
              Enregistrée le {new Date(existing.createdAt).toLocaleString('fr-FR')}
            </p>
            {!canRedraw && (
              <p className="text-[9.5px] italic text-neutral-400">
                Cette signature a déjà été utilisée pour signer un document et ne peut plus être modifiée.
              </p>
            )}
            <div className="flex justify-end gap-1.5">
              {canRedraw && (
                <button
                  type="button"
                  onClick={startDraw}
                  className="rounded border border-neutral-300 px-3 py-1.5 text-[11px] font-medium text-neutral-600 hover:bg-neutral-50"
                >
                  Redessiner
                </button>
              )}
              {onSaved && (
                <button
                  type="button"
                  onClick={useExisting}
                  className="rounded bg-brand-red px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-brand-red-dark"
                >
                  Utiliser cette signature
                </button>
              )}
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            {/* The hardware pad talks to a local Windows service over
                ws://localhost:1868 (see joyusingPad.ts) — a real,
                two-way connection the deployed Power Apps player's CSP
                categorically blocks (connect-src only allows the
                Power Platform API itself). Unlike a static file, there's
                no way to route around that, so the tab is simply not
                offered there instead of leading someone into a dead end. */}
            {!isPowerAppsEnvironment() && (
              <div className="flex gap-1 rounded border border-neutral-200 bg-neutral-50 p-1 text-[10.5px] font-medium">
                <button
                  type="button"
                  onClick={() => setInputMode('canvas')}
                  className={`flex-1 rounded px-2 py-1 transition-colors ${
                    inputMode === 'canvas' ? 'bg-white text-neutral-900 shadow-sm' : 'text-neutral-500 hover:text-neutral-800'
                  }`}
                >
                  Souris / tactile
                </button>
                <button
                  type="button"
                  onClick={() => setInputMode('pad')}
                  className={`flex-1 rounded px-2 py-1 transition-colors ${
                    inputMode === 'pad' ? 'bg-white text-neutral-900 shadow-sm' : 'text-neutral-500 hover:text-neutral-800'
                  }`}
                >
                  Pad de signature
                </button>
              </div>
            )}

            {inputMode === 'canvas' || isPowerAppsEnvironment() ? (
              <SignaturePad ref={padRef} onDirtyChange={setHasInk} />
            ) : (
              <JoyusingSignaturePad ref={padRef} />
            )}

            <div className="flex justify-between gap-1.5">
              <button
                type="button"
                onClick={() => padRef.current?.clear()}
                className="rounded border border-neutral-300 px-3 py-1.5 text-[11px] font-medium text-neutral-600 hover:bg-neutral-50"
              >
                Effacer
              </button>
              <div className="flex gap-1.5">
                {existing && canRedraw && (
                  <button
                    type="button"
                    onClick={() => setMode('view')}
                    className="rounded border border-neutral-300 px-3 py-1.5 text-[11px] font-medium text-neutral-600 hover:bg-neutral-50"
                  >
                    Annuler
                  </button>
                )}
                <button
                  type="button"
                  disabled={(inputMode === 'canvas' && !hasInk) || isSaving}
                  onClick={() => void save()}
                  className="rounded bg-brand-red px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-brand-red-dark disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {isSaving ? 'Enregistrement…' : 'Enregistrer ma signature'}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </Modal>
  )
}
