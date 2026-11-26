import { useMemo, useState } from 'react'
import { ConfirmModal } from '../ConfirmModal'
import { XIcon } from '../icons'
import { BulkDeleteBar } from './BulkDeleteBar'
import { formatAmount, formatDateFr } from './format'
import { supprimerJournees } from '../../lib/suiviCaisseStore'
import { useRowSelection } from '../../lib/useRowSelection'
import { usePagination } from '../../lib/usePagination'
import { Pagination } from './Pagination'
import { toastError, toastSuccess } from '../../lib/toast'
import { DEVISE_XAF, type EncaisseLigne } from '../../lib/suiviCaisse'

interface SuiviCaisseJourneesProps {
  open: boolean
  onClose: () => void
  encaisses: readonly EncaisseLigne[]
}

interface Journee {
  date: string
  agencesXaf: number
  totalXaf: number
  soldesDevise: number
  commentaires: number
  fichiers: string[]
}

/**
 * Journées importées, avec suppression d'une ou de plusieurs à la fois — le recours
 * quand une semaine entière a été chargée avec le mauvais fichier. Supprimer une
 * journée retire tout ce qui s'y rattache : encaisses XAF, soldes en devise et
 * commentaires.
 */
export function SuiviCaisseJournees({ open, onClose, encaisses }: SuiviCaisseJourneesProps) {
  const selection = useRowSelection()
  const [aSupprimer, setASupprimer] = useState<Journee[] | null>(null)
  const [enCours, setEnCours] = useState(false)

  const journees = useMemo<Journee[]>(() => {
    const parDate = new Map<string, Journee>()
    for (const l of encaisses) {
      const j = parDate.get(l.dateEncaisse) ?? { date: l.dateEncaisse, agencesXaf: 0, totalXaf: 0, soldesDevise: 0, commentaires: 0, fichiers: [] }
      if (l.devise === DEVISE_XAF) {
        j.agencesXaf += 1
        j.totalXaf += l.montant
      } else {
        j.soldesDevise += 1
      }
      if (l.commentaire) j.commentaires += 1
      if (l.fichierSource && !j.fichiers.includes(l.fichierSource)) j.fichiers.push(l.fichierSource)
      parDate.set(l.dateEncaisse, j)
    }
    return [...parDate.values()].sort((a, b) => b.date.localeCompare(a.date))
  }, [encaisses])

  const pagination = usePagination(journees, 10, 'suivi-caisse-journees')

  if (!open) return null

  const dates = journees.map((j) => j.date)

  const confirmer = async () => {
    const cibles = aSupprimer
    setASupprimer(null)
    if (!cibles || enCours) return
    setEnCours(true)
    try {
      const { journees: nb, lignes } = await supprimerJournees(cibles.map((j) => j.date))
      selection.clear()
      toastSuccess(`${nb} journée(s) supprimée(s) (${lignes} ligne(s)).`, { title: 'Suivi de caisse' })
    } catch (err) {
      toastError(err instanceof Error ? err.message : 'La suppression a échoué.', { title: 'Suivi de caisse' })
    } finally {
      setEnCours(false)
    }
  }

  return (
    <div className="flex flex-col overflow-hidden rounded border border-neutral-200 bg-white">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-neutral-200 px-4 py-3">
        <div>
          <h2 className="text-[12px] font-bold uppercase tracking-wide text-neutral-900">Journées importées</h2>
          <p className="mt-1 text-[10.5px] text-neutral-500">
            Cochez une ou plusieurs journées pour les supprimer. Tout ce qui s'y rattache disparaît : encaisses XAF, soldes en devise et commentaires.
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="rounded border border-neutral-300 p-1.5 text-neutral-500 hover:bg-neutral-50"
          aria-label="Fermer"
        >
          <XIcon className="h-3 w-3" />
        </button>
      </div>

      <BulkDeleteBar
        count={selection.selectedCount}
        onDelete={() => setASupprimer(journees.filter((j) => selection.isSelected(j.date)))}
        onClear={selection.clear}
        itemLabel="journée(s)"
      />

      <div className="max-h-[280px] overflow-auto">
        <table className="w-full text-left text-[10.5px]">
          <thead className="sticky top-0 z-10 bg-neutral-50 text-[9.5px] uppercase tracking-wide text-neutral-500">
            <tr>
              <th className="w-8 px-3 py-2">
                <input
                  type="checkbox"
                  checked={selection.isAllSelected(dates)}
                  onChange={() => selection.toggleAll(dates)}
                  aria-label="Tout sélectionner"
                  className="h-3.5 w-3.5"
                />
              </th>
              <th className="px-3 py-2 font-semibold">Journée</th>
              <th className="px-3 py-2 text-right font-semibold">Agences XAF</th>
              <th className="px-3 py-2 text-right font-semibold">Total XAF</th>
              <th className="px-3 py-2 text-right font-semibold">Soldes en devise</th>
              <th className="px-3 py-2 text-right font-semibold">Commentaires</th>
              <th className="px-3 py-2 font-semibold">Fichier(s)</th>
              <th className="px-3 py-2" />
            </tr>
          </thead>
          <tbody className="divide-y divide-neutral-100">
            {journees.length === 0 ? (
              <tr>
                <td colSpan={8} className="px-3 py-4 text-neutral-400">Aucune journée importée.</td>
              </tr>
            ) : (
              pagination.pageItems.map((j) => (
                <tr key={j.date} className={selection.isSelected(j.date) ? 'bg-red-50/60' : ''}>
                  <td className="px-3 py-1.5">
                    <input
                      type="checkbox"
                      checked={selection.isSelected(j.date)}
                      onChange={() => selection.toggle(j.date)}
                      aria-label={`Sélectionner le ${formatDateFr(j.date)}`}
                      className="h-3.5 w-3.5"
                    />
                  </td>
                  <td className="px-3 py-1.5 font-semibold text-neutral-800">{formatDateFr(j.date)}</td>
                  <td className="px-3 py-1.5 text-right tabular-nums">{j.agencesXaf}</td>
                  <td className="px-3 py-1.5 text-right tabular-nums">{formatAmount(j.totalXaf)}</td>
                  <td className="px-3 py-1.5 text-right tabular-nums">{j.soldesDevise}</td>
                  <td className="px-3 py-1.5 text-right tabular-nums">{j.commentaires}</td>
                  <td className="px-3 py-1.5 text-neutral-500">{j.fichiers.join(', ') || '—'}</td>
                  <td className="px-2 py-1">
                    <button
                      type="button"
                      onClick={() => setASupprimer([j])}
                      title={`Supprimer la journée du ${formatDateFr(j.date)}`}
                      aria-label={`Supprimer la journée du ${formatDateFr(j.date)}`}
                      className="rounded border border-red-200 p-1 text-red-600 hover:bg-red-50"
                    >
                      <XIcon className="h-3 w-3" />
                    </button>
                  </td>
                </tr>
              ))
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
        itemLabel="journées"
      />

      <ConfirmModal
        open={aSupprimer !== null}
        title="Supprimer des journées"
        description={
          aSupprimer
            ? `${aSupprimer.length} journée(s) seront définitivement supprimées : ${aSupprimer
                .slice(0, 6)
                .map((j) => formatDateFr(j.date))
                .join(', ')}${aSupprimer.length > 6 ? '…' : ''}. ${aSupprimer.reduce(
                (t, j) => t + j.agencesXaf + j.soldesDevise,
                0,
              )} ligne(s) au total, commentaires compris. Vous pourrez réimporter les fichiers, mais pas récupérer les commentaires.`
            : ''
        }
        confirmLabel="Supprimer"
        tone="danger"
        onCancel={() => setASupprimer(null)}
        onConfirm={() => void confirmer()}
      />
    </div>
  )
}
