/**
 * Opérations interbancaires — Prêts (PIB) et Emprunts (EIB) interbancaires,
 * modelées sur les feuilles "MT320 PIB" / "Recapitulatif PIB" / "MT320 EIB" /
 * "Recapitulatif EIB" du classeur source.
 *
 * Backed by the Tresorerie_Operations_Interbancaires SharePoint list inside
 * Power Apps for every field, including signature completion — fully
 * server-side now, no localStorage/local-only side-table anywhere in this
 * module. Each of the 4 mandatory slots has 3 columns: a boolean
 * (OperateurSigne, etc. — the original signal, kept for anything still
 * watching it, e.g. the reminder Power Automate flow), a Signataire (the
 * signer's email) and a DateSignature (ISO timestamp) — see
 * SLOT_SHAREPOINT_FIELD / SLOT_SIGNATAIRE_FIELD / SLOT_DATE_FIELD. A slot
 * counts as signed if EITHER the boolean is true OR the Signataire is
 * non-empty, so legacy rows signed before the Signataire/DateSignature
 * columns existed still read as signed (just without a `signers` entry).
 *
 * The actual signature IMAGE is not stored here at all — it lives in the
 * shared Tresorerie_Signatures library, one PNG per person (see
 * lib/signatures.ts), looked up by the signer's email from `signers` below.
 * Control documents (PDFs attached once a dossier is complete) similarly
 * live in their own SharePoint library — see lib/controlDocuments.ts.
 *
 * Tresorerie_Operations_Interbancaires' original columns are plain
 * text/number (generic SharePoint field_N internal names) — field_1=Sens,
 * field_2=Reference, field_3=ContrepartieBic, field_4=Currency,
 * field_5=TradeDate, field_6=ValueDate, field_7=TerminationDate,
 * field_8=Montant, field_9=TauxPct, field_10=BaseInteret,
 * field_11=TauxTvaPct, field_12=Collateral, field_13=ValeurCollateral,
 * field_14=StatutOps, field_15=NosSsi, field_16=TauxRefinancementPct,
 * field_17=TicketTresorerie, field_18=AppliquerTva.
 */

import { useEffect, useSyncExternalStore } from 'react'
import { isPowerAppsEnvironment } from './environment'
import { toDateOnlyIso } from './dateColumns'
import { Tresorerie_Operations_InterbancairesService } from '../generated/services/Tresorerie_Operations_InterbancairesService'
import type { Tresorerie_Operations_InterbancairesRead } from '../generated/models/Tresorerie_Operations_InterbancairesModel'

export type SensInterbancaire = 'pib' | 'eib'
export type StatutOps = 'non-confirme' | 'confirme'

/**
 * The 4 mandatory signers on an MT320 slip. Each is also a distinct
 * "signing actor" a Trésorier account can be assigned to (see
 * AppUser.signerActor in lib/rbac.ts) — a user can only sign the slot
 * matching their own assigned actor (see EmpruntsPage.tsx's
 * allowedSignatureSlots — nobody, Administrateur included, is exempt).
 */
export type SignatureSlot = 'operateur' | 'verificateur' | 'autorisation' | 'back-office'

export const SIGNATURE_SLOTS: SignatureSlot[] = ['operateur', 'verificateur', 'autorisation', 'back-office']

export const SIGNATURE_SLOT_LABELS: Record<SignatureSlot, string> = {
  operateur: 'Opérateur',
  verificateur: 'Vérificateur',
  autorisation: 'Autorisation',
  'back-office': 'Back office',
}

/** Who signed a slot, and when — the signature image itself lives in the shared Tresorerie_Signatures library, looked up by `email` (see lib/signatures.ts). */
export interface SlotSigner {
  email: string
  signedAt?: string
}

