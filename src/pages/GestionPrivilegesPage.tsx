import { useEffect, useState } from 'react'
import { PageHeader } from '../components/treasury/PageHeader'
import { ConfirmModal } from '../components/ConfirmModal'
import { Modal } from '../components/Modal'
import { CheckCheckIcon, PlusIcon, XIcon } from '../components/icons'
import { PAGE_IDS, createRole, deleteRole, setRolePrivileges, usePrivileges, useRoles, type AppRole, type PageId } from '../lib/rbac'
import { LONGUEUR_MAX_ROLE, estRoleIntegre } from '../lib/roles'
import { toastError, toastSuccess } from '../lib/toast'

const ROLE_LABELS: Record<string, string> = {
  SuperTresorier: 'Super Trésorier',
  Administrateur: 'Administrateur',
  Tresorier: 'Trésorier',
  Agent: 'Agent',
  Controleur: 'Contrôleur',
}

/** Un rôle créé ici n'a pas de libellé traduit : son nom fait foi. */
const libelleRole = (role: AppRole) => ROLE_LABELS[role] ?? role

const PAGE_LABELS: Record<PageId, string> = {
  dashboard: 'Tableau de bord',
  projection: 'Projection de liquidité',
  'rapport-general': 'Rapport général',
  'suivi-decision': 'Synthèse',
  'saisie-agences': 'Saisie agences',
  'validation-tresorerie': 'Validation trésorerie',
  'suivi-caisse': 'Suivi de caisse',
  'releves-beac': 'Relevés BEAC',
  'portefeuille-titres': 'Portefeuille titres (propre et client)',
  'swap-titres': 'Swap des titres',
  'achat-vente-titres': 'Vente de titres',
  'pension-livree': 'Pension livrée',
  'remboursement-titres': 'Remboursement titres',
  'reporting-titres': 'Reporting titres',
  obligations: 'Obligations',
  'reserves-obligatoires': 'Réserves obligatoires',
  emprunts: 'EIB - PIB',
  'mes-signatures': 'Mes signatures',
  amortissement: 'Emprunts BEAC AIM',
  'emprunts-autres-institutions': "Emprunts d'autres institutions",
  'controle-mt320': 'Contrôle MT320',
  devise: 'Devise — tableau de bord',
  'devise-disponibilite': 'Devise — disponibilité par agence (sans montant)',
  'journal-activite': "Journal d'activité",
  'gestion-utilisateurs': 'Gestion des utilisateurs',
  'gestion-privileges': 'Privilèges',
}

type PrivilegeDraft = Record<AppRole, string[]>

function cloneDraft(roles: readonly AppRole[], source: Record<AppRole, string[]>): PrivilegeDraft {
  return Object.fromEntries(roles.map((role) => [role, [...(source[role] ?? [])]])) as PrivilegeDraft
}

interface RoleDiff {
  role: AppRole
  added: PageId[]
  removed: PageId[]
}

function diffDrafts(roles: readonly AppRole[], committed: Record<AppRole, string[]>, draft: PrivilegeDraft): RoleDiff[] {
  return roles.filter((role) => role !== 'SuperTresorier')
    .map((role) => {
      const before = new Set(committed[role] ?? [])
      const after = new Set(draft[role] ?? [])
      const added = PAGE_IDS.filter((id) => after.has(id) && !before.has(id))
      const removed = PAGE_IDS.filter((id) => before.has(id) && !after.has(id))
      return { role, added, removed }
    })
    .filter((d) => d.added.length > 0 || d.removed.length > 0)
}

