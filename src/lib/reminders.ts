import { formatAmount } from '../components/treasury/format'
import {
  pendingSlots,
  SIGNATURE_SLOT_LABELS,
  SLOT_SIGNATAIRE_FIELD,
  type OperationInterbancaire,
  type SignatureSlot,
} from './interbancaire'
import type { AppUser } from './rbac'
import { isReminderFlowConfigured, triggerSignatureReminder, type SignatureReminderPayload } from './fileUploadFlow'

export interface ReminderPlan {
  payload: SignatureReminderPayload
  /** Pending slots that have no active Trésorier assigned — nobody can be reminded for them. */
  slotsWithoutRecipient: SignatureSlot[]
}

/** Appends `op=<id>` to the app link, whether or not it already carries a query string. */
export function buildOperationLink(appPlayUrl: string, operationId: string): string {
  const separator = appPlayUrl.includes('?') ? '&' : '?'
  return `${appPlayUrl}${separator}op=${encodeURIComponent(operationId)}`
}

/**
 * Builds the RAPPEL SIGNATURES MT320 payload for an operation whose
 * Opérateur slot has just been signed: one recipient group per remaining
 * slot, made of the active Trésoriers assigned to that slot (signerActor).
 * Administrateurs are never included — they can sign any slot but aren't
 * the slot's owner.
 */
export function buildReminderPayload(op: OperationInterbancaire, users: AppUser[], appPlayUrl: string): ReminderPlan {
  const remaining = pendingSlots(op).filter((slot) => slot !== 'operateur')
  const slotsWithoutRecipient: SignatureSlot[] = []

  const destinataires = remaining.flatMap((slot) => {
    const emails = Array.from(
      new Set(
        users
          .filter((u) => u.role === 'Tresorier' && u.actif && u.signerActor === slot)
          .map((u) => u.email.trim().toLowerCase())
          .filter((email) => email !== ''),
      ),
    )
    if (emails.length === 0) {
      slotsWithoutRecipient.push(slot)
      return []
    }
    return [{ colonne: SLOT_SIGNATAIRE_FIELD[slot], libelle: SIGNATURE_SLOT_LABELS[slot], emails: emails.join(';') }]
  })

  return {
    payload: {
      operationId: Number(op.id),
      reference: op.reference,
      resume: `${op.sens.toUpperCase()} — ${op.contrepartieBic}, ${formatAmount(op.montant)} ${op.currency}`,
      lien: buildOperationLink(appPlayUrl, op.id),
      destinataires,
    },
    slotsWithoutRecipient,
  }
}

export async function triggerOperationReminder(
  op: OperationInterbancaire,
  users: AppUser[],
  appPlayUrl: string,
  autorise: boolean,
): Promise<{ success: boolean; skipped: boolean; slotsWithoutRecipient: SignatureSlot[]; message?: string }> {
  if (!autorise) {
    return { success: false, skipped: true, slotsWithoutRecipient: [], message: 'Seul un administrateur peut déclencher une relance via un Flow.' }
  }
  const { payload, slotsWithoutRecipient } = buildReminderPayload(op, users, appPlayUrl)

  if (!isReminderFlowConfigured()) {
    return { success: false, skipped: true, slotsWithoutRecipient, message: "L'URL du flux de relance n'est pas configurée." }
  }

  if (payload.destinataires.length === 0) {
    return {
      success: false,
      skipped: true,
      slotsWithoutRecipient,
      message: "Aucun trésorier actif n'est assigné aux créneaux encore en attente.",
    }
  }

  const result = await triggerSignatureReminder(payload, autorise)
  return {
    success: result.success,
    skipped: false,
    slotsWithoutRecipient,
    message: result.error,
  }
}
