import { useMemo, useState } from 'react'
import { PageHeader } from '../components/treasury/PageHeader'
import { PrintArea } from '../components/treasury/PrintArea'
import { RapportGeneralFilters } from '../components/treasury/RapportGeneralFilters'
import { RapportGeneralDocument, type RapportGeneralData, type TitreAnnexRow } from '../components/treasury/RapportGeneralDocument'
import { useTitres } from '../lib/titres'
import { useTitresClients } from '../lib/titresClients'
import { computeTitreDerived, computeTotauxPortefeuille } from '../lib/titresCalc'
import type { Titre } from '../lib/titres'
import { useOperations, isOperationComplete, type SensInterbancaire, type StatutOps } from '../lib/interbancaire'
import { useControlDocuments, documentsForOperation } from '../lib/controlDocuments'
import { useAimTypes, combinedAimSchedule, combinedAimTotals, combinedAimLoan } from '../lib/beacAim'
import {
  useOtherInstitutionTypes,
  combinedOtherInstitutionSchedule,
  combinedOtherInstitutionTotals,
  combinedOtherInstitutionLoan,
} from '../lib/otherInstitutionLoan'
import { useReservePeriods, findPeriodForDate } from '../lib/reservesCalendar'
import { useValidationQueue } from '../components/treasury/useValidationQueue'
import { useEditHistoryLog } from '../components/treasury/useEditHistoryLog'
import { useCashFlowData } from '../components/treasury/useCashFlowData'
import { useClosingBalanceSeries, DEFAULT_OPENING_BALANCE } from '../components/treasury/useClosingBalanceSeries'
import { exportRapportGeneralToPdf, exportRapportGeneralToXlsx } from '../lib/rapportGeneralExport'
import { buildDayRangeColumns, todayIso } from '../lib/dateColumns'
import type { Session } from '../lib/auth'

const ACTIVITY_LOG_LIMIT = 50

function frDate(iso: string): string {
  return iso.split('-').reverse().join('/')
}

/** Compare only the calendar-day part — dateSaisie/modifiedAt carry a full timestamp, the period bounds don't. */
function dayInRange(iso: string, startDate: string, endDate: string): boolean {
  const day = iso.slice(0, 10)
  return day >= startDate && day <= endDate
}

function toTitreRows(titres: Titre[], reportDateIso: string): TitreAnnexRow[] {
  return titres.map((titre) => ({ titre, rendement: computeTitreDerived(titre, reportDateIso).rendement }))
}

function toggleInSet<T>(set: Set<T>, value: T): Set<T> {
  const next = new Set(set)
  if (next.has(value)) next.delete(value)
  else next.add(value)
  return next
}

interface RapportGeneralPageProps {
  session: Session
}

