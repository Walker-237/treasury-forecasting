import { useCallback, useEffect, useState } from 'react'
import { getCurrentUserName } from '../../lib/currentUser'
import { isPowerAppsEnvironment } from '../../lib/environment'
import { mockHistoriqueRecords, mockSoumissionsRecords } from '../../lib/mockFixtures'
import { ROW_LABEL_BY_ID, formatColumnLabelFromKey } from './mockData'
import { toDateOnlyIso } from '../../lib/dateColumns'
import { Tresorerie_Soumissions_AgencesService } from '../../generated/services/Tresorerie_Soumissions_AgencesService'
import { Tresorerie_MouvementsService } from '../../generated/services/Tresorerie_MouvementsService'
import { Tresorerie_HistoriqueService } from '../../generated/services/Tresorerie_HistoriqueService'
import { loadEditHistoryEntries } from './editHistoryLoader'
import type { Tresorerie_Soumissions_AgencesRead } from '../../generated/models/Tresorerie_Soumissions_AgencesModel'
import type { SubmissionStatus } from './useAgencySubmissions'
import { appendRejectionReason } from './rejectionReason'
import { currentLocalValue, recordLocalMovement } from '../../lib/localMovements'
import { useAimTypes } from '../../lib/beacAim'
import { useOtherInstitutionTypes } from '../../lib/otherInstitutionLoan'
import { useOperations } from '../../lib/interbancaire'
import { useTitres } from '../../lib/titres'
import { useTitresClients } from '../../lib/titresClients'
import { useObligations } from '../../lib/obligations'
import {
  computeAimDerivedCells,
  computeOtherInstitutionDerivedCells,
  computeInterbancaireDerivedCells,
  computeTitresDerivedCells,
  computeTitresClientsDerivedCells,
  computeObligationsDerivedCells,
  mergeDerivedCells,
} from '../../lib/projectionDerived'

/** Mock-mode-only: the cell's value straight out of the static demo fixture, before any local movement. */
function baselineFixtureValue(rowId: string, date: string): number | undefined {
  const match = mockHistoriqueRecords().find((r) => r.field_1 === rowId && r.field_2 === date)
  return match?.field_4 !== undefined ? Number(match.field_4) : undefined
}

/**
 * Every other row is additive on validation (two agents submitting the same
 * day add up, see approve() below) — but "Retrait agence" and "Versement
 * agence" are a physical cash count for that day, not a running total of
 * separate movements, so validating one replaces whatever was there instead
 * of adding onto it.
 */
const REPLACE_INSTEAD_OF_ADD_ROW_IDS = new Set(['versement-agence', 'retrait-agence-1'])

/** The value a cell should hold once `submission` is approved, given whatever it already held. */
function resolveApprovedValue(rowId: string, currentValue: number, montantPropose: number): number {
  return REPLACE_INSTEAD_OF_ADD_ROW_IDS.has(rowId) ? montantPropose : currentValue + montantPropose
}

export interface PendingSubmission {
  id: string
  agenceUnite: string
  rowId: string
  rowLabel: string
  columnKey: string
  columnLabel: string
  montantPropose: number
  statut: SubmissionStatus
  saisiePar: string
  dateSaisie: string
  commentaire: string | null
}

function toStatus(value: string | undefined): SubmissionStatus {
  if (value === 'Valide' || value === 'Rejete') return value
  return 'En Attente'
}

// Tresorerie_Soumissions_Agences' columns are plain text on the live list —
// see useAgencySubmissions.ts's recordToSubmission comment for the full
// field_N mapping.
function recordToPending(record: Tresorerie_Soumissions_AgencesRead): PendingSubmission | null {
  if (!record.field_2 || !record.field_3 || record.field_4 === undefined) return null
  const montantPropose = Number(record.field_4)
  if (Number.isNaN(montantPropose)) return null
  // field_3 (DateMouvement) is typed date-time on the live list, not plain
  // text as the comment above claims — normalized here since submission.
  // columnKey is later matched against Tresorerie_Historique's plain
  // YYYY-MM-DD keys and written back into new cells (see approve() below).
  const columnKey = toDateOnlyIso(record.field_3)
  return {
    id: record.ID !== undefined ? String(record.ID) : `sa-${record.field_2}-${columnKey}-${record.field_7}`,
    agenceUnite: record.field_1 ?? 'Agence inconnue',
    rowId: record.field_2,
    rowLabel: ROW_LABEL_BY_ID[record.field_2] ?? record.field_2,
    columnKey,
    columnLabel: formatColumnLabelFromKey(columnKey),
    montantPropose,
    statut: toStatus(record.field_5),
    saisiePar: record.field_6 ?? 'Inconnu',
    dateSaisie: record.field_7 ?? record.Created ?? new Date(0).toISOString(),
    commentaire: record.field_10 ?? null,
  }
}

