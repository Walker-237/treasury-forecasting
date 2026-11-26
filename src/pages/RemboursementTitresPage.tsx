import { useMemo, useState } from 'react'
import { PageHeader } from '../components/treasury/PageHeader'
import { SidePanel } from '../components/SidePanel'
import { ConfirmModal } from '../components/ConfirmModal'
import { RowActionsMenu } from '../components/treasury/RowActionsMenu'
import { BulkDeleteBar } from '../components/treasury/BulkDeleteBar'
import { FilterableColumnHeader } from '../components/treasury/FilterableColumnHeader'
import { Pagination } from '../components/treasury/Pagination'
import { useColumnFilters } from '../lib/useColumnFilters'
import { usePagination } from '../lib/usePagination'
import { useRowSelection } from '../lib/useRowSelection'
import { runWithConcurrency } from '../lib/runWithConcurrency'
import { formatDateFr } from '../components/treasury/format'
import { DownloadIcon, PenIcon, RotateCcwIcon } from '../components/icons'
import { exportRowsToXlsx } from '../components/treasury/importExport'
import { useTitres } from '../lib/titres'
import { useTitresClients } from '../lib/titresClients'
import {
  construireLignesRemboursement,
  removeRemboursement,
  upsertRemboursement,
  useRemboursementSurcharges,
  type LigneRemboursement,
} from '../lib/remboursementsTitres'
import { toastError, toastSuccess } from '../lib/toast'

function formatAmount(value: number): string {
  return new Intl.NumberFormat('fr-FR').format(Math.round(value))
}

function todayIso(): string {
  const now = new Date()
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
}

const HORIZONS = [
  { value: 0, label: 'Échus uniquement' },
  { value: 7, label: 'Échus + 7 jours' },
  { value: 30, label: 'Échus + 30 jours' },
  { value: 90, label: 'Échus + 90 jours' },
]

const EXPORT_COLUMNS = [
  'CODE ISIN',
  'LIBELLE',
  'NATURE',
  'EMETTEUR',
  'MONTANT INITIAL',
  'REMBOURSEMENT',
  'RESTE DU',
  'MATURITE DU TITRE',
  'Date de valeur initiale',
  'Date fin échéance',
  "Date du prochain d'anniversaire",
  'STATUT',
  'Date de règlement',
]

interface DraftRemboursement {
  titreId: string
  libelle: string
  montantInitial: number
  remboursement: string
  dateReglement: string
  commentaire: string
}

