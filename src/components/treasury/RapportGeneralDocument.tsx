import type { ReactNode } from 'react'
import logo from '../../assets/brand/logo.svg'
import type { Titre } from '../../lib/titres'
import type { TotauxPortefeuilleAffichage } from '../../lib/titresCalc'
import type { OperationInterbancaire } from '../../lib/interbancaire'
import type { AimLoan, AimScheduleRow } from '../../lib/beacAim'
import type { OtherInstitutionLoan, OtherInstitutionScheduleRow } from '../../lib/otherInstitutionLoan'
import type { TotauxAim } from '../../lib/formulas/empruntAim'
import type { ReservePeriod } from '../../lib/reservesCalendar'
import type { PendingSubmission } from './useValidationQueue'
import type { EditRecord } from './types'
import { formatDateFr, formatPercent } from './format'

function formatAmount(value: number): string {
  return new Intl.NumberFormat('fr-FR').format(Math.round(value))
}

function formatSigned(value: number): string {
  return `${value >= 0 ? '' : '−'}${formatAmount(Math.abs(value))}`
}

interface ReportTableColumn<T> {
  key: string
  label: string
  align?: 'right'
  render: (row: T) => ReactNode
}

function ReportTable<T>({ columns, rows, emptyLabel }: { columns: ReportTableColumn<T>[]; rows: T[]; emptyLabel: string }) {
  if (rows.length === 0) {
    return <p className="py-1.5 text-[10px] italic text-neutral-500">{emptyLabel}</p>
  }
  return (
    <table className="w-full border-collapse text-[9px]">
      <thead>
        <tr className="border-b border-neutral-400 bg-neutral-100">
          {columns.map((c) => (
            <th
              key={c.key}
              className={`px-1.5 py-1 font-semibold uppercase tracking-wide text-neutral-700 ${c.align === 'right' ? 'text-right' : 'text-left'}`}
            >
              {c.label}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((row, i) => (
          <tr key={i} className="report-row border-b border-neutral-200">
            {columns.map((c) => (
              <td
                key={c.key}
                className={`px-1.5 py-1 text-neutral-800 ${c.align === 'right' ? 'text-right tabular-nums' : 'text-left'}`}
              >
                {c.render(row)}
              </td>
            ))}
          </tr>
        ))}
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

export interface TitreAnnexRow {
  titre: Titre
  rendement: number
}

export interface RapportGeneralData {
  reportDateLabel: string
  /** Jour unique ("3 septembre 2026") ou plage ("du ... au ..."), selon les bornes choisies dans le filtre latéral. */
  periodLabel: string
  generatedBy: string
  tresorerie: {
    soldeClotureBeac: number
    reserveObligatoire: number | null
    moyenneSoldeBeac: number
    ecartReserve: number
  }
  titresPropre: { totaux: TotauxPortefeuilleAffichage; rows: TitreAnnexRow[] }
  titresClients: { totaux: TotauxPortefeuilleAffichage; rows: TitreAnnexRow[] }
  interbancaire: {
    pibTotal: number
    eibTotal: number
    completeCount: number
    totalCount: number
    rows: OperationInterbancaire[]
  }
  aim: { loan: AimLoan | null; totals: TotauxAim | null; schedule: AimScheduleRow[] }
  otherInstitution: { loan: OtherInstitutionLoan | null; totals: TotauxAim | null; schedule: OtherInstitutionScheduleRow[] }
  reservePeriods: ReservePeriod[]
  validations: { pendingCount: number; rows: PendingSubmission[] }
  controle: { rows: { op: OperationInterbancaire; sentToControl: boolean }[] }
  activityLog: { rows: EditRecord[]; totalCount: number }
}

/**
 * Le document imprimable lui-même — purement présentationnel, toutes les
 * données et tous les calculs sont préparés par RapportGeneralPage. Rendu
 * deux fois par la page (aperçu à l'écran + <PrintArea> pour l'impression)
 * à partir du même objet `data`, pour ne calculer les totaux qu'une fois.
 */
export function RapportGeneralDocument({ data }: { data: RapportGeneralData }) {
  const { tresorerie } = data

  return (
    <div className="rapport-general-document bg-white p-6 text-neutral-900">
      <header className="flex items-center justify-between border-b-2 border-brand-black pb-3">
        <div className="flex items-center gap-3">
          <img src={logo} alt="Demo Bank" className="h-9 w-auto object-contain" />
          <div>
            <h1 className="text-[16px] font-bold uppercase tracking-wide text-neutral-900">Rapport général de trésorerie</h1>
            <p className="text-[10px] text-neutral-500">État au {data.reportDateLabel} · Période {data.periodLabel}</p>
          </div>
        </div>
        <div className="text-right text-[9.5px] text-neutral-500">
          <p>Généré par {data.generatedBy}</p>
          <p>Le {data.reportDateLabel}</p>
        </div>
      </header>

      {/* ---------- Synthèse ---------- */}
      <Section title="Synthèse">
        <div className="grid grid-cols-4 gap-2">
          <SummaryCard label="Solde de clôture BEAC" value={`${formatAmount(tresorerie.soldeClotureBeac)} XAF`} />
          <SummaryCard
            label="Réserve obligatoire"
            value={tresorerie.reserveObligatoire !== null ? `${formatAmount(tresorerie.reserveObligatoire)} XAF` : '—'}
          />
          <SummaryCard label="Moyenne de solde BEAC" value={`${formatAmount(tresorerie.moyenneSoldeBeac)} XAF`} />
          <SummaryCard
            label="Écart sur réserve obligatoire"
            value={`${formatSigned(tresorerie.ecartReserve)} XAF`}
            hint={tresorerie.ecartReserve < 0 ? 'Déficit' : 'Excédent'}
          />
          <SummaryCard
            label="Portefeuille titres (propre)"
            value={`${formatAmount(data.titresPropre.totaux.montantTotal)} XAF`}
            hint={`${data.titresPropre.rows.length} titre(s)`}
          />
          <SummaryCard
            label="Portefeuille titres (client)"
            value={`${formatAmount(data.titresClients.totaux.montantTotal)} XAF`}
            hint={`${data.titresClients.rows.length} titre(s)`}
          />
          <SummaryCard
            label="Prêts PIB"
            value={`${formatAmount(data.interbancaire.pibTotal)} XAF`}
          />
          <SummaryCard
            label="Emprunts EIB"
            value={`${formatAmount(data.interbancaire.eibTotal)} XAF`}
          />
          <SummaryCard
            label="Emprunt BEAC AIM — restant dû"
            value={data.aim.loan ? `${formatAmount(data.aim.totals?.soldeFinal ?? 0)} XAF` : 'Aucun'}
          />
          <SummaryCard
            label="Emprunts autres institutions — restant dû"
            value={data.otherInstitution.loan ? `${formatAmount(data.otherInstitution.totals?.soldeFinal ?? 0)} XAF` : 'Aucun'}
          />
          <SummaryCard
            label="Dossiers MT320 complets"
            value={`${data.interbancaire.completeCount} / ${data.interbancaire.totalCount}`}
          />
          <SummaryCard label="Validations en attente" value={String(data.validations.pendingCount)} />
        </div>
      </Section>

      {/* ---------- Annexes ---------- */}
      <h2 className="report-annex-title mt-6 bg-neutral-900 px-2 py-1 text-[13px] font-bold uppercase tracking-wide text-white">
        Annexes
      </h2>

      <Section title="Annexe A — Portefeuille titres (compte propre)" subtitle={`État au ${data.reportDateLabel}`}>
        <ReportTable
          emptyLabel="Aucun titre en portefeuille."
          rows={data.titresPropre.rows}
          columns={[
            { key: 'nature', label: 'Nature', render: (r) => r.titre.natureDuTitre || '—' },
            { key: 'emetteur', label: 'Émetteur', render: (r) => r.titre.emetteur || '—' },
            { key: 'isin', label: 'ISIN', render: (r) => r.titre.codeIsin || '—' },
            { key: 'montant', label: 'Montant', align: 'right', render: (r) => formatAmount(r.titre.montant) },
            { key: 'echeance', label: 'Échéance', render: (r) => formatDateFr(r.titre.echeance) },
            { key: 'taux', label: 'Taux', align: 'right', render: (r) => `${formatPercent(r.titre.taux)}%` },
            { key: 'rendement', label: 'Rendement', align: 'right', render: (r) => `${formatPercent(r.rendement)}%` },
          ]}
        />
      </Section>

      <Section title="Annexe B — Portefeuille titres (compte client)" subtitle={`État au ${data.reportDateLabel}`}>
        <ReportTable
          emptyLabel="Aucun titre en portefeuille."
          rows={data.titresClients.rows}
          columns={[
            { key: 'nature', label: 'Nature', render: (r) => r.titre.natureDuTitre || '—' },
            { key: 'emetteur', label: 'Émetteur', render: (r) => r.titre.emetteur || '—' },
            { key: 'isin', label: 'ISIN', render: (r) => r.titre.codeIsin || '—' },
            { key: 'montant', label: 'Montant', align: 'right', render: (r) => formatAmount(r.titre.montant) },
            { key: 'echeance', label: 'Échéance', render: (r) => formatDateFr(r.titre.echeance) },
            { key: 'taux', label: 'Taux', align: 'right', render: (r) => `${formatPercent(r.titre.taux)}%` },
            { key: 'rendement', label: 'Rendement', align: 'right', render: (r) => `${formatPercent(r.rendement)}%` },
          ]}
        />
      </Section>

      <Section
        title="Annexe C — Emprunts interbancaires (EIB / PIB)"
        subtitle={`Trade date ${data.periodLabel} · sens et statut filtrés`}
      >
        <ReportTable
          emptyLabel="Aucune opération interbancaire."
          rows={data.interbancaire.rows}
          columns={[
            { key: 'sens', label: 'Sens', render: (r) => r.sens.toUpperCase() },
            { key: 'reference', label: 'Référence', render: (r) => r.reference },
            { key: 'contrepartie', label: 'Contrepartie', render: (r) => r.contrepartieBic },
            { key: 'montant', label: 'Montant', align: 'right', render: (r) => formatAmount(r.montant) },
            { key: 'taux', label: 'Taux', align: 'right', render: (r) => `${formatPercent(r.tauxPct)}%` },
            { key: 'valueDate', label: 'Date de valeur', render: (r) => formatDateFr(r.valueDate) },
            { key: 'termination', label: 'Échéance', render: (r) => formatDateFr(r.terminationDate) },
            { key: 'statut', label: 'Statut', render: (r) => (r.statutOps === 'confirme' ? 'Confirmé' : 'Non confirmé') },
          ]}
        />
      </Section>

      <Section title="Annexe D — Emprunt BEAC AIM" subtitle={`Échéances ${data.periodLabel}`}>
        {data.aim.loan ? (
          <ReportTable
            emptyLabel="Échéancier vide."
            rows={data.aim.schedule}
            columns={[
              { key: 'date', label: 'Date', render: (r) => formatDateFr(r.date) },
              { key: 'echeance', label: 'N° échéance', render: (r) => r.numeroEcheance ?? '—' },
              { key: 'capital', label: 'Capital', align: 'right', render: (r) => (r.capital !== null ? formatAmount(r.capital) : '—') },
              { key: 'interet', label: 'Intérêt', align: 'right', render: (r) => (r.interet !== null ? formatAmount(r.interet) : '—') },
              { key: 'restant', label: 'Restant dû', align: 'right', render: (r) => formatAmount(r.restantDu) },
            ]}
          />
        ) : (
          <p className="py-1.5 text-[10px] italic text-neutral-500">Aucun emprunt BEAC AIM défini.</p>
        )}
      </Section>

      <Section title="Annexe E — Emprunts autres institutions" subtitle={`Échéances ${data.periodLabel}`}>
        {data.otherInstitution.loan ? (
          <ReportTable
            emptyLabel="Échéancier vide."
            rows={data.otherInstitution.schedule}
            columns={[
              { key: 'date', label: 'Date', render: (r) => formatDateFr(r.date) },
              { key: 'echeance', label: 'N° échéance', render: (r) => r.numeroEcheance ?? '—' },
              { key: 'capital', label: 'Capital', align: 'right', render: (r) => (r.capital !== null ? formatAmount(r.capital) : '—') },
              { key: 'interet', label: 'Intérêt', align: 'right', render: (r) => (r.interet !== null ? formatAmount(r.interet) : '—') },
              { key: 'restant', label: 'Restant dû', align: 'right', render: (r) => formatAmount(r.restantDu) },
            ]}
          />
        ) : (
          <p className="py-1.5 text-[10px] italic text-neutral-500">Aucun emprunt auprès d'une autre institution défini.</p>
        )}
      </Section>

      <Section title="Annexe F — Réserves obligatoires" subtitle={`Périodes chevauchant ${data.periodLabel}`}>
        <ReportTable
          emptyLabel="Aucune période de réserve définie."
          rows={data.reservePeriods}
          columns={[
            { key: 'annee', label: 'Année', render: (r) => String(r.annee) },
            { key: 'numero', label: 'Période', render: (r) => `N° ${r.numero}` },
            { key: 'dates', label: 'Dates d’arrêtés comptables', render: (r) => r.datesArretesComptables },
            { key: 'debut', label: 'Début', render: (r) => formatDateFr(r.debut) },
            { key: 'fin', label: 'Fin', render: (r) => formatDateFr(r.fin) },
            { key: 'montant', label: 'Montant', align: 'right', render: (r) => formatAmount(r.montant) },
          ]}
        />
      </Section>

      <Section title="Annexe G — Validations trésorerie en attente" subtitle={`Saisies ${data.periodLabel}`}>
        <ReportTable
          emptyLabel="Aucune soumission en attente."
          rows={data.validations.rows}
          columns={[
            { key: 'agence', label: 'Agence', render: (r) => r.agenceUnite },
            { key: 'rubrique', label: 'Rubrique', render: (r) => r.rowLabel },
            { key: 'date', label: 'Date', render: (r) => r.columnLabel },
            { key: 'montant', label: 'Montant proposé', align: 'right', render: (r) => formatAmount(r.montantPropose) },
            { key: 'saisiePar', label: 'Saisi par', render: (r) => r.saisiePar },
            { key: 'dateSaisie', label: 'Date de saisie', render: (r) => formatDateFr(r.dateSaisie) },
          ]}
        />
      </Section>

      <Section
        title="Annexe H — Contrôle MT320 (dossiers complets)"
        subtitle={`Trade date ${data.periodLabel} · sens et statut filtrés`}
      >
        <ReportTable
          emptyLabel="Aucun dossier complet."
          rows={data.controle.rows}
          columns={[
            { key: 'reference', label: 'Référence', render: (r) => r.op.reference },
            { key: 'sens', label: 'Sens', render: (r) => r.op.sens.toUpperCase() },
            { key: 'contrepartie', label: 'Contrepartie', render: (r) => r.op.contrepartieBic },
            { key: 'montant', label: 'Montant', align: 'right', render: (r) => formatAmount(r.op.montant) },
            { key: 'controle', label: 'Envoyé en contrôle', render: (r) => (r.sentToControl ? 'Oui' : 'Non') },
          ]}
        />
      </Section>

      <Section
        title={`Annexe I — Journal d'activité (${data.activityLog.rows.length} dernière(s) sur ${data.activityLog.totalCount})`}
        subtitle={`Période ${data.periodLabel}`}
      >
        <ReportTable
          emptyLabel="Aucune modification enregistrée."
          rows={data.activityLog.rows}
          columns={[
            { key: 'date', label: 'Date', render: (r) => r.modifiedAt },
            { key: 'rubrique', label: 'Rubrique', render: (r) => r.rowLabel },
            { key: 'colonne', label: 'Colonne', render: (r) => r.columnLabel },
            { key: 'ancienne', label: 'Ancienne valeur', align: 'right', render: (r) => (r.previousValue !== null ? formatAmount(r.previousValue) : '—') },
            { key: 'nouvelle', label: 'Nouvelle valeur', align: 'right', render: (r) => formatAmount(r.newValue) },
            { key: 'par', label: 'Modifié par', render: (r) => r.modifiedBy },
          ]}
        />
      </Section>

      <footer className="report-footer mt-6 border-t border-neutral-300 pt-2 text-[8.5px] text-neutral-400">
        Document interne de la Direction de la trésorerie — Demo Bank. Les données présentées relèvent du
        secret professionnel et ne peuvent être diffusées hors de la banque.
      </footer>
    </div>
  )
}
