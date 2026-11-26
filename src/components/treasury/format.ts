/**
 * Amounts are always displayed in whole units (no decimals). Fractional parts
 * are hidden here, at display time only — stored values and calculations keep
 * full precision. Anything whose whole-unit part is 0 shows as "-".
 */
/**
 * Montant abrégé : « 2,5 Md », « 317 M », « 45 k ».
 *
 * Les montants de trésorerie tiennent sur dix à douze chiffres, et un tableau
 * qui en aligne plusieurs devient illisible. L'abrégé sert partout où le
 * montant est lu d'un coup d'oeil — tableau de bord, étiquettes de graphique,
 * totaux — jamais là où l'utilisateur doit rapprocher un montant au franc
 * près : les tableaux de saisie et les exports gardent formatAmount.
 *
 * Le seuil est à trois chiffres significatifs : en dessous du million, la
 * valeur s'écrit en entier plutôt qu'en « 0,05 M ».
 */
export function formatAmountShort(value: number, options?: { decimales?: number }) {
  const arrondi = Math.round(value)
  if (arrondi === 0 || Number.isNaN(arrondi)) return '-'
  const signe = arrondi < 0 ? '- ' : ''
  const absolu = Math.abs(arrondi)
  const decimales = options?.decimales ?? 1

  const paliers: { seuil: number; suffixe: string }[] = [
    { seuil: 1e12, suffixe: 'Bn' },
    { seuil: 1e9, suffixe: 'Md' },
    { seuil: 1e6, suffixe: 'M' },
    { seuil: 1e3, suffixe: 'k' },
  ]

  for (const { seuil, suffixe } of paliers) {
    if (absolu < seuil) continue
    const valeur = absolu / seuil
    // Au-delà de cent, la décimale n'apporte rien : « 317 M » plutôt que
    // « 317,4 M ».
    const chiffres = valeur >= 100 ? 0 : decimales
    return `${signe}${valeur.toLocaleString('fr-FR', {
      minimumFractionDigits: chiffres,
      maximumFractionDigits: chiffres,
    })} ${suffixe}`
  }

  return `${signe}${absolu.toLocaleString('fr-FR')}`
}

export function formatAmount(value: number) {
  const wholeUnits = Math.trunc(value)
  if (wholeUnits === 0 || Number.isNaN(wholeUnits)) return '-'
  const sign = wholeUnits < 0 ? '- ' : ''
  return `${sign}${Math.abs(wholeUnits).toLocaleString('fr-FR')}`
}

/**
 * "YYYY-MM-DD" -> "dd/mm/yyyy" for on-screen display. Also tolerates a full
 * ISO datetime ("2026-08-20T00:00:00Z") by keeping only its date part —
 * several SharePoint lists have date columns typed date-time rather than
 * plain text, and while lib/dateColumns.ts's toDateOnlyIso should already
 * normalize those at the read boundary, formatting defensively here means a
 * gap anywhere never regresses to a raw ISO string or "NaN/NaN/NaN" on
 * screen. Empty/invalid input renders as "—", consistent with formatAmount's
 * "-" for a genuinely absent value.
 */
export function formatDateFr(iso: string | null | undefined): string {
  if (!iso) return '—'
  const match = iso.slice(0, 10).match(/^(\d{4})-(\d{2})-(\d{2})$/)
  if (!match) return '—'
  const [, y, m, d] = match
  return `${d}/${m}/${y}`
}

/**
 * Formats a percentage-points number (7.6, 6.85, 7.667, …) to exactly 3
 * decimal places for display — the maximum this app ever shows a rate at. A
 * rate derived from an Excel fraction (`* 100` — see importExport.ts's
 * roundPercent, applied at every import parser) or from a live division
 * (e.g. a repeating decimal like 23/3) can carry more precision than makes
 * sense to show, or plain floating-point noise (0.076 * 100 ===
 * 7.6000000000000005 in JS); this is the last-line defense against either
 * ever reaching the screen. Caller appends the "%" sign — kept out of here
 * for the same reason formatAmount doesn't append a currency.
 */
export function formatPercent(value: number | null | undefined): string {
  if (value === null || value === undefined || Number.isNaN(value)) return '—'
  return value.toFixed(3)
}
