import { useMemo } from 'react'
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import type { OperationInterbancaire } from '../../lib/interbancaire'

function formatAmount(value: number): string {
  return new Intl.NumberFormat('fr-FR').format(Math.round(value))
}

/**
 * "BICECCMCM" -> "BICEC", "ATCRCMCM" -> "ATCR": every counterparty BIC here
 * carries Cameroon's "CM" country code inline before the location/branch
 * suffix — truncating at its first occurrence leaves a clean bank label
 * without hardcoding a fixed prefix length (per the user's own rule).
 */
function shortContrepartie(bic: string): string {
  const idx = bic.indexOf('CM')
  return idx > 0 ? bic.slice(0, idx) : bic
}

export interface ContrepartieBar {
  contrepartie: string
  pib: number
  eib: number
}

/** Montant total par contrepartie courte, empilé Prêts (PIB) / Emprunts (EIB) — utilisé par le graphe et par l'export Excel/PDF. */
export function groupByContrepartie(rows: OperationInterbancaire[]): ContrepartieBar[] {
  const byContrepartie = new Map<string, ContrepartieBar>()
  for (const op of rows) {
    const key = shortContrepartie(op.contrepartieBic)
    const entry = byContrepartie.get(key) ?? { contrepartie: key, pib: 0, eib: 0 }
    entry[op.sens] += op.montant
    byContrepartie.set(key, entry)
  }
  return Array.from(byContrepartie.values()).sort((a, b) => b.pib + b.eib - (a.pib + a.eib))
}

interface ContrepartieHistogramProps {
  rows: OperationInterbancaire[]
}

const TOOLTIP_LABELS: Record<'pib' | 'eib', string> = { pib: 'Prêts (PIB)', eib: 'Emprunts (EIB)' }

/** Montant total par contrepartie, empilé Prêts (PIB) / Emprunts (EIB) — remplace la liste ligne par ligne des opérations. */
export function ContrepartieHistogram({ rows }: ContrepartieHistogramProps) {
  const data = useMemo(() => groupByContrepartie(rows), [rows])

  if (data.length === 0) {
    return <p className="py-1.5 text-[10px] italic text-neutral-500">Aucune opération interbancaire.</p>
  }

  return (
    <ResponsiveContainer width="100%" height={220}>
      <BarChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
        <CartesianGrid strokeDasharray="1 0" stroke="#e1e0d9" vertical={false} />
        <XAxis dataKey="contrepartie" tick={{ fontSize: 9, fill: '#898781' }} axisLine={false} tickLine={false} />
        <YAxis
          tick={{ fontSize: 9, fill: '#898781' }}
          axisLine={false}
          tickLine={false}
          width={48}
          tickFormatter={(v: number) => formatAmount(v)}
        />
        <Tooltip
          formatter={(value, name) => [`${formatAmount(Number(value))} XAF`, TOOLTIP_LABELS[name as 'pib' | 'eib'] ?? String(name)]}
          contentStyle={{ background: '#2d2926', border: 'none', borderRadius: 8, fontSize: 10.5 }}
          itemStyle={{ color: '#ffffff' }}
          labelStyle={{ color: 'rgba(255,255,255,0.6)' }}
          cursor={{ fill: 'rgba(17,17,17,0.04)' }}
        />
        <Legend wrapperStyle={{ fontSize: 9.5 }} formatter={(value: string) => TOOLTIP_LABELS[value as 'pib' | 'eib'] ?? value} />
        <Bar dataKey="pib" stackId="montant" name="pib" fill="#2d2926" maxBarSize={40} />
        <Bar dataKey="eib" stackId="montant" name="eib" fill="#9a9a9a" radius={[4, 4, 0, 0]} maxBarSize={40} />
      </BarChart>
    </ResponsiveContainer>
  )
}
