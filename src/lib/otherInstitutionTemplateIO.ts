/**
 * Import/export of the "other institution" loan, reusing the same real
 * template as the BEAC AIM loan (src/assets/templates/Emprunt_AIM_BEAC_template.xlsx,
 * bundled at src/assets/templates) since the sheet is a generic
 * constant-quarterly-annuity schedule, not BEAC-specific in structure — see
 * lib/formulas/empruntAim.ts for the reverse-engineered math. Only the raw
 * inputs — quarterly rate (B2), number of quarterly échéances (B3),
 * principal (F5), and the départ month (B5, or reconstructed from the first
 * échéance's own date when B5 is blank) — are written or read back;
 * downloaded file names are institution-neutral. Same cell mapping as
 * aimTemplateIO.ts, confirmed the same way (against a real filled file, not
 * just the blank template) — see that file's doc comments for the full
 * reasoning; kept as a separate module rather than merged because the two
 * loans are genuinely distinct domain concepts (separate stores, separate
 * pages) that only happen to share a spreadsheet shape.
 */
import * as XLSX from 'xlsx'
import aimTemplateUrl from '../assets/templates/Emprunt_AIM_BEAC_template.xlsx?url'
import { downloadWorkbook, loadTemplateWorkbook } from './excelTemplateIO'
import { parseAmount, parseExcelDate, roundPercent } from '../components/treasury/importExport'
import { computeOtherInstitutionSchedule, type OtherInstitutionLoan, type OtherInstitutionScheduleRow } from './otherInstitutionLoan'

const SHEET_NAME = 'Sheet1'
const HEADER_ROW = 4
/** Row 5 is the "month 0" baseline (disbursement): F holds the principal, B its month-end date — it precedes the schedule, which starts at row 6 (month 1). */
const BASELINE_ROW = 5
const FIRST_SCHEDULE_ROW = BASELINE_ROW + 1
/** Months 1-2 of the first quarter are intercalary (no échéance, see computeEcheancierAim) — the first real échéance lands on month 3, two rows after FIRST_SCHEDULE_ROW. */
const FIRST_ECHEANCE_ROW = FIRST_SCHEDULE_ROW + 2
/** Template pre-fills the D/E/F formulas up to row 459 — plenty for any real loan. */
const LAST_TEMPLATE_ROW = 459
const EXPECTED_HEADER = 'N° ECHEANCE'

/** B5 holds `finDeMois(dateDepart, 0)` — the last day of dateDepart's own month. Only that year/month matter to the schedule formula, so dateDepart is reconstructed as the 1st of that month. */
function dateDepartFromBaselineCell(baselineIso: string): string {
  const [y, m] = baselineIso.split('-').map(Number)
  return `${y}-${String(m).padStart(2, '0')}-01`
}

/**
 * Real filled files routinely leave B5 blank even though the template
 * reserves a date-formatted cell for it — whoever fills these out by hand
 * types the first échéance's date directly into B8 instead, with every
 * later date chained off it via EDATE(). Row FIRST_ECHEANCE_ROW is month 3
 * (`finDeMois(dateDepart, 3)`, see formulas/empruntAim.ts), so this walks 3
 * months back from its date to the same 1st-of-month result
 * dateDepartFromBaselineCell would have given from B5 directly.
 */
function dateDepartFromFirstEcheance(firstEcheanceIso: string): string {
  const [y, m] = firstEcheanceIso.split('-').map(Number)
  const d = new Date(Date.UTC(y, m - 1 - 3, 1))
  return d.toISOString().slice(0, 10)
}

/** `finDeMois(dateDepart, 0)` — last day of dateDepart's own month, as written to B5. */
function lastDayOfOwnMonth(iso: string): string {
  const [y, m] = iso.split('-').map(Number)
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10)
}

export interface OtherInstitutionTemplateParseResult {
  loan: OtherInstitutionLoan | null
  error: string | null
}

