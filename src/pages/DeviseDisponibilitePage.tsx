import { useMemo, useState } from 'react'
import { PageHeader } from '../components/treasury/PageHeader'
import { formatDateFr } from '../components/treasury/format'
import { SearchIcon } from '../components/icons'
import { useEncaisses } from '../lib/suiviCaisseStore'
import { DEVISES_ETRANGERES, type DeviseEtrangere } from '../lib/suiviCaisse'
import { construireDisponibiliteDevise, datesDisponibiliteDevise, LIBELLE_NIVEAU, type NiveauDisponibilite } from '../lib/deviseDisponibilite'

const BADGE_CLASSES: Record<NiveauDisponibilite, string> = {
  Indisponible: 'border-neutral-200 bg-neutral-50 text-neutral-400',
  Faible: 'border-amber-200 bg-amber-50 text-amber-700',
  Moyen: 'border-sky-200 bg-sky-50 text-sky-700',
  Eleve: 'border-emerald-200 bg-emerald-50 text-emerald-700',
}

function NiveauBadge({ niveau }: { niveau: NiveauDisponibilite }) {
  return (
    <span
      className={`inline-flex items-center justify-center rounded-full border px-2 py-0.5 text-[9.5px] font-semibold uppercase tracking-wide ${BADGE_CLASSES[niveau]}`}
    >
      {LIBELLE_NIVEAU[niveau]}
    </span>
  )
}

/**
 * Disponibilité des devises par agence — réservée au rôle "Devise" (et à
 * l'Administrateur). Montre UNIQUEMENT un niveau relatif (Faible / Moyen /
 * Élevé / Indisponible) par agence et par devise, jamais un montant ni un
 * total : voir lib/deviseDisponibilite.ts pour comment ce niveau est calculé
 * sans jamais rendre un chiffre devinable. Rien d'autre sur cette page — ni
 * export, ni historique : le dashboard complet (avec montants) reste réservé
 * à DevisePage. La recherche ci-dessous ne filtre que la liste affichée, elle
 * ne révèle aucune donnée supplémentaire.
 */
export function DeviseDisponibilitePage() {
  const encaisses = useEncaisses()
  const [dateChoisie, setDateChoisie] = useState<string | null>(null)
  const [recherche, setRecherche] = useState('')

  const dates = useMemo(() => datesDisponibiliteDevise(encaisses), [encaisses])
  const date = dateChoisie && dates.includes(dateChoisie) ? dateChoisie : (dates[0] ?? null)

  const parDevise = useMemo(() => {
    if (!date) return null
    return Object.fromEntries(
      DEVISES_ETRANGERES.map((devise) => [devise, construireDisponibiliteDevise(encaisses, devise, date)]),
    ) as Record<DeviseEtrangere, ReturnType<typeof construireDisponibiliteDevise>>
  }, [encaisses, date])

  const agences = useMemo(() => {
    if (!parDevise) return []
    const parCode = new Map<string, string>()
    for (const devise of DEVISES_ETRANGERES) {
      for (const ligne of parDevise[devise]) parCode.set(ligne.code, ligne.agence)
    }
    return [...parCode].map(([code, agence]) => ({ code, agence })).sort((a, b) => a.agence.localeCompare(b.agence, 'fr'))
  }, [parDevise])

  const agencesAffichees = useMemo(() => {
    const terme = recherche.trim().toLowerCase()
    if (!terme) return agences
    return agences.filter((a) => a.agence.toLowerCase().includes(terme) || a.code.includes(terme))
  }, [agences, recherche])

  return (
    <div className="flex flex-1 flex-col overflow-hidden bg-white/60">
      <PageHeader title="Disponibilité devises" badge="Devise" />

      {date === null || parDevise === null ? (
        <div className="flex flex-1 items-center justify-center p-8 text-center text-[11px] text-neutral-500">
          Aucune donnée de devise pour l'instant.
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-3 border-b border-neutral-200 bg-neutral-50 px-4 py-1.5">
            <div className="relative">
              <SearchIcon className="pointer-events-none absolute left-2 top-1/2 h-3 w-3 -translate-y-1/2 text-neutral-400" />
              <input
                value={recherche}
                onChange={(e) => setRecherche(e.target.value)}
                placeholder="Rechercher une agence ou un code"
                className="w-[260px] rounded border border-neutral-300 bg-white py-1 pl-7 pr-2 text-[11px] outline-none focus:border-brand-red"
              />
            </div>

            <div className="flex items-center gap-2">
              <span className="text-[10px] font-semibold uppercase tracking-wide text-neutral-500">Journée</span>
              <select
                value={date}
                onChange={(e) => setDateChoisie(e.target.value)}
                className="rounded border border-neutral-300 bg-white px-2 py-1 text-[11px] text-neutral-800 outline-none focus:border-brand-red"
              >
                {dates.map((d) => (
                  <option key={d} value={d}>
                    {formatDateFr(d)}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="flex-1 overflow-auto p-4">
            <div className="overflow-hidden rounded-lg border border-neutral-200 bg-white">
              <table className="w-full text-left text-[11px]">
                <thead className="bg-neutral-50 text-[9.5px] uppercase tracking-wide text-neutral-500">
                  <tr>
                    <th className="px-3 py-2 font-semibold">Agence</th>
                    {DEVISES_ETRANGERES.map((devise) => (
                      <th key={devise} className="px-3 py-2 text-center font-semibold">
                        {devise}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-100">
                  {agencesAffichees.length === 0 ? (
                    <tr>
                      <td colSpan={DEVISES_ETRANGERES.length + 1} className="px-3 py-6 text-center text-neutral-400">
                        {agences.length === 0 ? 'Aucune agence avec une devise connue.' : 'Aucune agence ne correspond à la recherche.'}
                      </td>
                    </tr>
                  ) : (
                    agencesAffichees.map((a) => (
                      <tr key={a.code}>
                        <td className="px-3 py-2 font-medium text-neutral-800">{a.agence}</td>
                        {DEVISES_ETRANGERES.map((devise) => {
                          const niveau = parDevise[devise].find((l) => l.code === a.code)?.niveau ?? 'Indisponible'
                          return (
                            <td key={devise} className="px-3 py-2 text-center">
                              <NiveauBadge niveau={niveau} />
                            </td>
                          )
                        })}
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  )
}
