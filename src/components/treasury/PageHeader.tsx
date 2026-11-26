import { DownloadIcon, PrinterIcon } from '../icons'

interface PageHeaderProps {
  title: string
  badge: string
  /** When provided, wires the "Imprimer" button to this handler. Omit to leave it inert (most pages print per-record via their own row actions instead). */
  onPrint?: () => void
  /** When provided, renders the "Exporter XLS" button and wires it to this handler. Omit to hide the button entirely. */
  onExport?: () => void
  /** When provided, renders an "Exporter PDF" button and wires it to this handler. Omit to hide the button entirely. */
  onExportPdf?: () => void
}

export function PageHeader({ title, badge, onPrint, onExport, onExportPdf }: PageHeaderProps) {
  return (
    <>
    <div className="flex items-center justify-between gap-4 bg-white px-4 py-1.5">
      <div className="flex items-center gap-2.5">
        <h1 className="text-[13px] font-bold uppercase tracking-wide text-neutral-900">{title}</h1>
        <span className="rounded-[3px] bg-brand-red px-[6px] py-[1px] text-[8px] font-bold uppercase tracking-wide text-white">
          {badge}
        </span>
      </div>

      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={onPrint}
          className="flex items-center gap-1 rounded border border-neutral-300 px-2.5 py-1 text-[11px] font-medium text-neutral-700 hover:bg-neutral-50"
        >
          <PrinterIcon className="h-3 w-3" />
          Imprimer
        </button>
        {onExportPdf && (
          <button
            type="button"
            onClick={onExportPdf}
            className="flex items-center gap-1 rounded border border-neutral-300 px-2.5 py-1 text-[11px] font-medium text-neutral-700 hover:bg-neutral-50"
          >
            <DownloadIcon className="h-3 w-3" />
            Exporter PDF
          </button>
        )}
        {onExport && (
          <button
            type="button"
            onClick={onExport}
            className="flex items-center gap-1 rounded bg-brand-red px-3 py-1 text-[11px] font-semibold text-white hover:bg-brand-red-dark"
          >
            <DownloadIcon className="h-3 w-3" />
            Exporter XLS
          </button>
        )}
      </div>
    </div>
    {/* Filet patrimonial : la frise de motifs sert de règle de séparation,
        exactement comme en tête et en pied du papier à en-tête (§5). */}
    <div className="heritage-rule h-[6px] shrink-0 border-b border-neutral-200" aria-hidden />
    </>
  )
}