export function RapportGeneralPage({ session }: RapportGeneralPageProps) {
  const today = todayIso()
  const [startDate, setStartDate] = useState(today)
  const [endDate, setEndDate] = useState(today)
  const [sensFilter, setSensFilter] = useState<Set<SensInterbancaire>>(new Set(['pib', 'eib']))
  const [statutFilter, setStatutFilter] = useState<Set<StatutOps>>(new Set(['confirme', 'non-confirme']))

  const resetFilters = () => {
    setStartDate(today)
    setEndDate(today)
    setSensFilter(new Set(['pib', 'eib']))
    setStatutFilter(new Set(['confirme', 'non-confirme']))
  }

  // La synthèse trésorerie (solde, réserve, moyenne, écart) est une figure
  // à un instant T : elle se lit "à la fin de la période" plutôt qu'au jour
  // de consultation, pour rester cohérente si l'utilisateur recule la date.
  const reportDateIso = endDate

  const titres = useTitres()
  const titresClients = useTitresClients()
  const operations = useOperations()
  const controlDocs = useControlDocuments()
  const aimTypes = useAimTypes()
  const otherTypes = useOtherInstitutionTypes()
  const allReservePeriods = useReservePeriods()
  const { pending } = useValidationQueue()
  const { history: editHistory } = useEditHistoryLog()

  // Solde de clôture BEAC / moyenne / écart à la date de fin de période —
  // même calcul que la page Projection (useClosingBalanceSeries), pour ne
  // jamais diverger de ce que le trésorier voit sur l'écran principal.
  const columns = useMemo(() => buildDayRangeColumns(reportDateIso, reportDateIso), [reportDateIso])
  const { valuesForColumns, reserveRequirementOverridesByDate, closingBalanceOverridesByDate } = useCashFlowData(columns.length, columns)
  const reserveRequirementByDate = useMemo(
    () =>
      columns.map((column) => {
        const manual = reserveRequirementOverridesByDate[column.key]
        if (manual !== undefined) return manual
        const periode = findPeriodForDate(allReservePeriods, column.key)
        return periode?.montant ?? null
      }),
    [columns, reserveRequirementOverridesByDate, allReservePeriods],
  )
  const { closingBalance, averageBalance, gap } = useClosingBalanceSeries({
    columns,
    valuesForColumns,
    openingBalance: DEFAULT_OPENING_BALANCE,
    allReservePeriods,
    reserveRequirementByDate,
    closingBalanceOverridesByDate,
  })

  const data: RapportGeneralData = useMemo(() => {
    // Opérations interbancaires : période (trade date) + sens + statut — les
    // trois filtres du panneau latéral s'appliquent ici, et le contrôle
    // MT320 (dérivé des dossiers complets) hérite du même sous-ensemble.
    const filteredOps = operations.filter(
      (op) => dayInRange(op.tradeDate, startDate, endDate) && sensFilter.has(op.sens) && statutFilter.has(op.statutOps),
    )
    const pib = filteredOps.filter((op) => op.sens === 'pib')
    const eib = filteredOps.filter((op) => op.sens === 'eib')
    const completeOps = filteredOps.filter(isOperationComplete)

    // Échéanciers d'emprunt : les totaux (restant dû, etc.) portent sur
    // l'échéancier complet — un "restant dû" tronqué à une période n'aurait
    // pas de sens — seules les LIGNES listées en annexe sont filtrées.
    const aimSchedule = combinedAimSchedule(aimTypes)
    const otherSchedule = combinedOtherInstitutionSchedule(otherTypes)
    const aimScheduleInPeriod = aimSchedule.filter((row) => dayInRange(row.date, startDate, endDate))
    const otherScheduleInPeriod = otherSchedule.filter((row) => dayInRange(row.date, startDate, endDate))

    const reservePeriodsInRange = allReservePeriods.filter((p) => p.debut <= endDate && p.fin >= startDate)
    const validationsInRange = pending.filter((p) => dayInRange(p.dateSaisie, startDate, endDate))
    const activityInRange = editHistory.filter((e) => dayInRange(e.modifiedAt, startDate, endDate))
    const sortedActivity = [...activityInRange].sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt))

    return {
      reportDateLabel: frDate(reportDateIso),
      periodLabel: startDate === endDate ? frDate(startDate) : `du ${frDate(startDate)} au ${frDate(endDate)}`,
      generatedBy: session.displayName,
      tresorerie: {
        soldeClotureBeac: closingBalance[0] ?? 0,
        reserveObligatoire: reserveRequirementByDate[0] ?? null,
        moyenneSoldeBeac: averageBalance[0] ?? 0,
        ecartReserve: gap[0] ?? 0,
      },
      titresPropre: { totaux: computeTotauxPortefeuille(titres, reportDateIso), rows: toTitreRows(titres, reportDateIso) },
      titresClients: {
        totaux: computeTotauxPortefeuille(titresClients, reportDateIso),
        rows: toTitreRows(titresClients, reportDateIso),
      },
      interbancaire: {
        pibTotal: pib.reduce((sum, op) => sum + op.montant, 0),
        eibTotal: eib.reduce((sum, op) => sum + op.montant, 0),
        completeCount: completeOps.length,
        totalCount: filteredOps.length,
        rows: filteredOps,
      },
      aim: { loan: combinedAimLoan(aimTypes), totals: aimSchedule.length > 0 ? combinedAimTotals(aimTypes) : null, schedule: aimScheduleInPeriod },
      otherInstitution: {
        loan: combinedOtherInstitutionLoan(otherTypes),
        totals: otherSchedule.length > 0 ? combinedOtherInstitutionTotals(otherTypes) : null,
        schedule: otherScheduleInPeriod,
      },
      reservePeriods: reservePeriodsInRange,
      // "En attente" reste un compteur temps réel (indépendant de la période) ; seule la liste ci-dessous l'est.
      validations: { pendingCount: pending.length, rows: validationsInRange },
      controle: { rows: completeOps.map((op) => ({ op, sentToControl: documentsForOperation(controlDocs, op.id).length > 0 })) },
      activityLog: { rows: sortedActivity.slice(0, ACTIVITY_LOG_LIMIT), totalCount: activityInRange.length },
    }
  }, [
    session.displayName,
    reportDateIso,
    startDate,
    endDate,
    sensFilter,
    statutFilter,
    titres,
    titresClients,
    operations,
    controlDocs,
    aimTypes,
    otherTypes,
    allReservePeriods,
    pending,
    editHistory,
    closingBalance,
    averageBalance,
    gap,
    reserveRequirementByDate,
  ])

  const exportFilenameBase = `Rapport_General_${startDate}_${endDate}`

  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      <PageHeader
        title="Rapport général"
        badge="Trésorerie"
        onPrint={() => window.print()}
        onExportPdf={() => exportRapportGeneralToPdf(data, `${exportFilenameBase}.pdf`)}
        onExport={() => exportRapportGeneralToXlsx(data, `${exportFilenameBase}.xlsx`)}
      />

      <div className="flex flex-1 overflow-hidden">
        <RapportGeneralFilters
          startDate={startDate}
          endDate={endDate}
          onStartDateChange={setStartDate}
          onEndDateChange={setEndDate}
          sensFilter={sensFilter}
          onToggleSens={(sens) => setSensFilter((prev) => toggleInSet(prev, sens))}
          statutFilter={statutFilter}
          onToggleStatut={(statut) => setStatutFilter((prev) => toggleInSet(prev, statut))}
          onReset={resetFilters}
        />

        <div className="flex-1 overflow-auto bg-neutral-50/55 p-4">
          <div className="mx-auto max-w-[880px] rounded border border-neutral-200 shadow-sm">
            <RapportGeneralDocument data={data} />
          </div>
        </div>
      </div>

      <PrintArea>
        <RapportGeneralDocument data={data} />
      </PrintArea>
    </div>
  )
}
