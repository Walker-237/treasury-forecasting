import { useRef, useState } from 'react'
import { ConfirmModal } from '../ConfirmModal'
import { SignatureModal } from '../SignatureModal'
import { getSignatureFor } from '../../lib/signatures'

/**
 * Drives the "Signer" action from anywhere in the app: call `requestSign`
 * with a callback, render `{modal}` once in the page. If the current user
 * already has a saved signature, they're asked to confirm; if not, they're
 * walked through creating one first — either way the same callback fires
 * once the signature is confirmed on file. The caller already knows who's
 * signing (see useSignatureActions), so the callback takes no payload —
 * signOperationSlot just needs the confirmation, not the image itself.
 */
export function useSignAction(email: string, displayName: string, isAdministrator = false) {
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [createOpen, setCreateOpen] = useState(false)
  const pendingCallback = useRef<(() => void) | null>(null)

  const requestSign = (onSigned: () => void) => {
    pendingCallback.current = onSigned
    if (getSignatureFor(email)) {
      setConfirmOpen(true)
    } else {
      setCreateOpen(true)
    }
  }

  const fire = () => {
    pendingCallback.current?.()
    pendingCallback.current = null
    setConfirmOpen(false)
    setCreateOpen(false)
  }

  const cancel = () => {
    pendingCallback.current = null
    setConfirmOpen(false)
    setCreateOpen(false)
  }

  const existing = getSignatureFor(email)

  const modal = (
    <>
      <ConfirmModal
        open={confirmOpen}
        title="Signer ce document"
        description={`Vous allez signer ce document en tant que ${displayName}.`}
        confirmLabel="Signer"
        onCancel={cancel}
        onConfirm={fire}
      >
        {existing && (
          <div className="mt-3 flex items-center justify-center rounded border border-neutral-200 bg-neutral-50 p-2">
            <img src={existing.dataUrl} alt="Votre signature" className="h-14 object-contain" />
          </div>
        )}
      </ConfirmModal>

      <SignatureModal
        open={createOpen}
        onClose={cancel}
        email={email}
        displayName={displayName}
        isAdministrator={isAdministrator}
        onSaved={fire}
      />
    </>
  )

  return { requestSign, modal }
}
