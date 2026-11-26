import { useState } from 'react'
import { formatAmount } from './format'
import { LockIcon, XIcon } from '../icons'
import type { EditRecord } from './types'

export type CellVariant = 'light' | 'summary' | 'total' | 'reserve' | 'alert' | 'predicted'

/* Charte Demo Bank §3 : le rouge signale le négatif. Les bandes de
   sous-total/total passent au vert DFT (cf. --color-brand-green), couleur
   confirmée sur le classeur de référence de la Direction Financière
   Trésorerie. L'ocre reste réservé aux motifs patrimoniaux. « predicted »
   n'existe pas dans ce classeur de référence — fond blanc identique aux
   cellules réelles (« light »), mais texte violet : une valeur devinée par
   un modèle doit rester lisible comme une valeur normale d'un coup d'œil,
   tout en restant non confondable avec une valeur réelle au survol (voir
   PredictionDashboardPage, ex-ProjectionTestPage). */
// Negative amounts are always red, whatever the row: brand red on light
// cells, a brighter red on the dark total/reserve rows so it stays legible.
const VALUE_COLOR: Record<CellVariant, { negative: string; positive: string }> = {
  light: { negative: 'text-brand-red', positive: 'text-ink' },
  summary: { negative: 'text-brand-red', positive: 'text-ink' },
  total: { negative: 'text-red-400', positive: 'text-white' },
  reserve: { negative: 'text-red-400', positive: 'text-neutral-300' },
  // The "alert" band always shows white text — it's the background that
  // flips (see ALERT_BG below), not the text color.
  alert: { negative: 'text-white', positive: 'text-white' },
  predicted: { negative: 'text-brand-red', positive: 'text-purple-700' },
}

// The "alert" band (Écart sur réserve obligatoire) flips background by sign:
// green for a positive écart, red for a negative one — text stays white.
const ALERT_BG = {
  negative: 'bg-brand-red border border-brand-red-dark',
  positive: 'bg-status-online border border-green-700',
}

const CELL_BG: Record<CellVariant, string> = {
  light: 'bg-white border border-neutral-200',
  summary: 'bg-summary-cell border border-neutral-300',
  total: 'bg-brand-green border border-brand-green-dark',
  reserve: 'bg-brand-green border border-brand-green-dark',
  alert: 'bg-status-online border border-green-700',
  predicted: 'bg-white border border-purple-300',
}

interface AmountCellProps {
  value: number
  variant: CellVariant
  editable?: boolean
  onChange?: (value: number) => void
  onClick?: () => void
  lastEdit?: EditRecord | null
  /**
   * Predicted cells only: the real value for this same day, shown on hover
   * so the guess can be checked against reality without leaving the cell.
   * `undefined` means "not a predicted cell" (no tooltip at all); `null`
   * means "predicted, but the source file has no real value for this date"
   * (tooltip renders explicitly as "no data" rather than a misleading 0).
   */
  compareReal?: number | null
  /**
   * Rubrique + date shown as the tooltip's first line — without it, a
   * tooltip floating above a dense grid (it renders above the hovered cell
   * and can visually overlap the row above) is easy to misread as belonging
   * to a neighboring row instead of the one actually hovered.
   */
  tooltipLabel?: string
  /**
   * Overrides the variant's background/text with a yellow "last day of the
   * constitution période" flag — see "Solde de clôture BEAC" in
   * ClosingBalanceSection, highlighted on a column whose date is some
   * réserve période's `fin`.
   */
  highlighted?: boolean
  /**
   * Set when this cell is non-editable specifically because the row is
   * locked to another entry path (e.g. agency-only rows — see
   * CashFlowRow.agencyOnly) rather than just "this table happens to be
   * read-only" — shown as a lock badge + tooltip so it reads as
   * intentional, not a rendering glitch.
   */
  lockedTooltip?: string
  /**
   * This cell currently holds a manual override on an otherwise-forecastable
   * exploitation row — shows a small "x" so the Super Trésorier can delete
   * the override and let the live prediction show through again (see
   * clearOverride in useCashFlowData.ts). Independent of `editable`: a
   * cleared cell is still editable afterwards, just back to showing purple.
   */
  clearable?: boolean
  onClear?: () => void
}

const MONO_FONT = {
  fontFamily: "'JetBrains Mono', ui-monospace, 'SFMono-Regular', Menlo, Consolas, monospace",
  letterSpacing: '-0.2px',
}

