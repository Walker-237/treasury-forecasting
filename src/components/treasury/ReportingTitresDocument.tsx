import logo from '../../assets/brand/logo.svg'
import type { BlocReporting } from '../../lib/reportingTitresExport'
import { formatCelluleReporting } from '../../lib/reportingTitresExport'

/**
 * Le reporting titres rendu à la charte Demo Bank, sur le même gabarit que
 * RapportGeneralDocument : bandeau logo, sections à filet rouge, barre noire
 * « Annexes ». Purement présentationnel — les blocs sont construits une seule
 * fois par ReportingTitresPage et servent aussi à l'export Excel, donc le PDF
 * ne peut pas afficher autre chose que la feuille de calcul.
 *
 * Rendu deux fois par la page : aperçu à l'écran (c'est ce nœud que
 * l'export PDF rastérise) et <PrintArea> pour l'impression navigateur.
 */

interface ReportingTitresDocumentProps {
  blocs: readonly BlocReporting[]
  dateArreteLabel: string
  libelleUnite: string
  generatedBy: string
}

/** A, B, C… pour les annexes — au-delà de 26 blocs on repasse en numérotation, cas qui n'arrivera pas ici. */
function lettreAnnexe(index: number): string {
  return index < 26 ? String.fromCharCode(65 + index) : String(index + 1)
}

function BlocTable({ bloc }: { bloc: BlocReporting }) {
  if (bloc.corps.length === 0) {
    return <p className="py-1.5 text-[10px] italic text-neutral-500">Aucune donnée pour cette section.</p>
  }
  return (
    <table className="w-full border-collapse text-[9px]">
      <thead>
        <tr className="border-b border-neutral-400 bg-neutral-100">
          {bloc.entetes.map((entete, i) => (
            <th
              key={entete + i}
              className={`px-1.5 py-1 font-semibold uppercase tracking-wide text-neutral-700 ${
                i === 0 ? 'text-left' : 'text-right'
              }`}
            >
              {entete}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {bloc.corps.map((ligne, i) => (
          <tr key={i} className="report-row border-b border-neutral-200">
            {ligne.map((cellule, j) => (
              <td
                key={j}
                className={`px-1.5 py-1 text-neutral-800 ${j === 0 ? 'text-left' : 'text-right tabular-nums'}`}
              >
                {formatCelluleReporting(cellule)}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  )
}

export function ReportingTitresDocument({
  blocs,
  dateArreteLabel,
  libelleUnite,
  generatedBy,
}: ReportingTitresDocumentProps) {
  // Le premier bloc est l'encours du portefeuille : c'est la vue de synthèse,
  // elle reste en tête du document. Les suivants deviennent les annexes.
  const [synthese, ...annexes] = blocs

  return (
    <div className="rapport-general-document bg-white p-6 text-neutral-900">
      <header className="flex items-center justify-between border-b-2 border-brand-black pb-3">
        <div className="flex items-center gap-3">
          <img src={logo} alt="Demo Bank" className="h-9 w-auto object-contain" />
          <div>
            <h1 className="text-[16px] font-bold uppercase tracking-wide text-neutral-900">Reporting titres</h1>
            <p className="text-[10px] text-neutral-500">
              État au {dateArreteLabel} · Montants en {libelleUnite}
            </p>
          </div>
        </div>
        <div className="text-right text-[9.5px] text-neutral-500">
          <p>Généré par {generatedBy}</p>
          <p>Le {dateArreteLabel}</p>
        </div>
      </header>

      {synthese && (
        <section className="report-section mt-4">
          <h2 className="flex items-baseline justify-between gap-2 border-b-2 border-brand-red pb-1">
            <span className="text-[12px] font-bold uppercase tracking-wide text-neutral-900">{synthese.titre}</span>
            <span className="text-[9px] font-normal normal-case text-neutral-500">État au {dateArreteLabel}</span>
          </h2>
          <div className="mt-2">
            <BlocTable bloc={synthese} />
          </div>
        </section>
      )}

      {annexes.length > 0 && (
        <h2 className="report-annex-title mt-6 bg-neutral-900 px-2 py-1 text-[13px] font-bold uppercase tracking-wide text-white">
          Annexes
        </h2>
      )}

      {annexes.map((bloc, i) => (
        <section key={bloc.titre} className="report-section mt-4">
          <h2 className="flex items-baseline justify-between gap-2 border-b-2 border-brand-red pb-1">
            <span className="text-[12px] font-bold uppercase tracking-wide text-neutral-900">
              Annexe {lettreAnnexe(i)} — {bloc.titre}
            </span>
          </h2>
          <div className="mt-2">
            <BlocTable bloc={bloc} />
          </div>
        </section>
      ))}

      <p className="mt-6 border-t border-neutral-200 pt-2 text-[8px] text-neutral-400">
        Document interne de la Direction de la trésorerie — Demo Bank. Les données présentées relèvent du
        secret professionnel et ne peuvent être diffusées hors de la banque.
      </p>
    </div>
  )
}