export interface BulkProgress {
  action: 'approve' | 'reject'
  total: number
  done: number
  failed: number
}

/**
 * Drives the "Validation trésorerie" queue page: lists submissions still
 * "En Attente" and lets a validator approve or reject (no downstream write)
 * a submission. Approving is additive, not an overwrite: if the day already
 * has a value (from an earlier edit, an earlier validated submission, or an
 * AIM/PIB/EIB-derived default), the submission's montant is added onto it,
 * then the sum is written through to Tresorerie_Mouvements +
 * Tresorerie_Historique — exactly like a manual matrix edit would, just
 * arrived at by reading the current value first instead of assuming zero.
 */
export function useValidationQueue() {
  const [currentUser, setCurrentUser] = useState('Chargement…')
  const [pending, setPending] = useState<PendingSubmission[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [processingId, setProcessingId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [bulkProgress, setBulkProgress] = useState<BulkProgress | null>(null)

  // Mock-mode fallback baseline for the additive read-modify-write below —
  // same AIM/autres institutions/PIB/EIB/titres derivation useCashFlowData uses, so "the current
  // value" agrees between the two pages.
  const aimTypes = useAimTypes()
  const otherInstitutionTypes = useOtherInstitutionTypes()
  const interbancaireOps = useOperations()
  const titres = useTitres()
  const titresClients = useTitresClients()
  const obligations = useObligations()

  useEffect(() => {
    let cancelled = false
    getCurrentUserName().then((name) => {
      if (!cancelled) setCurrentUser(name)
    })
    return () => {
      cancelled = true
    }
  }, [])

  const reload = useCallback(async () => {
    setIsLoading(true)
    const inPowerApps = await isPowerAppsEnvironment()

    let records: Tresorerie_Soumissions_AgencesRead[] = []

    if (!inPowerApps) {
      records = mockSoumissionsRecords()
    } else {
      let skipToken: string | undefined
      // Safety cap: guarantees reload() always finishes even if the connector
      // ever returns a skipToken that doesn't advance (would otherwise loop
      // forever with isLoading stuck true, freezing the page on "Chargement…").
      let pageCount = 0
      const MAX_PAGES = 50

      try {
        do {
          const result = await Tresorerie_Soumissions_AgencesService.getAll({
            // Filtering server-side on the Statut choice column proved
            // unreliable through this connector (a malformed OData filter on
            // a Choice field can hang instead of erroring cleanly). Fetch
            // everything — same as the other two data hooks, which don't
            // filter server-side either and load fine — and filter by status
            // client-side below instead.
            // No server-side orderBy — field_7 (DateSaisie) isn't an indexed
            // column; see editHistoryLoader.ts for how this exact pattern
            // trips SharePoint's List View Threshold once a list grows past
            // ~5000 items. Sorted client-side below instead.
            //
            // top set explicitly — left to the connector's own default it
            // lands around ~100/page (also diagnosed in editHistoryLoader.ts),
            // silently truncating any list past that.
            top: 5000,
            skipToken,
          })
          if (!result.success) {
            console.error('Failed to load pending Tresorerie_Soumissions_Agences', result.error)
            break
          }
          records.push(...(result.data ?? []))
          skipToken = result.skipToken
          pageCount += 1
        } while (skipToken && pageCount < MAX_PAGES)

        if (skipToken && pageCount >= MAX_PAGES) {
          console.error('Tresorerie_Soumissions_Agences: aborted pagination after', MAX_PAGES, 'pages — possible stuck skipToken')
        }
      } catch (err) {
        console.error('Failed to load pending Tresorerie_Soumissions_Agences', err)
      }
    }

    const entries = records
      .filter((record) => toStatus(record.field_5) === 'En Attente')
      .map(recordToPending)
      .filter((entry): entry is PendingSubmission => entry !== null)
      // Was orderBy: ['field_7'] server-side — oldest first.
      .sort((a, b) => a.dateSaisie.localeCompare(b.dateSaisie))

    setPending(entries)
    setIsLoading(false)
  }, [])

  useEffect(() => {
    void reload()
  }, [reload])

  const approve = useCallback(
    async (submission: PendingSubmission) => {
      setProcessingId(submission.id)
      setError(null)
      const now = new Date().toISOString()

      try {
        if (!(await isPowerAppsEnvironment())) {
          // No SharePoint to write through to locally — the additive write
          // goes through the shared local-movements store instead (see
          // lib/localMovements.ts), so the Projection page actually reflects
          // the validation, added onto whatever the cell already held.
          const derived = mergeDerivedCells([
            ...aimTypes.map((t) => computeAimDerivedCells(t.loan)),
            ...otherInstitutionTypes.map((t) => computeOtherInstitutionDerivedCells(t.loan)),
            computeInterbancaireDerivedCells(interbancaireOps),
            computeTitresDerivedCells(titres),
            computeTitresClientsDerivedCells(titresClients),
            computeObligationsDerivedCells(obligations),
          ])
          const baseline =
            currentLocalValue(submission.rowId, submission.columnKey) ??
            baselineFixtureValue(submission.rowId, submission.columnKey) ??
            derived[submission.rowId]?.[submission.columnKey] ??
            0
          recordLocalMovement(
            submission.rowId,
            submission.columnKey,
            resolveApprovedValue(submission.rowId, baseline, submission.montantPropose),
            currentUser,
          )
          setPending((current) => current.filter((item) => item.id !== submission.id))
          return true
        }

        // 0) Read the cell's current value first: if the day already has a
        // value, the submission's montant is added onto it rather than
        // overwriting it — except "Retrait agence"/"Versement agence", which
        // replace instead (see REPLACE_INSTEAD_OF_ADD_ROW_IDS above). Was a
        // filtered/sorted Tresorerie_Historique query
        // (field_1/field_2 aren't indexed columns, so filtering OR sorting
        // by them trips SharePoint's List View Threshold once the list
        // passes ~5000 items — see editHistoryLoader.ts, which hit this
        // exact 400 in production). Reusing loadEditHistoryEntries (already
        // a safe, unfiltered/unsorted-server-side fetch) and finding the
        // matching cell client-side instead — its own last-entry-wins fold
        // is the same rule this needed.
        let currentValue = 0
        try {
          const allHistory = await loadEditHistoryEntries()
          const matching = allHistory.filter((e) => e.rowId === submission.rowId && e.columnKey === submission.columnKey)
          if (matching.length > 0) currentValue = matching[matching.length - 1].newValue
        } catch (err) {
          console.error('Failed to read the current cell value before approving', err)
        }
        const newValue = resolveApprovedValue(submission.rowId, currentValue, submission.montantPropose)

        // 1) Record the movement, same as a manual matrix edit.
        const movementResult = await Tresorerie_MouvementsService.create({
          Title: `${submission.rowId}:${submission.columnKey}`,
          field_1: submission.rowId,
          field_2: submission.columnKey,
          field_3: String(newValue),
          field_4: submission.saisiePar,
        })
        if (!movementResult.success) {
          console.error('Tresorerie_Mouvements write rejected', movementResult.error)
          setError("La validation a échoué lors de l'écriture du mouvement.")
          return false
        }

        // 2) Log it in the audit trail so it shows up in the history panel
        // exactly like a direct edit would — AncienneValeur is the value
        // this replaces, so the addition is traceable, not just the result.
        const historyResult = await Tresorerie_HistoriqueService.create({
          Title: `${submission.rowId}:${submission.columnKey}`,
          field_1: submission.rowId,
          field_2: submission.columnKey,
          field_3: currentValue,
          field_4: String(newValue),
          field_5: currentUser,
          field_6: now,
        })
        if (!historyResult.success) {
          console.error('Tresorerie_Historique write rejected', historyResult.error)
          setError("La validation a échoué lors de l'écriture de l'historique.")
          return false
        }

        // 3) Mark the submission as validated and link it to the movement
        // that was just created, so it's traceable both ways.
        const generatedId = movementResult.data?.ID
        const updateResult = await Tresorerie_Soumissions_AgencesService.update(submission.id, {
          field_5: 'Valide',
          field_8: currentUser,
          field_9: now,
          field_11: generatedId,
        })
        if (!updateResult.success) {
          console.error('Tresorerie_Soumissions_Agences update rejected', updateResult.error)
          setError('Le mouvement a été enregistré mais le statut de la soumission n\'a pas pu être mis à jour.')
          return false
        }

        setPending((current) => current.filter((item) => item.id !== submission.id))
        return true
      } catch (err) {
        console.error('Failed to approve submission', err)
        setError('La validation a échoué. Veuillez réessayer.')
        return false
      } finally {
        setProcessingId(null)
      }
    },
    [currentUser, aimTypes, otherInstitutionTypes, interbancaireOps, titres, titresClients, obligations],
  )

  const reject = useCallback(
    async (submission: PendingSubmission, reason?: string) => {
      setProcessingId(submission.id)
      setError(null)
      const now = new Date().toISOString()

      try {
        if (!(await isPowerAppsEnvironment())) {
          setPending((current) => current.filter((item) => item.id !== submission.id))
          return true
        }

        const updateResult = await Tresorerie_Soumissions_AgencesService.update(submission.id, {
          field_5: 'Rejete',
          field_8: currentUser,
          field_9: now,
          field_10: appendRejectionReason(submission.commentaire, reason),
        })
        if (!updateResult.success) {
          console.error('Tresorerie_Soumissions_Agences update rejected', updateResult.error)
          setError('Le rejet n\'a pas pu être enregistré. Veuillez réessayer.')
          return false
        }

        setPending((current) => current.filter((item) => item.id !== submission.id))
        return true
      } catch (err) {
        console.error('Failed to reject submission', err)
        setError('Le rejet n\'a pas pu être enregistré. Veuillez réessayer.')
        return false
      } finally {
        setProcessingId(null)
      }
    },
    [currentUser],
  )

  /**
   * Approves several submissions in sequence (not concurrently, so two
   * approvals of the same underlying row can't race each other). Reuses
   * approve() for every item so each one gets the exact same
   * Mouvements + Historique + Soumissions writes as a single approval —
   * bulk is just "do the normal thing, repeatedly". Progress is reported
   * via bulkProgress as it goes.
   */
  const approveMany = useCallback(
    async (submissions: PendingSubmission[]) => {
      setBulkProgress({ action: 'approve', total: submissions.length, done: 0, failed: 0 })
      let failed = 0
      for (const submission of submissions) {
        const ok = await approve(submission)
        if (!ok) failed += 1
        setBulkProgress((prev) => (prev ? { ...prev, done: prev.done + 1, failed } : prev))
      }
      return { total: submissions.length, failed }
    },
    [approve],
  )

  /** Same as approveMany, but rejecting — a single shared reason is applied to every item in the batch. */
  const rejectMany = useCallback(
    async (submissions: PendingSubmission[], reason?: string) => {
      setBulkProgress({ action: 'reject', total: submissions.length, done: 0, failed: 0 })
      let failed = 0
      for (const submission of submissions) {
        const ok = await reject(submission, reason)
        if (!ok) failed += 1
        setBulkProgress((prev) => (prev ? { ...prev, done: prev.done + 1, failed } : prev))
      }
      return { total: submissions.length, failed }
    },
    [reject],
  )

  const clearBulkProgress = useCallback(() => setBulkProgress(null), [])

  return {
    currentUser,
    pending,
    isLoading,
    processingId,
    error,
    approve,
    reject,
    reload,
    bulkProgress,
    approveMany,
    rejectMany,
    clearBulkProgress,
  }
}
