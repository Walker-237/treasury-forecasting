import { useMemo, useRef, useState } from 'react'
import { PageHeader } from '../components/treasury/PageHeader'
import { PrintArea } from '../components/treasury/PrintArea'
import { SuiviDecisionFilters } from '../components/treasury/SuiviDecisionFilters'
import { SuiviDecisionDocument, type SuiviDecisionData } from '../components/treasury/SuiviDecisionDocument'
import { useTitres } from '../lib/titres'
import { useTitresClients } from '../lib/titresClients'
import { useObligations } from '../lib/obligations'
import { buildPlacementsMatrix } from '../lib/placementsMatrix'
import { useOperations, isOperationComplete, type SensInterbancaire, type StatutOps } from '../lib/interbancaire'
import { useControlDocuments, documentsForOperation } from '../lib/controlDocuments'
import { useAimTypes, combinedAimSchedule, combinedAimLoan } from '../lib/beacAim'
import { useOtherInstitutionTypes, combinedOtherInstitutionSchedule, combinedOtherInstitutionLoan } from '../lib/otherInstitutionLoan'
import { useValidationQueue } from '../components/treasury/useValidationQueue'
import { exportDocumentElementToPdf, exportSuiviDecisionToXlsx } from '../lib/suiviDecisionExport'
import { todayIso } from '../lib/dateColumns'
import type { Session } from '../lib/auth'

function frDate(iso: string): string {
  return iso.split('-').reverse().join('/')
}

/** Compare only the calendar-day part — dateSaisie/modifiedAt carry a full timestamp, the period bounds don't. */
function dayInRange(iso: string, startDate: string, endDate: string): boolean {
  const day = iso.slice(0, 10)
  return day >= startDate && day <= endDate
}

function toggleInSet<T>(set: Set<T>, value: T): Set<T> {
  const next = new Set(set)
  if (next.has(value)) next.delete(value)
  else next.add(value)
  return next
}

interface SuiviDecisionPageProps {
  session: Session
}

/** Réplique de RapportGeneralPage le temps de faire évoluer ce contenu vers ce que "Synthèse" (anciennement "Suivi de décision") doit réellement afficher. */
export function SuiviDecisionPage({ session }: SuiviDecisionPageProps) {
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

  const reportDateIso = endDate

  const titres = useTitres()
  const titresClients = useTitresClients()
  const obligations = useObligations()
  const operations = useOperations()
  const controlDocs = useControlDocuments()
  const aimTypes = useAimTypes()
  const otherTypes = useOtherInstitutionTypes()
  const { pending } = useValidationQueue()

  const data: SuiviDecisionData = useMemo(() => {
    // Opérations interbancaires : période (trade date) + sens + statut — les
    // trois filtres du panneau latéral s'appliquent ici, et le contrôle
    // MT320 (dérivé des dossiers complets) hérite du même sous-ensemble.
    const filteredOps = operations.filter(
      (op) => dayInRange(op.tradeDate, startDate, endDate) && sensFilter.has(op.sens) && statutFilter.has(op.statutOps),
    )
    const completeOps = filteredOps.filter(isOperationComplete)

    // Échéanciers d'emprunt : seules les LIGNES listées en annexe sont
    // filtrées par période — l'échéancier complet reste nécessaire pour
    // situer chaque ligne (numéro d'échéance, restant dû).
    const aimSchedule = combinedAimSchedule(aimTypes)
    const otherSchedule = combinedOtherInstitutionSchedule(otherTypes)
    const aimScheduleInPeriod = aimSchedule.filter((row) => dayInRange(row.date, startDate, endDate))
    const otherScheduleInPeriod = otherSchedule.filter((row) => dayInRange(row.date, startDate, endDate))

    return {
      reportDateLabel: frDate(reportDateIso),
      periodLabel: startDate === endDate ? frDate(startDate) : `du ${frDate(startDate)} au ${frDate(endDate)}`,
      generatedBy: session.displayName,
      placements: buildPlacementsMatrix(titres, obligations),
      titresPropre: { montantTotal: titres.reduce((sum, t) => sum + t.montant, 0), count: titres.length },
      titresClients: { montantTotal: titresClients.reduce((sum, t) => sum + t.montant, 0), count: titresClients.length },
      interbancaire: { completeCount: completeOps.length, rows: filteredOps },
      aim: {
        loan: combinedAimLoan(aimTypes),
        schedule: aimScheduleInPeriod,
        types: aimTypes.flatMap((t) => (t.loan ? [{ id: t.id, nom: t.nom, montant: t.loan.montant }] : [])),
      },
      otherInstitution: {
        loan: combinedOtherInstitutionLoan(otherTypes),
        schedule: otherScheduleInPeriod,
        types: otherTypes.flatMap((t) => (t.loan ? [{ id: t.id, nom: t.nom, montant: t.loan.montant }] : [])),
      },
      // "En attente" reste un compteur temps réel (indépendant de la période).
      validations: { pendingCount: pending.length },
      controle: { validatedCount: completeOps.filter((op) => documentsForOperation(controlDocs, op.id).length > 0).length },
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
    obligations,
    operations,
    controlDocs,
    aimTypes,
    otherTypes,
    pending,
  ])

  const exportFilenameBase = `Synthese_${startDate}_${endDate}`
  const previewWrapperRef = useRef<HTMLDivElement>(null)

  // Snapshots the actual on-screen document (not a second, independently
  // built PDF layout) — see suiviDecisionExport.ts's exportDocumentElementToPdf.
  const handleExportPdf = () => {
    const documentNode = previewWrapperRef.current?.querySelector<HTMLElement>('.suivi-decision-document')
    if (!documentNode) return
    void exportDocumentElementToPdf(documentNode, `${exportFilenameBase}.pdf`)
  }

  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      <PageHeader
        title="Synthèse"
        badge="Trésorerie"
        onPrint={() => window.print()}
        onExportPdf={handleExportPdf}
        onExport={() => exportSuiviDecisionToXlsx(data, `${exportFilenameBase}.xlsx`)}
      />

      <div className="flex flex-1 overflow-hidden">
        <SuiviDecisionFilters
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
          <div ref={previewWrapperRef} className="mx-auto max-w-[880px] rounded border border-neutral-200 shadow-sm">
            <SuiviDecisionDocument data={data} />
          </div>
        </div>
      </div>

      <PrintArea>
        <SuiviDecisionDocument data={data} />
      </PrintArea>
    </div>
  )
}