export interface OperationInterbancaire {
  id: string
  sens: SensInterbancaire
  /** Auto-généré au format {PIB|EIB}{seq}/{BIC}/{yy}, ex. PIB516/DEMOGALX/26. */
  reference: string
  contrepartieBic: string
  currency: string
  tradeDate: string
  valueDate: string
  terminationDate: string
  montant: number
  tauxPct: number
  baseInteret: number
  tauxTvaPct: number
  collateral: boolean
  valeurCollateral: number
  /**
   * Désignation du collatéral, en texte libre. Volontairement non rattachée à
   * une ligne du portefeuille : un rapprochement par texte échouerait en
   * silence à la première faute de frappe. Le collatéral est donc suivi dans
   * l'écran Pension livrée sans mouvementer le portefeuille.
   */
  nomCollateral?: string
  statutOps: StatutOps
  nosSsi: string
  /**
   * EIB uniquement — colonnes T/U de la feuille source (PORTAGE / MONTANT).
   * La feuille calcule la marge de portage (cellules Q25 à Q28 de MT320 EIB)
   * à partir d'un taux de refinancement comparé au taux de l'opération ; ce
   * taux est la seule saisie manuelle, la marge elle-même est dérivée (voir
   * computeEibPortage dans interbancaireCalc.ts).
   */
  tauxRefinancementPct?: number
  /**
   * Authoritative completion state, fully server-side (see module header) —
   * a slot is in here if either its boolean column is true or its
   * Signataire is non-empty. isOperationComplete/pendingSlots read this.
   */
  signedSlots?: SignatureSlot[]
  /** Who signed each slot and when, for slots that have a Signataire on record — legacy boolean-only rows have no entry here even though the slot counts as signed. */
  signers?: Partial<Record<SignatureSlot, SlotSigner>>
  /** Plain reference number typed by the operator — not a file, not an attachment. */
  ticketTresorerie?: string
  /** True to apply VAT per `tvaSelonDevise` (the default), false to force it to zero regardless of currency. */
  appliquerTva?: boolean
}

const OPERATIONS_STORAGE_KEY = 'treasury-interbancaire'

const DEFAULT_OPERATIONS: OperationInterbancaire[] = []

function loadLocalOperations(): OperationInterbancaire[] {
  if (typeof window === 'undefined') return DEFAULT_OPERATIONS
  try {
    const raw = window.localStorage.getItem(OPERATIONS_STORAGE_KEY)
    if (!raw) return DEFAULT_OPERATIONS
    const parsed = JSON.parse(raw) as OperationInterbancaire[]
    return Array.isArray(parsed) ? parsed : DEFAULT_OPERATIONS
  } catch {
    return DEFAULT_OPERATIONS
  }
}

let operations: OperationInterbancaire[] = isPowerAppsEnvironment() ? [] : loadLocalOperations()

const operationListeners = new Set<() => void>()

function emitOperations() {
  if (!isPowerAppsEnvironment() && typeof window !== 'undefined') {
    window.localStorage.setItem(OPERATIONS_STORAGE_KEY, JSON.stringify(operations))
  }
  operationListeners.forEach((listener) => listener())
}

function subscribeOperations(listener: () => void) {
  operationListeners.add(listener)
  return () => operationListeners.delete(listener)
}

function getOperationsSnapshot() {
  return operations
}

/**
 * Maps each SignatureSlot to its own boolean SharePoint column — see module
 * header. "Contrôle de gestion" was retired as a mandatory slot (its
 * ControleGestion* columns still exist on the live list but are no longer
 * read or written here).
 */
const SLOT_SHAREPOINT_FIELD: Record<SignatureSlot, 'OperateurSigne' | 'VerificateurSigne' | 'AutorisationSigne' | 'BackOfficeSigne'> = {
  operateur: 'OperateurSigne',
  verificateur: 'VerificateurSigne',
  autorisation: 'AutorisationSigne',
  'back-office': 'BackOfficeSigne',
}

/** Maps each SignatureSlot to its Signataire (email) SharePoint column. */
export const SLOT_SIGNATAIRE_FIELD: Record<
  SignatureSlot,
  'OperateurSignataire' | 'VerificateurSignataire' | 'AutorisationSignataire' | 'BackOfficeSignataire'
> = {
  operateur: 'OperateurSignataire',
  verificateur: 'VerificateurSignataire',
  autorisation: 'AutorisationSignataire',
  'back-office': 'BackOfficeSignataire',
}

/** Maps each SignatureSlot to its DateSignature SharePoint column. */
const SLOT_DATE_FIELD: Record<
  SignatureSlot,
  'OperateurDateSignature' | 'VerificateurDateSignature' | 'AutorisationDateSignature' | 'BackOfficeDateSignature'
> = {
  operateur: 'OperateurDateSignature',
  verificateur: 'VerificateurDateSignature',
  autorisation: 'AutorisationDateSignature',
  'back-office': 'BackOfficeDateSignature',
}

