import type { ReactNode } from 'react'
import logo from '../../assets/brand/logo.svg'
import type { OperationInterbancaire } from '../../lib/interbancaire'
import type { AimLoan, AimScheduleRow } from '../../lib/beacAim'
import type { OtherInstitutionLoan, OtherInstitutionScheduleRow } from '../../lib/otherInstitutionLoan'
import type { PlacementsMatrix, PlacementRow } from '../../lib/placementsMatrix'
import { ContrepartieHistogram } from './ContrepartieHistogram'
import { LoanScheduleHistogram } from './LoanScheduleHistogram'

function formatAmount(value: number): string {
  return new Intl.NumberFormat('fr-FR').format(Math.round(value))
}

function formatPlacementAmount(value: number): string {
  return value === 0 ? '—' : formatAmount(value)
}

function formatPoids(value: number | null): string {
  return value === null ? '—' : `${value.toFixed(1)}%`
}

/** One row of the "Placements et investissements" synthèse table — plain <td>s, no ReportTable, since this grid needs full borders and per-row style variants (subtotal/autres/total) that ReportTable doesn't support. */
function PlacementsRowCells({ row }: { row: PlacementRow }) {
  return (
    <>
      <td className="border border-neutral-300 px-2 py-1 text-right">{row.label}</td>
      <td className="border border-neutral-300 px-2 py-1 text-right tabular-nums">{formatPlacementAmount(row.bta)}</td>
      <td className="border border-neutral-300 px-2 py-1 text-right tabular-nums">{formatPlacementAmount(row.ota)}</td>
      <td className="border border-neutral-300 px-2 py-1 text-right tabular-nums">{formatPlacementAmount(row.obligations)}</td>
      <td className="border border-neutral-300 px-2 py-1 text-right tabular-nums">{formatPlacementAmount(row.actions)}</td>
      <td className="border border-neutral-300 px-2 py-1 text-right tabular-nums">{formatPlacementAmount(row.total)}</td>
      <td className="border border-neutral-300 px-2 py-1 text-right tabular-nums">{formatPoids(row.poidsPct)}</td>
    </>
  )
}