/**
 * Reads B2 (taux trimestriel), B3 (nombre d'échéances), F5 (montant), and
 * dateDepart (from B5, or reconstructed from the first échéance's own date
 * when B5 is blank). The trimestrialité is deliberately not read back — it's
 * re-derived by the constant-annuity formula, which reproduces the sheet's
 * hard-coded value to the unit (see `trimestrialiteConstante` in
 * formulas/empruntAim.ts).
 *
 * This used to read B1 for "taux annuel" — wrong, and confirmed wrong the
 * same way as aimTemplateIO.ts's identical old bug: B1 is a dead cell,
 * never referenced by anything in the real template. Every INTERET cell
 * (`+F5*$B$2`, `+F8*$B$2`, …) reads B2 instead, as a plain quarterly
 * decimal (e.g. 0.00875 for 3.5% annual) — there's no separate annual-rate
 * input cell in the real template at all. B3 (formatted "0.00%" but
 * otherwise unused in the blank template) turned out to hold the *number of
 * échéances* in a real filled file, not a rate — used directly as `n` in
 * the annuity formula (`$F$5*$B$2/(1-(1+$B$2)^-$B$3)`).
 */
export async function parseOtherInstitutionLoanFromFile(file: File): Promise<OtherInstitutionTemplateParseResult> {
  const buffer = await file.arrayBuffer()
  // No `cellDates`: date cells stay as raw serial numbers, read below through
  // parseExcelDate's SSF path — the xlsx package's Date-object conversion has
  // a timezone rounding quirk that can shift a month-end date by a full day.
  const workbook = XLSX.read(buffer, { type: 'array' })
  const sheet = workbook.Sheets[workbook.SheetNames[0]]
  if (!sheet) return { loan: null, error: 'Le fichier ne contient aucune feuille.' }

  const header = String(sheet[`A${HEADER_ROW}`]?.v ?? '').trim().toUpperCase()
  if (header !== EXPECTED_HEADER) {
    return {
      loan: null,
      error: `Ce fichier ne correspond pas au modèle d'échéancier attendu (en-tête "${EXPECTED_HEADER}" attendu en A${HEADER_ROW}).`,
    }
  }

  const tauxTrimestriel = parseAmount(sheet['B2']?.v)
  if (tauxTrimestriel === null) return { loan: null, error: 'Taux (cellule B2) manquant ou invalide.' }

  const montant = parseAmount(sheet[`F${BASELINE_ROW}`]?.v)
  if (montant === null || montant <= 0) {
    return { loan: null, error: `Montant emprunté (cellule F${BASELINE_ROW}) manquant ou invalide.` }
  }

  const nombreTrimestresDirect = parseAmount(sheet['B3']?.v)
  let nombreTrimestres = nombreTrimestresDirect !== null && nombreTrimestresDirect > 0 ? Math.round(nombreTrimestresDirect) : 0
  if (nombreTrimestres <= 0) {
    // Fallback: highest échéance number actually written in column A.
    const range = XLSX.utils.decode_range(sheet['!ref'] ?? `A1:A${LAST_TEMPLATE_ROW}`)
    for (let r = BASELINE_ROW - 1; r <= range.e.r; r++) {
      const cell = sheet[XLSX.utils.encode_cell({ r, c: 0 })]
      const echeance = parseAmount(cell?.v)
      if (echeance !== null) nombreTrimestres = Math.max(nombreTrimestres, echeance)
    }
  }
  if (nombreTrimestres <= 0) {
    return { loan: null, error: "Nombre d'échéances (cellule B3, ou à défaut la colonne A) manquant ou invalide : l'échéancier est vide." }
  }

  const baselineIso = parseExcelDate(sheet[`B${BASELINE_ROW}`]?.v)
  const dateDepart = baselineIso
    ? dateDepartFromBaselineCell(baselineIso)
    : (() => {
        const firstEcheanceIso = parseExcelDate(sheet[`B${FIRST_ECHEANCE_ROW}`]?.v)
        return firstEcheanceIso ? dateDepartFromFirstEcheance(firstEcheanceIso) : null
      })()
  if (!dateDepart) {
    return {
      loan: null,
      error: `Date de départ introuvable (ni cellule B${BASELINE_ROW}, ni date de la première échéance en B${FIRST_ECHEANCE_ROW}).`,
    }
  }

  // L'échéancier exact du classeur (dates, capital, intérêts, restant dû tels que saisis), comme pour l'emprunt
  // BEAC AIM : l'écran l'affiche tel quel, et non un échéancier recalculé qui pourrait différer de quelques unités.
  const importedSchedule: OtherInstitutionScheduleRow[] = []
  const scheduleRange = XLSX.utils.decode_range(sheet['!ref'] ?? `A1:F${LAST_TEMPLATE_ROW}`)
  for (let r = FIRST_SCHEDULE_ROW - 1; r <= scheduleRange.e.r; r++) {
    const date = parseExcelDate(sheet[XLSX.utils.encode_cell({ r, c: 1 })]?.v)
    if (!date) continue
    const numeroEcheance = parseAmount(sheet[XLSX.utils.encode_cell({ r, c: 0 })]?.v)
    const trimestrialite = parseAmount(sheet[XLSX.utils.encode_cell({ r, c: 2 })]?.v)
    const capital = parseAmount(sheet[XLSX.utils.encode_cell({ r, c: 3 })]?.v)
    const interet = parseAmount(sheet[XLSX.utils.encode_cell({ r, c: 4 })]?.v)
    const restantDu = parseAmount(sheet[XLSX.utils.encode_cell({ r, c: 5 })]?.v)
    importedSchedule.push({
      date,
      numeroEcheance: numeroEcheance === null ? null : Math.round(numeroEcheance),
      trimestrialite,
      capital,
      interet,
      restantDu: restantDu ?? 0,
    })
  }

  return {
    loan: {
      montant,
      tauxAnnuelPct: roundPercent(tauxTrimestriel * 4 * 100),
      dateDepart,
      nombreTrimestres,
      importedSchedule,
    },
    error: null,
  }
}

