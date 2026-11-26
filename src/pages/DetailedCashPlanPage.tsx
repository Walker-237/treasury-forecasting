import { useMemo, useRef, useState } from 'react'
import { CashFlowTable } from '../components/treasury/CashFlowTable'
import { ClosingBalanceSection } from '../components/treasury/ClosingBalanceSection'
import { FiltersPanel } from '../components/treasury/FiltersPanel'
import { FiltersToolbar } from '../components/treasury/FiltersToolbar'
import { HistoryPanel } from '../components/treasury/HistoryPanel'
import { Modal } from '../components/Modal'
import { ConfirmModal } from '../components/ConfirmModal'
import { PageHeader } from '../components/treasury/PageHeader'
import { PageTabs } from '../components/treasury/PageTabs'
import { StatusBar } from '../components/treasury/StatusBar'
import { CASH_FLOW_GROUPS, getWeekColumns, locateDateInMonthGrid, ROW_LABEL_BY_ID, weeksInMonth } from '../components/treasury/mockData'
import type { FlowCategory } from '../components/treasury/types'
import { CLOSING_BALANCE_OVERRIDE_ROW_ID, useCashFlowData, RESERVE_REQUIREMENT_ROW_ID } from '../components/treasury/useCashFlowData'
import { useClosingBalanceSeries, DEFAULT_OPENING_BALANCE } from '../components/treasury/useClosingBalanceSeries'
import { exportMatrixToXlsx } from '../components/treasury/exportMatrix'
import { AnnualExploitationForecastPanel } from '../components/treasury/AnnualExploitationForecastPanel'
import { RotateCcwIcon, UploadIcon } from '../components/icons'
import { parseTresorerieWorkbook } from '../lib/forecast/parseTresorerieXlsx'
import { usePredictionSource, savePredictionSource, clearPredictionSource } from '../lib/predictionSourceStore'
import {
  usePendingPredictionState,
  setPendingPredictionEdit,
  setPendingWorkbook as persistPendingWorkbook,
  clearPendingPredictionState,
} from '../lib/pendingPredictionStore'
import { findPeriodForDate, useReservePeriods } from '../lib/reservesCalendar'
import { todayIso } from '../lib/dateColumns'
import type { Session } from '../lib/auth'
import { toastError, toastSuccess } from '../lib/toast'
import { cleRole } from '../lib/roles'

const TABS = [
  { id: 'detail', label: 'Vue détaillée' },
  { id: 'annuel', label: 'Annuel' },
]

interface DetailedCashPlanPageProps {
  /** Agents can consult the projection but not edit it — Saisie agences is their only write path. */
  readOnly?: boolean
  /** Drives the "Annuel" tab's admin-only, one-time forecast import gate. */
  session: Session
}

