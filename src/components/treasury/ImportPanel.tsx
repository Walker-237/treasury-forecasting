import { DownloadIcon, SendIcon, UploadIcon, XIcon } from '../icons'

/** One already-formatted row for the preview table: display strings plus the
 * list of validation errors found on that row (empty = row is importable). */
export interface ImportPreviewRow {
  cells: string[]
  errors: string[]
  warnings?: string[]
}

interface ImportPanelProps {
  open: boolean
  onClose: () => void
  title: string
  /** Short description of the expected columns, shown under the title. */
  description: string
  fileInputRef: React.RefObject<HTMLInputElement | null>
  fileName: string | null
  /** File-level error (e.g. unreadable file, no sheet) — distinct from per-row errors. */
  parseError: string | null
  onFileSelected: (e: React.ChangeEvent<HTMLInputElement>) => void
  /** When provided, renders the TXT template button. */
  onDownloadTemplate?: () => void
  /** When provided, renders the Excel template button. */
  onDownloadTemplateXlsx?: () => void
  columns: string[]
  /** Types de fichier proposés par le sélecteur. Défaut : classeurs Excel. */
  accept?: string
  /** Autorise la sélection de plusieurs fichiers d'un coup ; le gestionnaire lit alors `e.target.files` en entier. */
  multiple?: boolean
  /** Libellé du bouton de sélection. Défaut : « Choisir un fichier Excel ». */
  fileButtonLabel?: string
  rows: ImportPreviewRow[]
  onDownloadErrorReport: () => void
  onConfirm: () => void
  isSubmitting: boolean
  confirmLabel: string
  resultMessage: string | null
  /** Extra controls shown next to the submit button, e.g. a default-comment field. */
  extraFooter?: React.ReactNode
}

/**
 * Shared shell for "export the model / import it back" panels: a file
 * picker, a preview table with per-row validation status, and — when any row
 * is rejected — a one-click download of a report spelling out exactly which
 * row/column/value failed and why, so the user can fix the source file
 * without having to guess from an inline badge alone.
 */
