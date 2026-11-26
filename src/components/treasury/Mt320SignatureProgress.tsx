import { CheckCheckIcon, PenIcon } from '../icons'
import { SIGNATURE_SLOTS, SIGNATURE_SLOT_LABELS, type OperationInterbancaire } from '../../lib/interbancaire'

/**
 * Horizontal step tracker for an operation's MT320 signing progress — shown
 * in the "détails" modal so a treasurer can see at a glance which of the 4
 * slots are signed, which one is next, and which are still further out.
 * Fixed display order only (Opérateur → ... → Back office): the app
 * doesn't actually enforce that signing order, this is purely a progress view.
 */
export function Mt320SignatureProgress({ op }: { op: OperationInterbancaire }) {
  const signedSlots = op.signedSlots ?? []
  const firstPendingIndex = SIGNATURE_SLOTS.findIndex((slot) => !signedSlots.includes(slot))

  return (
    <div className="flex items-start rounded-lg border border-neutral-200 bg-neutral-50 px-3 py-3">
      {SIGNATURE_SLOTS.map((slot, i) => {
        const signer = op.signers?.[slot]
        const isDone = signedSlots.includes(slot)
        const isCurrent = !isDone && i === firstPendingIndex

        return (
          <div key={slot} className="flex flex-1 items-start last:flex-none">
            <div className="flex flex-col items-center gap-1 text-center">
              <span
                className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full ${
                  isDone
                    ? 'bg-emerald-600 text-white'
                    : isCurrent
                      ? 'bg-brand-red text-white'
                      : 'bg-neutral-200 text-neutral-500'
                }`}
              >
                {isDone ? <CheckCheckIcon className="h-3.5 w-3.5" /> : <PenIcon className="h-3.5 w-3.5" />}
              </span>
              <span
                className={`w-[76px] text-[9px] font-semibold leading-tight ${
                  isDone ? 'text-emerald-700' : isCurrent ? 'text-brand-red' : 'text-neutral-400'
                }`}
              >
                {SIGNATURE_SLOT_LABELS[slot]}
              </span>
              {signer?.signedAt && (
                <span className="text-[8px] leading-none text-neutral-400">
                  {new Date(signer.signedAt).toLocaleDateString('fr-FR')}
                </span>
              )}
            </div>
            {i < SIGNATURE_SLOTS.length - 1 && (
              <div className={`mt-3.5 h-px flex-1 ${isDone ? 'bg-emerald-600' : 'bg-neutral-200'}`} />
            )}
          </div>
        )
      })}
    </div>
  )
}
