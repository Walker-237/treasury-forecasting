import { useMemo, useState } from 'react'
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { formatDateFr } from './format'

function formatAmount(value: number): string {
  return new Intl.NumberFormat('fr-FR').format(Math.round(value))
}

interface LoanScheduleRow {
  date: string
  numeroEcheance: number | null
  capital: number | null
  interet: number | null
}

/** Un emprunt distinct (un type AIM, par exemple « Emprunt BEAC (AC HEVECAM) ») et son montant emprunté. */
export interface LoanInstitution {
  label: string
  montant: number
}

interface LoanScheduleHistogramProps {
  institutionLabel: string
  loanMontant: number
  schedule: LoanScheduleRow[]
  /**
   * Les emprunts qui composent `loanMontant`, quand il y en a plusieurs. La vue « Par
   * institution » dessine alors une barre par emprunt au lieu d'une seule barre
   * de total. Sans cette liste (un seul emprunt), elle reste une barre unique.
   */
  institutions?: readonly LoanInstitution[]
}

type HistogramView = 'echeance' | 'institution'

const ECHEANCE_TOOLTIP_LABELS: Record<'capital' | 'interet', string> = { capital: 'Capital', interet: 'Intérêt' }

/** Shared row shape for both views, so recharts sees one consistent `data` type regardless of which view is active. */
interface ChartRow {
  label: string
  /** Libellé complet, pour l'infobulle quand l'axe n'a la place que d'une version courte. */
  complet?: string
  capital?: number
  interet?: number
  montant?: number
}

/**
 * Bar chart for a single loan's schedule, toggled between the periodic
 * capital/intérêt due per échéance and a single summary bar for the lending
 * institution. « Par institution » compte une barre par emprunt quand
 * `institutions` en fournit plusieurs (les types AIM : AC HEVECAM, AC SUDCAM…),
 * et une seule barre de total sinon (l'emprunt « autre institution »).
 */

/** « Emprunt BEAC (AC HEVECAM) » → « AC HEVECAM » : six barres ne tiennent pas avec le libellé entier sous l'axe. */
function libelleCourt(label: string): string {
  const m = /^\s*Emprunt\s+BEAC\s*\((.+)\)\s*$/i.exec(label)
  return m ? m[1] : label
}

export function LoanScheduleHistogram({ institutionLabel, loanMontant, schedule, institutions }: LoanScheduleHistogramProps) {
  const [view, setView] = useState<HistogramView>('echeance')

  const echeanceData = useMemo<ChartRow[]>(
    () =>
      schedule
        .filter((r) => r.numeroEcheance !== null)
        .map((r) => ({ label: `N° ${r.numeroEcheance} (${formatDateFr(r.date)})`, capital: r.capital ?? 0, interet: r.interet ?? 0 })),
    [schedule],
  )
  const institutionData = useMemo<ChartRow[]>(
    () =>
      institutions && institutions.length > 0
        ? [...institutions]
            .sort((a, b) => b.montant - a.montant || a.label.localeCompare(b.label, 'fr'))
            .map((i) => ({ label: libelleCourt(i.label), complet: i.label, montant: i.montant }))
        : [{ label: institutionLabel, montant: loanMontant }],
    [institutions, institutionLabel, loanMontant],
  )

  const data: ChartRow[] = view === 'echeance' ? echeanceData : institutionData

  return (
    <div>
      <div className="mb-2 flex items-center justify-end gap-1.5">
        <span className="text-[9px] font-semibold uppercase tracking-wide text-neutral-500">Vue</span>
        <select
          value={view}
          onChange={(e) => setView(e.target.value as HistogramView)}
          className="rounded border border-neutral-300 bg-white px-1.5 py-0.5 text-[9.5px] text-neutral-700 outline-none focus:border-brand-red"
        >
          <option value="echeance">Par échéance</option>
          <option value="institution">Par institution</option>
        </select>
      </div>

      {data.length === 0 ? (
        <p className="py-1.5 text-[10px] italic text-neutral-500">Échéancier vide.</p>
      ) : (
        <ResponsiveContainer width="100%" height={200}>
          <BarChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
            <CartesianGrid strokeDasharray="1 0" stroke="#e1e0d9" vertical={false} />
            <XAxis dataKey="label" tick={{ fontSize: 9, fill: '#898781' }} axisLine={false} tickLine={false} interval={0} />
            <YAxis
              tick={{ fontSize: 9, fill: '#898781' }}
              axisLine={false}
              tickLine={false}
              width={48}
              tickFormatter={(v: number) => formatAmount(v)}
            />
            {view === 'echeance' ? (
              <>
                <Tooltip
                  formatter={(value, name) => [`${formatAmount(Number(value))} XAF`, ECHEANCE_TOOLTIP_LABELS[name as 'capital' | 'interet'] ?? String(name)]}
                  contentStyle={{ background: '#2d2926', border: 'none', borderRadius: 8, fontSize: 10.5 }}
                  itemStyle={{ color: '#ffffff' }}
                  labelStyle={{ color: 'rgba(255,255,255,0.6)' }}
                  cursor={{ fill: 'rgba(17,17,17,0.04)' }}
                />
                <Legend wrapperStyle={{ fontSize: 9.5 }} formatter={(value: string) => ECHEANCE_TOOLTIP_LABELS[value as 'capital' | 'interet'] ?? value} />
                <Bar dataKey="capital" stackId="montant" name="capital" fill="#2d2926" maxBarSize={40} />
                <Bar dataKey="interet" stackId="montant" name="interet" fill="#dd3333" radius={[4, 4, 0, 0]} maxBarSize={40} />
              </>
            ) : (
              <>
                <Tooltip
                  formatter={(value, _name, item) => [
                    `${formatAmount(Number(value))} XAF`,
                    (item.payload as ChartRow).complet ?? 'Montant emprunté',
                  ]}
                  contentStyle={{ background: '#2d2926', border: 'none', borderRadius: 8, fontSize: 10.5 }}
                  itemStyle={{ color: '#ffffff' }}
                  labelStyle={{ color: 'rgba(255,255,255,0.6)' }}
                  cursor={{ fill: 'rgba(17,17,17,0.04)' }}
                />
                <Bar dataKey="montant" name="montant" fill="#a62626" radius={[4, 4, 0, 0]} maxBarSize={56} />
              </>
            )}
          </BarChart>
        </ResponsiveContainer>
      )}
    </div>
  )
}