export function ImportPanel({
  open,
  onClose,
  title,
  description,
  fileInputRef,
  fileName,
  parseError,
  onFileSelected,
  onDownloadTemplate,
  onDownloadTemplateXlsx,
  columns,
  accept = '.xlsx,.xls',
  multiple = false,
  fileButtonLabel = 'Choisir un fichier Excel',
  rows,
  onDownloadErrorReport,
  onConfirm,
  isSubmitting,
  confirmLabel,
  resultMessage,
  extraFooter,
}: ImportPanelProps) {
  if (!open) return null

  const invalidCount = rows.filter((r) => r.errors.length > 0).length
  const warningCount = rows.reduce((count, row) => count + (row.warnings?.length ?? 0), 0)
  const validCount = rows.length - invalidCount

  return (
    <div className="flex flex-col overflow-hidden rounded border border-neutral-200 bg-white">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-neutral-200 px-4 py-3">
        <div>
          <h2 className="text-[12px] font-bold uppercase tracking-wide text-neutral-900">{title}</h2>
          <p className="mt-1 text-[10.5px] text-neutral-500">{description}</p>
        </div>
        <div className="flex items-center gap-2">
          <input ref={fileInputRef} type="file" accept={accept} multiple={multiple} onChange={onFileSelected} className="hidden" />
          {(onDownloadTemplate || onDownloadTemplateXlsx) && (
            <div className="flex items-center gap-2">
              {onDownloadTemplate && (
                <button
                  type="button"
                  onClick={onDownloadTemplate}
                  className="flex items-center gap-1.5 rounded bg-brand-red px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-brand-red-dark"
                >
                  <DownloadIcon className="h-3 w-3" />
                  Modèle .txt
                </button>
              )}
              {onDownloadTemplateXlsx && (
                <button
                  type="button"
                  onClick={onDownloadTemplateXlsx}
                  className="flex items-center gap-1.5 rounded border border-neutral-300 bg-white px-3 py-1.5 text-[11px] font-semibold text-neutral-700 hover:bg-neutral-50"
                >
                  <DownloadIcon className="h-3 w-3" />
                  Modèle Excel
                </button>
              )}
            </div>
          )}
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="flex items-center gap-1.5 rounded border border-neutral-300 bg-white px-3 py-1.5 text-[11px] font-semibold text-neutral-700 hover:bg-neutral-50"
          >
            <UploadIcon className="h-3 w-3" />
            {fileName ? 'Choisir un autre fichier' : fileButtonLabel}
          </button>
          <button
            type="button"
            onClick={onClose}
            className="rounded border border-neutral-300 p-1.5 text-neutral-500 hover:bg-neutral-50"
            aria-label="Fermer"
          >
            <XIcon className="h-3 w-3" />
          </button>
        </div>
      </div>

      {parseError && (
        <div className="border-b border-red-200 bg-red-50 px-4 py-2 text-[10.5px] text-red-700">{parseError}</div>
      )}

      {rows.length > 0 && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-neutral-200 bg-neutral-50 px-4 py-2 text-[10.5px]">
            <span className="text-neutral-600">
              {validCount} ligne(s) valide(s){invalidCount > 0 ? ` · ${invalidCount} ligne(s) en erreur` : ''}{warningCount > 0 ? ` · ${warningCount} avertissement(s)` : ''} sur{' '}
              {rows.length}
            </span>
            {(invalidCount > 0 || warningCount > 0) && (
              <button
                type="button"
                onClick={onDownloadErrorReport}
                className="flex items-center gap-1.5 rounded bg-brand-red px-2.5 py-1 text-[10.5px] font-semibold text-white hover:bg-brand-red-dark"
              >
                <DownloadIcon className="h-3 w-3" />
                Télécharger le rapport d'erreurs
              </button>
            )}
          </div>

          <div className="max-h-[280px] overflow-auto">
            <table className="w-full text-left text-[10.5px]">
              <thead className="sticky top-0 z-20 bg-neutral-50 text-[9.5px] uppercase tracking-wide text-neutral-500">
                <tr>
                  {columns.map((col) => (
                    <th key={col} className="whitespace-nowrap px-3 py-2 font-semibold">
                      {col}
                    </th>
                  ))}
                  <th className="whitespace-nowrap px-3 py-2 font-semibold">Statut</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row, i) => (
                  <tr key={i} className={`border-t border-neutral-100 ${row.errors.length > 0 ? 'bg-red-50/60' : row.warnings?.length ? 'bg-amber-50/70' : ''}`}>
                    {row.cells.map((cell, c) => (
                      <td key={c} className="whitespace-nowrap px-3 py-2 text-neutral-700">
                        {cell || '—'}
                      </td>
                    ))}
                    <td className="px-3 py-2">
                      {row.errors.length > 0 ? (
                        <span
                          className="rounded-[3px] border border-red-200 bg-red-50 px-1.5 py-[1px] text-[9.5px] font-semibold uppercase tracking-wide text-red-700"
                          title={row.errors.join(' · ')}
                        >
                          {row.errors[0]}
                          {row.errors.length > 1 ? ` (+${row.errors.length - 1})` : ''}
                        </span>
                      ) : row.warnings?.length ? (
                        <span
                          className="rounded-[3px] border border-amber-200 bg-amber-50 px-1.5 py-[1px] text-[9.5px] font-semibold uppercase tracking-wide text-amber-700"
                          title={row.warnings.join(' · ')}
                        >
                          {row.warnings[0]}
                          {row.warnings.length > 1 ? ` (+${row.warnings.length - 1})` : ''}
                        </span>
                      ) : (
                        <span className="rounded-[3px] border border-emerald-200 bg-emerald-50 px-1.5 py-[1px] text-[9.5px] font-semibold uppercase tracking-wide text-emerald-700">
                          OK
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-neutral-200 px-4 py-3">
            {extraFooter}
            <div className="ml-auto flex items-center gap-2">
              {resultMessage && <span className="text-[10.5px] font-medium text-emerald-600">{resultMessage}</span>}
              <button
                type="button"
                disabled={validCount === 0 || isSubmitting}
                onClick={onConfirm}
                className="flex items-center gap-1.5 rounded bg-brand-red px-3 py-1.5 text-[10.5px] font-semibold text-white hover:bg-brand-red-dark disabled:cursor-not-allowed disabled:opacity-50"
              >
                <SendIcon className="h-3 w-3" />
                {isSubmitting ? 'Import en cours…' : `${confirmLabel} (${validCount})`}
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  )
}
