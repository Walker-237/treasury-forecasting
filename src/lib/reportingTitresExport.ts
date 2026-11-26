/**
 * Export du reporting titres — construction des blocs et export Excel.
 *
 * Le PDF n'est pas produit ici : il rastérise ReportingTitresDocument, pour
 * sortir à la charte Demo Bank plutôt qu'en tableaux bruts. Voir
 * exportDocumentElementToPdf().
 *
 * Les deux sorties sont construites à partir du même tableau de `BlocReporting`
 * produit une seule fois par ReportingTitresPage, sur le modèle de
 * lib/rapportGeneralExport.ts : une colonne ne peut donc pas diverger entre le
 * XLS, le PDF et ce qui est affiché à l'écran, puisqu'il n'existe qu'une seule
 * définition des lignes.
 */

import { exportRowsToXlsx } from '../components/treasury/importExport'

export interface BlocReporting {
  /** Intitulé du bloc, unité et fenêtre comprises — sert de titre de section dans les deux formats. */
  titre: string
  entetes: string[]
  corps: (string | number)[][]
}

/**
 * Un seul onglet, les blocs empilés et séparés par une ligne vide : c'est la
 * forme de la feuille « Reporting » du classeur, et celle qui se recolle le
 * plus simplement dans l'existant.
 */
export function exportReportingToXlsx(blocs: readonly BlocReporting[], dateArrete: string): void {
  const lignes: (string | number)[][] = []
  for (const bloc of blocs) {
    lignes.push([bloc.titre])
    lignes.push(bloc.entetes)
    lignes.push(...bloc.corps)
    lignes.push([])
  }
  exportRowsToXlsx(
    ['Reporting titres', `Arrêté au ${dateArrete}`],
    lignes,
    `Reporting_titres_${dateArrete}.xlsx`,
    'Reporting',
  )
}

/**
 * Les blocs portent des nombres bruts, pour qu'Excel les reçoive comme des
 * nombres et non comme du texte. Toute sortie lisible (document imprimable,
 * PDF) doit donc les formater : séparateurs de milliers français, et « — » sur
 * un zéro exact, exactement comme à l'écran (voir nf() dans
 * ReportingTitresPage).
 */
export function formatCelluleReporting(valeur: string | number): string {
  if (typeof valeur !== 'number') return valeur
  if (!Number.isFinite(valeur)) return '—'
  if (Math.abs(valeur) < 0.005) return '—'
  return valeur.toLocaleString('fr-FR', { maximumFractionDigits: 2 })
}
