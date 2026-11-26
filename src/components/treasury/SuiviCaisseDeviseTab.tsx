import { useMemo, useState } from 'react'
import { ConfirmModal } from '../ConfirmModal'
import { SearchIcon, XIcon } from '../icons'
import { BulkDeleteBar } from './BulkDeleteBar'
import { formatAmount, formatDateFr } from './format'
import { enregistrerEncaisseDevise, supprimerLignesEncaisse } from '../../lib/suiviCaisseStore'
import { useRowSelection } from '../../lib/useRowSelection'
import { usePagination } from '../../lib/usePagination'
import { Pagination } from './Pagination'
import { toastError, toastInfo, toastSuccess } from '../../lib/toast'
import {
  DEVISES_ETRANGERES,
  DEVISE_XAF,
  datePrecedente,
  datesDisponibles,
  type DeviseEtrangere,
  type EncaisseLigne,
} from '../../lib/suiviCaisse'

interface SuiviCaisseDeviseTabProps {
  encaisses: readonly EncaisseLigne[]
  date: string
  /** Rôle DA : consultation uniquement — pas de sélection, pas de saisie, pas de suppression. */
  readOnly?: boolean
}

/** « 40 200 », « 12,5 » ou vide → nombre ; vide → null ; illisible → undefined. */
function lireNombre(saisie: string): number | null | undefined {
  const texte = saisie.replace(/[\s ]/g, '').replace(',', '.')
  if (texte === '') return null
  const n = Number(texte)
  return Number.isFinite(n) ? n : undefined
}

const formater = (valeur: number | undefined) => (valeur === undefined ? '' : valeur.toLocaleString('fr-FR'))

/** Solde en devise saisi à la main, enregistré à la perte du focus (vide = saisie effacée). */
function MontantInput({
  agence,
  devise,
  date,
  valeur,
}: {
  agence: { code: string; agence: string }
  devise: DeviseEtrangere
  date: string
  valeur: number | undefined
}) {
  return (
    <input
      key={`${agence.code}-${devise}-${valeur ?? ''}`}
      defaultValue={formater(valeur)}
      placeholder="—"
      inputMode="decimal"
      aria-label={`${devise} ${agence.agence}`}
      onBlur={(e) => {
        const saisie = lireNombre(e.target.value)
        if (saisie === undefined) {
          e.target.value = formater(valeur)
          return
        }
        if ((saisie ?? undefined) !== valeur) void enregistrerEncaisseDevise(agence, devise, date, saisie)
      }}
      className="w-full min-w-[96px] rounded border border-neutral-200 bg-white px-1.5 py-0.5 text-right tabular-nums placeholder:text-neutral-300 focus:border-brand-red focus:outline-none"
    />
  )
}