/** "PLACEMENTS ET INVESTISSEMENTS" — the Synthèse page's own synthèse table, replicating the source Excel template's grid exactly (see lib/placementsMatrix.ts for how each cell is computed). */
function PlacementsTable({ matrix }: { matrix: PlacementsMatrix }) {
  return (
    <table className="w-full border-collapse text-[9px]">
      <thead>
        <tr className="bg-neutral-100">
          {['Encours', 'BTA', 'OTA', 'Obligations', 'Actions', 'Total', 'Poids (%)'].map((label) => (
            <th key={label} className="border border-neutral-300 px-2 py-1 text-right font-semibold uppercase tracking-wide text-neutral-700">
              {label}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {matrix.countryRows.map((row) => (
          <tr key={row.label} className="report-row">
            <PlacementsRowCells row={row} />
          </tr>
        ))}
        <tr className="report-row font-bold italic">
          <PlacementsRowCells row={matrix.sousTotal} />
        </tr>
        <tr className="report-row">
          <PlacementsRowCells row={matrix.autresInstitutions} />
        </tr>
        <tr className="report-row bg-brand-red font-bold text-white">
          <PlacementsRowCells row={matrix.total} />
        </tr>
      </tbody>
    </table>
  )
}

function SummaryCard({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="report-card flex flex-col gap-0.5 rounded border border-neutral-300 p-2">
      <span className="text-[8.5px] font-semibold uppercase tracking-wide text-neutral-500">{label}</span>
      <span className="text-[13px] font-bold leading-tight text-neutral-900">{value}</span>
      {hint && <span className="text-[8.5px] text-neutral-500">{hint}</span>}
    </div>
  )
}

function Section({ title, subtitle, children }: { title: string; subtitle?: string; children: ReactNode }) {
  return (
    <section className="report-section mt-4">
      <h2 className="flex items-baseline justify-between gap-2 border-b-2 border-brand-red pb-1">
        <span className="text-[12px] font-bold uppercase tracking-wide text-neutral-900">{title}</span>
        {subtitle && <span className="text-[9px] font-normal normal-case text-neutral-500">{subtitle}</span>}
      </h2>
      <div className="mt-2">{children}</div>
    </section>
  )
}

export interface SuiviDecisionData {
  reportDateLabel: string
  /** Jour unique ("3 septembre 2026") ou plage ("du ... au ..."), selon les bornes choisies dans le filtre latéral. */
  periodLabel: string
  generatedBy: string
  placements: PlacementsMatrix
  titresPropre: { montantTotal: number; count: number }
  titresClients: { montantTotal: number; count: number }
  interbancaire: { completeCount: number; rows: OperationInterbancaire[] }
  /** `types` : chaque emprunt AIM défini, pour la vue « Par institution » (le `loan` n'en est que la somme). */
  aim: { loan: AimLoan | null; schedule: AimScheduleRow[]; types: { id: string; nom: string; montant: number }[] }
  /** `types` : chaque emprunt défini, pour la vue « Par institution » (le `loan` n'en est que la somme). */
  otherInstitution: {
    loan: OtherInstitutionLoan | null
    schedule: OtherInstitutionScheduleRow[]
    types: { id: string; nom: string; montant: number }[]
  }
  /** "Validées" = dossiers complets envoyés en contrôle (controlEmails renseignés) — voir SuiviDecisionPage. */
  controle: { validatedCount: number }
  validations: { pendingCount: number }
}

/**
 * Le document imprimable lui-même — purement présentationnel, toutes les
 * données et tous les calculs sont préparés par SuiviDecisionPage. Rendu
 * deux fois par la page (aperçu à l'écran + <PrintArea> pour l'impression)
 * à partir du même objet `data`, pour ne calculer les totaux qu'une fois.
 */
export function SuiviDecisionDocument({ data }: { data: SuiviDecisionData }) {
  return (
    <div className="suivi-decision-document bg-white p-6 text-neutral-900">
      <header className="flex items-center justify-between border-b-2 border-brand-black pb-3">
        <div className="flex items-center gap-3">
          <img src={logo} alt="Demo Bank" className="h-9 w-auto object-contain" />
          <div>
            <h1 className="text-[16px] font-bold uppercase tracking-wide text-neutral-900">Synthèse</h1>
            <p className="text-[10px] text-neutral-500">État au {data.reportDateLabel} · Période {data.periodLabel}</p>
          </div>
        </div>
        <div className="text-right text-[9.5px] text-neutral-500">
          <p>Généré par {data.generatedBy}</p>
          <p>Le {data.reportDateLabel}</p>
        </div>
      </header>

      {/* ---------- Synthèse ---------- */}
      <Section title="Placements et investissements" subtitle={`État au ${data.reportDateLabel}`}>
        <PlacementsTable matrix={data.placements} />
      </Section>

      {/* ---------- Annexes ---------- */}
      <h2 className="report-annex-title mt-6 bg-neutral-900 px-2 py-1 text-[13px] font-bold uppercase tracking-wide text-white">
        Annexes
      </h2>

      <Section title="Annexe A — Portefeuille titres (compte propre)" subtitle={`État au ${data.reportDateLabel}`}>
        <SummaryCard
          label="Montant total"
          value={`${formatAmount(data.titresPropre.montantTotal)} XAF`}
          hint={`${data.titresPropre.count} titre(s)`}
        />
      </Section>

      <Section title="Annexe B — Portefeuille titres (compte client)" subtitle={`État au ${data.reportDateLabel}`}>
        <SummaryCard
          label="Montant total"
          value={`${formatAmount(data.titresClients.montantTotal)} XAF`}
          hint={`${data.titresClients.count} titre(s)`}
        />
      </Section>

      <Section
        title="Annexe C — Emprunts interbancaires (EIB / PIB)"
        subtitle={`Trade date ${data.periodLabel} · sens et statut filtrés`}
      >
        <ContrepartieHistogram rows={data.interbancaire.rows} />
      </Section>

      <Section title="Annexe D — Emprunt BEAC AIM" subtitle={`Échéances ${data.periodLabel}`}>
        {data.aim.loan ? (
          <LoanScheduleHistogram
            institutionLabel="BEAC AIM"
            loanMontant={data.aim.loan.montant}
            schedule={data.aim.schedule}
            institutions={data.aim.types.map((t) => ({ label: t.nom, montant: t.montant }))}
          />
        ) : (
          <p className="py-1.5 text-[10px] italic text-neutral-500">Aucun emprunt BEAC AIM défini.</p>
        )}
      </Section>

      <Section title="Annexe E — Emprunts autres institutions" subtitle={`Échéances ${data.periodLabel}`}>
        {data.otherInstitution.loan ? (
          <LoanScheduleHistogram
            institutionLabel="Autres institutions"
            loanMontant={data.otherInstitution.loan.montant}
            schedule={data.otherInstitution.schedule}
            institutions={data.otherInstitution.types.map((t) => ({ label: t.nom, montant: t.montant }))}
          />
        ) : (
          <p className="py-1.5 text-[10px] italic text-neutral-500">Aucun emprunt auprès d'une autre institution défini.</p>
        )}
      </Section>

      <Section title="Annexe F — Validations trésorerie en attente" subtitle={`À ce jour`}>
        <SummaryCard label="Demandes en attente de validation" value={String(data.validations.pendingCount)} />
      </Section>

      <Section
        title="Annexe G — Contrôle MT320 (dossiers complets)"
        subtitle={`Trade date ${data.periodLabel} · sens et statut filtrés`}
      >
        <SummaryCard
          label="Dossiers MT320 validés"
          value={String(data.controle.validatedCount)}
          hint={`sur ${data.interbancaire.completeCount} dossier(s) complet(s)`}
        />
      </Section>

      <footer className="report-footer mt-6 border-t border-neutral-300 pt-2 text-[8.5px] text-neutral-400">
        Document interne de la Direction de la trésorerie — Demo Bank. Les données présentées relèvent du
        secret professionnel et ne peuvent être diffusées hors de la banque.
      </footer>
    </div>
  )
}