export function DetailedCashPlanPage({ readOnly = false, session }: DetailedCashPlanPageProps) {
  const isSuperTresorier = cleRole(session.role) === cleRole('SuperTresorier')
  const [activeTab, setActiveTab] = useState('detail')
  // Lands on the week that actually contains today's date — not just "week 1
  // of the current month" — so opening the page shows today, not the 1st.
  const todayLocation = locateDateInMonthGrid(todayIso())
  const [year, setYear] = useState(todayLocation.year)
  const [month, setMonth] = useState(todayLocation.monthIndex)
  const [week, setWeek] = useState(todayLocation.week)
  const [activeCategories, setActiveCategories] = useState<Set<FlowCategory>>(
    new Set(['exploitation', 'investissement', 'financement']),
  )
  const [openingBalance] = useState(DEFAULT_OPENING_BALANCE)
  const [historyOpen, setHistoryOpen] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [parseError, setParseError] = useState<string | null>(null)
  const [isImporting, setIsImporting] = useState(false)
  // Staged-but-unsaved prediction edits / uploaded workbook — persisted (see
  // lib/pendingPredictionStore.ts) so a reload before "Enregistrer" no longer
  // silently discards them, which is how the Sept 28 - Oct 2 projections went
  // missing: the page used to hold this in plain useState.
  const { edits: pendingPredictionEdits, workbook: pendingWorkbook } = usePendingPredictionState()
  const [closingBalanceEdit, setClosingBalanceEdit] = useState<{ dayIndex: number; value: string } | null>(null)
  const [closingBalanceConfirmation, setClosingBalanceConfirmation] = useState<{ dayIndex: number; value: number } | null>(null)
  const [clearConfirmation, setClearConfirmation] = useState<{ rowId: string; rowLabel: string; date: string } | null>(null)
  const [isClearingOverride, setIsClearingOverride] = useState(false)
  // The imported "PLAN DE TRESORERIE" workbook, if any — shared with the
  // "Annuel" tab's forecast (AnnualExploitationForecastPanel), which reads
  // the same store: importing here also gives that forecast a real
  // historical series, and vice versa, without asking for the file twice.
  const source = usePredictionSource()

  // A month is NOT always 4 weeks under this Monday-aligned grid — most run
  // to a 5th (some a 6th), so the max must be recomputed per month/year
  // rather than a hardcoded constant, or the tail end of the month (e.g.
  // 27-31 July) is simply unreachable via the week nav.
  const weekCount = useMemo(() => weeksInMonth(year, month), [year, month])
  const displayWeek = Math.min(week, weekCount)
  const columns = useMemo(() => getWeekColumns(year, month, displayWeek), [year, month, displayWeek])
  const {
    values,
    valuesForColumns,
    predictedFlagOverridesByRow,
    manualOverrideByRow,
    reserveRequirementOverridesByDate,
    closingBalanceOverridesByDate,
    updateValue,
    clearOverride,
    importValues,
    importWorkbook,
    importProgress,
    rowSeriesByRowId,
    history,
    lastEditByCell,
    lastEditOverall,
    isLoadingHistory,
    sectionSummaries,
    groupTotals,
  } = useCashFlowData(columns.length, columns)

  const hasPendingPredictionChanges = Object.keys(pendingPredictionEdits).length > 0 || pendingWorkbook !== null
  const displayedValues = useMemo(() => {
    if (Object.keys(pendingPredictionEdits).length === 0) return values
    const next = Object.fromEntries(Object.entries(values).map(([rowId, rowValues]) => [rowId, [...rowValues]])) as Record<string, number[]>
    for (const [key, amount] of Object.entries(pendingPredictionEdits)) {
      const [rowId, date] = key.split(':')
      const index = columns.findIndex((column) => column.key === date)
      if (index >= 0 && next[rowId]) next[rowId][index] = amount
    }
    return next
  }, [values, pendingPredictionEdits, columns])

  const savePendingPredictionChanges = async () => {
    for (const [key, amount] of Object.entries(pendingPredictionEdits)) {
      const separator = key.lastIndexOf(':')
      const rowId = key.slice(0, separator)
      const date = key.slice(separator + 1)
      const dayIndex = columns.findIndex((column) => column.key === date)
      if (dayIndex >= 0) updateValue(rowId, ROW_LABEL_BY_ID[rowId] ?? rowId, dayIndex, amount)
    }
    if (pendingWorkbook) {
      savePredictionSource(pendingWorkbook.fileName, pendingWorkbook)
      await importWorkbook(pendingWorkbook)
    }
    clearPendingPredictionState()
    toastSuccess('Les modifications de prédiction ont été enregistrées.', { title: 'Prévision' })
  }

  const cancelPendingPredictionChanges = () => {
    clearPendingPredictionState()
  }

  const visibleGroups = CASH_FLOW_GROUPS.filter((group) => activeCategories.has(group.category))

  // Per-day "Réserve obligatoire" — a manual override for that exact date
  // always wins (same "manual always wins" rule as every other cell in the
  // grid); otherwise whichever calendar période (see Réserves obligatoires
  // page) covers that date; otherwise null (no période defined for that
  // date — nothing to show). Resolved to 0 only at the very end for
  // rendering, since formatAmount already renders 0 as "—", which is
  // exactly the right look for "not defined" — but kept as null up to that
  // point so an undefined date's "Écart" isn't computed against a fake 0.
  const allReservePeriods = useReservePeriods()
  const reserveRequirementByDate: (number | null)[] = useMemo(
    () =>
      columns.map((column) => {
        const manual = reserveRequirementOverridesByDate[column.key]
        if (manual !== undefined) return manual
        const periode = findPeriodForDate(allReservePeriods, column.key)
        return periode?.montant ?? null
      }),
    [columns, reserveRequirementOverridesByDate, allReservePeriods],
  )
  const reserveRequirementValues = useMemo(() => reserveRequirementByDate.map((v) => v ?? 0), [reserveRequirementByDate])

  const reserveLastEditByDate = useMemo(() => {
    const out: Record<string, (typeof lastEditByCell)[string]> = {}
    for (const column of columns) {
      const entry = lastEditByCell[`${RESERVE_REQUIREMENT_ROW_ID}:${column.key}`]
      if (entry) out[column.key] = entry
    }
    return out
  }, [columns, lastEditByCell])

  // Closing balance always reflects ALL groups, regardless of the category filter.
  // Shared with RapportGeneralPage — see useClosingBalanceSeries for why this can't
  // just look at the displayed week (the running average resets per réserve période).
  const { openingBalance: openingBalanceByDay, closingBalance, averageBalance, gap } = useClosingBalanceSeries({
    columns,
    valuesForColumns,
    openingBalance,
    allReservePeriods,
    reserveRequirementByDate,
    closingBalanceOverridesByDate,
  })

  const openClosingBalanceEdit = (dayIndex: number) => {
    if (readOnly) return
    const date = columns[dayIndex]?.key
    if (!date) return
    setClosingBalanceEdit({ dayIndex, value: String(closingBalanceOverridesByDate[date] ?? closingBalance[dayIndex] ?? 0) })
  }

  const requestClosingBalanceChange = () => {
    if (!closingBalanceEdit) return
    const value = Number(closingBalanceEdit.value)
    if (!Number.isFinite(value)) return
    setClosingBalanceConfirmation({ dayIndex: closingBalanceEdit.dayIndex, value })
    setClosingBalanceEdit(null)
  }

  const confirmClosingBalanceChange = () => {
    if (!closingBalanceConfirmation) return
    updateValue(
      CLOSING_BALANCE_OVERRIDE_ROW_ID,
      'Solde de clôture BEAC (exception)',
      closingBalanceConfirmation.dayIndex,
      closingBalanceConfirmation.value,
    )
    setClosingBalanceConfirmation(null)
  }

  const requestClearOverride = (rowId: string, dayIndex: number) => {
    const date = columns[dayIndex]?.key
    if (!date) return
    setClearConfirmation({ rowId, rowLabel: ROW_LABEL_BY_ID[rowId] ?? rowId, date })
  }

  const confirmClearOverride = async () => {
    if (!clearConfirmation) return
    setIsClearingOverride(true)
    try {
      const result = await clearOverride(clearConfirmation.rowId, clearConfirmation.date)
      if (result.success) {
        toastSuccess('La saisie manuelle a été supprimée — la case réaffiche la prévision.', { title: 'Prévision' })
      } else {
        toastError("La suppression a échoué — réessaie dans un instant.", { title: 'Prévision' })
      }
    } finally {
      setIsClearingOverride(false)
      setClearConfirmation(null)
    }
  }

  // Flags "Solde de clôture BEAC" in yellow on a période's last constitution day.
  const periodEndFlags = useMemo(
    () => columns.map((column) => allReservePeriods.some((p) => p.fin === column.key)),
    [columns, allReservePeriods],
  )

  const handleExport = () => {
    const periodLabel = `Semaine ${displayWeek} — ${columns[0]?.date ?? ''} au ${columns[columns.length - 1]?.date ?? ''}`
    const monthSlug = String(month + 1).padStart(2, '0')
    exportMatrixToXlsx(
      {
        groups: visibleGroups,
        columns,
        values,
        sectionSummaries,
        groupTotals,
        openingBalance: openingBalanceByDay,
        closingBalance,
        reserveRequirement: reserveRequirementValues,
        averageBalance,
        gap,
        periodLabel,
      },
      `Plan_Tresorerie_${year}-${monthSlug}_S${displayWeek}.xlsx`,
    )
  }

  const toggleCategory = (category: FlowCategory) => {
    setActiveCategories((current) => {
      const next = new Set(current)
      if (next.has(category)) {
        next.delete(category)
      } else {
        next.add(category)
      }
      return next
    })
  }

  const resetFilters = () => {
    setActiveCategories(new Set(['exploitation', 'investissement', 'financement']))
    const location = locateDateInMonthGrid(todayIso())
    setYear(location.year)
    setMonth(location.monthIndex)
    setWeek(location.week)
  }

  // Changing month or year always lands on that month's first week — a week
  // number carried over from before (e.g. week 5) has no relation to the
  // newly selected month and would otherwise either clamp to that month's
  // last week (displayWeek's Math.min) or, worse, land on some other
  // unrelated week that happens to share the number.
  const handleYearChange = (newYear: number) => {
    setYear(newYear)
    setWeek(1)
  }
  const handleMonthChange = (newMonth: number) => {
    setMonth(newMonth)
    setWeek(1)
  }

  const handleFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    setParseError(null)
    setIsImporting(true)
    try {
      const workbook = await parseTresorerieWorkbook(file)
      persistPendingWorkbook({ ...workbook, fileName: file.name })
      toastSuccess('Fichier chargé en attente d’enregistrement.', { title: 'Prévision' })
      // The grid defaults to today's month, which has no relation to
      // whatever historical range the file actually covers — without this,
      // an otherwise-successful import looks empty because the user is
      // still looking at today. Jump to the file's first date instead.
      if (workbook.dates.length > 0) {
        const first = [...workbook.dates].sort()[0]
        const located = locateDateInMonthGrid(first)
        setYear(located.year)
        setMonth(located.monthIndex)
        setWeek(located.week)
        setActiveTab('detail')
      }
    } catch (err) {
      console.error('Failed to import trésorerie file', err)
      setParseError(err instanceof Error ? err.message : 'Impossible de lire ce fichier.')
    } finally {
      setIsImporting(false)
    }
  }

  // "Actualiser les flux": re-applies the currently imported file's values —
  // useful after local edits have drifted from the imported baseline, or
  // after re-importing the same file elsewhere. With no file imported yet,
  // it just opens the picker instead.
  const handleRefresh = async () => {
    if (!source) {
      fileInputRef.current?.click()
      return
    }
    setIsImporting(true)
    try {
      persistPendingWorkbook({ ...source.workbook, fileName: source.fileName })
      toastSuccess('Actualisation chargée en attente d’enregistrement.', { title: 'Prévision' })
      if (source.workbook.dates.length > 0) {
        const first = [...source.workbook.dates].sort()[0]
        const located = locateDateInMonthGrid(first)
        setYear(located.year)
        setMonth(located.monthIndex)
        setWeek(located.week)
      }
    } finally {
      setIsImporting(false)
    }
  }

  return (
    <div className="flex flex-1 flex-col overflow-hidden bg-white/60">
      <PageHeader title="Plan de Trésorerie Détaillé" badge={readOnly ? 'Lecture seule' : 'Résumé'} onExport={handleExport} />
      <PageTabs tabs={TABS} activeTab={activeTab} onTabChange={setActiveTab} />

      {activeTab === 'annuel' ? (
            <AnnualExploitationForecastPanel
          rowSeriesByRowId={rowSeriesByRowId}
          onImport={(entries) => importValues(entries)}
          isAdmin={isSuperTresorier}
          currentUserDisplayName={session.displayName}
          readOnly={readOnly}
        />
      ) : (
        <>
          {!readOnly && (
            <div className="flex items-center justify-end gap-2 border-b border-amber-200 bg-amber-50 px-4 py-1.5">
              <span className="mr-auto text-[10.5px] font-semibold text-amber-800">
                {hasPendingPredictionChanges ? 'Modifications en attente — elles ne seront prises en compte qu’après enregistrement.' : 'Aucune modification en attente.'}
              </span>
              <button type="button" onClick={cancelPendingPredictionChanges} disabled={!hasPendingPredictionChanges} className="rounded border border-neutral-300 bg-white px-3 py-1 text-[10.5px] font-semibold text-neutral-700 hover:bg-neutral-100 disabled:cursor-not-allowed disabled:opacity-40">
                Annuler
              </button>
              <button type="button" onClick={() => void savePendingPredictionChanges()} disabled={!hasPendingPredictionChanges || !isSuperTresorier} className="rounded bg-brand-red px-3 py-1 text-[10.5px] font-semibold text-white hover:bg-brand-red-dark disabled:cursor-not-allowed disabled:opacity-40">
                Enregistrer les modifications
              </button>
            </div>
          )}
          <input ref={fileInputRef} type="file" accept=".xlsx,.xls" onChange={handleFileSelected} className="hidden" />
          {!readOnly && (
            <div className="flex flex-wrap items-center gap-3 border-b border-neutral-200 bg-neutral-50 px-4 py-1.5">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={isImporting}
                className="flex items-center gap-1.5 rounded border border-neutral-300 bg-white px-2.5 py-1 text-[10.5px] font-semibold text-neutral-700 hover:bg-neutral-100 disabled:opacity-50"
              >
                <UploadIcon className="h-3 w-3" />
                Importer un fichir (PLAN DE TRESORERIE)
              </button>

              {source ? (
                <>
                  <span className="text-[10px] text-neutral-600">
                    {source.fileName} · historique du {source.workbook.dates[0]?.split('-').reverse().join('/') ?? ''} au{' '}
                    {source.workbook.dates[source.workbook.dates.length - 1]?.split('-').reverse().join('/') ?? ''}
                  </span>
                  <button
                    type="button"
                    onClick={() => clearPredictionSource()}
                    title="Retire le fichier importé — n'efface pas les valeurs déjà chargées dans le plan."
                    className="flex items-center gap-1 text-[10px] font-medium text-neutral-500 underline hover:text-brand-red"
                  >
                    <RotateCcwIcon className="h-3 w-3" />
                    Retirer
                  </button>
                </>
              ) : (
                <span className="text-[10px] text-neutral-400">Aucun fichier importé.</span>
              )}

              {isImporting && (
                <span className="text-[10px] font-semibold text-purple-700">
                  {importProgress ? `Import en cours : ${importProgress.done} / ${importProgress.total}…` : 'Import en cours…'}
                </span>
              )}
              {parseError && <span className="text-[10px] font-semibold text-red-600">{parseError}</span>}
            </div>
          )}

          <FiltersToolbar week={displayWeek} weekCount={weekCount} onWeekChange={setWeek} onRefresh={handleRefresh} />

          <div className="flex flex-1 overflow-hidden">
            <FiltersPanel
              year={year}
              month={month}
              activeCategories={activeCategories}
              onYearChange={handleYearChange}
              onMonthChange={handleMonthChange}
              onToggleCategory={toggleCategory}
              onReset={resetFilters}
            />

            {/* Single shared scroll container so the header row and label columns
                can stay sticky across both the flow table and the closing-balance block. */}
            <div className="flex-1 overflow-auto px-2 pb-2">
              {/* One shared min-w-max wrapper: the flow table and the closing-balance
                  block get the same width, so their day columns line up exactly. */}
              <div className="min-w-max">
                <CashFlowTable
                  groups={visibleGroups}
                  columns={columns}
                  openingBalance={openingBalanceByDay}
                  values={displayedValues}
                  sectionSummaries={sectionSummaries}
                  groupTotals={groupTotals}
                  onValueChange={(rowId, dayIndex, value) => {
                    const isPrediction = predictedFlagOverridesByRow[rowId]?.[dayIndex] ?? false
                    if (isSuperTresorier && isPrediction) {
                      // 0 ne doit jamais écraser une prévision live : taper 0 sur une
                      // cellule violette a produit exactement ça en testant cette
                      // fonctionnalité (voir pollution du 28 sept - 2 oct, nettoyée via
                      // "Effacer" sur chaque cellule concernée) — un 0 "correctif" y est
                      // quasi toujours accidentel, jamais une vraie valeur observée.
                      if (value === 0) {
                        toastError('Une prévision ne peut pas être remplacée par 0 — saisis la vraie valeur observée, ou laisse la prévision telle quelle.', {
                          title: 'Prévision',
                        })
                        return
                      }
                      const date = columns[dayIndex]?.key
                      if (date) setPendingPredictionEdit(rowId, date, value)
                      return
                    }
                    updateValue(rowId, ROW_LABEL_BY_ID[rowId] ?? rowId, dayIndex, value)
                  }}
                  lastEditByCell={lastEditByCell}
                  readOnly={readOnly}
                  allowPredictedEdit={isSuperTresorier}
                  predictedFlagOverridesByRow={predictedFlagOverridesByRow}
                  manualOverrideByRow={isSuperTresorier ? manualOverrideByRow : undefined}
                  onClearOverride={isSuperTresorier ? requestClearOverride : undefined}
                />
                <div className="mt-2">
                  <ClosingBalanceSection
                    columns={columns}
                    closingBalance={closingBalance}
                    reserveRequirementValues={reserveRequirementValues}
                    averageBalance={averageBalance}
                    gap={gap}
                    onReserveRequirementChange={(dayIndex, value) =>
                      updateValue(RESERVE_REQUIREMENT_ROW_ID, 'Réserve obligatoire', dayIndex, value)
                    }
                    lastReserveRequirementEditByDate={reserveLastEditByDate}
                    readOnly={readOnly}
                    periodEndFlags={periodEndFlags}
                    onClosingBalanceClick={openClosingBalanceEdit}
                  />
                </div>
              </div>
            </div>
          </div>
        </>
      )}

      <StatusBar
        lastEdit={lastEditOverall}
        status={
          isLoadingHistory
            ? 'Chargement de l\u2019historique…'
            : readOnly
              ? 'Lecture seule · Consultation uniquement'
              : 'Données non validées · En cours de saisie'
        }
        onShowHistory={() => setHistoryOpen(true)}
      />

      <HistoryPanel open={historyOpen} history={history} onClose={() => setHistoryOpen(false)} />

      <Modal
        open={closingBalanceEdit !== null}
        onClose={() => setClosingBalanceEdit(null)}
        title="Modifier le solde de clôture"
      >
        {closingBalanceEdit && (
          <form
            onSubmit={(event) => {
              event.preventDefault()
              requestClosingBalanceChange()
            }}
            className="space-y-3"
          >
            <p className="text-[11px] leading-relaxed text-neutral-600">
              Cette exception ne modifie aucun flux de la journée. Elle recalculera le solde d'ouverture des jours suivants.
            </p>
            <label className="flex flex-col gap-1 text-[11px] font-semibold text-neutral-700">
              Nouvelle valeur
              <input
                autoFocus
                type="number"
                value={closingBalanceEdit.value}
                onChange={(event) => setClosingBalanceEdit({ ...closingBalanceEdit, value: event.target.value })}
                className="rounded border border-neutral-300 px-2 py-1.5 text-right text-[12px] outline-none focus:border-brand-red"
              />
            </label>
            <div className="flex justify-end gap-1.5">
              <button type="button" onClick={() => setClosingBalanceEdit(null)} className="rounded border border-neutral-300 px-3 py-1.5 text-[11px] text-neutral-600">
                Annuler
              </button>
              <button type="submit" className="rounded bg-brand-red px-3 py-1.5 text-[11px] font-semibold text-white">
                Continuer
              </button>
            </div>
          </form>
        )}
      </Modal>

      <ConfirmModal
        open={closingBalanceConfirmation !== null}
        title="Confirmer la modification"
        description={
          closingBalanceConfirmation
            ? `Le solde de clôture sera remplacé par ${closingBalanceConfirmation.value.toLocaleString('fr-FR')} XAF. Les flux de cette journée resteront inchangés.`
            : ''
        }
        onCancel={() => setClosingBalanceConfirmation(null)}
        onConfirm={confirmClosingBalanceChange}
      />

      <ConfirmModal
        open={clearConfirmation !== null}
        title="Effacer la saisie manuelle"
        tone="danger"
        description={
          clearConfirmation
            ? `La saisie manuelle de "${clearConfirmation.rowLabel}" au ${clearConfirmation.date.split('-').reverse().join('/')} sera supprimée définitivement. La case réaffichera la prévision en direct.`
            : ''
        }
        confirmLabel={isClearingOverride ? 'Suppression…' : 'Effacer'}
        onCancel={() => setClearConfirmation(null)}
        onConfirm={() => void confirmClearOverride()}
      />
    </div>
  )
}