function formatEditTimestamp(iso: string) {
  return new Date(iso).toLocaleString('fr-FR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

function editTooltip(lastEdit: EditRecord) {
  const previous = lastEdit.previousValue === null ? '—' : formatAmount(lastEdit.previousValue)
  return `Dernière modification par ${lastEdit.modifiedBy} le ${formatEditTimestamp(lastEdit.modifiedAt)}\n${previous} → ${formatAmount(lastEdit.newValue)}`
}

export function AmountCell({
  value,
  variant,
  editable = false,
  onChange,
  onClick,
  lastEdit,
  compareReal,
  tooltipLabel,
  highlighted,
  lockedTooltip,
  clearable,
  onClear,
}: AmountCellProps) {
  // `editable` already gates everything below (input vs. plain button), so
  // a caller can make a whole table read-only just by not passing it —
  // see CashFlowTable's `readOnly` prop.
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(String(value))

  const colors = VALUE_COLOR[variant]
  // Same truncation as formatAmount, so a value displayed as "-" is never coloured as negative.
  const isNegative = Math.trunc(value) < 0
  const valueColorClass = highlighted ? 'text-neutral-900' : isNegative ? colors.negative : colors.positive
  const bgClass = highlighted
    ? 'bg-amber-300 border border-amber-500'
    : variant === 'alert'
      ? isNegative
        ? ALERT_BG.negative
        : ALERT_BG.positive
      : CELL_BG[variant]

  if (editable && editing) {
    return (
      <input
        type="number"
        autoFocus
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={() => {
          setEditing(false)
          const parsed = Number(draft)
          if (!Number.isNaN(parsed)) onChange?.(parsed)
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter') event.currentTarget.blur()
          if (event.key === 'Escape') {
            setDraft(String(value))
            setEditing(false)
          }
        }}
        style={MONO_FONT}
        className={`w-full px-1 py-1.5 text-center text-[11px] font-semibold outline-2 outline-brand-red ${bgClass} ${valueColorClass}`}
      />
    )
  }

  const interactive = editable || !!onClick
  const activate = () => {
    if (onClick) {
      onClick()
      return
    }
    setDraft(String(value))
    setEditing(true)
  }

  return (
    // A real <button> can't contain the nested clear "x" <button> below (invalid
    // HTML), so this is a div with the same role/keyboard semantics instead.
    <div
      role={interactive ? 'button' : undefined}
      tabIndex={interactive ? 0 : undefined}
      onClick={interactive ? activate : undefined}
      onKeyDown={
        interactive
          ? (event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault()
                activate()
              }
            }
          : undefined
      }
      title={lockedTooltip ?? (compareReal === undefined && lastEdit ? editTooltip(lastEdit) : undefined)}
      style={MONO_FONT}
      className={`group relative flex min-w-0 items-center justify-center overflow-hidden whitespace-nowrap px-1 py-1.5 text-center text-[11px] font-semibold outline-none ${bgClass} ${valueColorClass} ${
        interactive ? 'cursor-pointer hover:brightness-95' : 'cursor-default'
      }`}
    >
      {variant === 'predicted' && Math.trunc(value) === 0 ? '0' : formatAmount(value)}
      {clearable && onClear && (
        <button
          type="button"
          title="Effacer la saisie manuelle — la case redevient une prévision"
          onClick={(event) => {
            event.stopPropagation()
            onClear()
          }}
          className="absolute left-0.5 top-0.5 flex h-3 w-3 items-center justify-center rounded-full bg-neutral-900/70 text-white opacity-0 transition-opacity hover:bg-brand-red group-hover:opacity-100"
        >
          <XIcon aria-hidden="true" className="h-2 w-2" />
        </button>
      )}
      {lockedTooltip && (
        <LockIcon
          aria-hidden="true"
          className={`absolute right-0.5 top-0.5 h-2 w-2 ${highlighted ? 'text-neutral-700' : 'text-neutral-400'}`}
        />
      )}
      {lastEdit && compareReal === undefined && (
        <span
          aria-hidden="true"
          className="absolute right-0.5 top-0.5 h-1.5 w-1.5 rounded-full bg-brand-red ring-1 ring-white"
        />
      )}
      {compareReal !== undefined && (
        <div
          role="tooltip"
          className="pointer-events-none absolute left-1/2 top-full z-40 mt-2.5 hidden -translate-x-1/2 flex-col gap-0.5 whitespace-nowrap rounded bg-neutral-900 px-2 py-1.5 text-left shadow-[0_4px_16px_rgba(0,0,0,0.45)] ring-1 ring-white/10 group-hover:flex"
          style={MONO_FONT}
        >
          {tooltipLabel && (
            <span className="mb-0.5 border-b border-white/15 pb-0.5 text-[9px] font-semibold uppercase tracking-wide text-white/50">
              {tooltipLabel}
            </span>
          )}
          {compareReal === null ? (
            <span className="text-[10px] font-semibold text-neutral-400">Réel : aucune donnée</span>
          ) : (
            <span className="text-[10px] font-semibold text-emerald-400">Réel : {formatAmount(compareReal)}</span>
          )}
          <span className="text-[10px] font-semibold text-purple-300">Prédit : {formatAmount(value)}</span>
          {/* Pointer arrow — pins the tooltip to the exact cell it belongs to, so it can't be mistaken for the row above's. */}
          <span
            aria-hidden="true"
            className="absolute left-1/2 top-0 h-2 w-2 -translate-x-1/2 -translate-y-1/2 rotate-45 bg-neutral-900"
          />
        </div>
      )}
    </div>
  )
}
