import { useCallback, useEffect, useRef, useState } from 'react'
import { getCurrentUserName } from '../../lib/currentUser'
import { isPowerAppsEnvironment } from '../../lib/environment'
import { mockSoumissionsRecords } from '../../lib/mockFixtures'
import { ROW_LABEL_BY_ID, formatColumnLabelFromKey } from './mockData'
import { toDateOnlyIso } from '../../lib/dateColumns'
import { Tresorerie_Soumissions_AgencesService } from '../../generated/services/Tresorerie_Soumissions_AgencesService'
import type { Tresorerie_Soumissions_AgencesRead } from '../../generated/models/Tresorerie_Soumissions_AgencesModel'
import { splitCommentaire } from './rejectionReason'

export type SubmissionStatus = 'En Attente' | 'Valide' | 'Rejete'

export interface AgencySubmission {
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
  validePar: string | null
  dateValidation: string | null
  /** The agent's original submission comment (rejection reason kept separate — see rejectReason). */
  commentaire: string | null
  /** Set only once the submission is Rejete. Empty until then. */
  rejectReason: string | null
}

export interface NewSubmissionInput {
  agenceUnite: string
  rowId: string
  columnKey: string
  montantPropose: number
  commentaire?: string
}

function toStatus(value: string | undefined): SubmissionStatus {
  if (value === 'Valide' || value === 'Rejete') return value
  return 'En Attente'
}

// Tresorerie_Soumissions_Agences' columns are plain text on the live list
// (generic SharePoint field_N internal names) — see rbac.ts's recordToUser
// comment for how that was confirmed. field_1=AgenceUnite, field_2=LigneId,
// field_3=DateMouvement, field_4=MontantPropose (text), field_5=Statut,
// field_6=SaisiePar, field_7=DateSaisie, field_8=ValidePar,
// field_9=DateValidation, field_10=Commentaire, field_11=MouvementGenereId (number).
function recordToSubmission(record: Tresorerie_Soumissions_AgencesRead): AgencySubmission | null {
  if (!record.field_2 || !record.field_3 || record.field_4 === undefined) return null
  const montantPropose = Number(record.field_4)
  if (Number.isNaN(montantPropose)) return null
  const { comment, rejectReason } = splitCommentaire(record.field_10)
  // field_3 (DateMouvement) is typed date-time on the live list despite the
  // "plain text" comment above — it round-trips as a full ISO datetime,
  // which breaks columnKey matching against the grid's plain YYYY-MM-DD keys.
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
    validePar: record.field_8 ?? null,
    dateValidation: record.field_9 ?? null,
    commentaire: comment,
    rejectReason,
  }
}

/**
 * Drives the "Saisie agences" page: lets an agency propose a cash-movement
 * value for a given row/date, and shows that agency's own submission
 * history (all statuses) so they can track what's pending / validated /
 * rejected.
 */
