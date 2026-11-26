import type { ObligationRow } from '../../lib/obligations'
import { emetteurLabel } from '../../lib/cemacCountries'
import { formatDateFr } from './format'

function formatAmount(value: number): string {
  return new Intl.NumberFormat('fr-FR').format(Math.round(value))
}

/**
 * Read-only detail sheet for one bond (émetteur + libellé)'s échéance rows —
 * shared by the "Détails" panel and the print view (see ObligationsPage's
 * usePrint wiring). Reproduces the real document's own layout: a fixed
 * header block (Nature du titre / Libellé / Émetteur / Montant — only
 * "EMETTEUR" ever changes row to row, driven by emetteurLabel, see
 * cemacCountries.ts) followed by the échéances as entered, oldest first.
 */
export function ObligationDetailView({ rows }: { rows: ObligationRow[] }) {
  const sorted = [...rows].sort((a, b) => a.date.localeCompare(b.date))
  const [first] = sorted

  return (
    <div className="border-2 border-blue-800 text-[11px]">
      <div className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 border-b border-blue-800 p-3">
        <span className="font-semibold text-neutral-800">Nature du titre :</span>
        <span className="text-neutral-900">OBLIGATIONS</span>
        <span className="font-semibold text-neutral-800">Libellé :</span>
        <span className="text-neutral-900">{first?.libelle || '—'}</span>
        <span className="font-semibold text-neutral-800">EMETTEUR</span>
        <span className="text-neutral-900">{first ? emetteurLabel(first.emetteurPays) : '—'}</span>
      </div>

      <div className="flex items-center justify-between border-b border-blue-800 p-3">
        <span className="font-semibold text-neutral-800">Montant (FCFA)</span>
        <span className="font-mono text-neutral-900">{first ? formatAmount(first.montant) : '—'}</span>
      </div>

      <table className="w-full text-center">
        <thead>
          <tr className="border-b border-blue-800 bg-neutral-50 text-[10px] font-semibold uppercase text-neutral-700">
            <th className="border-r border-blue-800 px-2 py-1.5">Echéances</th>
            <th className="border-r border-blue-800 px-2 py-1.5">Encours début</th>
            <th className="border-r border-blue-800 px-2 py-1.5">Principal amorti</th>
            <th className="border-r border-blue-800 px-2 py-1.5">Intérêts</th>
            <th className="border-r border-blue-800 px-2 py-1.5">Annuités</th>
            <th className="px-2 py-1.5">ENCOURS RESTANT</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-neutral-200">
          {sorted.length === 0 ? (
            <tr>
              <td colSpan={6} className="px-2 py-3 text-neutral-400">
                Aucune échéance enregistrée pour cette obligation.
              </td>
            </tr>
          ) : (
            sorted.map((row) => (
              <tr key={row.id}>
                <td className="border-r border-neutral-200 px-2 py-1 font-mono">{formatDateFr(row.date)}</td>
                <td className="border-r border-neutral-200 px-2 py-1 font-mono">{formatAmount(row.encoursDebut)}</td>
                <td className="border-r border-neutral-200 px-2 py-1 font-mono">{formatAmount(row.principalAmorti)}</td>
                <td className="border-r border-neutral-200 px-2 py-1 font-mono">{formatAmount(row.interets)}</td>
                <td className="border-r border-neutral-200 px-2 py-1 font-mono">{formatAmount(row.annuite)}</td>
                <td className="px-2 py-1 font-mono">{formatAmount(row.encoursRestant)}</td>
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  )
}