/**
 * Fills the real template with the loan's inputs — B2 (taux trimestriel)
 * and B3 (nombre d'échéances) — see parseOtherInstitutionLoanFromFile's doc
 * above — the row 5 baseline (F5 montant, B5 date de fin du mois de
 * départ), and one A/B/C row per month from row 6 — and clears rows beyond
 * the loan's actual duration, then triggers a download. The D/E/F formulas
 * already present in the template are left untouched — Excel recalculates
 * them on open.
 */
export async function exportOtherInstitutionLoanToTemplate(loan: OtherInstitutionLoan | null): Promise<void> {
  const workbook = await loadTemplateWorkbook(aimTemplateUrl)
  const sheet = workbook.getWorksheet(SHEET_NAME) ?? workbook.worksheets[0]

  if (!loan) {
    for (let r = BASELINE_ROW; r <= LAST_TEMPLATE_ROW; r++) {
      sheet.getRow(r).getCell(1).value = null
      sheet.getRow(r).getCell(2).value = null
      sheet.getRow(r).getCell(3).value = null
    }
    sheet.getCell('B2').value = null
    sheet.getCell('B3').value = null
    sheet.getCell(`F${BASELINE_ROW}`).value = null
    await downloadWorkbook(workbook, 'Modele_Emprunt_Autre_Institution.xlsx')
    return
  }

  const schedule = computeOtherInstitutionSchedule(loan)

  sheet.getCell('B2').value = loan.tauxAnnuelPct / 100 / 4
  sheet.getCell('B3').value = loan.nombreTrimestres
  sheet.getCell(`F${BASELINE_ROW}`).value = loan.montant
  sheet.getCell(`B${BASELINE_ROW}`).value = new Date(lastDayOfOwnMonth(loan.dateDepart))

  const lastUsedRow = FIRST_SCHEDULE_ROW + schedule.length - 1
  schedule.forEach((line, i) => {
    const row = sheet.getRow(FIRST_SCHEDULE_ROW + i)
    row.getCell(1).value = line.numeroEcheance
    row.getCell(2).value = new Date(line.date)
    row.getCell(3).value = line.trimestrialite
  })

  for (let r = lastUsedRow + 1; r <= LAST_TEMPLATE_ROW; r++) {
    const row = sheet.getRow(r)
    row.getCell(1).value = null
    row.getCell(2).value = null
    row.getCell(3).value = null
    row.getCell(4).value = null
    row.getCell(5).value = null
    row.getCell(6).value = null
  }

  await downloadWorkbook(workbook, `Emprunt_Autre_Institution_${loan.dateDepart}.xlsx`)
}

/** Downloads the blank real template, unfilled — used by "Télécharger le modèle". */
export async function downloadBlankOtherInstitutionTemplate(): Promise<void> {
  const workbook = await loadTemplateWorkbook(aimTemplateUrl)
  await downloadWorkbook(workbook, 'Modele_Emprunt_Autre_Institution.xlsx')
}