export function useAgencySubmissions() {
  const [currentUser, setCurrentUser] = useState('Chargement…')
  const [submissions, setSubmissions] = useState<AgencySubmission[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const nextMockId = useRef(1000)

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
      // Safety cap so reload() can never hang forever on a skipToken that
      // doesn't advance (would freeze the page on its loading state).
      let pageCount = 0
      const MAX_PAGES = 50

      try {
        do {
          // No server-side orderBy — field_7 (DateSaisie) isn't an indexed
          // column, and sorting a non-indexed column trips SharePoint's List
          // View Threshold once the list passes ~5000 items (confirmed via
          // this exact failure on Tresorerie_Historique — see
          // editHistoryLoader.ts). Sorted client-side below instead.
          // top set explicitly — left to the connector's own default it lands
          // around ~100/page (see editHistoryLoader.ts, where this was first
          // diagnosed), silently truncating any list past that.
          const result = await Tresorerie_Soumissions_AgencesService.getAll({
            top: 5000,
            skipToken,
          })
          if (!result.success) {
            console.error('Failed to load Tresorerie_Soumissions_Agences', result.error)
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
        console.error('Failed to load Tresorerie_Soumissions_Agences', err)
      }
    }

    const entries = records
      .map(recordToSubmission)
      .filter((entry): entry is AgencySubmission => entry !== null)
      // Was orderBy: ['field_7 desc'] server-side — newest first.
      .sort((a, b) => b.dateSaisie.localeCompare(a.dateSaisie))

    setSubmissions(entries)
    setIsLoading(false)
  }, [])

  useEffect(() => {
    void reload()
  }, [reload])

  const submit = useCallback(
    async (input: NewSubmissionInput) => {
      setIsSubmitting(true)
      setError(null)
      const now = new Date().toISOString()
      const rowLabel = ROW_LABEL_BY_ID[input.rowId] ?? input.rowId

      try {
        if (!(await isPowerAppsEnvironment())) {
          const mockEntry: AgencySubmission = {
            id: `mock-${nextMockId.current++}`,
            agenceUnite: input.agenceUnite,
            rowId: input.rowId,
            rowLabel,
            columnKey: input.columnKey,
            columnLabel: formatColumnLabelFromKey(input.columnKey),
            montantPropose: input.montantPropose,
            statut: 'En Attente',
            saisiePar: currentUser,
            dateSaisie: now,
            validePar: null,
            dateValidation: null,
            commentaire: input.commentaire ?? null,
            rejectReason: null,
          }
          setSubmissions((current) => [mockEntry, ...current])
          return true
        }

        const result = await Tresorerie_Soumissions_AgencesService.create({
          Title: `${input.agenceUnite} - ${rowLabel} - ${input.columnKey}`,
          field_1: input.agenceUnite,
          field_2: input.rowId,
          field_3: input.columnKey,
          field_4: String(input.montantPropose),
          field_5: 'En Attente',
          field_6: currentUser,
          field_7: now,
          field_10: input.commentaire,
        })

        if (!result.success) {
          console.error('Tresorerie_Soumissions_Agences write rejected', result.error)
          setError("La soumission n'a pas pu être enregistrée. Veuillez réessayer.")
          return false
        }

        await reload()
        return true
      } catch (err) {
        console.error('Failed to submit to Tresorerie_Soumissions_Agences', err)
        setError("La soumission n'a pas pu être enregistrée. Veuillez réessayer.")
        return false
      } finally {
        setIsSubmitting(false)
      }
    },
    [currentUser, reload],
  )

  /**
   * Submits many rows at once (from the Excel import flow). Writes each row
   * as its own Tresorerie_Soumissions_Agences record, sequentially, so a
   * failure partway through leaves earlier rows committed rather than firing
   * dozens of concurrent writes at once. Returns per-row results so the
   * caller can show which rows succeeded/failed.
   */
  const submitBatch = useCallback(
    async (inputs: NewSubmissionInput[]) => {
      setIsSubmitting(true)
      setError(null)
      const now = new Date().toISOString()
      const results: { input: NewSubmissionInput; ok: boolean }[] = []
      const inPowerApps = await isPowerAppsEnvironment()

      for (const input of inputs) {
        const rowLabel = ROW_LABEL_BY_ID[input.rowId] ?? input.rowId

        if (!inPowerApps) {
          const mockEntry: AgencySubmission = {
            id: `mock-${nextMockId.current++}`,
            agenceUnite: input.agenceUnite,
            rowId: input.rowId,
            rowLabel,
            columnKey: input.columnKey,
            columnLabel: formatColumnLabelFromKey(input.columnKey),
            montantPropose: input.montantPropose,
            statut: 'En Attente',
            saisiePar: currentUser,
            dateSaisie: now,
            validePar: null,
            dateValidation: null,
            commentaire: input.commentaire ?? null,
            rejectReason: null,
          }
          setSubmissions((current) => [mockEntry, ...current])
          results.push({ input, ok: true })
          continue
        }

        try {
          const result = await Tresorerie_Soumissions_AgencesService.create({
            Title: `${input.agenceUnite} - ${rowLabel} - ${input.columnKey}`,
            field_1: input.agenceUnite,
            field_2: input.rowId,
            field_3: input.columnKey,
            field_4: String(input.montantPropose),
            field_5: 'En Attente',
            field_6: currentUser,
            field_7: now,
            field_10: input.commentaire,
          })
          results.push({ input, ok: result.success })
          if (!result.success) {
            console.error('Tresorerie_Soumissions_Agences batch write rejected', result.error)
          }
        } catch (err) {
          console.error('Failed to submit batch row to Tresorerie_Soumissions_Agences', err)
          results.push({ input, ok: false })
        }
      }

      const failedCount = results.filter((r) => !r.ok).length
      if (failedCount > 0) {
        setError(
          failedCount === results.length
            ? "Aucune ligne n'a pu être enregistrée. Veuillez réessayer."
            : `${failedCount} ligne(s) sur ${results.length} n'ont pas pu être enregistrées.`,
        )
      }

      // In mock mode, state was already updated per-row above (there's no
      // backend list to re-fetch from); reloading would just overwrite it
      // with a fresh, unrelated batch of fixtures.
      if (inPowerApps) await reload()
      setIsSubmitting(false)
      return results
    },
    [currentUser, reload],
  )

  return { currentUser, submissions, isLoading, isSubmitting, error, submit, submitBatch, reload }
}