function recordToOperation(record: Tresorerie_Operations_InterbancairesRead): OperationInterbancaire | null {
  if (
    record.ID === undefined ||
    !record.field_1 ||
    !record.field_2 ||
    record.field_8 === undefined ||
    record.field_9 === undefined
  )
    return null

  const signedSlots = SIGNATURE_SLOTS.filter(
    (slot) => record[SLOT_SHAREPOINT_FIELD[slot]] === true || !!record[SLOT_SIGNATAIRE_FIELD[slot]],
  )
  const signers: Partial<Record<SignatureSlot, SlotSigner>> = {}
  for (const slot of SIGNATURE_SLOTS) {
    const email = record[SLOT_SIGNATAIRE_FIELD[slot]]
    if (email) signers[slot] = { email: email.toLowerCase(), signedAt: record[SLOT_DATE_FIELD[slot]] }
  }

  return {
    id: String(record.ID),
    sens: record.field_1 === 'eib' ? 'eib' : 'pib',
    reference: record.field_2,
    contrepartieBic: record.field_3 ?? '',
    currency: record.field_4 ?? '',
    // field_5/6/7 are typed date-time on the live list (not plain text like
    // most columns here), so they round-trip as full ISO datetimes
    // ("2026-08-20T00:00:00Z") — normalized to plain YYYY-MM-DD, which is
    // what every date util/comparison in this app assumes.
    tradeDate: toDateOnlyIso(record.field_5),
    valueDate: toDateOnlyIso(record.field_6),
    terminationDate: toDateOnlyIso(record.field_7),
    montant: record.field_8,
    tauxPct: record.field_9,
    baseInteret: record.field_10 ?? 0,
    tauxTvaPct: record.field_11 ?? 0,
    collateral: record.field_12 ?? false,
    valeurCollateral: record.field_13 ?? 0,
    nomCollateral: record.NomCollateral ?? '',
    statutOps: record.field_14 === 'confirme' ? 'confirme' : 'non-confirme',
    nosSsi: record.field_15 ?? '',
    tauxRefinancementPct: record.field_16,
    ticketTresorerie: record.field_17,
    appliquerTva: record.field_18,
    signedSlots,
    signers,
  }
}

function operationToPayload(input: Omit<OperationInterbancaire, 'id' | 'signedSlots' | 'signers'>) {
  return {
    Title: input.reference,
    field_1: input.sens,
    field_2: input.reference,
    field_3: input.contrepartieBic,
    field_4: input.currency,
    field_5: input.tradeDate,
    field_6: input.valueDate,
    field_7: input.terminationDate,
    field_8: input.montant,
    field_9: input.tauxPct,
    field_10: input.baseInteret,
    field_11: input.tauxTvaPct,
    field_12: input.collateral,
    field_13: input.valeurCollateral,
    NomCollateral: input.nomCollateral,
    field_14: input.statutOps,
    field_15: input.nosSsi,
    field_16: input.tauxRefinancementPct,
    field_17: input.ticketTresorerie,
    field_18: input.appliquerTva,
  }
}

let operationsLoadPromise: Promise<void> | null = null
let reloadSequence = 0

/**
 * Refetches every operation. Two safety properties, both load-bearing for
 * signature integrity:
 *  - Sequence-guarded: if a newer reload starts (and finishes) before this
 *    one does, this one's result is discarded — a slow, now-stale fetch can
 *    never clobber fresher data.
 *  - Fail-closed on any error or partial page: keeps whatever snapshot was
 *    already there instead of silently truncating `operations` to whatever
 *    loaded before the failure. A caller relying on a fresh read (see
 *    signOperationSlot) must check for this itself — reloading doesn't
 *    guarantee success.
 */
async function reloadOperationsFromSharePoint(): Promise<void> {
  if (!isPowerAppsEnvironment()) return

  const mySequence = ++reloadSequence
  const records: Tresorerie_Operations_InterbancairesRead[] = []
  let skipToken: string | undefined
  let pageCount = 0
  const MAX_PAGES = 50
  let failed = false

  try {
    do {
      // top set explicitly — left to the connector's own default it lands
      // around ~100/page (see editHistoryLoader.ts, where this was first
      // diagnosed), silently truncating any list past that.
      const result = await Tresorerie_Operations_InterbancairesService.getAll({ top: 5000, skipToken })
      if (!result.success) {
        console.error('Failed to load Tresorerie_Operations_Interbancaires', result.error)
        failed = true
        break
      }
      records.push(...(result.data ?? []))
      skipToken = result.skipToken
      pageCount += 1
    } while (skipToken && pageCount < MAX_PAGES)

    if (skipToken && pageCount >= MAX_PAGES) {
      console.error('Tresorerie_Operations_Interbancaires: aborted pagination after', MAX_PAGES, 'pages — possible stuck skipToken')
      failed = true
    }
  } catch (err) {
    console.error('Failed to load Tresorerie_Operations_Interbancaires', err)
    failed = true
  }

  if (mySequence !== reloadSequence || failed) return

  operations = records.map(recordToOperation).filter((op): op is OperationInterbancaire => op !== null)
  emitOperations()
}

