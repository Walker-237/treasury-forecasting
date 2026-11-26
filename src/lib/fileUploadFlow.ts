/**
 * Client for the Power Automate flows used by the app:
 *  - ENREGISTRER FICHIER: uploads a file (signature PNG or control PDF) into
 *    the right SharePoint library (Tresorerie_Signatures / Tresorerie_Documents_Controle).
 *  - LIRE SIGNATURES: reads back every saved signature image, keyed by email.
 *  - RAPPEL SIGNATURES MT320: emails the pending signatories of an operation
 *    right away, then every 20 minutes until their slots are signed.
 * All are plain HTTP-triggered flows (open to "Tout le monde", secured only
 * by the signed URL below) rather than a typed app connection reference —
 * neither flow is in a Dataverse solution, so `power-apps add-flow`'s typed
 * integration path isn't available for them.
 */

const ENREGISTRER_FICHIER_URL = ''

const LIRE_SIGNATURES_URL = ''

/**
 * RAPPEL SIGNATURES MT320 flow URL — paste the HTTP URL of the flow here once
 * it is saved. While empty, reminders are simply skipped (console warning).
 */
const RAPPEL_SIGNATURES_URL = ''

/**
 * Web link of this app in Power Apps (placeholder in this public version). Reminder emails append `op=<ID>` to it, which App.tsx's deep-link
 * logic turns into the SignatureLinkPage for that operation.
 */
export const APP_PLAY_URL =
  'https://apps.powerapps.com/play/e/demo-environment/a/demo-app?tenantId=demo-tenant'

const REQUEST_TIMEOUT_MS = 20_000

export interface FlowResult {
  success: boolean
  error?: string
}

export interface UploadFileInput {
  bibliotheque: 'signature' | 'controle'
  fileName: string
  /** Raw base64 or a `data:<mime>;base64,` URL — either way, only raw base64 is sent to the flow. */
  fileContent: string
  operationId?: number
  deposePar?: string
}

export interface StoredSignatureRecord {
  email: string
  /** Raw base64 PNG. */
  content: string
  modified: string
}

/** Strips a `data:<mime>;base64,` prefix, if present — SharePoint needs raw base64 file bytes, not a data URL. */
function stripDataUrlPrefix(value: string): string {
  const commaIndex = value.indexOf(',')
  return value.startsWith('data:') && commaIndex !== -1 ? value.slice(commaIndex + 1) : value
}

async function postJson<T>(url: string, body: unknown): Promise<{ success: boolean; data?: T; error?: string }> {
  const controller = new AbortController()
  const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: controller.signal,
    })
    if (!response.ok) {
      return { success: false, error: `Le flux a répondu avec le statut ${response.status}.` }
    }
    const data = (await response.json()) as T
    return { success: true, data }
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return { success: false, error: 'Le flux a mis trop de temps à répondre (délai dépassé).' }
    }
    console.error('File-upload flow request failed', err)
    return { success: false, error: err instanceof Error ? err.message : 'Erreur réseau.' }
  } finally {
    clearTimeout(timeoutId)
  }
}

/** Uploads a file (signature PNG or control document) via the ENREGISTRER FICHIER flow. */
export async function uploadFile(input: UploadFileInput): Promise<FlowResult> {
  const result = await postJson<{ success?: boolean }>(ENREGISTRER_FICHIER_URL, {
    bibliotheque: input.bibliotheque,
    fileName: input.fileName,
    fileContent: stripDataUrlPrefix(input.fileContent),
    ...(input.operationId !== undefined ? { operationId: input.operationId } : {}),
    ...(input.deposePar !== undefined ? { deposePar: input.deposePar } : {}),
  })
  if (!result.success) return { success: false, error: result.error }
  return { success: result.data?.success !== false }
}

/** Reads back every saved signature image via the LIRE SIGNATURES flow. */
export async function readSignatures(): Promise<{ success: boolean; signatures?: StoredSignatureRecord[]; error?: string }> {
  const result = await postJson<{ success?: boolean; value?: StoredSignatureRecord[] }>(LIRE_SIGNATURES_URL, {})
  if (!result.success) return { success: false, error: result.error }
  return { success: result.data?.success !== false, signatures: result.data?.value ?? [] }
}

export interface ReminderRecipientGroup {
  /** SharePoint Signataire column of the slot; the flow stops emailing this group once it is filled. */
  colonne: string
  /** Human-readable slot label used in the email. */
  libelle: string
  /** Recipient emails joined with ";" (Outlook "À" format). */
  emails: string
}

export interface SignatureReminderPayload {
  operationId: number
  reference: string
  resume: string
  lien: string
  destinataires: ReminderRecipientGroup[]
}

export function isReminderFlowConfigured(): boolean {
  return RAPPEL_SIGNATURES_URL.trim() !== ''
}

/** Starts the RAPPEL SIGNATURES MT320 flow. The flow answers immediately and keeps reminding on its own. */
export async function triggerSignatureReminder(payload: SignatureReminderPayload, autorise: boolean): Promise<FlowResult> {
  if (!autorise) return { success: false, error: 'Seul un administrateur peut déclencher une relance via un Flow.' }
  if (!isReminderFlowConfigured()) {
    return { success: false, error: "L'URL du flux de relance n'est pas configurée." }
  }
  const result = await postJson<{ success?: boolean }>(RAPPEL_SIGNATURES_URL, payload)
  if (!result.success) return { success: false, error: result.error }
  return { success: result.data?.success !== false }
}
