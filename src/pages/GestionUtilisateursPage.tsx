import { useEffect, useMemo, useState } from 'react'
import { PageHeader } from '../components/treasury/PageHeader'
import { Modal } from '../components/Modal'
import { ConfirmModal } from '../components/ConfirmModal'
import { FilterIcon, LockIcon, PlusIcon, RotateCcwIcon, SearchIcon } from '../components/icons'
import { setUserActive, upsertUser, useRoles, useUsers, type AppRole, type AppUser } from '../lib/rbac'
import { SIGNATURE_SLOTS, SIGNATURE_SLOT_LABELS, type SignatureSlot } from '../lib/interbancaire'
import { useAgencesSuivi } from '../lib/suiviCaisseStore'
import { Office365UsersService } from '../generated/services/Office365UsersService'
import type { User } from '../generated/models/Office365UsersModel'
import { toastError, toastSuccess } from '../lib/toast'
import { usePagination, SHOW_ALL } from '../lib/usePagination'
import { Pagination } from '../components/treasury/Pagination'
import { FilterableColumnHeader } from '../components/treasury/FilterableColumnHeader'
import { useColumnFilters } from '../lib/useColumnFilters'

const ROLE_LABELS: Record<string, string> = {
  SuperTresorier: 'Super Trésorier',
  Administrateur: 'Administrateur',
  Tresorier: 'Trésorier',
  Agent: 'Agent',
  Controleur: 'Contrôleur',
}

const ROLE_BADGE_CLASSES: Record<string, string> = {
  SuperTresorier: 'bg-amber-50 text-amber-700 border-amber-300',
  Administrateur: 'bg-brand-red/10 text-brand-red border-brand-red/30',
  Tresorier: 'bg-blue-50 text-blue-700 border-blue-200',
  Agent: 'bg-neutral-100 text-neutral-700 border-neutral-300',
  Controleur: 'bg-purple-50 text-purple-700 border-purple-200',
}

/** Un rôle créé dans Gestion des privilèges n'a pas de libellé traduit : on affiche son nom tel quel. */
const libelleRole = (role: AppRole) => ROLE_LABELS[role] ?? role
const CLASSES_ROLE_PERSONNALISE = 'bg-teal-50 text-teal-700 border-teal-200'
const classesRole = (role: AppRole) => ROLE_BADGE_CLASSES[role] ?? CLASSES_ROLE_PERSONNALISE

interface PickedIdentity {
  email: string
  displayName: string
}

interface DraftUser {
  id?: string
  identity: PickedIdentity | null
  role: AppRole
  actif: boolean
  /** Which MT320 slot this account may sign — only meaningful for role 'Tresorier'. */
  signerActor?: SignatureSlot
  /** Agence (code Suivi de caisse) à laquelle ce compte est rattaché — only meaningful for role 'DA'. */
  agenceCode?: string
}

const EMPTY_DRAFT: DraftUser = { identity: null, role: 'Agent', actif: true, signerActor: undefined, agenceCode: undefined }

