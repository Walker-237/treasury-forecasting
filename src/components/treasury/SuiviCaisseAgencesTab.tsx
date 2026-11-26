import { useEffect, useMemo, useRef, useState } from 'react'
import { ConfirmModal } from '../ConfirmModal'
import { DownloadIcon, SearchIcon, UploadIcon, XIcon } from '../icons'
import { BulkDeleteBar } from './BulkDeleteBar'
import { definirResponsable, enregistrerAgencesImportees, supprimerAgencesSuivi, useAgencesSuivi } from '../../lib/suiviCaisseStore'
import { useRowSelection } from '../../lib/useRowSelection'
import { usePagination } from '../../lib/usePagination'
import { Pagination } from './Pagination'
import { toastError, toastSuccess } from '../../lib/toast'
import { construireModeleAgences, lireFichierAgences, type AgenceSuivi } from '../../lib/suiviCaisse'
import { Office365UsersService } from '../../generated/services/Office365UsersService'
import type { User } from '../../generated/models/Office365UsersModel'
import { ImportPanel, type ImportPreviewRow } from './ImportPanel'
import { downloadBlob } from '../../lib/downloadBlob'
import { exportRowsToXlsx } from './importExport'

/**
 * Responsable d'une agence, choisi dans l'annuaire (même recherche que « Nouvel
 * utilisateur » dans Gestion des utilisateurs). Le nom ET l'adresse e-mail viennent du même
 * résultat d'annuaire et sont enregistrés ensemble : l'adresse est ce que lit le flux qui
 * relance les agences en dépassement. « Utiliser tel quel » reste possible pour une personne
 * absente de l'annuaire, et quand l'annuaire n'est pas joignable (développement local), mais
 * elle n'a alors pas d'adresse — badge « Sans adresse », et aucune alerte pour cette agence.
 */
