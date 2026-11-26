import { useMemo } from 'react'
import { PageHeader } from '../components/treasury/PageHeader'
import { useEditHistoryLog } from '../components/treasury/useEditHistoryLog'
import { useUsers } from '../lib/rbac'
import { useOperations } from '../lib/interbancaire'
import { useTitres } from '../lib/titres'
import { useTitresClients } from '../lib/titresClients'
import { useOperationsTitres } from '../lib/operationsTitres'
import { useObligations } from '../lib/obligations'
import { useAgences } from '../lib/agences'
import { BanknoteIcon, ClipboardIcon, ClockIcon, FileTextIcon, GlobeIcon, LandmarkIcon, LayersIcon, LockIcon, UsersIcon } from '../components/icons'
import type { Session } from '../lib/auth'

interface AdminDashboardPageProps {
  session: Session
}

/** Built-in roles in a fixed display order — see lib/roles.ts's ROLES_INTEGRES. */
const ROLE_ORDER = ['SuperTresorier', 'Administrateur', 'Tresorier', 'Agent', 'Controleur'] as const

const ROLE_LABELS: Record<string, string> = {
  SuperTresorier: 'Super Trésorier',
  Administrateur: 'Administrateur',
  Tresorier: 'Trésorier',
  Agent: 'Agent',
  Controleur: 'Contrôleur',
}

/**
 * Categorical palette for the role-breakdown bars — first 5 slots of the
 * dataviz skill's default validated theme, in its fixed adjacent order (CVD +
 * normal-vision floors pass at this length; the contrast WARN on 3 of the 5
 * against a white surface is covered by the count each bar already labels
 * directly, per the skill's relief rule). Any custom role (created in Gestion
 * des privilèges) folds into a neutral "Autres" bucket rather than getting its
 * own generated hue.
 */
const ROLE_COLORS: Record<string, string> = {
  SuperTresorier: '#2a78d6',
  Administrateur: '#eb6834',
  Tresorier: '#1baf7a',
  Agent: '#eda100',
  Controleur: '#e87ba4',
}
const CUSTOM_ROLE_COLOR = '#9a9a9a'

function formatDateTime(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  return date.toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })
}

interface ModuleTileProps {
  icon: (props: { className?: string }) => React.ReactElement
  label: string
  value: number
}

function ModuleTile({ icon: Icon, label, value }: ModuleTileProps) {
  return (
    <div className="flex items-center gap-3 rounded-lg border border-neutral-200 bg-white p-3.5">
      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-brand-red/10 text-brand-red">
        <Icon className="h-4 w-4" />
      </span>
      <div className="flex flex-col">
        <span className="text-[17px] font-bold leading-none text-neutral-900">{value.toLocaleString('fr-FR')}</span>
        <span className="mt-1 text-[10.5px] font-medium text-neutral-500">{label}</span>
      </div>
    </div>
  )
}

/**
 * Admin's own landing page — deliberately not the treasury Dashboard: an
 * Administrateur no longer sees treasury metrics at all (see rbac.ts's
 * DEFAULT_PRIVILEGES), only this technical view (user base, data volume,
 * recent activity) plus the Devise tab. Rendered in place of DashboardPage
 * for that one role — see App.tsx's 'dashboard' case.
 */
