/**
 * The Tresorerie_Soumissions_Agences SharePoint list has a single
 * `Commentaire` text field — there is no dedicated "MotifRejet" column, so
 * writing a rejection reason directly into `Commentaire` (as the original
 * code did) silently threw away whatever context the agent had entered
 * when they submitted.
 *
 * Until a real column exists, the rejection reason is appended behind a
 * fixed, human-readable marker instead of overwriting the field, and
 * split back apart on read so callers can display "comment" and "rejection
 * reason" separately without knowing about the encoding.
 *
 * TODO (schema change): add a dedicated single-line-of-text `MotifRejet`
 * column to the Tresorerie_Soumissions_Agences SharePoint list, then run
 * `pac code add-data-source` to regenerate
 * Tresorerie_Soumissions_AgencesModel.ts / Service.ts with that field.
 * Once it exists, reject() in useValidationQueue.ts can write `MotifRejet`
 * directly and appendRejectionReason/splitCommentaire below can be deleted
 * — recordToSubmission/recordToPending would just read `record.MotifRejet`
 * instead of splitting `record.Commentaire`.
 */

const MARKER = '[Motif du rejet] '

/** Builds the combined Commentaire value written on reject(), preserving the original comment. */
export function appendRejectionReason(originalComment: string | null | undefined, reason: string | undefined): string | undefined {
  const base = (originalComment ?? '').trim()
  const cleanReason = (reason ?? '').trim()
  if (!cleanReason) return base || undefined
  const motif = `${MARKER}${cleanReason}`
  return base ? `${base}\n\n${motif}` : motif
}

export interface SplitCommentaire {
  comment: string | null
  rejectReason: string | null
}

/** Reverses appendRejectionReason() for display: pulls the original comment and the rejection reason apart. */
export function splitCommentaire(commentaire: string | null | undefined): SplitCommentaire {
  if (!commentaire) return { comment: null, rejectReason: null }
  const index = commentaire.indexOf(MARKER)
  if (index === -1) return { comment: commentaire, rejectReason: null }
  const before = commentaire.slice(0, index).trim()
  const after = commentaire.slice(index + MARKER.length).trim()
  return { comment: before || null, rejectReason: after || null }
}
