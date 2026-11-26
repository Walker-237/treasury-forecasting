import { useMemo, useState } from 'react'
import { SearchIcon, XIcon } from '../icons'
import { formatDateFr } from './format'
import { COULEURS_DEVISES, PERIODES, type Periode } from '../../lib/deviseDashboard'
import { DEVISES_ETRANGERES, type DeviseEtrangere } from '../../lib/suiviCaisse'

interface DeviseFiltresProps {
  dates: readonly string[]
  date: string
  onDate: (date: string) => void
  devises: readonly DeviseEtrangere[]
  onDevises: (devises: DeviseEtrangere[]) => void
  periode: Periode
  onPeriode: (periode: Periode) => void
  /** Date de départ quand la période est « Depuis une date… » (AAAA-MM-JJ). */
  depuis: string
  onDepuis: (date: string) => void
  agences: readonly { code: string; agence: string }[]
  code: string | null
  onCode: (code: string | null) => void
}

/** Recherche d'agence : on tape, on choisit dans la liste ; l'agence retenue s'affiche en pastille avec sa croix. */
function RechercheAgence({
  agences,
  code,
  onCode,
}: {
  agences: readonly { code: string; agence: string }[]
  code: string | null
  onCode: (code: string | null) => void
}) {
  const [terme, setTerme] = useState('')
  const [ouvert, setOuvert] = useState(false)

  const choisie = code ? agences.find((a) => a.code === code) : undefined
  const propositions = useMemo(() => {
    const t = terme.trim().toLowerCase()
    return agences.filter((a) => !t || a.agence.toLowerCase().includes(t) || a.code.includes(t)).slice(0, 8)
  }, [agences, terme])

  if (code !== null) {
    return (
      <span className="flex items-center gap-1.5 rounded border border-brand-red/40 bg-brand-red/5 px-2 py-1 text-[11px] font-medium text-neutral-800">
        {choisie?.agence ?? code}
        <button
          type="button"
          onClick={() => onCode(null)}
          aria-label="Retirer le filtre par agence"
          title="Retirer le filtre par agence"
          className="text-neutral-500 hover:text-brand-red"
        >
          <XIcon className="h-3 w-3" />
        </button>
      </span>
    )
  }

  return (
    <div className="relative">
      <SearchIcon className="pointer-events-none absolute left-2 top-1/2 h-3 w-3 -translate-y-1/2 text-neutral-400" />
      <input
        value={terme}
        onChange={(e) => {
          setTerme(e.target.value)
          setOuvert(true)
        }}
        onFocus={() => setOuvert(true)}
        onBlur={() => setOuvert(false)}
        placeholder="Toutes les agences — rechercher…"
        aria-label="Rechercher une agence"
        className="w-[250px] rounded border border-neutral-300 bg-white py-1 pl-7 pr-2 text-[11px]"
      />
      {ouvert && (
        <div className="absolute z-30 mt-1 max-h-60 w-[300px] overflow-auto rounded border border-neutral-200 bg-white shadow-md">
          {propositions.length === 0 ? (
            <p className="px-2 py-1.5 text-[10.5px] text-neutral-400">Aucune agence ne correspond.</p>
          ) : (
            propositions.map((a) => (
              <button
                key={a.code}
                type="button"
                // mouseDown avant le blur du champ : sans cela la liste se ferme avant que le clic n'arrive.
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  onCode(a.code)
                  setTerme('')
                  setOuvert(false)
                }}
                className="flex w-full items-center justify-between px-2 py-1.5 text-left text-[11px] hover:bg-neutral-50"
              >
                <span className="font-medium text-neutral-800">{a.agence}</span>
                <span className="text-[9.5px] text-neutral-400">{a.code}</span>
              </button>
            ))
          )}
        </div>
      )}
    </div>
  )
}

/**
 * Une seule rangée de filtres au-dessus de tous les graphiques : la journée, les devises,
 * la période des courbes et l'agence. Tout ce que la page affiche se recalcule sur la même tranche.
 */
export function DeviseFiltres({ dates, date, onDate, devises, onDevises, periode, onPeriode, depuis, onDepuis, agences, code, onCode }: DeviseFiltresProps) {
  const basculer = (d: DeviseEtrangere) => {
    const active = devises.includes(d)
    // Au moins une devise reste choisie : un tableau de bord sans aucune devise n'aurait rien à montrer.
    if (active && devises.length === 1) return
    onDevises(DEVISES_ETRANGERES.filter((x) => (x === d ? !active : devises.includes(x))))
  }

  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-neutral-200 bg-white px-4 py-2">
      <label className="flex items-center gap-2 text-[11px] text-neutral-600">
        Journée
        <select
          value={date}
          onChange={(e) => onDate(e.target.value)}
          className="rounded border border-neutral-300 bg-white px-2 py-1 text-[11px] font-medium text-neutral-800"
        >
          {dates.map((d) => (
            <option key={d} value={d}>
              {formatDateFr(d)}
            </option>
          ))}
        </select>
      </label>

      <div className="flex items-center gap-1.5" role="group" aria-label="Devises">
        <span className="text-[11px] text-neutral-600">Devises</span>
        {DEVISES_ETRANGERES.map((d) => {
          const active = devises.includes(d)
          return (
            <button
              key={d}
              type="button"
              onClick={() => basculer(d)}
              aria-pressed={active}
              className={`flex items-center gap-1.5 rounded border px-2 py-1 text-[10.5px] font-semibold transition ${
                active ? 'border-neutral-800 bg-white text-neutral-900' : 'border-neutral-200 bg-neutral-50 text-neutral-400'
              }`}
            >
              <span
                className="inline-block h-2 w-2 rounded-full"
                style={{ backgroundColor: active ? COULEURS_DEVISES[d] : '#d8d6ce' }}
                aria-hidden
              />
              {d}
            </button>
          )
        })}
      </div>

      <div className="flex items-center gap-2 text-[11px] text-neutral-600">
        <label htmlFor="devise-periode">Période</label>
        <select
          id="devise-periode"
          value={periode}
          onChange={(e) => onPeriode(e.target.value as Periode)}
          title="Période des courbes d'évolution et de la rotation, jusqu'à la journée choisie"
          className="rounded border border-neutral-300 bg-white px-2 py-1 text-[11px] font-medium text-neutral-800"
        >
          {PERIODES.map((p) => (
            <option key={p.valeur} value={p.valeur}>
              {p.libelle}
            </option>
          ))}
        </select>
        {periode === 'depuis' && (
          <input
            type="date"
            value={depuis}
            min={dates[dates.length - 1]}
            max={date}
            onChange={(e) => onDepuis(e.target.value)}
            aria-label="Date de départ de la période"
            className="rounded border border-neutral-300 bg-white px-2 py-1 text-[11px] text-neutral-800"
          />
        )}
      </div>

      <div className="flex items-center gap-2 text-[11px] text-neutral-600">
        Agence
        <RechercheAgence agences={agences} code={code} onCode={onCode} />
      </div>
    </div>
  )
}