export function GestionPrivilegesPage() {
  const privileges = usePrivileges()
  const roles = useRoles()
  const [draft, setDraft] = useState<PrivilegeDraft>(() => cloneDraft(roles, privileges))
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [savedFlash, setSavedFlash] = useState(false)

  // Création d'un rôle : un nom et les pages qu'il ouvre.
  const [creationOuverte, setCreationOuverte] = useState(false)
  const [nomNouveau, setNomNouveau] = useState('')
  const [pagesNouveau, setPagesNouveau] = useState<Set<string>>(new Set())
  const [erreurCreation, setErreurCreation] = useState<string | null>(null)
  const [creationEnCours, setCreationEnCours] = useState(false)
  const [roleASupprimer, setRoleASupprimer] = useState<AppRole | null>(null)

  // Le brouillon suit l'ensemble des rôles : une colonne créée ou supprimée apparaît ou disparaît sans
  // écraser les modifications en cours sur les autres. Un rôle absent du brouillon repart de l'état enregistré,
  // sans quoi ses pages seraient prises pour « toutes retirées ».
  useEffect(() => {
    setDraft((prev) => Object.fromEntries(roles.map((role) => [role, role in prev ? prev[role] : [...(privileges[role] ?? [])]])))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roles.join('\u0000')])

  const changes = diffDrafts(roles, privileges, draft)
  const isDirty = changes.length > 0

  const toggleDraft = (role: AppRole, pageId: PageId) => {
    if (role === 'SuperTresorier') return
    setDraft((prev) => {
      const current = prev[role] ?? []
      const next = current.includes(pageId) ? current.filter((id) => id !== pageId) : [...current, pageId]
      return { ...prev, [role]: next }
    })
  }

  const discardChanges = () => {
    setDraft(cloneDraft(roles, privileges))
  }

  const applyChanges = async () => {
    setConfirmOpen(false)
    const echecs: string[] = []
    for (const { role } of changes) {
      const resultat = await setRolePrivileges(role, draft[role] ?? [])
      if (!resultat.success) echecs.push(libelleRole(role))
    }
    if (echecs.length > 0) {
      // Les rôles en échec restent modifiés dans le brouillon : rien n'est perdu, on peut réessayer.
      toastError(`L'enregistrement a échoué pour : ${echecs.join(', ')}. Réessayez.`, { title: 'Privilèges' })
      return
    }
    setSavedFlash(true)
    window.setTimeout(() => setSavedFlash(false), 2200)
    toastSuccess('Les privilèges ont été mis à jour.', { title: 'Privilèges' })
  }

  const ouvrirCreation = () => {
    setNomNouveau('')
    setPagesNouveau(new Set())
    setErreurCreation(null)
    setCreationOuverte(true)
  }

  const basculerPageNouveau = (pageId: string) =>
    setPagesNouveau((courant) => {
      const suivant = new Set(courant)
      if (suivant.has(pageId)) suivant.delete(pageId)
      else suivant.add(pageId)
      return suivant
    })

  const creer = async () => {
    setCreationEnCours(true)
    try {
      const resultat = await createRole(nomNouveau, [...pagesNouveau])
      if (!resultat.success) {
        setErreurCreation(resultat.error ?? 'La création du rôle a échoué.')
        return
      }
      setCreationOuverte(false)
      toastSuccess(`Le rôle « ${resultat.role} » a été créé.`, { title: 'Privilèges' })
    } finally {
      setCreationEnCours(false)
    }
  }

  const supprimer = async () => {
    const role = roleASupprimer
    setRoleASupprimer(null)
    if (!role) return
    const resultat = await deleteRole(role)
    if (resultat.success) toastSuccess(`Le rôle « ${role} » a été supprimé.`, { title: 'Privilèges' })
    else toastError(resultat.error ?? 'La suppression a échoué.', { title: 'Privilèges' })
  }

  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      <PageHeader title="Privilèges" badge="Administration" />

      <div className="flex flex-1 flex-col overflow-hidden bg-neutral-50/55 p-4">
        <div className="flex items-start justify-between gap-4 px-1 pb-3">
          <div>
            <h2 className="text-[12px] font-bold uppercase tracking-wide text-neutral-900">Pages accessibles par rôle</h2>
            <p className="text-[10.5px] text-neutral-500">
              Cochez les pages que chaque rôle peut atteindre, puis confirmez pour appliquer. « Nouveau rôle » crée un
              rôle qui ne porte que des droits d'accès aux pages. Le Super Trésorier conserve toujours un accès
              complet, pour éviter de se verrouiller hors de l'application.
            </p>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={ouvrirCreation}
              className="flex items-center gap-1.5 rounded border border-neutral-300 bg-white px-3 py-1.5 text-[11px] font-semibold text-neutral-700 hover:bg-neutral-50"
            >
              <PlusIcon className="h-3 w-3" />
              Nouveau rôle
            </button>
            {savedFlash && (
              <span className="[animation:flash-in_0.2s_ease-out] rounded-[3px] border border-emerald-200 bg-emerald-50 px-2 py-1 text-[10px] font-semibold text-emerald-700">
                Privilèges enregistrés
              </span>
            )}
            {isDirty && (
              <>
                <span className="text-[10px] font-medium text-amber-600">Modifications non enregistrées</span>
                <button
                  type="button"
                  onClick={discardChanges}
                  className="rounded border border-neutral-300 px-3 py-1.5 text-[11px] font-medium text-neutral-600 hover:bg-neutral-50"
                >
                  Annuler
                </button>
              </>
            )}
            <button
              type="button"
              disabled={!isDirty}
              onClick={() => setConfirmOpen(true)}
              className={`rounded px-3 py-1.5 text-[11px] font-semibold text-white transition-colors ${
                isDirty ? 'bg-brand-red hover:bg-brand-red-dark' : 'cursor-not-allowed bg-neutral-300'
              }`}
            >
              Confirmer
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-auto rounded border border-neutral-200 bg-white">
          <table className="w-full text-left text-[11px]">
            <thead className="sticky top-0 z-20 bg-neutral-50 text-[9.5px] uppercase tracking-wide text-neutral-500">
              <tr>
                <th className="px-3 py-2 font-semibold">Page</th>
                {roles.map((role) => (
                  <th key={role} className="px-3 py-2 text-center font-semibold">
                    <span className="inline-flex items-center gap-1.5">
                      {libelleRole(role)}
                      {!estRoleIntegre(role) && (
                        <button
                          type="button"
                          onClick={() => setRoleASupprimer(role)}
                          title={`Supprimer le rôle « ${role} »`}
                          aria-label={`Supprimer le rôle ${role}`}
                          className="rounded border border-red-200 p-0.5 text-red-600 hover:bg-red-50"
                        >
                          <XIcon className="h-2.5 w-2.5" />
                        </button>
                      )}
                    </span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-100">
              {PAGE_IDS.map((pageId) => (
                <tr key={pageId} className="align-middle">
                  <td className="px-3 py-2 font-medium text-neutral-800">{PAGE_LABELS[pageId]}</td>
                  {roles.map((role) => {
                    const isSuperTresorier = role === 'SuperTresorier'
                    const checked = isSuperTresorier ? true : (draft[role] ?? []).includes(pageId)
                    return (
                      <td key={role} className="px-3 py-2 text-center">
                        <button
                          type="button"
                          disabled={isSuperTresorier}
                          onClick={() => toggleDraft(role, pageId)}
                          title={isSuperTresorier ? 'Toujours autorisé' : 'Cliquer pour changer'}
                          className={`inline-flex h-5 w-5 items-center justify-center rounded border transition-colors ${
                            checked
                              ? 'border-brand-red bg-brand-red text-white'
                              : 'border-neutral-300 bg-white text-transparent'
                          } ${isSuperTresorier ? 'cursor-not-allowed opacity-70' : 'hover:border-brand-red'}`}
                        >
                          <CheckCheckIcon className="h-3 w-3" />
                        </button>
                      </td>
                    )
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <p className="px-1 pt-2 text-[9.5px] text-neutral-400">
          Les privilèges et les rôles créés ici sont enregistrés dans la liste SharePoint Tresorerie_Privileges : ils
          s'appliquent à tous les utilisateurs. Hors Power Apps (développement local), ils restent dans ce navigateur.
        </p>
      </div>

      <ConfirmModal
        open={confirmOpen}
        title="Confirmer les privilèges"
        description="Les changements suivants seront appliqués immédiatement et affecteront les pages visibles pour chaque rôle concerné :"
        confirmLabel="Appliquer"
        onCancel={() => setConfirmOpen(false)}
        onConfirm={() => void applyChanges()}
      >
        <ul className="mt-3 flex flex-col gap-2">
          {changes.map(({ role, added, removed }) => (
            <li key={role} className="rounded border border-neutral-200 bg-neutral-50 px-2.5 py-2">
              <p className="text-[10.5px] font-semibold text-neutral-800">{libelleRole(role)}</p>
              {added.length > 0 && (
                <p className="text-[10px] text-emerald-700">
                  + {added.map((id) => PAGE_LABELS[id]).join(', ')}
                </p>
              )}
              {removed.length > 0 && (
                <p className="text-[10px] text-red-600">
                  − {removed.map((id) => PAGE_LABELS[id]).join(', ')}
                </p>
              )}
            </li>
          ))}
        </ul>
      </ConfirmModal>

      <Modal open={creationOuverte} onClose={() => setCreationOuverte(false)} title="Nouveau rôle" widthClassName="w-[480px]">
        <div className="flex flex-col gap-3">
          <label className="flex flex-col gap-1 text-[10.5px] text-neutral-600">
            Nom du rôle
            <input
              value={nomNouveau}
              onChange={(e) => {
                setNomNouveau(e.target.value)
                setErreurCreation(null)
              }}
              maxLength={LONGUEUR_MAX_ROLE}
              autoFocus
              placeholder="Ex. Chef de caisse"
              className="rounded border border-neutral-300 bg-white px-2 py-1.5 text-[11px] outline-none focus:border-brand-red"
            />
          </label>

          <fieldset>
            <div className="mb-1 flex items-center justify-between">
              <legend className="text-[10.5px] text-neutral-600">Pages accessibles ({pagesNouveau.size}/{PAGE_IDS.length})</legend>
              <span className="flex gap-2 text-[10px]">
                <button type="button" onClick={() => setPagesNouveau(new Set(PAGE_IDS))} className="font-medium text-neutral-500 underline hover:text-neutral-800">
                  Tout cocher
                </button>
                <button type="button" onClick={() => setPagesNouveau(new Set())} className="font-medium text-neutral-500 underline hover:text-neutral-800">
                  Tout décocher
                </button>
              </span>
            </div>
            <div className="max-h-[300px] overflow-auto rounded border border-neutral-200">
              {PAGE_IDS.map((pageId) => (
                <label key={pageId} className="flex cursor-pointer items-center gap-2 border-b border-neutral-100 px-2 py-1.5 text-[11px] text-neutral-800 last:border-b-0 hover:bg-neutral-50">
                  <input type="checkbox" checked={pagesNouveau.has(pageId)} onChange={() => basculerPageNouveau(pageId)} className="h-3.5 w-3.5" />
                  {PAGE_LABELS[pageId]}
                </label>
              ))}
            </div>
          </fieldset>

          {erreurCreation && <p className="text-[10.5px] text-red-600">{erreurCreation}</p>}

          <div className="mt-1 flex justify-end gap-1.5">
            <button
              type="button"
              onClick={() => setCreationOuverte(false)}
              className="rounded border border-neutral-300 px-3 py-1.5 text-[11px] font-medium text-neutral-600 hover:bg-neutral-50"
            >
              Annuler
            </button>
            <button
              type="button"
              disabled={creationEnCours}
              onClick={() => void creer()}
              className="rounded bg-brand-red px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-brand-red-dark disabled:opacity-60"
            >
              {creationEnCours ? 'Création…' : 'Créer le rôle'}
            </button>
          </div>
        </div>
      </Modal>

      <ConfirmModal
        open={roleASupprimer !== null}
        title="Supprimer le rôle"
        description={
          roleASupprimer
            ? `Le rôle « ${roleASupprimer} » sera supprimé. C'est impossible tant qu'un utilisateur le porte : il faut d'abord changer son rôle dans Gestion des utilisateurs.`
            : ''
        }
        confirmLabel="Supprimer"
        tone="danger"
        onCancel={() => setRoleASupprimer(null)}
        onConfirm={() => void supprimer()}
      />
    </div>
  )
}