function ResponsableCell({ agence }: { agence: AgenceSuivi }) {
  const [edition, setEdition] = useState(false)
  const [terme, setTerme] = useState('')
  const [resultats, setResultats] = useState<User[]>([])
  const [recherche, setRecherche] = useState(false)
  const [erreur, setErreur] = useState<string | null>(null)

  const saisie = agence.responsable === '' || edition
  const requete = terme.trim()

  // Recherche différée (~300 ms après la dernière frappe) ; une réponse périmée est ignorée.
  useEffect(() => {
    if (!saisie || requete.length < 2) {
      setResultats([])
      setErreur(null)
      setRecherche(false)
      return
    }
    let annule = false
    setRecherche(true)
    const minuteur = window.setTimeout(async () => {
      try {
        const reponse = await Office365UsersService.SearchUserV2(requete, 10)
        if (annule) return
        if (!reponse.success || !reponse.data) {
          setErreur("Recherche d'annuaire indisponible pour le moment.")
          setResultats([])
        } else {
          setErreur(null)
          setResultats(reponse.data.value ?? [])
        }
      } catch (err) {
        if (annule) return
        console.error('Recherche annuaire impossible', err)
        setErreur("Recherche d'annuaire indisponible pour le moment.")
        setResultats([])
      } finally {
        if (!annule) setRecherche(false)
      }
    }, 300)
    return () => {
      annule = true
      window.clearTimeout(minuteur)
    }
  }, [requete, saisie])

  const terminer = (nom?: string, email = '') => {
    if (nom !== undefined) void definirResponsable(agence.code, nom, email)
    setEdition(false)
    setTerme('')
    setResultats([])
    setErreur(null)
  }

  if (!saisie) {
    return (
      <div className="px-1 py-1">
        <div className="flex items-center gap-2">
          <span className="font-medium text-neutral-800">{agence.responsable}</span>
          <button
            type="button"
            onClick={() => setEdition(true)}
            className="rounded border border-neutral-300 px-1.5 py-0.5 text-[10px] font-medium text-neutral-600 hover:bg-neutral-50"
          >
            Changer
          </button>
          <button
            type="button"
            onClick={() => terminer('')}
            className="rounded border border-red-200 px-1.5 py-0.5 text-[10px] font-medium text-red-600 hover:bg-red-50"
          >
            Effacer
          </button>
        </div>
        <div className="mt-0.5">
          {agence.email ? (
            <span className="text-[10px] text-neutral-500">{agence.email}</span>
          ) : (
            <span
              className="inline-block rounded-[3px] border border-amber-300 bg-amber-50 px-1.5 py-[1px] text-[9.5px] font-semibold text-amber-800"
              title="Sans adresse e-mail, le flux de relance ne peut envoyer aucune alerte de dépassement d'encaisse pour cette agence. Choisissez la personne dans l'annuaire pour renseigner son adresse."
            >
              Sans adresse
            </span>
          )}
        </div>
      </div>
    )
  }

  return (
    <div className="relative min-w-[300px]">
      <div className="flex items-center gap-1.5">
        <div className="flex flex-1 items-stretch overflow-hidden rounded border border-neutral-300 bg-white focus-within:border-brand-red">
          <span className="flex items-center pl-2 text-neutral-400">
            <SearchIcon className="h-3 w-3" />
          </span>
          <input
            value={terme}
            onChange={(e) => setTerme(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') terminer()
            }}
            placeholder="Rechercher un nom dans l'annuaire..."
            aria-label={`Responsable ${agence.agence}`}
            autoFocus={edition}
            className="min-w-0 flex-1 px-2 py-1 text-[11px] outline-none"
          />
        </div>
        {edition && (
          <button
            type="button"
            onClick={() => terminer()}
            className="rounded border border-neutral-300 px-1.5 py-0.5 text-[10px] font-medium text-neutral-600 hover:bg-neutral-50"
          >
            Annuler
          </button>
        )}
      </div>

      {requete.length >= 2 && (
        <div className="absolute z-20 mt-1 max-h-56 w-full overflow-auto rounded border border-neutral-200 bg-white shadow-md">
          {recherche && <p className="px-2 py-1.5 text-[10.5px] text-neutral-400">Recherche…</p>}
          {!recherche && erreur && <p className="px-2 py-1.5 text-[10.5px] text-red-600">{erreur}</p>}
          {!recherche && !erreur && resultats.length === 0 && (
            <p className="px-2 py-1.5 text-[10.5px] text-neutral-400">Aucun résultat dans l'annuaire.</p>
          )}
          {!recherche &&
            resultats.map((personne) => (
              <button
                key={personne.Id}
                type="button"
                onClick={() =>
                  terminer(
                    personne.DisplayName ?? personne.Mail ?? personne.UserPrincipalName ?? requete,
                    personne.Mail ?? personne.UserPrincipalName ?? '',
                  )
                }
                className="flex w-full flex-col items-start px-2 py-1.5 text-left text-[11px] hover:bg-neutral-50"
              >
                <span className="font-medium text-neutral-800">{personne.DisplayName}</span>
                <span className="text-[9.5px] text-neutral-400">{personne.Mail ?? personne.UserPrincipalName}</span>
              </button>
            ))}
          {!recherche && (
            <button
              type="button"
              onClick={() => terminer(requete)}
              className="w-full border-t border-neutral-100 px-2 py-1.5 text-left text-[10.5px] text-neutral-500 hover:bg-neutral-50"
            >
              Utiliser « {requete} » tel quel (hors annuaire)
            </button>
          )}
        </div>
      )}
    </div>
  )
}

/**
 * Répertoire des agences. Les agences ne se créent pas ici : elles sont
 * enregistrées automatiquement à chaque import du fichier d'encaisse. Il ne reste
 * à choisir que la personne à contacter, dans l'annuaire ; son adresse e-mail
 * pourra en être retrouvée pour l'automatisation (à venir). Aucun plafond sur le
 * nombre d'agences : la liste défile.
 */
interface AgenceImportFichier {
  nom: string
  lignes: { code: string; agence: string; responsable: string }[]
  erreurs: { ligne: number; brut: string; message: string }[]
}

