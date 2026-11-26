import type { Titre } from '../../lib/titres'
import { computeTitreDerived } from '../../lib/titresCalc'
import { formatDateFr, formatPercent } from './format'

function formatAmount(value: number): string {
  return new Intl.NumberFormat('fr-FR').format(Math.round(value))
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="grid grid-cols-2 border-t border-neutral-300 first:border-t-0">
      <div className="border-r border-neutral-300 bg-neutral-50 px-2.5 py-1.5 text-[10.5px] font-semibold text-neutral-700">
        {label}
      </div>
      <div className="px-2.5 py-1.5 text-[11px] text-neutral-900">{value}</div>
    </div>
  )
}

/** Read-only detail sheet for one security — shared by the "Détails" modal and print view. */
export function TitreDetailView({ titre, reportDate }: { titre: Titre; reportDate: string }) {
  const d = computeTitreDerived(titre, reportDate)

  return (
    <div className="border-2 border-blue-800 text-[11px]">
      <div className="border-b border-blue-800 py-1.5 text-center text-[13px] font-bold text-blue-700">
        Portefeuille titres — État au {formatDateFr(reportDate)}
      </div>
      <Row label="Nature du titre" value={titre.natureDuTitre || '—'} />
      <Row label="Émetteur" value={titre.emetteur || '—'} />
      <Row label="Code ISIN" value={titre.codeIsin || '—'} />
      <Row label="Montant" value={`${formatAmount(titre.montant)} XAF`} />
      <Row label="Date de valeur" value={formatDateFr(titre.dateDeValeur)} />
      <Row label="Échéance" value={formatDateFr(titre.echeance)} />
      <Row label="Année" value={String(d.annee)} />
      <Row label="Taux" value={`${formatPercent(titre.taux)}%`} />
      <Row label="Prix d'acquisition (%)" value={`${formatPercent(titre.prixAcquisitionPct)}%`} />
      <Row label="Jours courus" value={String(d.joursCourus)} />
      <Row label={`Jours courus au 31/12/${new Date(reportDate).getFullYear()}`} value={String(d.joursCourusFinAnnee)} />
      <Row label="Durée résiduelle (jours)" value={String(d.dureeResiduelle)} />
      <Row label="Rendement" value={`${formatPercent(d.rendement)}%`} />
      <Row label="Duration (en jours)" value={String(d.duration)} />
      <Row label="Éligibilité au refinancement" value={titre.eligibiliteRefinancement} />
      <Row label="Nature du refinancement" value={titre.natureRefinancement || '—'} />
      <Row label="Montant effet de commerce" value={formatAmount(titre.montantEffetCommerce)} />
      <Row label="Montant affecté en garantie" value={formatAmount(titre.montantGarantie)} />
      <Row label="Contrepartie décote" value={`${formatPercent(titre.contrepartieDecotePct)}%`} />
      <Row label="Montant du cash" value={formatAmount(titre.montantCash)} />
      <Row label="Contrepartie" value={titre.contrepartie || '—'} />
    </div>
  )
}
