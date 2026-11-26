import { useMemo, useState } from 'react'
import { ConfirmModal } from '../ConfirmModal'
import { SearchIcon, XIcon } from '../icons'
import { BulkDeleteBar } from './BulkDeleteBar'
import { formatAmount, formatDateFr } from './format'
import { definirCommentaireXaf, definirLimite, supprimerLignesEncaisse } from '../../lib/suiviCaisseStore'
import { useRowSelection } from '../../lib/useRowSelection'
import { construireLienDepassement } from '../../lib/depassementLink'
import { APP_PLAY_URL } from '../../lib/fileUploadFlow'
import { usePagination } from '../../lib/usePagination'
import { Pagination } from './Pagination'
import { toastError, toastSuccess } from '../../lib/toast'
import { construireTableauXaf, type EncaisseLigne, type LigneXaf } from '../../lib/suiviCaisse'

interface SuiviCaisseXafTabProps {
  encaisses: readonly EncaisseLigne[]
  limites: ReadonlyMap<string, number>
  date: string
  /** Rôle DA : consultation uniquement — pas de sélection, pas d'édition de limite/commentaire, pas de suppression. */
  readOnly?: boolean
}

/** « 12 500 000 », « 12,5 » ou vide → nombre ; vide → null ; illisible → undefined. */
function lireNombre(saisie: string): number | null | undefined {
  const texte = saisie.replace(/[\s ]/g, '').replace(',', '.')
  if (texte === '') return null
  const n = Number(texte)
  return Number.isFinite(n) && n >= 0 ? n : undefined
}

/**
 * Limite d'encaisse éditable sur place (cellule bleue du classeur). Non contrôlée
 * et remontée à la perte du focus ; la `key` la réinitialise quand la valeur
 * stockée change ailleurs. Une saisie illisible est annulée, pas enregistrée.
 */
function LimiteInput({ ligne }: { ligne: LigneXaf }) {
  return (
    <input
      key={`${ligne.code}-${ligne.limite ?? ''}`}
      defaultValue={ligne.limite === null ? '' : ligne.limite.toLocaleString('fr-FR')}
      placeholder="—"
      inputMode="numeric"
      aria-label={`Limite ${ligne.agence}`}
      onBlur={(e) => {
        const valeur = lireNombre(e.target.value)
        if (valeur === undefined) {
          e.target.value = ligne.limite === null ? '' : ligne.limite.toLocaleString('fr-FR')
          return
        }
        if (valeur !== ligne.limite) void definirLimite(ligne, valeur)
      }}
      className="w-full rounded border border-transparent bg-transparent px-1.5 py-0.5 text-right tabular-nums text-white placeholder:text-white/60 hover:border-white/40 focus:border-white focus:bg-white/10 focus:outline-none"
    />
  )
}

/** Commentaire libre sur l'encaisse du jour, enregistré à la perte du focus. */
function CommentaireInput({ ligne, date }: { ligne: LigneXaf; date: string }) {
  return (
    <input
      key={`${ligne.code}-${date}-${ligne.commentaire}`}
      defaultValue={ligne.commentaire}
      placeholder="Ajouter un commentaire"
      aria-label={`Commentaire ${ligne.agence}`}
      // La colonne Commentaire de la liste est un texte de 255 caractères au plus : au-delà SharePoint refuse l'écriture.
      maxLength={255}
      onBlur={(e) => {
        if (e.target.value.trim() !== ligne.commentaire) void definirCommentaireXaf(ligne.code, date, e.target.value)
      }}
      className="w-full min-w-[220px] rounded border border-neutral-200 bg-white px-1.5 py-0.5 text-[11px] placeholder:text-neutral-300 focus:border-brand-red focus:outline-none"
    />
  )
}

const signe = (valeur: number | null) =>
  valeur === null || valeur === 0 ? '' : valeur > 0 ? 'text-emerald-700' : 'text-red-700'

const cellule = (valeur: number | null) => (valeur === null ? '—' : formatAmount(valeur))