export function RemboursementTitresPage() {
  const titresPropre = useTitres()
  const titresClients = useTitresClients()
  const surcharges = useRemboursementSurcharges()

  const [compte, setCompte] = useState<'propre' | 'client'>('propre')
  const [dateArrete, setDateArrete] = useState(todayIso())
  const [horizon, setHorizon] = useState(0)
  const [search, setSearch] = useState('')
  const [statutFiltre, setStatutFiltre] = useState<'all' | 'À rembourser' | 'Partiellement remboursé' | 'Remboursé'>('all')

  const [draft, setDraft] = useState<DraftRemboursement | null>(null)
  const rowSelection = useRowSelection()
  const [bulkResetOpen, setBulkResetOpen] = useState(false)
  const [isBulkResetting, setIsBulkResetting] = useState(false)

  const titres = compte === 'client' ? titresClients : titresPropre

  const lignes = useMemo<LigneRemboursement[]>(() => {
    const term = search.trim().toLowerCase()
    return construireLignesRemboursement(titres, surcharges, dateArrete, horizon)
      .filter((l) => statutFiltre === 'all' || l.statut === statutFiltre)
      .filter(
        (l) =>
          !term ||
          l.codeIsin.toLowerCase().includes(term) ||
          l.libelle.toLowerCase().includes(term) ||
          l.emetteur.toLowerCase().includes(term),
      )
  }, [titres, surcharges, dateArrete, horizon, statutFiltre, search])

  const columnAccessors = useMemo(
    () => ({
      codeIsin: (r: LigneRemboursement) => r.codeIsin,
      nature: (r: LigneRemboursement) => r.nature,
      emetteur: (r: LigneRemboursement) => r.emetteur,
      dateFinEcheance: (r: LigneRemboursement) => r.dateFinEcheance,
      statut: (r: LigneRemboursement) => r.statut,
    }),
    [],
  )

  const {
    filteredRows,
    distinctValues,
    filters: columnFilters,
    toggleValue,
    clearColumn,
    resetAll,
    hasActiveFilters: hasColumnFilters,
  } = useColumnFilters(lignes, columnAccessors)

  const { pageItems, page, pageCount, pageSize, setPage, setPageSize, totalCount, rangeStart, rangeEnd } =
    usePagination(filteredRows, 25, 'remboursement-titres')

  const totaux = useMemo(
    () =>
      filteredRows.reduce(
        (acc, l) => ({
          montantInitial: acc.montantInitial + l.montantInitial,
          remboursement: acc.remboursement + l.remboursement,
          resteDu: acc.resteDu + l.resteDu,
        }),
        { montantInitial: 0, remboursement: 0, resteDu: 0 },
      ),
    [filteredRows],
  )

  const handleExport = () => {
    exportRowsToXlsx(
      EXPORT_COLUMNS,
      filteredRows.map((l) => [
        l.codeIsin,
        l.libelle,
        l.nature,
        l.emetteur,
        l.montantInitial,
        l.remboursement,
        l.resteDu,
        l.maturiteJours,
        l.dateValeurInitiale,
        l.dateFinEcheance,
        l.prochaineDateAnniversaire ?? '',
        l.statut,
        l.dateReglement ?? '',
      ]),
      `Remboursement_titres_${dateArrete}.xlsx`,
      'Remboursement Titres',
      [16, 44, 12, 16, 18, 18, 18, 14, 16, 16, 18, 20, 16],
    )
    toastSuccess(`${filteredRows.length} ligne(s) exportée(s).`, { title: 'Export' })
  }

  /**
   * Le modèle sert à préparer les règlements hors ligne puis à recoller les
   * montants : il part donc prérempli des lignes échues, colonne
   * REMBOURSEMENT vide, plutôt que d'un fichier totalement vierge — la liste
   * elle-même n'est pas importable, elle est dérivée du portefeuille.
   */
  const handleDownloadTemplate = () => {
    exportRowsToXlsx(
      EXPORT_COLUMNS,
      filteredRows.map((l) => [
        l.codeIsin,
        l.libelle,
        l.nature,
        l.emetteur,
        l.montantInitial,
        '',
        '',
        l.maturiteJours,
        l.dateValeurInitiale,
        l.dateFinEcheance,
        l.prochaineDateAnniversaire ?? '',
        '',
        '',
      ]),
      `Modele_Remboursement_titres_${dateArrete}.xlsx`,
      'Remboursement Titres',
      [16, 44, 12, 16, 18, 18, 18, 14, 16, 16, 18, 20, 16],
    )
    toastSuccess('Le modèle a été téléchargé.', { title: 'Export' })
  }

  const openForm = (l: LigneRemboursement) => {
    setDraft({
      titreId: l.id,
      libelle: l.libelle,
      montantInitial: l.montantInitial,
      remboursement: l.remboursement ? String(l.remboursement) : String(l.montantInitial),
      dateReglement: l.dateReglement ?? dateArrete,
      commentaire: l.commentaire ?? '',
    })
  }

  const submitForm = async () => {
    if (!draft) return
    const remboursement = Number(draft.remboursement.replace(',', '.'))
    if (!Number.isFinite(remboursement) || remboursement < 0) {
      toastError('Montant de remboursement invalide.', { title: 'Remboursement' })
      return
    }
    await upsertRemboursement({
      titreId: draft.titreId,
      remboursement,
      dateReglement: draft.dateReglement || undefined,
      commentaire: draft.commentaire.trim() || undefined,
    })
    setDraft(null)
    toastSuccess('Le remboursement a été enregistré.', { title: 'Remboursement' })
  }

  const handleBulkReset = async () => {
    setIsBulkResetting(true)
    try {
      const ids = [...rowSelection.selectedIds]
      await runWithConcurrency(ids, 6, (id) => removeRemboursement(id))
      rowSelection.clear()
      setBulkResetOpen(false)
      toastSuccess(`${ids.length} ligne(s) remise(s) à « À rembourser ».`, { title: 'Remboursement' })
    } finally {
      setIsBulkResetting(false)
    }
  }

  /** Marque en une fois toutes les lignes sélectionnées comme intégralement remboursées à la date d'arrêté. */
  const handleBulkSolder = async () => {
    const ids = [...rowSelection.selectedIds]
    const parId = new Map(filteredRows.map((l) => [l.id, l]))
    await runWithConcurrency(ids, 6, async (id) => {
      const ligne = parId.get(id)
      if (!ligne) return
      await upsertRemboursement({ titreId: id, remboursement: ligne.montantInitial, dateReglement: dateArrete })
    })
    rowSelection.clear()
    toastSuccess(`${ids.length} ligne(s) soldée(s) au ${formatDateFr(dateArrete)}.`, { title: 'Remboursement' })
  }

  return (
    <div className="flex flex-1 flex-col overflow-hidden bg-white/60">
      <PageHeader title="Remboursement des titres" badge="Titres" onExport={handleExport} />

      <div className="flex flex-wrap items-end gap-3 border-b border-neutral-200 bg-neutral-50 px-4 py-2">
        <label className="flex flex-col gap-1 text-[10px] font-medium text-neutral-600">
          Date d'arrêté
          <input
            type="date"
            value={dateArrete}
            onChange={(e) => setDateArrete(e.target.value)}
            className="rounded border border-neutral-300 px-2 py-1 text-[10.5px] outline-none focus:border-brand-red"
          />
        </label>
        <label className="flex flex-col gap-1 text-[10px] font-medium text-neutral-600">
          Compte
          <select
            value={compte}
            onChange={(e) => setCompte(e.target.value as 'propre' | 'client')}
            className="rounded border border-neutral-300 bg-white px-2 py-1 text-[10.5px] outline-none focus:border-brand-red"
          >
            <option value="propre">Compte propre</option>
            <option value="client">Compte client</option>
          </select>
        </label>
        <label className="flex flex-col gap-1 text-[10px] font-medium text-neutral-600">
          Périmètre
          <select
            value={horizon}
            onChange={(e) => setHorizon(Number(e.target.value))}
            className="rounded border border-neutral-300 bg-white px-2 py-1 text-[10.5px] outline-none focus:border-brand-red"
          >
            {HORIZONS.map((h) => (
              <option key={h.value} value={h.value}>
                {h.label}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-[10px] font-medium text-neutral-600">
          Statut
          <select
            value={statutFiltre}
            onChange={(e) => setStatutFiltre(e.target.value as typeof statutFiltre)}
            className="rounded border border-neutral-300 bg-white px-2 py-1 text-[10.5px] outline-none focus:border-brand-red"
          >
            <option value="all">Tous</option>
            <option value="À rembourser">À rembourser</option>
            <option value="Partiellement remboursé">Partiellement remboursé</option>
            <option value="Remboursé">Remboursé</option>
          </select>
        </label>
        <label className="flex flex-col gap-1 text-[10px] font-medium text-neutral-600">
          Rechercher
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="ISIN, libellé, émetteur…"
            className="w-56 rounded border border-neutral-300 px-2 py-1 text-[10.5px] outline-none focus:border-brand-red"
          />
        </label>
        {(hasColumnFilters || !!search || statutFiltre !== 'all') && (
          <button
            type="button"
            onClick={() => {
              setSearch('')
              setStatutFiltre('all')
              resetAll()
            }}
            className="pb-1 text-[10px] font-medium text-neutral-400 hover:text-brand-red"
          >
            Réinitialiser
          </button>
        )}
        <button
          type="button"
          onClick={handleDownloadTemplate}
          className="ml-auto flex items-center gap-1.5 rounded border border-neutral-300 bg-white px-2.5 py-1 text-[10.5px] font-semibold text-neutral-700 hover:bg-neutral-50"
        >
          <DownloadIcon className="h-3 w-3" />
          Télécharger le modèle
        </button>
      </div>

      <div className="border-b border-neutral-200 bg-amber-50/60 px-4 py-1.5 text-[10px] text-amber-900">
        Cette liste est alimentée automatiquement : un titre y entre dès que sa date d'échéance est atteinte, sans saisie
        ni recopie. Seuls le montant effectivement remboursé et la date de règlement se saisissent ici.
      </div>

      <div className="flex flex-1 flex-col overflow-y-auto bg-neutral-50/55 p-4">
        <div className="rounded border border-neutral-200 bg-white">
          {rowSelection.selectedCount > 0 && (
            <div className="flex items-center gap-3 border-b border-emerald-200 bg-emerald-50 px-3 py-1.5 text-[10.5px]">
              <span className="font-semibold text-emerald-800">
                {rowSelection.selectedCount} ligne(s) sélectionnée(s)
              </span>
              <button
                type="button"
                onClick={() => void handleBulkSolder()}
                className="rounded bg-emerald-600 px-2.5 py-1 font-semibold text-white hover:bg-emerald-700"
              >
                Marquer comme remboursées
              </button>
            </div>
          )}
          <BulkDeleteBar
            count={rowSelection.selectedCount}
            onDelete={() => setBulkResetOpen(true)}
            onClear={rowSelection.clear}
            itemLabel="ligne(s)"
          />

          <div className="overflow-auto">
            <table className="w-full text-left text-[10.5px]">
              <thead className="sticky top-0 z-20 bg-neutral-50 text-[9px] uppercase tracking-wide text-neutral-500">
                <tr>
                  <th className="w-6 px-2 py-1.5">
                    <input
                      type="checkbox"
                      aria-label="Tout sélectionner sur cette page"
                      checked={rowSelection.isAllSelected(pageItems.map((l) => l.id))}
                      onChange={() => rowSelection.toggleAll(pageItems.map((l) => l.id))}
                    />
                  </th>
                  <FilterableColumnHeader
                    label="Code ISIN"
                    values={distinctValues.codeIsin}
                    selected={columnFilters.codeIsin ?? new Set()}
                    onToggle={(v) => toggleValue('codeIsin', v)}
                    onClear={() => clearColumn('codeIsin')}
                  />
                  <th className="px-2 py-2 font-semibold">Libellé</th>
                  <FilterableColumnHeader
                    label="Nature"
                    values={distinctValues.nature}
                    selected={columnFilters.nature ?? new Set()}
                    onToggle={(v) => toggleValue('nature', v)}
                    onClear={() => clearColumn('nature')}
                  />
                  <FilterableColumnHeader
                    label="Émetteur"
                    values={distinctValues.emetteur}
                    selected={columnFilters.emetteur ?? new Set()}
                    onToggle={(v) => toggleValue('emetteur', v)}
                    onClear={() => clearColumn('emetteur')}
                  />
                  <th className="px-2 py-2 text-right font-semibold">Montant initial</th>
                  <th className="px-2 py-2 text-right font-semibold">Remboursement</th>
                  <th className="px-2 py-2 text-right font-semibold">Reste dû</th>
                  <th className="px-2 py-2 text-right font-semibold">Maturité (j)</th>
                  <th className="px-2 py-2 font-semibold">Date de valeur</th>
                  <FilterableColumnHeader
                    label="Fin d'échéance"
                    values={distinctValues.dateFinEcheance}
                    selected={columnFilters.dateFinEcheance ?? new Set()}
                    onToggle={(v) => toggleValue('dateFinEcheance', v)}
                    onClear={() => clearColumn('dateFinEcheance')}
                  />
                  <th className="px-2 py-2 font-semibold">Prochain anniversaire</th>
                  <FilterableColumnHeader
                    label="Statut"
                    values={distinctValues.statut}
                    selected={columnFilters.statut ?? new Set()}
                    onToggle={(v) => toggleValue('statut', v)}
                    onClear={() => clearColumn('statut')}
                  />
                  <th className="px-2 py-2 font-semibold">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-100">
                {filteredRows.length === 0 ? (
                  <tr>
                    <td colSpan={14} className="px-3 py-4 text-[11px] text-neutral-400">
                      Aucun titre arrivé à échéance au {formatDateFr(dateArrete)}
                      {horizon > 0 ? ` (ni dans les ${horizon} jours suivants)` : ''}.
                    </td>
                  </tr>
                ) : (
                  pageItems.map((l) => (
                    <tr key={l.id} className="align-middle">
                      <td className="px-2 py-1.5">
                        <input
                          type="checkbox"
                          aria-label={`Sélectionner ${l.codeIsin}`}
                          checked={rowSelection.isSelected(l.id)}
                          onChange={() => rowSelection.toggle(l.id)}
                        />
                      </td>
                      <td className="px-2 py-1.5 font-medium text-neutral-800">{l.codeIsin}</td>
                      <td className="px-2 py-1.5 text-neutral-600">{l.libelle}</td>
                      <td className="px-2 py-1.5 text-neutral-600">{l.nature}</td>
                      <td className="px-2 py-1.5 text-neutral-600">{l.emetteur}</td>
                      <td className="px-2 py-1.5 text-right tabular-nums text-neutral-800">{formatAmount(l.montantInitial)}</td>
                      <td className="px-2 py-1.5 text-right tabular-nums text-neutral-800">{formatAmount(l.remboursement)}</td>
                      <td
                        className={`px-2 py-1.5 text-right tabular-nums ${l.resteDu > 0 ? 'font-semibold text-red-600' : 'text-neutral-400'}`}
                      >
                        {formatAmount(l.resteDu)}
                      </td>
                      <td className="px-2 py-1.5 text-right tabular-nums text-neutral-600">{l.maturiteJours}</td>
                      <td className="px-2 py-1.5 text-neutral-600">{formatDateFr(l.dateValeurInitiale)}</td>
                      <td className="px-2 py-1.5 text-neutral-600">{formatDateFr(l.dateFinEcheance)}</td>
                      <td className="px-2 py-1.5 text-neutral-600">
                        {l.prochaineDateAnniversaire ? formatDateFr(l.prochaineDateAnniversaire) : <span className="text-neutral-300">—</span>}
                      </td>
                      <td className="px-2 py-1.5">
                        <span
                          className={`rounded-[3px] border px-1.5 py-0.5 text-[9px] font-semibold ${
                            l.statut === 'Remboursé'
                              ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                              : l.statut === 'Partiellement remboursé'
                                ? 'border-amber-200 bg-amber-50 text-amber-800'
                                : 'border-red-200 bg-red-50 text-red-700'
                          }`}
                        >
                          {l.statut}
                        </span>
                      </td>
                      <td className="px-2 py-1.5">
                        <RowActionsMenu
                          title={l.codeIsin || 'Titre'}
                          actions={[
                            { key: 'edit', label: 'Saisir le remboursement', icon: PenIcon, onClick: () => openForm(l) },
                            {
                              key: 'reset',
                              label: 'Annuler le remboursement',
                              icon: RotateCcwIcon,
                              tone: 'danger',
                              disabled: l.remboursement === 0,
                              onClick: () => void removeRemboursement(l.id),
                            },
                          ]}
                        />
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
              {filteredRows.length > 0 && (
                <tfoot className="sticky bottom-0 z-10 bg-neutral-100 text-[10.5px] font-semibold text-neutral-900">
                  <tr>
                    <td className="px-2 py-2" colSpan={5}>
                      Total
                    </td>
                    <td className="px-2 py-2 text-right tabular-nums">{formatAmount(totaux.montantInitial)}</td>
                    <td className="px-2 py-2 text-right tabular-nums">{formatAmount(totaux.remboursement)}</td>
                    <td className="px-2 py-2 text-right tabular-nums">{formatAmount(totaux.resteDu)}</td>
                    <td className="px-2 py-2" colSpan={6} />
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
          <Pagination
            page={page}
            pageCount={pageCount}
            pageSize={pageSize}
            totalCount={totalCount}
            rangeStart={rangeStart}
            rangeEnd={rangeEnd}
            onPageChange={setPage}
            onPageSizeChange={setPageSize}
            itemLabel="titres"
          />
        </div>
      </div>

      <SidePanel open={!!draft} onClose={() => setDraft(null)} title="Saisir le remboursement" widthClassName="w-[420px]">
        {draft && (
          <div className="flex flex-col gap-3">
            <p className="rounded border border-neutral-200 bg-neutral-50 px-2 py-1.5 text-[10.5px] text-neutral-700">
              {draft.libelle}
              <span className="mt-1 block font-semibold tabular-nums text-neutral-900">
                Montant initial : {formatAmount(draft.montantInitial)}
              </span>
            </p>

            <label className="flex flex-col gap-1 text-[10.5px] text-neutral-600">
              Montant remboursé
              <input
                type="text"
                inputMode="decimal"
                value={draft.remboursement}
                autoFocus
                onChange={(e) => setDraft((d) => (d ? { ...d, remboursement: e.target.value } : d))}
                className="rounded border border-neutral-300 px-2 py-1.5 text-right text-[11px] tabular-nums outline-none focus:border-brand-red"
              />
            </label>

            <label className="flex flex-col gap-1 text-[10.5px] text-neutral-600">
              Date de règlement
              <input
                type="date"
                value={draft.dateReglement}
                onChange={(e) => setDraft((d) => (d ? { ...d, dateReglement: e.target.value } : d))}
                className="rounded border border-neutral-300 px-2 py-1.5 text-[11px] outline-none focus:border-brand-red"
              />
            </label>

            <label className="flex flex-col gap-1 text-[10.5px] text-neutral-600">
              Commentaire
              <input
                type="text"
                value={draft.commentaire}
                onChange={(e) => setDraft((d) => (d ? { ...d, commentaire: e.target.value } : d))}
                className="rounded border border-neutral-300 px-2 py-1.5 text-[11px] outline-none focus:border-brand-red"
              />
            </label>

            <div className="mt-1 flex justify-end gap-1.5">
              <button
                type="button"
                onClick={() => setDraft(null)}
                className="rounded border border-neutral-300 px-3 py-1.5 text-[11px] font-medium text-neutral-600 hover:bg-neutral-50"
              >
                Annuler
              </button>
              <button
                type="button"
                onClick={() => void submitForm()}
                className="rounded bg-brand-red px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-brand-red-dark"
              >
                Enregistrer
              </button>
            </div>
          </div>
        )}
      </SidePanel>

      <ConfirmModal
        open={bulkResetOpen}
        title="Annuler les remboursements sélectionnés"
        description={`${rowSelection.selectedCount} ligne(s) repasseront à « À rembourser ». Les titres eux-mêmes ne sont pas supprimés : cette liste est dérivée du portefeuille.`}
        confirmLabel={isBulkResetting ? 'Annulation…' : 'Annuler les remboursements'}
        tone="danger"
        onCancel={() => setBulkResetOpen(false)}
        onConfirm={handleBulkReset}
      />
    </div>
  )
}