export function SuiviCaisseAgencesTab() {
  const agences = useAgencesSuivi()
  const [recherche, setRecherche] = useState('')
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [importOpen, setImportOpen] = useState(false)
  const [fichiers, setFichiers] = useState<AgenceImportFichier[]>([])
  const [resultMessage, setResultMessage] = useState<string | null>(null)
  const [enCours, setEnCours] = useState(false)

  const previewRows = useMemo<ImportPreviewRow[]>(() => {
    const rows: ImportPreviewRow[] = []
    for (const fichier of fichiers) {
      for (const ligne of fichier.lignes) {
        rows.push({ cells: [ligne.code, ligne.agence, ligne.responsable], errors: [] })
      }
      for (const erreur of fichier.erreurs) {
        rows.push({ cells: [String(erreur.ligne), erreur.brut, ''], errors: [erreur.message] })
      }
    }
    return rows
  }, [fichiers])

  const handleFilesSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const choisis = Array.from(e.target.files ?? [])
    e.target.value = ''
    if (choisis.length === 0) return
    setResultMessage(null)

    const lus = await Promise.all(
      choisis.map(async (file): Promise<AgenceImportFichier> => {
        try {
          const lecture = lireFichierAgences(await file.text())
          return {
            nom: file.name,
            lignes: lecture.lignes,
            erreurs: lecture.erreurs.map((e) => ({ ligne: e.ligne, brut: e.brut, message: e.message })),
          }
        } catch (err) {
          console.error('Lecture du fichier des agences impossible', file.name, err)
          return {
            nom: file.name,
            lignes: [],
            erreurs: [{ ligne: 0, brut: file.name, message: 'Impossible de lire ce fichier (texte attendu).' }],
          }
        }
      }),
    )
    setFichiers(lus)
  }

  const handleDownloadTemplate = () => {
    const source = agences.length > 0 ? agences : [{ code: '00001', agence: 'EXEMPLE AGENCE', responsable: 'RESPONSABLE EXEMPLE', email: '' }]
    void downloadBlob(new Blob([construireModeleAgences(source)], { type: 'text/plain;charset=utf-8' }), 'Modele_Agences_Suivi_Caisse.txt')
  }

  const handleDownloadTemplateXlsx = () => {
    const rows = agences.map((a) => [a.code, a.agence, a.responsable])
    exportRowsToXlsx(['Code', 'Agence', 'Responsable'], rows, 'Modele_Agences_Suivi_Caisse.xlsx', 'Agences', [14, 38, 30])
  }

  const handleDownloadErrorReport = () => {
    if (fichiers.length === 0) return
    const texte = fichiers.flatMap((f) =>
      f.erreurs.length === 0
        ? []
        : [
            `Fichier : ${f.nom}`,
            ...f.erreurs.map((e) => `ligne ${e.ligne} : ${e.message}${e.brut ? ` – ${e.brut}` : ''}`),
            '',
          ],
    )
    void downloadBlob(new Blob([texte.join('\n')], { type: 'text/plain;charset=utf-8' }), `Erreurs_import_agences_${fichiers[0]?.nom ?? 'fichier'}.txt`)
  }

  const fermerImport = () => {
    setImportOpen(false)
    setFichiers([])
    setResultMessage(null)
    setEnCours(false)
  }

  const confirmerImport = async () => {
    if (enCours || fichiers.length === 0) return
    const aImporter = fichiers.flatMap((f) => f.lignes)
    if (aImporter.length === 0) {
      toastError('Aucun code d’agence valide à importer. Vérifiez le format CODE|NOM AGENCE|.', { title: 'Agences' })
      return
    }

    setEnCours(true)
    try {
      const { nouvelles } = await enregistrerAgencesImportees(aImporter)
      const message = `${aImporter.length} agence(s) importée(s)${nouvelles > 0 ? `, ${nouvelles} nouvelle(s)` : ''}.`
      setResultMessage(message)
      toastSuccess(message, { title: 'Agences' })
      fermerImport()
    } catch (err) {
      const message = err instanceof Error ? err.message : "L'import des agences a échoué."
      toastError(message, { title: 'Agences' })
      setResultMessage(message)
    } finally {
      setEnCours(false)
    }
  }

  const lignes = useMemo(() => {
    const terme = recherche.trim().toLowerCase()
    return [...agences]
      .sort((a, b) => a.agence.localeCompare(b.agence, 'fr') || a.code.localeCompare(b.code))
      .filter((a) => !terme || [a.agence, a.code, a.responsable].some((v) => v.toLowerCase().includes(terme)))
  }, [agences, recherche])

  const pagination = usePagination(lignes, 25, 'suivi-caisse-agences')
  const sansResponsable = agences.filter((a) => a.responsable === '').length
  // Un responsable sans adresse ne recevra aucune alerte ; `!a.email` couvre aussi une ligne locale enregistrée avant ce champ.
  const sansAdresse = agences.filter((a) => a.responsable !== '' && !a.email).length

  const selection = useRowSelection()
  const [aSupprimer, setASupprimer] = useState<AgenceSuivi[] | null>(null)

  const confirmerSuppression = async () => {
    const cibles = aSupprimer
    setASupprimer(null)
    if (!cibles) return
    try {
      const n = await supprimerAgencesSuivi(cibles.map((a) => a.code))
      selection.clear()
      toastSuccess(`${n} agence(s) retirée(s) du répertoire.`, { title: 'Agences' })
    } catch (err) {
      toastError(err instanceof Error ? err.message : 'La suppression a échoué.', { title: 'Agences' })
    }
  }

  return (
    <div className="flex flex-1 flex-col overflow-hidden rounded border border-neutral-200 bg-white">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-neutral-200 px-4 py-2">
        <div className="relative">
          <SearchIcon className="pointer-events-none absolute left-2 top-1/2 h-3 w-3 -translate-y-1/2 text-neutral-400" />
          <input
            value={recherche}
            onChange={(e) => setRecherche(e.target.value)}
            placeholder="Rechercher une agence, un code ou une personne"
            className="w-[320px] rounded border border-neutral-300 py-1 pl-7 pr-2 text-[11px]"
          />
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setImportOpen(true)}
            className="flex items-center gap-1.5 rounded border border-neutral-300 bg-white px-2.5 py-1 text-[10.5px] font-semibold text-neutral-700 hover:bg-neutral-50"
          >
            <UploadIcon className="h-3 w-3" />
            Importer les agences
          </button>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleDownloadTemplate}
              className="flex items-center gap-1.5 rounded bg-brand-red px-2.5 py-1 text-[10.5px] font-semibold text-white hover:bg-brand-red-dark"
            >
              <DownloadIcon className="h-3 w-3" />
              Modèle .txt
            </button>
            <button
              type="button"
              onClick={handleDownloadTemplateXlsx}
              className="flex items-center gap-1.5 rounded border border-neutral-300 bg-white px-2.5 py-1 text-[10.5px] font-semibold text-neutral-700 hover:bg-neutral-50"
            >
              <DownloadIcon className="h-3 w-3" />
              Modèle Excel
            </button>
          </div>
        </div>
        <p className="text-[10.5px] text-neutral-500">
          {agences.length} agence(s)
          {sansResponsable > 0 && <span className="ml-2 font-semibold text-amber-700">{sansResponsable} sans responsable</span>}
          {sansAdresse > 0 && (
            <span
              className="ml-2 font-semibold text-amber-700"
              title="Responsable choisi mais sans adresse e-mail : aucune alerte de dépassement ne partira pour ces agences."
            >
              {sansAdresse} sans adresse
            </span>
          )}
        </p>
      </div>

      <ImportPanel
        open={importOpen}
        onClose={fermerImport}
        title="Importer les agences"
        description="Format attendu : CODE|NOM AGENCE|RESPONSABLE|. Le code est normalisé sur 5 chiffres et le nom de responsable est recherché dans l’annuaire pour compléter automatiquement son e-mail."
        fileInputRef={fileInputRef}
        fileName={fichiers[0]?.nom ?? null}
        parseError={fichiers.length > 0 && fichiers[0].erreurs.length > 0 && fichiers[0].lignes.length === 0 ? 'Le fichier ne contient aucune ligne valide.' : null}
        onFileSelected={handleFilesSelected}
        onDownloadTemplate={handleDownloadTemplate}
        onDownloadTemplateXlsx={handleDownloadTemplateXlsx}
        columns={['Code', 'Agence', 'Responsable']}
        accept=".txt,.csv,.tsv"
        fileButtonLabel="Choisir un fichier agence"
        rows={previewRows}
        onDownloadErrorReport={handleDownloadErrorReport}
        onConfirm={confirmerImport}
        isSubmitting={enCours}
        confirmLabel="Importer"
        resultMessage={resultMessage}
      />

      <BulkDeleteBar
        count={selection.selectedCount}
        onDelete={() => setASupprimer(agences.filter((a) => selection.isSelected(a.code)))}
        onClear={selection.clear}
        itemLabel="agence(s)"
      />

      <div className="flex-1 overflow-auto">
        <table className="w-full text-left text-[11px]">
          <thead className="sticky top-0 z-10 bg-neutral-50 text-[9.5px] uppercase tracking-wide text-neutral-500">
            <tr>
              <th className="w-8 px-3 py-2">
                <input
                  type="checkbox"
                  checked={selection.isAllSelected(lignes.map((a) => a.code))}
                  onChange={() => selection.toggleAll(lignes.map((a) => a.code))}
                  aria-label="Tout sélectionner"
                  className="h-3.5 w-3.5"
                />
              </th>
              <th className="px-3 py-2 font-semibold">Code</th>
              <th className="px-3 py-2 font-semibold">Agence</th>
              <th className="px-3 py-2 font-semibold">Responsable</th>
              <th className="px-3 py-2" />
            </tr>
          </thead>
          <tbody className="divide-y divide-neutral-100">
            {lignes.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-3 py-6 text-[11px] text-neutral-400">
                  {agences.length === 0
                    ? "Aucune agence pour l'instant : elles sont enregistrées automatiquement à l'import du fichier d'encaisse (onglet Encaisse XAF)."
                    : 'Aucune agence ne correspond à la recherche.'}
                </td>
              </tr>
            ) : (
              pagination.pageItems.map((a) => (
                <tr key={a.code} className={selection.isSelected(a.code) ? 'bg-red-50/60 align-middle' : 'align-middle'}>
                  <td className="px-3 py-1.5">
                    <input
                      type="checkbox"
                      checked={selection.isSelected(a.code)}
                      onChange={() => selection.toggle(a.code)}
                      aria-label={`Sélectionner ${a.agence}`}
                      className="h-3.5 w-3.5"
                    />
                  </td>
                  <td className="px-3 py-1.5 tabular-nums text-neutral-500">{a.code}</td>
                  <td className="whitespace-nowrap px-3 py-1.5 font-medium text-neutral-800">{a.agence}</td>
                  <td className="px-2 py-1">
                    <ResponsableCell agence={a} />
                  </td>
                  <td className="px-2 py-1">
                    <button
                      type="button"
                      onClick={() => setASupprimer([a])}
                      title={`Retirer ${a.agence} du répertoire`}
                      aria-label={`Retirer ${a.agence}`}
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
        itemLabel="agences"
      />

      <ConfirmModal
        open={aSupprimer !== null}
        title="Retirer des agences"
        description={
          aSupprimer
            ? `${aSupprimer.length} agence(s) seront retirées du répertoire, avec leur responsable${
                aSupprimer.length === 1 ? ` (${aSupprimer[0].agence})` : ''
              }. Les encaisses déjà importés ne sont pas touchés ; une agence présente dans un prochain fichier sera ré-enregistrée, sans responsable.`
            : ''
        }
        confirmLabel="Retirer"
        tone="danger"
        onCancel={() => setASupprimer(null)}
        onConfirm={() => void confirmerSuppression()}
      />
    </div>
  )
}