export function SuiviCaisseXafTab({ encaisses, limites, date, readOnly = false }: SuiviCaisseXafTabProps) {
  const [recherche, setRecherche] = useState('')
  const tableau = useMemo(() => construireTableauXaf(encaisses, limites, date), [encaisses, limites, date])

  const lignes = useMemo(() => {
    const terme = recherche.trim().toLowerCase()
    if (!terme) return tableau.lignes
    return tableau.lignes.filter((l) => l.agence.toLowerCase().includes(terme) || l.code.includes(terme))
  }, [tableau.lignes, recherche])

  // Le total (pied de tableau) porte sur toutes les agences, pas sur la page affichée.
  const pagination = usePagination(lignes, 25, 'suivi-caisse-xaf')
  const selection = useRowSelection()
  const [aSupprimer, setASupprimer] = useState<LigneXaf[] | null>(null)
  const idsVisibles = lignes.flatMap((l) => (l.id ? [l.id] : []))

  const confirmerSuppression = async () => {
    const cibles = aSupprimer
    setASupprimer(null)
    if (!cibles) return
    try {
      const n = await supprimerLignesEncaisse(cibles.flatMap((l) => (l.id ? [l.id] : [])))
      selection.clear()
      toastSuccess(`${n} ligne(s) supprimée(s) du ${formatDateFr(date)}.`, { title: 'Suivi de caisse' })
    } catch (err) {
      toastError(err instanceof Error ? err.message : 'La suppression a échoué.', { title: 'Suivi de caisse' })
    }
  }

  /** Le lien que porte le courriel de relance : ouvre la page de commentaire de CE dépassement. Sert à le vérifier, ou à le donner au flux. */
  const copierLien = async (l: LigneXaf) => {
    const lien = construireLienDepassement(APP_PLAY_URL, l.code, date)
    try {
      await navigator.clipboard.writeText(lien)
      toastSuccess(`Lien de commentaire copié pour ${l.agence}.`, { title: 'Dépassement' })
    } catch {
      // Presse-papiers refusé (iframe Power Apps sans droit) : on affiche le lien pour le copier à la main.
      window.prompt('Copiez ce lien :', lien)
    }
  }

  const { totaux } = tableau
  const th = 'whitespace-nowrap px-3 py-2 text-right font-semibold'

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
          {tableau.lignes.length} agence(s) · comparé au{' '}
          {tableau.precedente ? formatDateFr(tableau.precedente) : 'aucun import antérieur'}
          {totaux.nbDepassements > 0 && (
            <span className="ml-2 font-semibold text-red-700">{totaux.nbDepassements} dépassement(s)</span>
          )}
        </p>
      </div>

      {!readOnly && (
        <BulkDeleteBar
          count={selection.selectedCount}
          onDelete={() => setASupprimer(tableau.lignes.filter((l) => l.id && selection.isSelected(l.id)))}
          onClear={selection.clear}
          itemLabel="agence(s)"
        />
      )}

      <div className="flex-1 overflow-auto">
        <table className="w-full min-w-[1400px] border-separate border-spacing-0 text-[11px]">
          <thead className="sticky top-0 z-10 text-[10px] uppercase tracking-wide">
            <tr className="bg-neutral-100 text-neutral-600">
              <th className="w-8 px-3 py-2">
                {!readOnly && (
                  <input
                    type="checkbox"
                    checked={selection.isAllSelected(idsVisibles)}
                    onChange={() => selection.toggleAll(idsVisibles)}
                    aria-label="Tout sélectionner"
                    className="h-3.5 w-3.5"
                  />
                )}
              </th>
              <th className="px-3 py-2 text-left font-semibold">Agence</th>
              <th className="px-3 py-2 text-left font-semibold">Code</th>
              <th className={th}>Encaisse {tableau.precedente ? formatDateFr(tableau.precedente) : 'veille'}</th>
              <th className={th}>Encaisse {formatDateFr(date)}</th>
              <th className={th}>Variation</th>
              <th className={th}>%</th>
              <th className="px-3 py-2 text-center font-semibold">Respect</th>
              <th className="bg-neutral-700 px-3 py-2 text-right font-semibold text-white">Limites</th>
              <th className={`${th} bg-amber-50 text-amber-900`}>Estimation du dépassement</th>
              <th className="bg-amber-50 px-3 py-2 text-center font-semibold text-amber-900">Plan d'action recommandé</th>
              <th className={`${th} bg-amber-50 text-amber-900`}>Montant</th>
              <th className="px-3 py-2 text-left font-semibold">Commentaire</th>
              <th className="px-3 py-2" />
            </tr>
          </thead>
          <tbody>
            {pagination.pageItems.map((l) => (
              <tr key={l.code} className={l.id && selection.isSelected(l.id) ? 'bg-red-50/60' : 'hover:bg-neutral-50'}>
                <td className="border-b border-neutral-100 px-3 py-1.5">
                  {!readOnly && l.id && (
                    <input
                      type="checkbox"
                      checked={selection.isSelected(l.id)}
                      onChange={() => selection.toggle(l.id as string)}
                      aria-label={`Sélectionner ${l.agence}`}
                      className="h-3.5 w-3.5"
                    />
                  )}
                </td>
                <td className="whitespace-nowrap border-b border-neutral-100 px-3 py-1.5 font-medium text-neutral-800">{l.agence}</td>
                <td className="border-b border-neutral-100 px-3 py-1.5 tabular-nums text-neutral-500">{l.code}</td>
                <td className="border-b border-neutral-100 px-3 py-1.5 text-right tabular-nums text-neutral-600">{cellule(l.precedent)}</td>
                <td className="border-b border-neutral-100 px-3 py-1.5 text-right font-semibold tabular-nums">{formatAmount(l.encaisse)}</td>
                <td className={`border-b border-neutral-100 px-3 py-1.5 text-right tabular-nums ${signe(l.variation)}`}>{cellule(l.variation)}</td>
                <td className={`border-b border-neutral-100 px-3 py-1.5 text-right tabular-nums ${signe(l.variationPct)}`}>
                  {l.variationPct === null ? '—' : `${(l.variationPct * 100).toLocaleString('fr-FR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} %`}
                </td>
                <td className="border-b border-neutral-100 px-3 py-1.5 text-center italic">
                  {l.respect === null ? (
                    <span className="text-neutral-400">—</span>
                  ) : (
                    <span className={l.respect === 'Dépassement' ? 'font-semibold text-red-700' : 'text-emerald-700'}>{l.respect}</span>
                  )}
                </td>
                <td className="border-b border-neutral-100 bg-neutral-700 px-2 py-1 text-right text-white">
                  {readOnly ? cellule(l.limite) : <LimiteInput ligne={l} />}
                </td>
                <td className="border-b border-neutral-100 bg-amber-50/60 px-3 py-1.5 text-right font-semibold tabular-nums">{cellule(l.depassement)}</td>
                <td className="border-b border-neutral-100 bg-amber-50/60 px-3 py-1.5 text-center">
                  {l.action === '' ? (
                    ''
                  ) : (
                    <span
                      className={`rounded-[3px] border px-1.5 py-[1px] text-[9.5px] font-semibold ${
                        l.action === 'RETRAIT' ? 'border-blue-200 bg-blue-50 text-blue-700' : 'border-red-200 bg-red-50 text-red-700'
                      }`}
                    >
                      {l.action}
                    </span>
                  )}
                </td>
                <td className="border-b border-neutral-100 bg-amber-50/60 px-3 py-1.5 text-right font-semibold tabular-nums">{cellule(l.montant)}</td>
                <td className="border-b border-neutral-100 px-2 py-1">
                  {readOnly ? (
                    <span className="block min-w-[220px] px-1.5 py-0.5 text-[11px] text-neutral-600">{l.commentaire || '—'}</span>
                  ) : (
                    <CommentaireInput ligne={l} date={date} />
                  )}
                </td>
                <td className="border-b border-neutral-100 px-2 py-1">
                  <div className="flex items-center gap-1">
                  {l.respect === 'Dépassement' && (
                    <button
                      type="button"
                      onClick={() => void copierLien(l)}
                      title="Copier le lien de commentaire de ce dépassement (celui du courriel de relance)"
                      className="rounded border border-neutral-300 px-1.5 py-0.5 text-[9.5px] font-semibold text-neutral-600 hover:bg-neutral-50"
                    >
                      Lien
                    </button>
                  )}
                  {!readOnly && (
                    <button
                      type="button"
                      onClick={() => setASupprimer([l])}
                      title={`Supprimer ${l.agence} du ${formatDateFr(date)}`}
                      aria-label={`Supprimer ${l.agence}`}
                      className="rounded border border-red-200 p-1 text-red-600 hover:bg-red-50"
                    >
                      <XIcon className="h-3 w-3" />
                    </button>
                  )}
                  </div>
                </td>
              </tr>
            ))}
            {lignes.length === 0 && (
              <tr>
                <td colSpan={14} className="px-3 py-8 text-center text-neutral-500">
                  {tableau.lignes.length === 0 ? 'Aucun encaisse XAF importé pour cette date.' : 'Aucune agence ne correspond à la recherche.'}
                </td>
              </tr>
            )}
          </tbody>
          <tfoot className="text-[11px] font-bold">
            <tr className="bg-neutral-200">
              <td className="px-3 py-2 uppercase" colSpan={3}>Total</td>
              <td className="px-3 py-2 text-right tabular-nums">{formatAmount(totaux.precedent)}</td>
              <td className="px-3 py-2 text-right tabular-nums">{formatAmount(totaux.encaisse)}</td>
              <td colSpan={3} />
              <td className="px-3 py-2 text-right tabular-nums">{formatAmount(totaux.limites)}</td>
              <td className="px-3 py-2 text-right tabular-nums">{formatAmount(totaux.excedentAVerser)}</td>
              <td className="px-3 py-2 text-center text-[10px] uppercase">Versement</td>
              <td className="px-3 py-2 text-right tabular-nums">{formatAmount(totaux.totalVersement)}</td>
              <td colSpan={2} />
            </tr>
            <tr className="bg-neutral-100">
              <td colSpan={10} />
              <td className="px-3 py-2 text-center text-[10px] uppercase">Prévision retrait</td>
              <td className="px-3 py-2 text-right tabular-nums">{formatAmount(totaux.previsionRetrait)}</td>
              <td colSpan={2} />
            </tr>
          </tfoot>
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
        title="Supprimer des encaisses"
        description={
          aSupprimer
            ? `${aSupprimer.length} ligne(s) XAF du ${formatDateFr(date)} seront définitivement supprimées, commentaires compris${
                aSupprimer.length === 1 ? ` (${aSupprimer[0].agence})` : ''
              }. Les soldes en devise et les autres journées ne sont pas touchés. Réimporter le fichier de cette journée les recréera, sans les commentaires.`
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
