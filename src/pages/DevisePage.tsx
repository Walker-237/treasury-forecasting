import { useMemo, useRef, useState } from 'react'
import { PageHeader } from '../components/treasury/PageHeader'
import { DeviseDashboard } from '../components/treasury/DeviseDashboard'
import { DeviseFiltres } from '../components/treasury/DeviseFiltres'
import { formatDateFr } from '../components/treasury/format'
import { useEncaisses } from '../lib/suiviCaisseStore'
import { PERIODES, agencesDevise, construireTableauDevise, datesDevise, type Periode } from '../lib/deviseDashboard'
import { DEVISES_ETRANGERES, type DeviseEtrangere } from '../lib/suiviCaisse'
import { exportDocumentElementToPdf } from '../lib/suiviDecisionExport'
import { toastError, toastSuccess } from '../lib/toast'
import type { Session } from '../lib/auth'

/**
 * Tableau de bord « Devise » : indicateurs, évolution, variations, concentration et positions
 * des soldes en devise du suivi de caisse, pour la journée choisie. Une rangée de filtres
 * (journée, devises, période des courbes, agence) recalcule tout d'un coup ; choisir une agence
 * bascule le tableau sur elle, avec sa place dans le réseau. Lecture seule — les soldes se
 * chargent et se corrigent dans Suivi de caisse. L'export PDF rastérise un exemplaire hors
 * champ, à largeur fixe, du même composant et des mêmes filtres (voir DeviseDashboard).
 */
export function DevisePage({ session }: { session: Session }) {
  const toutesEncaisses = useEncaisses()
  // Directeur d'Agence : jamais les autres agences, même agrégées dans un
  // total réseau ou un rang — voir rbac.ts's DEFAULT_PRIVILEGES.DA. Filtrer
  // les lignes AVANT construireTableauDevise (pas juste le sélecteur
  // d'agence) : sinon le "total réseau"/"part" resterait calculé sur tout le
  // réseau et révélerait les autres agences par soustraction.
  const encaisses = useMemo(
    () => (session.role === 'DA' && session.agenceCode ? toutesEncaisses.filter((l) => l.code === session.agenceCode) : toutesEncaisses),
    [toutesEncaisses, session.role, session.agenceCode],
  )
  const [dateChoisie, setDateChoisie] = useState<string | null>(null)
  const [devises, setDevises] = useState<DeviseEtrangere[]>([...DEVISES_ETRANGERES])
  // Par défaut, tout l'historique : le meilleur classement sur la durée. On le restreint ensuite au besoin.
  const [periode, setPeriode] = useState<Periode>('tout')
  const [depuis, setDepuis] = useState('')
  const [codeChoisi, setCodeChoisi] = useState<string | null>(null)
  const exportEnCours = useRef(false)
  const documentRef = useRef<HTMLDivElement>(null)

  const dates = useMemo(() => datesDevise(encaisses), [encaisses])
  // Une date choisie qui a disparu (journée supprimée) retombe sur la plus récente.
  const date = dateChoisie && dates.includes(dateChoisie) ? dateChoisie : (dates[0] ?? null)
  const agences = useMemo(() => agencesDevise(encaisses), [encaisses])
  // Une agence choisie dont les soldes ont été supprimés retombe sur « toutes les agences ».
  const code = codeChoisi && agences.some((a) => a.code === codeChoisi) ? codeChoisi : null
  const nbJournees = PERIODES.find((p) => p.valeur === periode)?.nb ?? Infinity
  const depuisEffectif = periode === 'depuis' && depuis ? depuis : null
  const tableau = useMemo(
    () => (date ? construireTableauDevise(encaisses, date, { devises, code, nbJournees, depuis: depuisEffectif }) : null),
    [encaisses, date, devises, code, nbJournees, depuisEffectif],
  )

  const changerPeriode = (p: Periode) => {
    setPeriode(p)
    // Premier passage en « depuis » : on part de la plus ancienne journée, à l'utilisateur de la resserrer.
    if (p === 'depuis' && !depuis) setDepuis(dates[dates.length - 1] ?? '')
  }

  const filtreLabel = [
    tableau?.agence ? `Agence : ${tableau.agence.agence} (${tableau.agence.code})` : 'Toutes les agences',
    devises.length < DEVISES_ETRANGERES.length ? `Devises : ${devises.join(', ')}` : 'Toutes les devises',
    periode === 'depuis' && depuis
      ? `Période : depuis le ${formatDateFr(depuis)}`
      : `Période : ${PERIODES.find((p) => p.valeur === periode)?.libelle.toLowerCase() ?? ''}`,
  ].join(' · ')

  const handleExportPdf = async () => {
    const node = documentRef.current?.querySelector<HTMLElement>('.rapport-general-document')
    if (!node || !date || exportEnCours.current) return
    exportEnCours.current = true
    try {
      await exportDocumentElementToPdf(node, `Devise_${date}${code ? `_${code}` : ''}.pdf`)
      toastSuccess(`Le tableau de bord Devise du ${formatDateFr(date)} a été exporté au format PDF.`, { title: 'Export' })
    } catch (err) {
      console.error('Export PDF Devise impossible', err)
      toastError("L'export PDF a échoué. Réessayez.", { title: 'Export' })
    } finally {
      exportEnCours.current = false
    }
  }

  return (
    <div className="flex flex-1 flex-col overflow-hidden bg-white/60">
      <PageHeader title="Devise" badge="Contrôle" onExportPdf={tableau ? () => void handleExportPdf() : undefined} />

      {tableau === null || date === null ? (
        <div className="flex flex-1 items-center justify-center p-8 text-center text-[11px] text-neutral-500">
          Aucun solde en devise pour l'instant. Chargez le fichier des caisses (caisses_solde_JJMMAAAA.txt) dans
          Suivi de caisse, onglet Encaisse en devise : le tableau de bord se remplit à partir de là.
        </div>
      ) : (
        <>
          <DeviseFiltres
            dates={dates}
            date={date}
            onDate={setDateChoisie}
            devises={devises}
            onDevises={setDevises}
            periode={periode}
            onPeriode={changerPeriode}
            depuis={depuis}
            onDepuis={setDepuis}
            agences={agences}
            code={code}
            onCode={setCodeChoisi}
          />

          <div className="flex-1 overflow-auto p-4">
            <DeviseDashboard tableau={tableau} variante="ecran" />
          </div>

          <div ref={documentRef} aria-hidden className="pointer-events-none fixed top-0 left-[-20000px] w-[880px]">
            <DeviseDashboard tableau={tableau} variante="pdf" generePar={session.displayName} filtreLabel={filtreLabel} />
          </div>
        </>
      )}
    </div>
  )
}