export function AdminDashboardPage({ session }: AdminDashboardPageProps) {
  const users = useUsers()
  const operations = useOperations()
  const titres = useTitres()
  const titresClients = useTitresClients()
  const operationsTitres = useOperationsTitres()
  const obligations = useObligations()
  const agences = useAgences()
  const { history } = useEditHistoryLog()

  const roleBreakdown = useMemo(() => {
    const counts = new Map<string, number>()
    for (const u of users) counts.set(u.role, (counts.get(u.role) ?? 0) + 1)
    const known = ROLE_ORDER.filter((r) => counts.has(r)).map((r) => ({
      role: r as string,
      label: ROLE_LABELS[r],
      count: counts.get(r) ?? 0,
      color: ROLE_COLORS[r],
    }))
    const customCount = [...counts.entries()]
      .filter(([r]) => !(ROLE_ORDER as readonly string[]).includes(r))
      .reduce((total, [, count]) => total + count, 0)
    return customCount > 0 ? [...known, { role: 'autres', label: 'Autres rôles', count: customCount, color: CUSTOM_ROLE_COLOR }] : known
  }, [users])
  const maxRoleCount = Math.max(1, ...roleBreakdown.map((r) => r.count))

  const activeCount = users.filter((u) => u.actif).length
  const bannedCount = users.length - activeCount

  const recentActivity = useMemo(
    () => [...history].sort((a, b) => (a.modifiedAt < b.modifiedAt ? 1 : -1)).slice(0, 8),
    [history],
  )

  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      <PageHeader title="Tableau de bord" badge="Administration" />

      <div className="flex flex-1 flex-col gap-5 overflow-auto bg-neutral-50/55 p-4">
        <div>
          <h2 className="text-[15px] font-bold text-neutral-900">Bonjour, {session.displayName}</h2>
          <p className="mt-0.5 text-[11px] text-neutral-500">
            Vue technique : utilisateurs, volumétrie des données et activité récente. Le pilotage de trésorerie se
            trouve sur les comptes Trésorier et Super Trésorier.
          </p>
        </div>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <ModuleTile icon={UsersIcon} label="Utilisateurs" value={users.length} />
          <ModuleTile icon={ClipboardIcon} label="Comptes actifs" value={activeCount} />
          <ModuleTile icon={LockIcon} label="Comptes bannis" value={bannedCount} />
          <ModuleTile icon={LayersIcon} label="Rôles distincts" value={roleBreakdown.length} />
        </div>

        <div className="rounded-lg border border-neutral-200 bg-white p-4">
          <h3 className="text-[11.5px] font-bold uppercase tracking-wide text-neutral-800">Utilisateurs par rôle</h3>
          <div className="mt-3 flex flex-col gap-2.5">
            {roleBreakdown.map((r) => (
              <div key={r.role} className="flex items-center gap-3">
                <span className="w-[110px] shrink-0 text-[10.5px] font-medium text-neutral-600">{r.label}</span>
                <div className="h-3 flex-1 overflow-hidden rounded-full bg-neutral-100">
                  <div
                    className="h-full rounded-full"
                    style={{ width: `${(r.count / maxRoleCount) * 100}%`, background: r.color }}
                  />
                </div>
                <span className="w-8 shrink-0 text-right text-[11px] font-bold text-neutral-900">{r.count}</span>
              </div>
            ))}
          </div>
        </div>

        <div>
          <h3 className="mb-2 text-[11.5px] font-bold uppercase tracking-wide text-neutral-800">Volumétrie par module</h3>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
            <ModuleTile icon={BanknoteIcon} label="Opérations interbancaires" value={operations.length} />
            <ModuleTile icon={LandmarkIcon} label="Titres — portefeuille propre" value={titres.length} />
            <ModuleTile icon={LandmarkIcon} label="Titres — portefeuille clients" value={titresClients.length} />
            <ModuleTile icon={LayersIcon} label="Opérations sur titres" value={operationsTitres.length} />
            <ModuleTile icon={FileTextIcon} label="Obligations" value={obligations.length} />
            <ModuleTile icon={GlobeIcon} label="Agences" value={agences.length} />
          </div>
        </div>

        <div className="rounded-lg border border-neutral-200 bg-white p-4">
          <h3 className="text-[11.5px] font-bold uppercase tracking-wide text-neutral-800">Activité récente</h3>
          {recentActivity.length === 0 ? (
            <p className="mt-2 text-[10.5px] text-neutral-400">Aucune modification enregistrée.</p>
          ) : (
            <ul className="mt-2 flex flex-col divide-y divide-neutral-100">
              {recentActivity.map((entry) => (
                <li key={entry.id} className="flex items-center justify-between gap-3 py-2 text-[11px]">
                  <div className="flex flex-col">
                    <span className="font-medium text-neutral-800">
                      {entry.modifiedBy} — {entry.columnLabel} sur {entry.rowLabel}
                    </span>
                    <span className="text-[9.5px] text-neutral-400">{formatDateTime(entry.modifiedAt)}</span>
                  </div>
                  <span className="shrink-0 font-mono text-[10.5px] font-semibold text-neutral-700">
                    {entry.newValue.toLocaleString('fr-FR')}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>

        <p className="flex items-center gap-1.5 text-[9.5px] text-neutral-400">
          <ClockIcon className="h-3 w-3" />
          Suivi des connexions (trafic) : pas encore activé — nécessite la liste SharePoint
          Tresorerie_Connexions (voir scripts/08-create-connexions-list.ps1).
        </p>
      </div>
    </div>
  )
}