function ensureOperationsLoaded(): Promise<void> {
  if (!isPowerAppsEnvironment()) return Promise.resolve()
  if (!operationsLoadPromise) operationsLoadPromise = reloadOperationsFromSharePoint()
  return operationsLoadPromise
}

void ensureOperationsLoaded()

/**
 * Keeps this browser's copy of `operations` from sitting stale for the rest
 * of the session — SharePoint's signedSlots columns are the real shared
 * state, but without this, a browser that loaded the page before someone
 * else signed elsewhere would keep offering a "Signer" button for an
 * already-signed slot until a manual reload (signOperationSlot's fresh-check
 * race guard stops the write from actually succeeding, but the stale button
 * itself is confusing). Module-level, set up once regardless of how many
 * components call useOperations() at once, so simultaneous mounts don't each
 * register their own redundant listener/interval.
 */
let liveRefreshStarted = false
function ensureLiveRefreshStarted() {
  if (liveRefreshStarted || !isPowerAppsEnvironment() || typeof window === 'undefined') return
  liveRefreshStarted = true
  const refresh = () => void reloadOperationsFromSharePoint()
  window.addEventListener('focus', refresh)
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) refresh()
  })
  window.setInterval(() => {
    if (!document.hidden) refresh()
  }, 60_000)
}

/** All PIB/EIB operations, kept in sync across every component using it. */
export function useOperations(): OperationInterbancaire[] {
  useEffect(() => {
    void ensureOperationsLoaded()
    ensureLiveRefreshStarted()
  }, [])
  return useSyncExternalStore(subscribeOperations, getOperationsSnapshot, () => DEFAULT_OPERATIONS)
}

function generateId(): string {
  return `op-${Math.random().toString(36).slice(2, 10)}`
}

/**
 * Mirrors the source sheet's reference pattern: {PREFIX}{seq}/{BIC}/{yy}.
 * `existingCountOverride` is for bulk-import loops using upsertOperation's
 * `skipReload` — the live `operations` count no longer grows mid-batch in
 * that case (it only refreshes once at the end), so a caller generating
 * several auto-references in one loop must track its own running count
 * instead of reading this every time, or every row without an explicit
 * reference would collide on the same number.
 */
export function nextReference(
  sens: SensInterbancaire,
  contrepartieBic: string,
  tradeDate: string,
  existingCountOverride?: number,
): string {
  const prefix = sens === 'pib' ? 'PIB' : 'EIB'
  const existingCount = existingCountOverride ?? operations.filter((op) => op.sens === sens).length
  const seq = 500 + existingCount + 1
  const yy = String(new Date(tradeDate || Date.now()).getFullYear()).slice(-2)
  const bic = contrepartieBic.trim().toUpperCase() || 'BIC'
  return `${prefix}${seq}/${bic}/${yy}`
}

/** `skipReload` is for bulk-import callers — see titres.ts's upsertTitre doc for why. */
export async function upsertOperation(
  input: Omit<OperationInterbancaire, 'id'> & { id?: string },
  options?: { skipReload?: boolean },
): Promise<void> {
  if (!isPowerAppsEnvironment()) {
    if (input.id) {
      operations = operations.map((op) => (op.id === input.id ? { ...op, ...input, id: op.id } : op))
    } else {
      operations = [...operations, { ...input, id: generateId() }]
    }
    emitOperations()
    return
  }

  const payload = operationToPayload(input)
  const result = input.id
    ? await Tresorerie_Operations_InterbancairesService.update(input.id, payload)
    : await Tresorerie_Operations_InterbancairesService.create(payload)

  if (!result.success) {
    console.error('Tresorerie_Operations_Interbancaires write rejected', result.error)
    throw new Error("L'enregistrement de l'opération a échoué. Veuillez réessayer.")
  }
  if (!options?.skipReload) await reloadOperationsFromSharePoint()
}