export function GestionUtilisateursPage() {
  const users = useUsers()
  const roles = useRoles()
  const agencesSuivi = useAgencesSuivi()
  const agencesTriees = useMemo(() => [...agencesSuivi].sort((a, b) => a.agence.localeCompare(b.agence, 'fr')), [agencesSuivi])
  const [draft, setDraft] = useState<DraftUser>(EMPTY_DRAFT)
  const [formOpen, setFormOpen] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)
  const [banTargetId, setBanTargetId] = useState<string | null>(null)

  const [query, setQuery] = useState('')
  const [searchResults, setSearchResults] = useState<User[]>([])
  const [searching, setSearching] = useState(false)
  const [searchError, setSearchError] = useState<string | null>(null)

  const sortedUsers = [...users].sort((a, b) => a.displayName.localeCompare(b.displayName))

  // --- Filters (table search) — distinct from `query`, which drives the
  // annuaire lookup inside the "add/edit user" identity picker below. ---
  const [tableSearch, setTableSearch] = useState('')

  const searchedUsers = useMemo(() => {
    const term = tableSearch.trim().toLowerCase()
    if (!term) return sortedUsers
    return sortedUsers.filter(
      (u) => u.displayName.toLowerCase().includes(term) || u.email.toLowerCase().includes(term),
    )
  }, [sortedUsers, tableSearch])

  const columnAccessors = useMemo(
    () => ({
      nom: (u: AppUser) => u.displayName,
      email: (u: AppUser) => u.email,
      role: (u: AppUser) => libelleRole(u.role),
      statut: (u: AppUser) => (u.actif ? 'Actif' : 'Banni'),
    }),
    [],
  )
  const { filteredRows: filteredUsers, distinctValues, filters, toggleValue, clearColumn, resetAll, hasActiveFilters: hasColumnFilters } =
    useColumnFilters(searchedUsers, columnAccessors)

  const hasActiveFilters = !!tableSearch || hasColumnFilters
  const resetFilters = () => {
    setTableSearch('')
    resetAll()
  }

  const { pageItems, page, pageCount, pageSize, setPage, setPageSize, totalCount, rangeStart, rangeEnd } = usePagination(filteredUsers, SHOW_ALL, 'gestion-utilisateurs')
  const banTarget = banTargetId ? users.find((u) => u.id === banTargetId) : undefined

  // Debounced directory search — fires ~300ms after the user stops typing,
  // and drops stale responses if a newer query has started since.
  useEffect(() => {
    if (draft.id) return // editing an existing user never re-searches identity
    const term = query.trim()
    if (term.length < 2) {
      setSearchResults([])
      setSearchError(null)
      return
    }
    let cancelled = false
    setSearching(true)
    const handle = window.setTimeout(async () => {
      const result = await Office365UsersService.SearchUserV2(term, 10)
      if (cancelled) return
      setSearching(false)
      if (!result.success || !result.data) {
        setSearchError("Recherche d'annuaire indisponible pour le moment.")
        setSearchResults([])
        return
      }
      setSearchError(null)
      setSearchResults(result.data.value ?? [])
    }, 300)
    return () => {
      cancelled = true
      window.clearTimeout(handle)
    }
  }, [query, draft.id])

  const openCreateForm = () => {
    setDraft(EMPTY_DRAFT)
    setFormError(null)
    setQuery('')
    setSearchResults([])
    setFormOpen(true)
  }

  const openEditForm = (user: AppUser) => {
    setDraft({
      id: user.id,
      identity: { email: user.email, displayName: user.displayName },
      role: user.role,
      actif: user.actif,
      signerActor: user.signerActor,
      agenceCode: user.agenceCode,
    })
    setFormError(null)
    setFormOpen(true)
  }

  const closeForm = () => {
    setFormOpen(false)
    setFormError(null)
  }

  const pickIdentity = (person: User) => {
    const email = person.Mail ?? person.UserPrincipalName
    if (!email) {
      setFormError("Ce profil n'a pas d'adresse e-mail exploitable.")
      return
    }
    setDraft((d) => ({ ...d, identity: { email, displayName: person.DisplayName ?? email } }))
    setFormError(null)
    setQuery('')
    setSearchResults([])
  }

  const [submitting, setSubmitting] = useState(false)

  const submitForm = async () => {
    if (!draft.identity) {
      setFormError('Recherchez et sélectionnez une personne dans l’annuaire.')
      return
    }

    if (!draft.id) {
      const emailTaken = users.some((u) => u.email.toLowerCase() === draft.identity!.email.toLowerCase())
      if (emailTaken) {
        setFormError('Un utilisateur avec cet e-mail existe déjà.')
        return
      }
    }

    setSubmitting(true)
    const result = await upsertUser({
      id: draft.id,
      email: draft.identity.email,
      displayName: draft.identity.displayName,
      role: draft.role,
      actif: draft.actif,
      signerActor: draft.role === 'Tresorier' ? draft.signerActor : undefined,
      agenceCode: draft.role === 'DA' ? draft.agenceCode : undefined,
    })
    setSubmitting(false)

    if (!result.success) {
      setFormError(result.error ?? "L'enregistrement a échoué. Veuillez réessayer.")
      return
    }

    toastSuccess(draft.id ? "L'utilisateur a été mis à jour." : "L'utilisateur a été créé.", { title: 'Gestion des utilisateurs' })
    closeForm()
  }

  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      <PageHeader title="Gestion des utilisateurs" badge="Administration" />

      <div className="flex flex-1 flex-col overflow-hidden bg-neutral-50/55 p-4">
        <div className="flex items-center justify-between px-1 pb-3">
          <div>
            <h2 className="text-[12px] font-bold uppercase tracking-wide text-neutral-900">Comptes applicatifs</h2>
            <p className="text-[10.5px] text-neutral-500">
              Rôle et statut déterminent les pages accessibles (voir l'onglet Privilèges) et si le compte peut se
              connecter.
            </p>
          </div>
          <button
            type="button"
            onClick={openCreateForm}
            className="flex items-center gap-1 rounded bg-brand-red px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-brand-red-dark"
          >
            <PlusIcon className="h-3 w-3" />
            Ajouter un utilisateur
          </button>
        </div>

        <div className="mb-3 flex flex-wrap items-end gap-2 rounded border border-neutral-200 bg-white p-2.5">
          <label className="flex min-w-[160px] flex-1 flex-col gap-1 text-[10px] font-medium text-neutral-600">
            Rechercher
            <input
              type="text"
              value={tableSearch}
              onChange={(e) => setTableSearch(e.target.value)}
              placeholder="Nom, e-mail…"
              className="rounded border border-neutral-300 px-2 py-1 text-[10.5px] outline-none focus:border-brand-red"
            />
          </label>
          <span className="text-[10px] text-neutral-400">
            Filtrez aussi par colonne via l'icône <FilterIcon className="inline h-2.5 w-2.5 align-[-1px]" /> dans
            l'en-tête du tableau.
          </span>
          {hasActiveFilters && (
            <button
              type="button"
              onClick={resetFilters}
              className="text-[10px] font-medium text-neutral-400 hover:text-brand-red"
            >
              Réinitialiser
            </button>
          )}
          <span className="ml-auto text-[10px] text-neutral-400">{filteredUsers.length} utilisateur(s)</span>
        </div>

        <div className="flex flex-1 flex-col overflow-hidden rounded border border-neutral-200 bg-white">
          <div className="flex-1 overflow-auto">
          <table className="w-full text-left text-[11px]">
            <thead className="sticky top-0 z-20 bg-neutral-50 text-[9.5px] uppercase tracking-wide text-neutral-500">
              <tr>
                <FilterableColumnHeader
                  label="Nom"
                  values={distinctValues.nom}
                  selected={filters.nom ?? new Set()}
                  onToggle={(v) => toggleValue('nom', v)}
                  onClear={() => clearColumn('nom')}
                />
                <FilterableColumnHeader
                  label="E-mail"
                  values={distinctValues.email}
                  selected={filters.email ?? new Set()}
                  onToggle={(v) => toggleValue('email', v)}
                  onClear={() => clearColumn('email')}
                />
                <FilterableColumnHeader
                  label="Rôle"
                  values={distinctValues.role}
                  selected={filters.role ?? new Set()}
                  onToggle={(v) => toggleValue('role', v)}
                  onClear={() => clearColumn('role')}
                />
                <FilterableColumnHeader
                  label="Statut"
                  values={distinctValues.statut}
                  selected={filters.statut ?? new Set()}
                  onToggle={(v) => toggleValue('statut', v)}
                  onClear={() => clearColumn('statut')}
                />
                <th className="px-3 py-2 font-semibold">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-100">
              {filteredUsers.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-3 py-4 text-[11px] text-neutral-400">
                    {sortedUsers.length === 0 ? "Aucun utilisateur pour l'instant." : 'Aucun utilisateur ne correspond à ces filtres.'}
                  </td>
                </tr>
              ) : (
                pageItems.map((user) => (
                  <tr key={user.id} className="align-middle">
                    <td className="px-3 py-2 font-medium text-neutral-800">{user.displayName}</td>
                    <td className="px-3 py-2 text-neutral-600">{user.email}</td>
                    <td className="px-3 py-2">
                      <span
                        className={`rounded-[3px] border px-1.5 py-0.5 text-[9.5px] font-semibold ${classesRole(user.role)}`}
                      >
                        {libelleRole(user.role)}
                      </span>
                      {user.role === 'Tresorier' && user.signerActor && (
                        <span className="ml-1 rounded-[3px] border border-neutral-300 bg-neutral-50 px-1.5 py-0.5 text-[9.5px] font-medium text-neutral-600">
                          {SIGNATURE_SLOT_LABELS[user.signerActor]}
                        </span>
                      )}
                      {user.role === 'DA' && user.agenceCode && (
                        <span className="ml-1 rounded-[3px] border border-neutral-300 bg-neutral-50 px-1.5 py-0.5 text-[9.5px] font-medium text-neutral-600">
                          {agencesSuivi.find((a) => a.code === user.agenceCode)?.agence ?? user.agenceCode}
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2">
                      <span
                        className={`rounded-[3px] border px-1.5 py-0.5 text-[9.5px] font-semibold ${
                          user.actif
                            ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                            : 'border-red-200 bg-red-50 text-red-600'
                        }`}
                      >
                        {user.actif ? 'Actif' : 'Banni'}
                      </span>
                    </td>
                    <td className="px-3 py-2">
                      <div className="flex gap-1.5">
                        <button
                          type="button"
                          onClick={() => openEditForm(user)}
                          className="rounded border border-neutral-300 px-2 py-1 text-[10px] font-medium text-neutral-600 hover:bg-neutral-50"
                        >
                          Modifier
                        </button>
                        {user.actif ? (
                          <button
                            type="button"
                            onClick={() => setBanTargetId(user.id)}
                            className="flex items-center gap-1 rounded border border-red-200 px-2 py-1 text-[10px] font-medium text-red-600 hover:bg-red-50"
                          >
                            <LockIcon className="h-2.5 w-2.5" />
                            Bannir
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={async () => {
                              const result = await setUserActive(user.id, true)
                              if (result.success) {
                                toastSuccess(`${user.displayName} a été réactivé.`, { title: 'Gestion des utilisateurs' })
                              } else {
                                toastError(result.error ?? 'La réactivation a échoué.', { title: 'Gestion des utilisateurs' })
                              }
                            }}
                            className="flex items-center gap-1 rounded border border-emerald-200 px-2 py-1 text-[10px] font-medium text-emerald-700 hover:bg-emerald-50"
                          >
                            <RotateCcwIcon className="h-2.5 w-2.5" />
                            Réactiver
                          </button>
                        )}
                      </div>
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
            itemLabel="utilisateurs"
          />
        </div>

        <p className="px-1 pt-2 text-[9.5px] text-neutral-400">
          Les comptes sont synchronisés avec la liste SharePoint Tresorerie_Utilisateurs.
        </p>
      </div>

      <Modal
        open={formOpen}
        onClose={closeForm}
        title={draft.id ? 'Modifier l’utilisateur' : 'Nouvel utilisateur'}
        widthClassName="w-[460px]"
      >
        <div className="flex flex-col gap-3">
          {draft.id ? (
            <div className="flex flex-col gap-1 text-[10.5px] text-neutral-600">
              Personne
              <div className="rounded border border-neutral-200 bg-neutral-50 px-2 py-1.5 text-[11px] text-neutral-700">
                {draft.identity?.displayName}
                <span className="ml-1.5 text-neutral-400">({draft.identity?.email})</span>
              </div>
            </div>
          ) : (
            <div className="flex flex-col gap-1 text-[10.5px] text-neutral-600">
              Personne (annuaire)
              {draft.identity ? (
                <div className="flex items-center justify-between rounded border border-neutral-300 bg-white px-2 py-1.5 text-[11px]">
                  <span>
                    {draft.identity.displayName}
                    <span className="ml-1.5 text-neutral-400">({draft.identity.email})</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => setDraft((d) => ({ ...d, identity: null }))}
                    className="text-[10px] font-medium text-neutral-500 hover:text-brand-red"
                  >
                    Changer
                  </button>
                </div>
              ) : (
                <div className="relative">
                  <div className="flex items-stretch overflow-hidden rounded border border-neutral-300 focus-within:border-brand-red">
                    <span className="flex items-center pl-2 text-neutral-400">
                      <SearchIcon className="h-3 w-3" />
                    </span>
                    <input
                      type="text"
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                      placeholder="Rechercher un nom dans l'annuaire..."
                      autoFocus
                      className="min-w-0 flex-1 px-2 py-1.5 text-[11px] outline-none"
                    />
                  </div>
                  {query.trim().length >= 2 && (
                    <div className="absolute z-10 mt-1 max-h-48 w-full overflow-auto rounded border border-neutral-200 bg-white shadow-md">
                      {searching && <p className="px-2 py-1.5 text-[10.5px] text-neutral-400">Recherche…</p>}
                      {!searching && searchError && (
                        <p className="px-2 py-1.5 text-[10.5px] text-red-600">{searchError}</p>
                      )}
                      {!searching && !searchError && searchResults.length === 0 && (
                        <p className="px-2 py-1.5 text-[10.5px] text-neutral-400">Aucun résultat.</p>
                      )}
                      {!searching &&
                        searchResults.map((person) => (
                          <button
                            key={person.Id}
                            type="button"
                            onClick={() => pickIdentity(person)}
                            className="flex w-full flex-col items-start px-2 py-1.5 text-left text-[11px] hover:bg-neutral-50"
                          >
                            <span className="font-medium text-neutral-800">{person.DisplayName}</span>
                            <span className="text-[9.5px] text-neutral-400">
                              {person.Mail ?? person.UserPrincipalName}
                            </span>
                          </button>
                        ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          <div className="grid grid-cols-2 gap-3">
            <label className="flex flex-col gap-1 text-[10.5px] text-neutral-600">
              Rôle
              <select
                value={draft.role}
                onChange={(e) => {
                  const role = e.target.value as AppRole
                  // Rôle de signature n'a de sens que pour un Trésorier, l'agence que pour un DA —
                  // évite de garder une valeur périmée si le rôle change.
                  setDraft((d) => ({
                    ...d,
                    role,
                    signerActor: role === 'Tresorier' ? d.signerActor : undefined,
                    agenceCode: role === 'DA' ? d.agenceCode : undefined,
                  }))
                }}
                className="rounded border border-neutral-300 bg-white px-2 py-1.5 text-[11px] outline-none focus:border-brand-red"
              >
                {roles.map((role) => (
                  <option key={role} value={role}>
                    {libelleRole(role)}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col justify-end gap-1 text-[10.5px] text-neutral-600">
              <span className="invisible">Statut</span>
              <span className="flex items-center gap-1.5 rounded border border-neutral-300 px-2 py-1.5">
                <input
                  type="checkbox"
                  checked={draft.actif}
                  onChange={(e) => setDraft((d) => ({ ...d, actif: e.target.checked }))}
                  className="h-3.5 w-3.5"
                />
                Compte actif
              </span>
            </label>
          </div>

          {draft.role === 'Tresorier' && (
            <label className="flex flex-col gap-1 text-[10.5px] text-neutral-600">
              Rôle de signature (MT320)
              <select
                value={draft.signerActor ?? ''}
                onChange={(e) => setDraft((d) => ({ ...d, signerActor: (e.target.value || undefined) as SignatureSlot | undefined }))}
                className="rounded border border-neutral-300 bg-white px-2 py-1.5 text-[11px] outline-none focus:border-brand-red"
              >
                <option value="">Aucun</option>
                {SIGNATURE_SLOTS.map((slot) => (
                  <option key={slot} value={slot}>
                    {SIGNATURE_SLOT_LABELS[slot]}
                  </option>
                ))}
              </select>
              <span className="text-[9.5px] text-neutral-400">
                Détermine quel créneau de signature MT320 ce trésorier peut apposer — un seul par personne.
              </span>
            </label>
          )}

          {draft.role === 'DA' && (
            <label className="flex flex-col gap-1 text-[10.5px] text-neutral-600">
              Agence
              <select
                value={draft.agenceCode ?? ''}
                onChange={(e) => setDraft((d) => ({ ...d, agenceCode: e.target.value || undefined }))}
                className="rounded border border-neutral-300 bg-white px-2 py-1.5 text-[11px] outline-none focus:border-brand-red"
              >
                <option value="">Aucune</option>
                {agencesTriees.map((a) => (
                  <option key={a.code} value={a.code}>
                    {a.agence} ({a.code})
                  </option>
                ))}
              </select>
              <span className="text-[9.5px] text-neutral-400">
                Ce compte ne verra que les informations de cette agence sur Devise et Suivi de caisse — jamais les
                autres.
              </span>
            </label>
          )}

          {formError && <p className="text-[10.5px] text-red-600">{formError}</p>}

          <div className="mt-1 flex justify-end gap-1.5">
            <button
              type="button"
              onClick={closeForm}
              className="rounded border border-neutral-300 px-3 py-1.5 text-[11px] font-medium text-neutral-600 hover:bg-neutral-50"
            >
              Annuler
            </button>
            <button
              type="button"
              onClick={() => void submitForm()}
              disabled={submitting}
              className="rounded bg-brand-red px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-brand-red-dark disabled:opacity-60"
            >
              {submitting ? 'Enregistrement…' : draft.id ? 'Enregistrer' : 'Créer l’utilisateur'}
            </button>
          </div>
        </div>
      </Modal>

      <ConfirmModal
        open={!!banTargetId}
        title="Bannir l'utilisateur"
        description={
          banTarget
            ? `${banTarget.displayName} (${banTarget.email}) ne pourra plus se connecter à l'application. Son compte et son historique restent conservés, et vous pourrez le réactiver à tout moment.`
            : ''
        }
        confirmLabel="Bannir"
        tone="danger"
        onCancel={() => setBanTargetId(null)}
        onConfirm={async () => {
          const targetId = banTargetId
          const targetLabel = banTarget?.displayName
          setBanTargetId(null)
          if (!targetId) return
          const result = await setUserActive(targetId, false)
          if (result.success) {
            toastSuccess(targetLabel ? `${targetLabel} a été banni.` : "L'utilisateur a été banni.", { title: 'Gestion des utilisateurs' })
          } else {
            toastError(result.error ?? 'Le bannissement a échoué.', { title: 'Gestion des utilisateurs' })
          }
        }}
      />
    </div>
  )
}
