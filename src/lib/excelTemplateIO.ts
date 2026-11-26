/**
 * Loads and saves Excel templates (src/assets/templates) with
 * ExcelJS instead of the 'xlsx' package: 'xlsx' (SheetJS community edition)
 * cannot write cell styles, so a template rebuilt with it loses the source
 * file's colors, borders and column widths. ExcelJS opens the template
 * as-is and only touches the cell values we set, so every formula, color
 * and layout the bank template already has survives untouched.
 */
import ExcelJS from 'exceljs'
import { downloadXlsxBuffer } from './downloadBlob'

/**
 * Vite inlines every bundled .xlsx template as a base64 `data:` URI (see
 * vite.config.ts's assetsInlineLimit) so there's never a separate request to
 * the storage host the deployed Power Apps player's CSP won't allowlist. But
 * `fetch()` on a `data:` URI still counts as a "connection" under this
 * environment's connect-src — confirmed live, it gets blocked exactly like
 * the external URL was — so the base64 payload is decoded by hand here
 * instead of ever calling fetch() on it. Falls back to fetch for the (now
 * theoretical, given the inline threshold covers every current template)
 * case of a real http(s) URL, e.g. a future template too big to inline.
 */
function base64DataUrlToArrayBuffer(dataUrl: string): ArrayBuffer {
  const comma = dataUrl.indexOf(',')
  const binary = atob(comma >= 0 ? dataUrl.slice(comma + 1) : dataUrl)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes.buffer
}

export async function loadTemplateWorkbook(templateUrl: string): Promise<ExcelJS.Workbook> {
  let buffer: ArrayBuffer
  if (templateUrl.startsWith('data:')) {
    buffer = base64DataUrlToArrayBuffer(templateUrl)
  } else {
    const response = await fetch(templateUrl)
    if (!response.ok) {
      throw new Error(`Impossible de charger le modèle (${response.status} ${response.statusText}) : ${templateUrl}`)
    }
    buffer = await response.arrayBuffer()
  }
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load(buffer)
  return workbook
}

/** Triggers a browser download of an in-memory workbook — see downloadBlob.ts for why this isn't a plain `<a download>` click. */
export async function downloadWorkbook(workbook: ExcelJS.Workbook, filename: string): Promise<void> {
  const buffer = await workbook.xlsx.writeBuffer()
  downloadXlsxBuffer(buffer, filename)
}

/**
 * Reading always goes through the 'xlsx' package (see importExport.ts's
 * parseAmount/parseExcelDate), never ExcelJS: 'xlsx' exposes a formula
 * cell's last-calculated value directly as `.v`, and — critically —
 * parseExcelDate reads date serials through SSF rather than through
 * ExcelJS/xlsx's `cellDates` Date-object conversion, which has a timezone
 * rounding quirk that can shift a month-end date by a full day.
 */
