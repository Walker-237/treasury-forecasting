import type { DayColumn } from './types'
import { estJourNonOuvre } from '../../lib/joursOuvres'

/**
 * Colonne sans mouvement possible : samedi, dimanche ou jour férié.
 *
 * L'affichage s'aligne sur la même définition que le report des flux
 * (lib/joursOuvres.ts) : une cellule marquée ici est nécessairement à
 * zéro dans les données, et réciproquement.
 */
export function isWeekendColumn(column: DayColumn) {
  return estJourNonOuvre(column.key)
}