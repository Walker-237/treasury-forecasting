import { isOperationComplete, pendingSlots, useOperations, SIGNATURE_SLOT_LABELS } from '../lib/interbancaire'
import { Mt320SignatureProgress } from '../components/treasury/Mt320SignatureProgress'
import { Mt320DocumentView } from '../components/treasury/Mt320DocumentView'
import { useSignatureActions } from '../components/treasury/useSignatureActions'
import { PenIcon } from '../components/icons'
import type { Session } from '../lib/auth'
import bankLogo from '../assets/brand/logo.svg'

/**
 * Minimal, sidebar-free landing page for a "signer cette opération" email
 * link (`?op=<SharePoint ID>` — see App.tsx). Deliberately skips the whole
 * app shell: someone clicking a reminder email just wants to see and sign
 * one specific MT320, not land on the dashboard and have to go find it.
 */
export function SignatureLinkPage({
  session,
  operationId,
  onOpenFullApp,
}: {
  session: Session
  operationId: string
  /**
   * Leaves this page for the full app shell. Done in React state, not by
   * reloading: inside Power Apps the `op` deep-link parameter lives in the
   * host's query params, so a reload would land straight back here.
   */
  onOpenFullApp: () => void
}) {
  const operations = useOperations()
  const op = operations.find((o) => o.id === operationId)
  const { allowedSlots, handleSign, modal: signModal } = useSignatureActions(session)

  return (
    <div className="flex min-h-screen w-screen justify-center overflow-y-auto bg-neutral-100 p-6">
      <div className="w-full max-w-3xl">
        <div className="mb-4 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <img src={bankLogo} alt="Demo Bank" className="h-8 w-auto" />
            <span className="text-[12px] font-bold uppercase tracking-wide text-neutral-900">Signature MT320</span>
          </div>
          <button
            type="button"
            onClick={onOpenFullApp}
            className="text-[10.5px] font-medium text-neutral-500 underline hover:text-brand-red"
          >
            Ouvrir l'application complète
          </button>
        </div>

        {!op ? (
          <div className="rounded border border-neutral-200 bg-white p-6 text-center">
            <p className="text-[12px] font-semibold text-neutral-700">Opération introuvable.</p>
            <p className="mt-1 text-[10.5px] text-neutral-400">
              Cette opération n'existe plus, ou vous n'avez pas accès à ce dossier. Ouvrez l'application complète pour vérifier.
            </p>
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            <Mt320SignatureProgress op={op} />
            <div className="rounded border border-neutral-200 bg-white p-3">
              <Mt320DocumentView op={op} />
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2 rounded border border-neutral-200 bg-white p-3">
              {isOperationComplete(op) ? (
                <p className="text-[11px] font-medium text-emerald-700">Cette opération est entièrement signée.</p>
              ) : (
                <>
                  {allowedSlots(op).length === 0 && pendingSlots(op).length > 0 && (
                    <p className="text-[10px] italic text-neutral-400">
                      Aucun créneau ne correspond à votre rôle de signature — en attente d'un autre trésorier.
                    </p>
                  )}
                  {allowedSlots(op).map((slot) => (
                    <button
                      key={slot}
                      type="button"
                      onClick={() => handleSign(op, slot)}
                      className="flex items-center justify-center gap-1.5 rounded bg-brand-red px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-brand-red-dark"
                    >
                      <PenIcon className="h-3 w-3" />
                      Signer ({SIGNATURE_SLOT_LABELS[slot]})
                    </button>
                  ))}
                </>
              )}
            </div>
          </div>
        )}
      </div>

      {signModal}
    </div>
  )
}