export function SuiviCaisseDeviseTab({ encaisses, date, readOnly = false }: SuiviCaisseDeviseTabProps) {
  const [recherche, setRecherche] = useState('')

  const donnees = useMemo(() => {
    const montants = new Map<string, number>()
    for (const l of encaisses) if (l.devise !== DEVISE_XAF) montants.set(`${l.code}|${l.devise}|${l.dateEncaisse}`, l.montant)

    // Chaque devise se compare à sa propre dernière date de saisie antérieure.
    const precedentes = Object.fromEntries(
      DEVISES_ETRANGERES.map((d) => [d, datePrecedente(datesDisponibles(encaisses, d), date)]),
    ) as Record<DeviseEtrangere, string | null>

    // Agences : celles du fichier du jour, plus toute agence ayant déjà une saisie en devise à cette date.
    const agences = new Map<string, string>()
    for (const l of encaisses) {
      if (l.dateEncaisse !== date) continue
      if (l.devise === DEVISE_XAF || !agences.has(l.code)) agences.set(l.code, l.agence)
    }

    const lignes = [...agences]
      .map(([code, agence]) => ({ code, agence }))
      .sort((a, b) => a.agence.localeCompare(b.agence, 'fr') || a.code.localeCompare(b.code))

    const montant = (code: string, devise: DeviseEtrangere, jour: string | null) =>
      jour === null ? undefined : montants.get(`${code}|${devise}|${jour}`)

    const totaux = Object.fromEntries(
      DEVISES_ETRANGERES.map((d) => [
        d,
        {
          precedent: lignes.reduce((t, l) => t + (montant(l.code, d, precedentes[d]) ?? 0), 0),
          jour: lignes.reduce((t, l) => t + (montant(l.code, d, date) ?? 0), 0),
        },
      ]),
    ) as Record<DeviseEtrangere, { precedent: number; jour: number }>

    // Lignes de devise de la journée, par agence : ce que « supprimer » retire.
    const lignesParAgence = new Map<string, string[]>()
    for (const l of encaisses) {
      if (l.devise === DEVISE_XAF || l.dateEncaisse !== date) continue
      lignesParAgence.set(l.code, [...(lignesParAgence.get(l.code) ?? []), l.id])
    }

    return { lignes, precedentes, totaux, montant, lignesParAgence }
  }, [encaisses, date])

  const selection = useRowSelection()
  const [aSupprimer, setASupprimer] = useState<{ code: string; agence: string }[] | null>(null)

  const idsASupprimer = (agences: readonly { code: string }[]) =>
    agences.flatMap((a) => donnees.lignesParAgence.get(a.code) ?? [])

  const demanderSuppression = (agences: { code: string; agence: string }[]) => {
    const avecSoldes = agences.filter((a) => donnees.lignesParAgence.has(a.code))
    if (avecSoldes.length === 0) {
      toastInfo('Aucun solde en devise à supprimer pour cette sélection.', { title: 'Suivi de caisse' })
      return
    }
    setASupprimer(avecSoldes)
  }

  const confirmerSuppression = async () => {
    const cibles = aSupprimer
    setASupprimer(null)
    if (!cibles) return
    try {
      const n = await supprimerLignesEncaisse(idsASupprimer(cibles))
      selection.clear()
      toastSuccess(`${n} solde(s) en devise supprimé(s) du ${formatDateFr(date)}.`, { title: 'Suivi de caisse' })
    } catch (err) {
      toastError(err instanceof Error ? err.message : 'La suppression a échoué.', { title: 'Suivi de caisse' })
    }
  }

  const lignes = useMemo(() => {
    const terme = recherche.trim().toLowerCase()
    if (!terme) return donnees.lignes
    return donnees.lignes.filter((l) => l.agence.toLowerCase().includes(terme) || l.code.includes(terme))
  }, [donnees.lignes, recherche])
  const pagination = usePagination(lignes, 25, 'suivi-caisse-devise')

  return (
    <div className="flex flex-1 flex-col overflow-hidden rounded border border-neutral-200 bg-white">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-neutral-200 px-4 py-2">
        <div className="relative">
          <SearchIcon className="pointer-events-none absolute left-2 top-1/2 h-3 w-3 -translate-y-1/2 text-neutral-400" />
          <input
            value={recherche}
            onChange={(e) => setRecherche(e.target.value)}
            placeholder="Rechercher une agence ou un code"
            className="w-[260px] rounded border border-neutral-300 py-1 pl-7 pr-2 text-[11px]"
          />
        </div>
        <p className="text-[10.5px] text-neutral-500">
          Soldes du {formatDateFr(date)} : chargés depuis le fichier des caisses (bouton d'import) ou saisis ici — le fichier remplace la journée.
        </p>
      </div>

      {!readOnly && (
        <BulkDeleteBar
          count={selection.selectedCount}
          onDelete={() => demanderSuppression(donnees.lignes.filter((l) => selection.isSelected(l.code)))}
          onClear={selection.clear}
          itemLabel="agence(s)"
        />
      )}

      <div className="flex-1 overflow-auto">
        <table className="w-full min-w-[1250px] border-separate border-spacing-0 text-[11px]">
          <thead className="sticky top-0 z-10 text-[10px] uppercase tracking-wide">
            <tr className="bg-neutral-100 text-neutral-600">
              <th rowSpan={2} className="w-8 px-3 py-2">
                {!readOnly && (
                  <input
                    type="checkbox"
                    checked={selection.isAllSelected(lignes.map((l) => l.code))}
                    onChange={() => selection.toggleAll(lignes.map((l) => l.code))}
                    aria-label="Tout sélectionner"
                    className="h-3.5 w-3.5"
                  />
                )}
              </th>
              <th rowSpan={2} className="px-3 py-2 text-left font-semibold">Agence</th>
              <th rowSpan={2} className="px-3 py-2 text-left font-semibold">Code</th>
              {DEVISES_ETRANGERES.map((d) => (
                <th key={d} colSpan={2} className="border-l border-neutral-200 bg-sky-50 px-3 py-1.5 text-center font-semibold text-sky-900">
                  {d}
                </th>
              ))}
              <th rowSpan={2} className="px-3 py-2" />
            </tr>
            <tr className="bg-neutral-100 text-neutral-500">
              {DEVISES_ETRANGERES.flatMap((d) => [
                <th key={`${d}-p`} className="border-l border-neutral-200 px-3 py-1.5 text-right font-medium normal-case">
                  {donnees.precedentes[d] ? formatDateFr(donnees.precedentes[d]) : 'Veille'}
                </th>,
                <th key={`${d}-j`} className="px-3 py-1.5 text-right font-medium normal-case">
                  {formatDateFr(date)}
                </th>,
              ])}
            </tr>
          </thead>
          <tbody>
            <tr className="bg-neutral-200 font-bold">
              <td className="px-3 py-2 uppercase" colSpan={3}>Total réseau</td>
              {DEVISES_ETRANGERES.flatMap((d) => [
                <td key={`${d}-p`} className="border-l border-neutral-300 px-3 py-2 text-right tabular-nums">
                  {formatAmount(donnees.totaux[d].precedent)}
                </td>,
                <td key={`${d}-j`} className="px-3 py-2 text-right tabular-nums">
                  {formatAmount(donnees.totaux[d].jour)}
                </td>,
              ])}
              <td />
            </tr>
            {pagination.pageItems.map((l) => (
              <tr key={l.code} className={selection.isSelected(l.code) ? 'bg-red-50/60' : 'hover:bg-neutral-50'}>
                <td className="border-b border-neutral-100 px-3 py-1.5">
                  {!readOnly && (
                    <input
                      type="checkbox"
                      checked={selection.isSelected(l.code)}
                      onChange={() => selection.toggle(l.code)}
                      aria-label={`Sélectionner ${l.agence}`}
                      className="h-3.5 w-3.5"
                    />
                  )}
                </td>
                <td className="whitespace-nowrap border-b border-neutral-100 px-3 py-1.5 font-medium text-neutral-800">{l.agence}</td>
                <td className="border-b border-neutral-100 px-3 py-1.5 tabular-nums text-neutral-500">{l.code}</td>
                {DEVISES_ETRANGERES.flatMap((d) => {
                  const precedent = donnees.montant(l.code, d, donnees.precedentes[d])
                  return [
                    <td key={`${d}-p`} className="border-b border-l border-neutral-100 px-3 py-1.5 text-right tabular-nums text-neutral-500">
                      {precedent === undefined ? '—' : formatAmount(precedent)}
                    </td>,
                    <td key={`${d}-j`} className="border-b border-neutral-100 px-2 py-1 text-right tabular-nums">
                      {readOnly ? (
                        (() => {
                          const v = donnees.montant(l.code, d, date)
                          return v === undefined ? <span className="text-neutral-300">—</span> : formatAmount(v)
                        })()
                      ) : (
                        <MontantInput agence={l} devise={d} date={date} valeur={donnees.montant(l.code, d, date)} />
                      )}
                    </td>,
                  ]
                })}
                <td className="border-b border-neutral-100 px-2 py-1">
                  {!readOnly && donnees.lignesParAgence.has(l.code) && (
                    <button
                      type="button"
                      onClick={() => demanderSuppression([l])}
                      title={`Supprimer les soldes en devise de ${l.agence}`}
                      aria-label={`Supprimer les soldes en devise de ${l.agence}`}
                      className="rounded border border-red-200 p-1 text-red-600 hover:bg-red-50"
                    >
                      <XIcon className="h-3 w-3" />
                    </button>
                  )}
                </td>
              </tr>
            ))}
            {lignes.length === 0 && (
              <tr>
                <td colSpan={4 + DEVISES_ETRANGERES.length * 2} className="px-3 py-8 text-center text-neutral-500">
                  {donnees.lignes.length === 0
                    ? 'Aucune agence pour cette date : importez d’abord le fichier XAF du jour.'
                    : 'Aucune agence ne correspond à la recherche.'}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <Pagination
        page={pagination.page}
        pageCount={pagination.pageCount}
        pageSize={pagination.pageSize}
        totalCount={pagination.totalCount}
        rangeStart={pagination.rangeStart}
        rangeEnd={pagination.rangeEnd}
        onPageChange={pagination.setPage}
        onPageSizeChange={pagination.setPageSize}
        itemLabel="agences"
      />

      <ConfirmModal
        open={aSupprimer !== null}
        title="Supprimer des soldes en devise"
        description={
          aSupprimer
            ? `Les soldes en devise du ${formatDateFr(date)} de ${aSupprimer.length} agence(s) seront définitivement supprimés${
                aSupprimer.length === 1 ? ` (${aSupprimer[0].agence})` : ''
              }. Les soldes XAF et les autres journées ne sont pas touchés.`
            : ''
        }
        confirmLabel="Supprimer"
        tone="danger"
        onCancel={() => setASupprimer(null)}
        onConfirm={() => void confirmerSuppression()}
      />
    </div>
  )
}
