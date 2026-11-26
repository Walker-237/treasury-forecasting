import { useMemo, useState } from 'react'
import { PageHeader } from '../components/treasury/PageHeader'
import { PageTabs } from '../components/treasury/PageTabs'
import { Modal } from '../components/Modal'
import { EyeIcon, PenIcon } from '../components/icons'
import { Mt320SignatureProgress } from '../components/treasury/Mt320SignatureProgress'
import { Mt320DocumentView } from '../components/treasury/Mt320DocumentView'
import { useSignatureActions } from '../components/treasury/useSignatureActions'
import {
  isOperationComplete,
  useOperations,
  SIGNATURE_SLOT_LABELS,
  type OperationInterbancaire,
  type SignatureSlot,
} from '../lib/interbancaire'
import { usePagination, SHOW_ALL } from '../lib/usePagination'
import { Pagination } from '../components/treasury/Pagination'
import { formatDateFr } from '../components/treasury/format'
import type { Session } from '../lib/auth'

function formatAmount(value: number): string {
  return new Intl.NumberFormat('fr-FR').format(Math.round(value))
}

type Tab = 'pending' | 'history'

/**
 * "Mes signatures" — two views: "En attente" (every MT320 operation still
 * awaiting a signature that falls to the logged-in user specifically — their
 * own signerActor slot) and "Historique" (operations where that slot is
 * already signed). L'Administrateur n'a aucune exemption : il administre les
 * habilitations sans engager la Banque. The app
 * doesn't track *which* individual signed a slot once it's on SharePoint
 * (only that the slot is signed), so "Historique" reads as "signed under my
 * role", not necessarily "signed by me personally" when more than one
 * person shares the same signerActor.
 */
export function MesSignaturesPage({ session }: { session: Session }) {
  const operations = useOperations()
  const { allowedSlots, handleSign, modal: signModal } = useSignatureActions(session)
  const [tab, setTab] = useState<Tab>('pending')
  const [detailTargetId, setDetailTargetId] = useState<string | null>(null)

  const myPending = useMemo(
    () => operations.filter((op) => !isOperationComplete(op) && allowedSlots(op).length > 0),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [operations, session.role, session.signerActor],
  )

  const myHistory = useMemo(() => {
    const mySlot = session.signerActor
    if (!mySlot) return []
    return operations.filter((op) => op.signedSlots?.includes(mySlot))
  }, [operations, session.role, session.signerActor])

  const rows = tab === 'pending' ? myPending : myHistory
  const detailTarget = detailTargetId ? rows.find((op) => op.id === detailTargetId) : undefined

  const { pageItems, page, pageCount, pageSize, setPage, setPageSize, totalCount, rangeStart, rangeEnd } =
    usePagination(rows, SHOW_ALL, 'mes-signatures')

  /** For the Historique tab: which of my/admin-visible slots are signed on this operation. */
  const mySignedSlotsOn = (op: OperationInterbancaire): SignatureSlot[] =>
    session.signerActor && op.signedSlots?.includes(session.signerActor) ? [session.signerActor] : []

  return (
    <div className="flex flex-1 flex-col overflow-hidden bg-white/60">
      <PageHeader title="Mes signatures" badge="Trésorerie" />

      <PageTabs
        tabs={[
          { id: 'pending', label: `En attente${myPending.length > 0 ? ` (${myPending.length})` : ''}` },
          { id: 'history', label: 'Historique' },
        ]}
        activeTab={tab}
        onTabChange={(id) => {
          setTab(id as Tab)
          setPage(1)
        }}
      />

      <div className="flex items-center gap-3 border-b border-neutral-200 bg-neutral-50 px-4 py-1.5">
        <span className="text-[10px] text-neutral-400">
          {tab === 'pending'
            ? myPending.length === 0
              ? 'Aucune signature en attente pour vous.'
              : `${myPending.length} opération(s) en attente de votre signature`
            : myHistory.length === 0
              ? "Aucune opération signée sous votre rôle pour l'instant."
              : `${myHistory.length} opération(s) signée(s) sous votre rôle`}
        </span>
      </div>

      <div className="flex flex-1 flex-col overflow-hidden p-4">
        <div className="flex flex-1 flex-col overflow-hidden rounded border border-neutral-200 bg-white">
          <div className="flex-1 overflow-auto">
            <table className="w-full text-left text-[11px]">
              <thead className="sticky top-0 z-10 bg-neutral-50 text-[9.5px] uppercase tracking-wide text-neutral-500">
                <tr>
                  <th className="px-3 py-2 font-semibold">Référence</th>
                  <th className="px-3 py-2 font-semibold">Contrepartie</th>
                  <th className="px-3 py-2 text-right font-semibold">Montant</th>
                  <th className="px-3 py-2 font-semibold">Date de valeur</th>
                  <th className="px-3 py-2 font-semibold">{tab === 'pending' ? 'Créneau en attente' : 'Créneau(x) signé(s)'}</th>
                  <th className="px-3 py-2 font-semibold">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-100">
                {pageItems.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-3 py-6 text-center text-[11px] text-neutral-400">
                      {tab === 'pending' ? 'Rien à signer pour le moment.' : 'Aucune opération dans l’historique.'}
                    </td>
                  </tr>
                ) : (
                  pageItems.map((op) => (
                    <tr key={op.id} className="align-middle">
                      <td className="px-3 py-1.5 font-medium text-neutral-800">{op.reference}</td>
                      <td className="px-3 py-1.5 text-neutral-600">{op.contrepartieBic}</td>
                      <td className="px-3 py-1.5 text-right tabular-nums text-neutral-800">
                        {formatAmount(op.montant)} {op.currency}
                      </td>
                      <td className="px-3 py-1.5 text-neutral-600">{formatDateFr(op.valueDate)}</td>
                      <td className="px-3 py-1.5 text-neutral-600">
                        {(tab === 'pending' ? allowedSlots(op) : mySignedSlotsOn(op))
                          .map((slot) => SIGNATURE_SLOT_LABELS[slot])
                          .join(', ')}
                      </td>
                      <td className="px-3 py-1.5">
                        <button
                          type="button"
                          onClick={() => setDetailTargetId(op.id)}
                          className="flex items-center gap-1 rounded border border-neutral-300 px-2 py-1 text-[10px] font-medium text-neutral-600 hover:bg-neutral-50"
                        >
                          <EyeIcon className="h-3 w-3" />
                          {tab === 'pending' ? 'Voir / Signer' : 'Voir'}
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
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
            itemLabel="opérations"
          />
        </div>
      </div>

      <Modal
        open={!!detailTargetId}
        onClose={() => setDetailTargetId(null)}
        title={detailTarget ? `Détails — ${detailTarget.reference}` : 'Détails'}
        widthClassName="w-[780px]"
      >
        {detailTarget && (
          <div className="flex flex-col gap-3">
            <Mt320SignatureProgress op={detailTarget} />
            <Mt320DocumentView op={detailTarget} />
            <div className="flex flex-wrap items-center justify-end gap-1.5">
              {allowedSlots(detailTarget).map((slot) => (
                <button
                  key={slot}
                  type="button"
                  onClick={() => handleSign(detailTarget, slot)}
                  className="flex items-center justify-center gap-1.5 rounded bg-brand-red px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-brand-red-dark"
                >
                  <PenIcon className="h-3 w-3" />
                  Signer ({SIGNATURE_SLOT_LABELS[slot]})
                </button>
              ))}
            </div>
          </div>
        )}
      </Modal>

      {signModal}
    </div>
  )
}
