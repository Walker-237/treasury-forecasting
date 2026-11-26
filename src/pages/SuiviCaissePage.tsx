import { useMemo, useState } from 'react'
import { PageHeader } from '../components/treasury/PageHeader'
import { PageTabs } from '../components/treasury/PageTabs'
import { SuiviCaisseXafTab } from '../components/treasury/SuiviCaisseXafTab'
import { SuiviCaisseDeviseTab } from '../components/treasury/SuiviCaisseDeviseTab'
import { SuiviCaisseAgencesTab } from '../components/treasury/SuiviCaisseAgencesTab'
import { SuiviCaisseImport } from '../components/treasury/SuiviCaisseImport'
import { SuiviCaisseImportDevise } from '../components/treasury/SuiviCaisseImportDevise'
import { SuiviCaisseJournees } from '../components/treasury/SuiviCaisseJournees'
import { RelancesDepassementSwitch } from '../components/treasury/RelancesDepassementSwitch'
import { formatDateFr } from '../components/treasury/format'
import { CalendarIcon, UploadIcon } from '../components/icons'
import { useEncaisses, useLimites } from '../lib/suiviCaisseStore'
import { datesDisponibles } from '../lib/suiviCaisse'
import { isAdministratorRole, type Session } from '../lib/auth'

type OngletSuivi = 'xaf' | 'devise' | 'agences'

const ONGLETS_BASE: { id: OngletSuivi; label: string }[] = [
  { id: 'xaf', label: 'Encaisse XAF' },
  { id: 'devise', label: 'Encaisse en devise' },
  { id: 'agences', label: 'Agences' },
]

/**
 * Suivi de caisse — trois onglets : Encaisse XAF (rechargé chaque jour depuis le
 * fichier texte ENCAISSE_DEMO), Encaisse en devise (saisie) et Agences (personnel).
 * La journée affichée est choisie ici et partagée par les deux premiers onglets.
 */
