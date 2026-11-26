/**
 * The six CEMAC member states — each a potential issuer (émetteur) of
 * OTA/BTA-type public securities on the regional market. Shared between
 * Portefeuille titres (émetteur picker) and Obligations (same picker, plus
 * the printed "EMETTEUR" line on an obligation's header block).
 */
export const CEMAC_COUNTRIES = ['Cameroun', 'République centrafricaine', 'Congo', 'Gabon', 'Guinée équatoriale', 'Tchad']

/**
 * "Cameroun" -> "ETAT DU CAMEROUN", as printed on an obligation's header
 * block (see the real document this reproduces). French grammar needs a
 * different article per country (du/de la/de) — not a single rule, so kept
 * as an explicit table rather than guessed from gender heuristics.
 */
const EMETTEUR_LABEL_BY_COUNTRY: Record<string, string> = {
  Cameroun: 'ETAT DU CAMEROUN',
  'République centrafricaine': 'ETAT DE LA REPUBLIQUE CENTRAFRICAINE',
  Congo: 'ETAT DU CONGO',
  Gabon: 'ETAT DU GABON',
  'Guinée équatoriale': 'ETAT DE GUINEE EQUATORIALE',
  Tchad: 'ETAT DU TCHAD',
}

/** Falls back to "ETAT DU {COUNTRY}" for anything typed outside the CEMAC_COUNTRIES list (free-text émetteur), rather than printing nothing. */
export function emetteurLabel(country: string): string {
  if (!country) return ''
  return EMETTEUR_LABEL_BY_COUNTRY[country] ?? `ETAT DU ${country.toUpperCase()}`
}
