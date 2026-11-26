import { useSignAction } from './useSignAction'
import {
  pendingSlots,
  signOperationSlot,
  SIGNATURE_SLOT_LABELS,
  type OperationInterbancaire,
  type SignatureSlot,
} from '../../lib/interbancaire'
import { toastError, toastInfo, toastSuccess } from '../../lib/toast'
import { isAdministratorRole, type Session } from '../../lib/auth'
import { useUsers } from '../../lib/rbac'
import { triggerOperationReminder } from '../../lib/reminders'
import { APP_PLAY_URL } from '../../lib/fileUploadFlow'

/**
 * Shared "who can sign what, and how" logic behind every MT320 signing
 * surface (EmpruntsPage's détails modal, SignatureLinkPage, Mes signatures).
 * Each Trésorier signs only their own assigned slot (session.signerActor);
 * Administrateur is exempt, same as its access to every other restricted
 * screen.
 */
export function useSignatureActions(session: Session) {
  const { requestSign, modal } = useSignAction(session.email, session.displayName, session.role === 'SuperTresorier')
  const users = useUsers()

  /**
   * Fire-and-forget: once the Opérateur slot is signed, start the RAPPEL
   * SIGNATURES MT320 flow for the remaining slots. Only the Opérateur slot
   * triggers it, so a single reminder loop runs per operation. A failure
   * here never affects the signature itself, which is already saved.
   */
  const startReminders = (op: OperationInterbancaire) => {
    void triggerOperationReminder(op, users, APP_PLAY_URL, isAdministratorRole(session.role)).then(({ success, skipped, slotsWithoutRecipient, message }) => {
      if (slotsWithoutRecipient.length > 0) {
        console.warn('No active Trésorier assigned to pending slot(s):', slotsWithoutRecipient.join(', '))
      }
      if (skipped) {
        if (message) {
          console.warn('Automatic reminder skipped:', message)
        }
        toastInfo(message ?? "Aucun trésorier actif n'est assigné aux créneaux suivants — relance automatique non lancée.", {
          title: 'Relance',
        })
        return
      }
      if (!success) {
        console.error('Failed to start signature reminder flow', message)
        toastError("Signature enregistrée, mais la relance automatique n'a pas pu être lancée.", { title: 'Relance' })
      }
    })
  }

  /**
   * Un utilisateur ne peut signer que le créneau de son propre rôle
   * signataire. L'Administrateur ne fait pas exception : le rôle administre
   * les habilitations, il n'engage pas la Banque. L'exemption qui existait ici
   * avait été posée pour les essais.
   */
  const allowedSlots = (op: OperationInterbancaire): SignatureSlot[] =>
    pendingSlots(op).filter((slot) => slot === session.signerActor)

  const handleSign = (op: OperationInterbancaire, slot: SignatureSlot) => {
    requestSign(() => {
      void (async () => {
        const applied = await signOperationSlot(op.id, slot, { email: session.email, displayName: session.displayName })
        if (applied) {
          toastSuccess(`Signature "${SIGNATURE_SLOT_LABELS[slot]}" enregistrée.`, { title: 'Signature' })
          if (slot === 'operateur') startReminders(op)
        } else {
          toastError("La signature n'a pas pu être enregistrée (créneau déjà signé, ou erreur réseau) — réessayez.", { title: 'Signature' })
        }
      })()
    })
  }

  return { allowedSlots, handleSign, modal }
}
