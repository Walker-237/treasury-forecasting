import { isPowerAppsEnvironment } from '../../lib/environment'
import { loadLocalHistorique } from '../../lib/localHistorique'
import { ROW_LABEL_BY_ID, formatColumnLabelFromKey } from './mockData'
import { Tresorerie_HistoriqueService } from '../../generated/services/Tresorerie_HistoriqueService'
import type { Tresorerie_HistoriqueRead } from '../../generated/models/Tresorerie_HistoriqueModel'
import type { EditRecord } from './types'

// Tresorerie_Historique's columns are plain text on the live list (generic
// SharePoint field_N internal names, not the original typed columns) —
// field_1=LigneId, field_2=DateMouvement, field_3=AncienneValeur (number),
// field_4=NouvelleValeur (stored as text), field_5=ModifiePar, field_6=ModifieLe.
function recordToEditRecord(record: Tresorerie_HistoriqueRead): EditRecord | null {
  if (!record.field_1 || !record.field_2 || record.field_4 === undefined) return null
  const newValue = Number(record.field_4)
  if (Number.isNaN(newValue)) return null
  return {
    id: record.ID !== undefined ? String(record.ID) : `sp-${record.field_1}-${record.field_2}-${record.field_6}`,
    rowId: record.field_1,
    rowLabel: ROW_LABEL_BY_ID[record.field_1] ?? record.field_1,
    columnKey: record.field_2,
    columnLabel: formatColumnLabelFromKey(record.field_2),
    previousValue: record.field_3 ?? null,
    newValue,
    modifiedBy: record.field_5 ?? 'Inconnu',
    modifiedAt: record.field_6 ?? record.Created ?? new Date(0).toISOString(),
  }
}

/**
 * Loads the full cash-flow edit audit trail (Tresorerie_Historique in Power
 * Apps, localHistorique.ts locally), sorted chronologically. Shared by
 * useCashFlowData (which also replays these entries into the matrix's
 * current values) and useEditHistoryLog (read-only, for the admin
 * "Journal d'activité" page) so the pagination/fallback logic lives once.
 */
export async function loadEditHistoryEntries(): Promise<EditRecord[]> {
  if (!isPowerAppsEnvironment()) {
    return loadLocalHistorique().sort((a, b) => a.modifiedAt.localeCompare(b.modifiedAt))
  }

  const records: Tresorerie_HistoriqueRead[] = []
  let skipToken: string | undefined
  let pageCount = 0
  // No hard page-count ceiling anymore — a fixed MAX_PAGES=50 silently
  // truncated the whole audit trail once the list grew past what 50 pages
  // could hold (confirmed live: this list reached 21k+ rows from repeated
  // test imports, and the grid was reading back only a sliver of it,
  // looking empty for no visible reason). This while loop instead just runs
  // until the connector itself says there's no more (`skipToken` falsy) —
  // `SAFETY_MAX_PAGES` only exists to stop a truly stuck/non-advancing
  // skipToken from looping forever, not to cap how much real data loads.
  const SAFETY_MAX_PAGES = 5000

  try {
    do {
      // No server-side orderBy: field_6 (ModifieLe) isn't an indexed column,
      // and sorting a non-indexed column against a list past ~5000 items
      // trips SharePoint's List View Threshold — the connector returns a
      // flat 400 ("dépasse le seuil d'affichage de liste") for every read,
      // which this function's own catch below then silently swallowed,
      // leaving the whole app looking empty with no error surfaced anywhere.
      // Sorted client-side below instead (was already there as a fallback).
      //
      // top is set explicitly (rather than left to the connector's own
      // default, observed live to land around ~100/page) so each round trip
      // carries as much as the connector allows, cutting how many pages a
      // large list needs and how much this depends on skipToken continuation
      // working correctly at all.
      const result = await Tresorerie_HistoriqueService.getAll({ top: 5000, skipToken })
      if (!result.success) {
        console.error('Failed to load Tresorerie_Historique', result.error)
        break
      }
      pageCount += 1
      console.info(`[historique-diagnostic] page ${pageCount}`, {
        itemsInThisPage: result.data?.length ?? 0,
        hadIncomingSkipToken: !!skipToken,
        gotOutgoingSkipToken: !!result.skipToken,
        outgoingSkipTokenValue: result.skipToken,
      })
      records.push(...(result.data ?? []))
      skipToken = result.skipToken
    } while (skipToken && pageCount < SAFETY_MAX_PAGES)

    if (skipToken && pageCount >= SAFETY_MAX_PAGES) {
      console.error('Tresorerie_Historique: aborted pagination after', SAFETY_MAX_PAGES, 'pages — possible stuck skipToken')
    }
  } catch (error) {
    console.error('Failed to load Tresorerie_Historique', error)
  }

  const mapped = records.map(recordToEditRecord)
  const entries = mapped
    .filter((entry): entry is EditRecord => entry !== null)
    // Belt-and-suspenders: server-side orderBy should already give us
    // chronological order, but sort defensively in case ModifieLe is
    // missing/equal on some records.
    .sort((a, b) => a.modifiedAt.localeCompare(b.modifiedAt))

  // Temporary diagnostic for the "Historique reads succeed but the grid is
  // still empty" investigation — shows exactly what came back from
  // SharePoint and how many records survived recordToEditRecord's mapping,
  // so a mismatch (wrong field, unexpected date format, no data at all) is
  // visible from the console instead of requiring a manual Network-tab dig.
  const columnKeys = entries.map((e) => e.columnKey).sort()
  console.info('[historique-diagnostic]', {
    rawRecordCount: records.length,
    mappedEntryCount: entries.length,
    droppedCount: records.length - entries.length,
    totalPagesFetched: pageCount,
    firstRawRecord: records[0],
    lastRawRecord: records[records.length - 1],
    // Min/max of the actual cell dates (columnKey), NOT modifiedAt order —
    // this is the range that matters for "does June 2026 show up".
    cellDateRange: columnKeys.length > 0 ? [columnKeys[0], columnKeys[columnKeys.length - 1]] : null,
  })

  return entries
}