export function SuiviCaissePage({ session }: { session: Session }) {
  const toutesEncaisses = useEncaisses()
  const toutesLimites = useLimites()
  // Directeur d'Agence : lecture seule, jamais les autres agences — voir
  // rbac.ts's DEFAULT_PRIVILEGES.DA. Filtrer les lignes ici, une fois, avant
  // de les passer aux onglets (les totaux de chaque onglet se recalculent
  // sur ce qu'ils reçoivent, donc un "total réseau" devient simplement le
  // total de cette seule agence — jamais une agrégation qui révélerait les
  // autres par soustraction).
  const estDA = session.role === 'DA'
  const encaisses = useMemo(
    () => (estDA && session.agenceCode ? toutesEncaisses.filter((l) => l.code === session.agenceCode) : toutesEncaisses),
    [toutesEncaisses, estDA, session.agenceCode],
  )
  const limites = useMemo(
    () => (estDA && session.agenceCode ? new Map([...toutesLimites].filter(([code]) => code === session.agenceCode)) : toutesLimites),
    [toutesLimites, estDA, session.agenceCode],
  )
  const [onglet, setOnglet] = useState<OngletSuivi>('xaf')
  // Un seul panneau à la fois au-dessus du tableau : l'import ou la gestion des journées.
  const [panneau, setPanneau] = useState<'import' | 'journees' | null>(null)
  const [dateChoisie, setDateChoisie] = useState<string | null>(null)

  const dates = useMemo(() => datesDisponibles(encaisses, 'TOUTES'), [encaisses])
  // Une date choisie qui a disparu (import remplacé, données vidées) retombe sur la plus récente.
  const date = dateChoisie && dates.includes(dateChoisie) ? dateChoisie : (dates[0] ?? null)

  const parDate = onglet !== 'agences'
  // Le DA est en lecture seule et borné à sa propre agence : l'onglet
  // "Agences" (annuaire des responsables, toutes agences) et l'import/la
  // gestion des journées (des actions réseau entier, pas "sa" journée) n'ont
  // pas de sens pour ce rôle.
  const ongletsVisibles = estDA ? ONGLETS_BASE.filter((o) => o.id !== 'agences') : ONGLETS_BASE

  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      <PageHeader title="Suivi de caisse" badge="Trésorerie" />
      <PageTabs
        tabs={ongletsVisibles}
        activeTab={onglet}
        onTabChange={(id) => {
          setOnglet(id as OngletSuivi)
          setPanneau(null)
        }}
      />

      <div className="flex flex-1 flex-col gap-3 overflow-hidden bg-neutral-50/55 p-4">
        {parDate && (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <label className="flex items-center gap-2 text-[11px] text-neutral-600">
              Journée
              <select
                value={date ?? ''}
                onChange={(e) => setDateChoisie(e.target.value)}
                disabled={dates.length === 0}
                className="rounded border border-neutral-300 bg-white px-2 py-1 text-[11px] font-medium text-neutral-800"
              >
                {dates.length === 0 && <option value="">Aucun import</option>}
                {dates.map((d) => (
                  <option key={d} value={d}>
                    {formatDateFr(d)}
                  </option>
                ))}
              </select>
            </label>
            {!estDA && (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setPanneau((courant) => (courant === 'journees' ? null : 'journees'))}
                  className="flex items-center gap-1.5 rounded border border-neutral-300 bg-white px-2.5 py-1 text-[10.5px] font-semibold text-neutral-700 hover:bg-neutral-50"
                >
                  <CalendarIcon className="h-3 w-3" />
                  Gérer les journées
                </button>
                <button
                  type="button"
                  onClick={() => setPanneau((courant) => (courant === 'import' ? null : 'import'))}
                  className="flex items-center gap-1.5 rounded bg-brand-red px-2.5 py-1 text-[10.5px] font-semibold text-white hover:bg-brand-red-dark"
                >
                  <UploadIcon className="h-3 w-3" />
                  {onglet === 'xaf' ? 'Importer le fichier du jour' : 'Importer les soldes de caisses'}
                </button>
              </div>
            )}
          </div>
        )}

        {onglet === 'xaf' && !estDA && (
          <div className="rounded border border-neutral-200 bg-white px-3 py-2">
            <RelancesDepassementSwitch isAdministrator={isAdministratorRole(session.role)} />
          </div>
        )}

        {onglet === 'xaf' && !estDA && (
          <SuiviCaisseImport
            open={panneau === 'import'}
            onClose={() => setPanneau(null)}
            encaisses={encaisses}
            onImported={(importee) => setDateChoisie(importee)}
          />
        )}
        {onglet === 'devise' && !estDA && (
          <SuiviCaisseImportDevise
            open={panneau === 'import'}
            onClose={() => setPanneau(null)}
            encaisses={encaisses}
            onImported={(importee) => setDateChoisie(importee)}
          />
        )}

        {parDate && !estDA && (
          <SuiviCaisseJournees open={panneau === 'journees'} onClose={() => setPanneau(null)} encaisses={encaisses} />
        )}

        {onglet === 'agences' && !estDA ? (
          <SuiviCaisseAgencesTab />
        ) : date === null ? (
          <div className="flex flex-1 items-center justify-center rounded border border-dashed border-neutral-300 bg-white p-8 text-center text-[11px] text-neutral-500">
            {estDA
              ? 'Aucun encaisse pour cette agence pour l’instant.'
              : "Aucun encaisse importé pour l'instant. Utilisez le bouton d'import en haut à droite : le fichier ENCAISSE_DEMO_JJMMAAAA.txt dans l'onglet Encaisse XAF, caisses_solde_JJMMAAAA.txt dans l'onglet Encaisse en devise."}
          </div>
        ) : onglet === 'xaf' ? (
          <SuiviCaisseXafTab key={date} encaisses={encaisses} limites={limites} date={date} readOnly={estDA} />
        ) : (
          <SuiviCaisseDeviseTab key={date} encaisses={encaisses} date={date} readOnly={estDA} />
        )}
      </div>
    </div>
  )
}
