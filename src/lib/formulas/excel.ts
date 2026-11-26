/**
 * Primitives Excel réutilisées par les feuilles du classeur source.
 *
 * Les fonctions de ce fichier ne portent aucune logique métier : elles
 * reproduisent le comportement des fonctions Excel employées dans le
 * classeur (ROUND avec un nombre de décimales négatif, SUMPRODUCT,
 * SUBTOTAL(9), sérialisation des dates), de façon à ce que les modules
 * métier puissent transcrire les formules ligne à ligne sans réinventer
 * ces briques.
 */

/** Origine des numéros de série Excel (le décalage de 1900 inclus). */
const EXCEL_EPOCH_UTC = Date.UTC(1899, 11, 30)
const MS_PER_DAY = 24 * 60 * 60 * 1000

/** Numéro de série Excel -> date ISO (yyyy-mm-dd). */
export function serialToIso(serial: number): string {
  return new Date(EXCEL_EPOCH_UTC + serial * MS_PER_DAY).toISOString().slice(0, 10)
}

/** Date ISO (yyyy-mm-dd) -> numéro de série Excel. */
export function isoToSerial(iso: string): number {
  if (!iso) return 0
  const [y, m, d] = iso.split('-').map(Number)
  return Math.round((Date.UTC(y, m - 1, d) - EXCEL_EPOCH_UTC) / MS_PER_DAY)
}

/**
 * Différence de deux dates en jours, exactement comme une soustraction de
 * cellules dates dans Excel (`=F10-E10`). Le résultat peut être négatif.
 */
export function dateDiff(fromIso: string, toIso: string): number {
  return isoToSerial(toIso) - isoToSerial(fromIso)
}

/** `=YEAR(date)`. */
export function year(iso: string): number {
  return iso ? Number(iso.slice(0, 4)) : 1900
}

/** `=DATE(y, m, d)` rendu sous forme ISO. */
export function excelDate(y: number, m: number, d: number): string {
  return new Date(Date.UTC(y, m - 1, d)).toISOString().slice(0, 10)
}

/**
 * `=ROUND(valeur, decimales)`. Un nombre de décimales négatif arrondit à
 * gauche de la virgule : la feuille utilise `ROUND(F177,-6)`, soit un
 * arrondi au million.
 */
export function excelRound(value: number, decimals: number): number {
  const factor = Math.pow(10, decimals)
  const scaled = value * factor
  // Excel arrondit à l'écart de zéro, contrairement à Math.round sur les négatifs.
  const rounded = scaled < 0 ? -Math.round(-scaled) : Math.round(scaled)
  return rounded / factor
}

/** `=ROUNDDOWN(valeur, decimales)` — troncature vers zéro. */
export function excelRoundDown(value: number, decimals: number): number {
  const factor = Math.pow(10, decimals)
  const scaled = value * factor
  return (scaled < 0 ? Math.ceil(scaled) : Math.floor(scaled)) / factor
}

/** `=ROUNDUP(valeur, decimales)` — arrondi à l'écart de zéro. */
export function excelRoundUp(value: number, decimals: number): number {
  const factor = Math.pow(10, decimals)
  const scaled = value * factor
  return (scaled < 0 ? Math.floor(scaled) : Math.ceil(scaled)) / factor
}

/** `=SUM(plage)`. */
export function sum(values: readonly number[]): number {
  return values.reduce((acc, v) => acc + (Number.isFinite(v) ? v : 0), 0)
}

/**
 * `=SUBTOTAL(9, plage)`. Dans le classeur, SUBTOTAL(9) est utilisé pour
 * exclure les lignes masquées par un filtre : côté application, l'appelant
 * passe la plage déjà filtrée, le comportement se réduit donc à une somme.
 */
export const subtotalSum = sum

/** `=SUMPRODUCT(a, b)` sur deux plages de même longueur. */
export function sumProduct(a: readonly number[], b: readonly number[]): number {
  const n = Math.min(a.length, b.length)
  let total = 0
  for (let i = 0; i < n; i++) total += (a[i] || 0) * (b[i] || 0)
  return total
}

/**
 * `=SUMPRODUCT(poids, valeurs)/SUM(poids)` — la moyenne pondérée employée
 * en H161 (taux moyen pondéré) et M161 (rendement moyen pondéré).
 *
 * La feuille renvoie #DIV/0! quand le total des poids est nul ; ici on
 * renvoie 0, ce que l'interface affiche comme un tiret plutôt qu'une
 * erreur.
 */
export function weightedAverage(weights: readonly number[], values: readonly number[]): number {
  const totalWeight = sum(weights)
  if (totalWeight === 0) return 0
  return sumProduct(weights, values) / totalWeight
}

/** `=IFERROR(expression, secours)` pour les divisions de la colonne T. */
export function iferror(compute: () => number, fallback: number): number {
  try {
    const value = compute()
    return Number.isFinite(value) ? value : fallback
  } catch {
    return fallback
  }
}

/** `=LEFT(texte, n)`. */
export function left(text: string, n: number): string {
  return text.slice(0, Math.max(0, n))
}

/** `=RIGHT(texte, n)`. */
export function right(text: string, n: number): string {
  if (n <= 0) return ''
  return text.slice(Math.max(0, text.length - n))
}