/** For bulk-import callers that passed `skipReload: true` to upsertOperation — refetches once after the whole batch. No-op outside Power Apps. */
export async function refreshOperations(): Promise<void> {
  await reloadOperationsFromSharePoint()
}

export async function removeOperation(id: string): Promise<void> {
  if (!isPowerAppsEnvironment()) {
    operations = operations.filter((op) => op.id !== id)
    emitOperations()
    return
  }

  try {
    await Tresorerie_Operations_InterbancairesService.delete(id)
  } catch (err) {
    console.error('Failed to delete from Tresorerie_Operations_Interbancaires', err)
  }
  await reloadOperationsFromSharePoint()
}

/**
 * Stamps `signer` onto one mandatory slot of an operation. A slot can only
 * ever be signed once — if it's already taken (per `signedSlots`, the
 * authoritative state), this is a no-op and returns `false` so the caller
 * can tell the user rather than silently overwriting an existing signature.
 * There is deliberately no function anywhere that clears a signature.
 *
 * Fully server-side: fetches the live record right before writing (fail
 * CLOSED — if even that read fails, we can no longer be sure the slot is
 * still open, so this returns `false` rather than risk a double sign), then
 * writes the boolean, Signataire (email), and DateSignature columns in one
 * update. No image upload here — the signature image lives once per person
 * in the shared Tresorerie_Signatures library (see lib/signatures.ts), not
 * copied onto every operation they sign.
 */
export async function signOperationSlot(
  id: string,
  slot: SignatureSlot,
  signer: { email: string; displayName: string },
): Promise<boolean> {
  const current = operations.find((op) => op.id === id)
  if (!current || current.signedSlots?.includes(slot)) return false

  if (!isPowerAppsEnvironment()) {
    const now = new Date().toISOString()
    operations = operations.map((op) =>
      op.id === id
        ? {
            ...op,
            signedSlots: [...(op.signedSlots ?? []), slot],
            signers: { ...op.signers, [slot]: { email: signer.email.toLowerCase(), signedAt: now } },
          }
        : op,
    )
    emitOperations()
    return true
  }

  // Re-check against the live SharePoint record right before writing — the
  // in-memory `operations` snapshot above can be stale (e.g. two people
  // assigned the same signerActor role, or this browser just hasn't
  // refreshed since someone else signed moments ago). Fail closed: if the
  // read itself fails, we don't know the real state, so refuse to sign
  // rather than risk writing over someone else's signature.
  const fresh = await Tresorerie_Operations_InterbancairesService.get(id)
  if (!fresh.success) {
    console.error('Failed to verify signature state before signing', fresh.error)
    return false
  }
  if (fresh.data?.[SLOT_SHAREPOINT_FIELD[slot]] === true || !!fresh.data?.[SLOT_SIGNATAIRE_FIELD[slot]]) {
    await reloadOperationsFromSharePoint()
    return false
  }

  const now = new Date().toISOString()
  const result = await Tresorerie_Operations_InterbancairesService.update(id, {
    [SLOT_SHAREPOINT_FIELD[slot]]: true,
    [SLOT_SIGNATAIRE_FIELD[slot]]: signer.email.toLowerCase(),
    [SLOT_DATE_FIELD[slot]]: now,
  })
  if (!result.success) {
    console.error('Failed to persist signature to SharePoint', result.error)
    return false
  }

  operations = operations.map((op) =>
    op.id === id
      ? {
          ...op,
          signedSlots: [...(op.signedSlots ?? []), slot],
          signers: { ...op.signers, [slot]: { email: signer.email.toLowerCase(), signedAt: now } },
        }
      : op,
  )
  emitOperations()
  return true
}

/** True once every mandatory slot (Opérateur/Vérificateur/Autorisation/Back office) has been signed. */
export function isOperationComplete(op: OperationInterbancaire): boolean {
  const signed = op.signedSlots ?? []
  return SIGNATURE_SLOTS.every((slot) => signed.includes(slot))
}

/** The mandatory slots still waiting for a signature, in fixed order. */
export function pendingSlots(op: OperationInterbancaire): SignatureSlot[] {
  const signed = op.signedSlots ?? []
  return SIGNATURE_SLOTS.filter((slot) => !signed.includes(slot))
}
