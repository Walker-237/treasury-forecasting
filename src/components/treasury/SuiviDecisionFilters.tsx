import { RotateCcwIcon } from '../icons'
import type { SensInterbancaire, StatutOps } from '../../lib/interbancaire'

interface SuiviDecisionFiltersProps {
  startDate: string
  endDate: string
  onStartDateChange: (value: string) => void
  onEndDateChange: (value: string) => void
  sensFilter: Set<SensInterbancaire>
  onToggleSens: (sens: SensInterbancaire) => void
  statutFilter: Set<StatutOps>
  onToggleStatut: (statut: StatutOps) => void
  onReset: () => void
}

const SENS_OPTIONS: { id: SensInterbancaire; label: string }[] = [
  { id: 'pib', label: 'Prêts (PIB)' },
  { id: 'eib', label: 'Emprunts (EIB)' },
]

const STATUT_OPTIONS: { id: StatutOps; label: string }[] = [
  { id: 'confirme', label: 'Confirmé' },
  { id: 'non-confirme', label: 'Non confirmé' },
]

/**
 * Filtre latéral de la Synthèse : une période resserre les annexes
 * datées (opérations, échéanciers, réserves, validations, journal) et sert
 * de date "à ce jour" pour la synthèse trésorerie ; le portefeuille titres
 * reste un inventaire complet, seulement daté par la fin de période (voir
 * SuiviDecisionPage). Sens/statut filtrent en plus l'annexe des opérations
 * interbancaires (et le contrôle MT320, qui en dérive).
 *
 * Réplique de RapportGeneralFilters le temps de faire évoluer ce panneau
 * vers les filtres propres au suivi de décision.
 */
export function SuiviDecisionFilters({
  startDate,
  endDate,
  onStartDateChange,
  onEndDateChange,
  sensFilter,
  onToggleSens,
  statutFilter,
  onToggleStatut,
  onReset,
}: SuiviDecisionFiltersProps) {
  return (
    <aside className="flex w-[180px] shrink-0 flex-col gap-4 border-r border-neutral-200 bg-neutral-50 p-3">
      <div className="flex flex-col gap-1.5">
        <span className="text-[9px] font-semibold uppercase tracking-wide text-neutral-500">Période</span>
        <label className="flex flex-col gap-1 text-[10px] font-medium text-neutral-600">
          Du
          <input
            type="date"
            value={startDate}
            onChange={(e) => onStartDateChange(e.target.value)}
            className="rounded border border-neutral-300 bg-white px-2 py-1 text-[10.5px] text-neutral-800 outline-none focus:border-brand-red"
          />
        </label>
        <label className="flex flex-col gap-1 text-[10px] font-medium text-neutral-600">
          Au
          <input
            type="date"
            value={endDate}
            onChange={(e) => onEndDateChange(e.target.value)}
            className="rounded border border-neutral-300 bg-white px-2 py-1 text-[10.5px] text-neutral-800 outline-none focus:border-brand-red"
          />
        </label>
      </div>

      <div className="flex flex-col gap-1.5">
        <span className="text-[9px] font-semibold uppercase tracking-wide text-neutral-500">Opérations — Sens</span>
        {SENS_OPTIONS.map((option) => (
          <label key={option.id} className="flex items-center gap-1.5 text-[10.5px] text-neutral-600">
            <input
              type="checkbox"
              checked={sensFilter.has(option.id)}
              onChange={() => onToggleSens(option.id)}
              className="h-3 w-3 rounded border-neutral-300 bg-white text-brand-red accent-brand-red"
            />
            {option.label}
          </label>
        ))}
      </div>

      <div className="flex flex-col gap-1.5">
        <span className="text-[9px] font-semibold uppercase tracking-wide text-neutral-500">Opérations — Statut</span>
        {STATUT_OPTIONS.map((option) => (
          <label key={option.id} className="flex items-center gap-1.5 text-[10.5px] text-neutral-600">
            <input
              type="checkbox"
              checked={statutFilter.has(option.id)}
              onChange={() => onToggleStatut(option.id)}
              className="h-3 w-3 rounded border-neutral-300 bg-white text-brand-red accent-brand-red"
            />
            {option.label}
          </label>
        ))}
      </div>

      <button
        type="button"
        onClick={onReset}
        className="flex items-center justify-center gap-1.5 rounded border border-brand-red px-2 py-1 text-[10.5px] font-semibold text-brand-red hover:bg-brand-red/10"
      >
        <RotateCcwIcon className="h-3 w-3" />
        Réinitialiser
      </button>
    </aside>
  )
}
