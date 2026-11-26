import { useState } from 'react'
import { ConfirmModal } from '../ConfirmModal'
import { definirRelancesDepassement, useRelancesDepassement } from '../../lib/parametres'
import { toastError, toastInfo, toastSuccess } from '../../lib/toast'

/**
 * Interrupteur des relances automatiques par courriel : allumé, le flux Power Automate relance les agences en
 * dépassement tant qu'aucun commentaire n'est saisi ; éteint, plus aucun courriel ne part. Couper est
 * confirmé (on renonce à des alertes), rallumer ne l'est pas. Verrouillé quand la valeur ne peut pas
 * atteindre le flux — voir lib/parametres.ts.
 */
export function RelancesDepassementSwitch({ isAdministrator }: { isAdministrator: boolean }) {
  const { actif, modifiable, pret, erreur } = useRelancesDepassement()
  const [confirmerCoupure, setConfirmerCoupure] = useState(false)

  const appliquer = async (valeur: boolean) => {
    const ok = await definirRelancesDepassement(valeur, isAdministrator)
    if (!ok) {
      toastError("Le réglage n'a pas pu être enregistré.", { title: 'Relances automatiques' })
      return
    }
    if (valeur) toastSuccess("Les relances par courriel des dépassements sont réactivées.", { title: 'Relances automatiques' })
    else toastInfo("Les relances par courriel des dépassements sont coupées.", { title: 'Relances automatiques' })
  }

  if (!isAdministrator) return null

  return (
    <div className="flex flex-wrap items-center gap-2">
      <button
        type="button"
        role="switch"
        aria-checked={actif}
        aria-label="Relances automatiques par courriel des dépassements d'encaisse"
        disabled={!modifiable}
        onClick={() => (actif ? setConfirmerCoupure(true) : void appliquer(true))}
        className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors ${
          actif ? 'border-emerald-600 bg-emerald-600' : 'border-neutral-300 bg-neutral-200'
        } ${modifiable ? 'cursor-pointer' : 'cursor-not-allowed opacity-60'}`}
      >
        <span
          className={`inline-block h-3.5 w-3.5 rounded-full bg-white shadow transition-transform ${actif ? 'translate-x-[18px]' : 'translate-x-[3px]'}`}
        />
      </button>
      <div className="leading-tight">
        <div className="text-[11px] font-semibold text-neutral-800">
          Relances automatiques des dépassements : {!pret ? 'chargement…' : erreur ? 'état inconnu' : actif ? 'activées' : 'coupées'}
        </div>
        <div className="text-[9.5px] text-neutral-500">
          {!pret
            ? 'Lecture du réglage dans Tresorerie_Parametres…'
            : erreur
              ? "Verrouillé : la liste Tresorerie_Parametres n'a pas pu être lue, l'état réel des relances est inconnu. Rechargez la page."
              : actif
                ? 'Une agence en dépassement est relancée par courriel tant qu’aucun commentaire n’est saisi.'
                : 'Aucun courriel de relance n’est envoyé, même pour une agence en dépassement sans commentaire.'}
        </div>
      </div>

      <ConfirmModal
        open={confirmerCoupure}
        title="Couper les relances automatiques"
        description="Plus aucun courriel ne sera envoyé aux agences en dépassement, y compris celles qui n'ont pas encore commenté. Vous pourrez les réactiver à tout moment."
        confirmLabel="Couper les relances"
        tone="danger"
        onCancel={() => setConfirmerCoupure(false)}
        onConfirm={() => {
          setConfirmerCoupure(false)
          void appliquer(false)
        }}
      />
    </div>
  )
}
