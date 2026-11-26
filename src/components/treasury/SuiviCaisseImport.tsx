import { useMemo, useRef, useState } from 'react'
import { ImportPanel, type ImportPreviewRow } from './ImportPanel'
import { downloadImportErrorReport, exportRowsToXlsx } from './importExport'
import { formatAmount, formatDateFr } from './format'
import { downloadBlob } from '../../lib/downloadBlob'
import { toastError, toastSuccess } from '../../lib/toast'
import { AGENCES_INITIALES } from '../../lib/suiviCaisseSeed'
import { remplacerEncaisseXaf } from '../../lib/suiviCaisseStore'
import {
  DEVISE_XAF,
  LIBELLE_STATUT_FICHIER,
  construireModeleTxt,
  controlerImport,
  dateDepuisNomFichier,
  fusionnerAgencesConnues,
  lireFichierEncaisse,
  statutsDuLot,
  type EncaisseLigne,
  type ResultatLecture,
} from '../../lib/suiviCaisse'

const COLONNES = ['Fichier', 'Date', 'Ligne', 'Code', 'Agence', 'Solde XAF']

interface FichierLot {
  nom: string
  /** Null quand le fichier n'a pas pu être lu du tout. */
  lecture: ResultatLecture | null
  erreurLecture: string | null
  /** Date d'encaisse AAAA-MM-JJ, pré-remplie depuis le nom du fichier, modifiable. */
  date: string
}

interface SuiviCaisseImportProps {
  open: boolean
  onClose: () => void
  encaisses: readonly EncaisseLigne[]
  /** Appelé après un import réussi, avec la date la plus récente importée. */
  onImported: (date: string) => void
}

/** Ligne d'alerte du contrôle : « n agence(s) … : A, B, C… » (liste complète en infobulle). */
function ListeAgences({ titre, agences }: { titre: string; agences: { code: string; agence: string }[] }) {
  if (agences.length === 0) return null
  const apercu = agences.slice(0, 5).map((a) => `${a.code} ${a.agence}`)
  return (
    <p className="text-amber-700" title={agences.map((a) => `${a.code} ${a.agence}`).join('\n')}>
      {agences.length} {titre} : {apercu.join(', ')}
      {agences.length > apercu.length ? '…' : ''}
    </p>
  )
}

export function SuiviCaisseImport({ open, onClose, encaisses, onImported }: SuiviCaisseImportProps) {
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [fichiers, setFichiers] = useState<FichierLot[]>([])
  const [parseError, setParseError] = useState<string | null>(null)
  const [resultMessage, setResultMessage] = useState<string | null>(null)
  const [enCours, setEnCours] = useState(false)

  const connues = useMemo(() => fusionnerAgencesConnues(AGENCES_INITIALES, encaisses), [encaisses])

  const statuts = useMemo(
    () => statutsDuLot(fichiers.map((f) => ({ date: f.date, lignesValides: f.lecture?.lignes.length ?? 0 }))),
    [fichiers],
  )

  // Pour le contrôle « agence absente par rapport à l'import précédent », les fichiers
  // du lot comptent comme de l'historique : un lot de 5 jours se compare jour à jour.
  const historiqueAvecLot = useMemo<EncaisseLigne[]>(
    () => [
      ...encaisses,
      ...fichiers.flatMap((f, i) =>
        statuts[i] === 'ok' && f.lecture
          ? f.lecture.lignes.map((l): EncaisseLigne => ({
              id: `lot-${i}-${l.code}`,
              code: l.code,
              agence: l.agence,
              devise: DEVISE_XAF,
              montant: l.montant,
              dateEncaisse: f.date,
              fichierSource: f.nom,
            }))
          : [],
      ),
    ],
    [encaisses, fichiers, statuts],
  )

  const controles = useMemo(
    () => fichiers.map((f) => (f.lecture ? controlerImport(f.lecture, connues, historiqueAvecLot, f.date) : null)),
    [fichiers, connues, historiqueAvecLot],
  )

  const nbPrets = statuts.filter((s) => s === 'ok').length

  const handleFilesSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const choisis = Array.from(e.target.files ?? [])
    e.target.value = ''
    if (choisis.length === 0) return

    setResultMessage(null)
    setParseError(null)

    // Triés par date (à défaut par nom) : l'aperçu se lit dans l'ordre des jours, pas dans celui du sélecteur.
    const lus = await Promise.all(
      choisis.map(async (file): Promise<FichierLot> => {
        try {
          const lecture = lireFichierEncaisse(await file.text())
          return {
            nom: file.name,
            lecture,
            erreurLecture: lecture.totalLignes === 0 ? 'Le fichier est vide.' : null,
            date: dateDepuisNomFichier(file.name) ?? '',
          }
        } catch (err) {
          console.error('Lecture du fichier encaisse impossible', file.name, err)
          return { nom: file.name, lecture: null, erreurLecture: 'Impossible de lire ce fichier (texte attendu).', date: '' }
        }
      }),
    )
    setFichiers(lus.sort((a, b) => (a.date || a.nom).localeCompare(b.date || b.nom)))
  }

  const setDate = (index: number, date: string) =>
    setFichiers((courant) => courant.map((f, i) => (i === index ? { ...f, date } : f)))

  const previewRows: ImportPreviewRow[] = useMemo(() => {
    const lignes: { fichier: number; ordre: number; row: ImportPreviewRow }[] = []
    fichiers.forEach((f, i) => {
      const statut = statuts[i]
      const motifFichier = statut === 'ok' ? [] : [LIBELLE_STATUT_FICHIER[statut]]
      const date = f.date ? formatDateFr(f.date) : '—'
      if (!f.lecture) {
        lignes.push({ fichier: i, ordre: 0, row: { cells: [f.nom, date, '', '', '', ''], errors: [f.erreurLecture ?? 'Fichier illisible.'] } })
        return
      }
      if (f.erreurLecture) {
        lignes.push({ fichier: i, ordre: 0, row: { cells: [f.nom, date, '', '', '', ''], errors: [f.erreurLecture] } })
        return
      }
      for (const l of f.lecture.lignes) {
        lignes.push({
          fichier: i,
          ordre: l.ligne,
          row: {
            cells: [f.nom, date, String(l.ligne), l.code, l.agence, formatAmount(l.montant)],
            errors: motifFichier,
            warnings: l.avertissements,
          },
        })
      }
      for (const err of f.lecture.erreurs) {
        lignes.push({ fichier: i, ordre: err.ligne, row: { cells: [f.nom, date, String(err.ligne), '', err.brut, ''], errors: [err.message] } })
      }
    })
    // Chaque fichier reste groupé, ses lignes dans l'ordre du fichier.
    return lignes.sort((a, b) => a.fichier - b.fichier || a.ordre - b.ordre).map((x) => x.row)
  }, [fichiers, statuts])

  const handleDownloadErrorReport = () => {
    const erreurs = fichiers.flatMap((f) => [
      ...(f.lecture?.erreurs ?? []).map((e) => ({ row: e.ligne, field: e.colonne, value: e.brut, message: `[${f.nom}] ${e.message}` })),
      ...(f.lecture?.lignes ?? []).flatMap((l) =>
        l.avertissements.map((message) => ({ row: l.ligne, field: 'Code', value: l.code, message: `[${f.nom}] ${message}` })),
      ),
      ...(f.erreurLecture ? [{ row: 0, field: 'Fichier', value: f.nom, message: f.erreurLecture }] : []),
    ])
    downloadImportErrorReport(erreurs, `Erreurs_import_encaisse_${fichiers.length === 1 ? fichiers[0].nom : 'lot'}.xlsx`)
  }

  const handleDownloadTemplate = () => {
    void downloadBlob(new Blob([construireModeleTxt(connues)], { type: 'text/plain;charset=utf-8' }), 'Modele_Encaisse_DEMO.txt')
  }

  const handleDownloadTemplateXlsx = () => {
    const rows = connues.map((a) => [a.code, a.agence, '0,0'])
    exportRowsToXlsx(['Code', 'Agence', 'Solde XAF'], rows, 'Modele_Encaisse_DEMO.xlsx', 'Encaisse XAF', [12, 35, 18])
  }

  /** Ferme le panneau et oublie le lot : rouvrir repart d'un écran vierge, pas des fichiers de l'import précédent. */
  const fermer = () => {
    setFichiers([])
    setParseError(null)
    setResultMessage(null)
    onClose()
  }

  const handleConfirm = async () => {
    if (enCours) return
    const aImporter = fichiers
      .map((f, i) => ({ f, statut: statuts[i] }))
      .filter((x): x is { f: FichierLot & { lecture: ResultatLecture }; statut: 'ok' } => x.statut === 'ok' && x.f.lecture !== null)
      .sort((a, b) => a.f.date.localeCompare(b.f.date))
    if (aImporter.length === 0) {
      toastError("Aucun fichier importable : vérifiez les dates et le contenu des fichiers.", { title: 'Import' })
      return
    }

    let agences = 0
    let remplacees = 0
    let rejetees = 0
    let nouvellesAgences = 0
    let journeesImportees = 0
    let derniereDate = ''
    let echec: string | null = null

    // Une journée à la fois, de la plus ancienne à la plus récente : si l'une échoue, les
    // suivantes ne sont pas tentées et celles déjà faites restent importées (rapportées ci-dessous).
    setEnCours(true)
    try {
      for (const { f } of aImporter) {
        try {
          const r = await remplacerEncaisseXaf(f.date, f.lecture.lignes, f.nom)
          agences += r.importees
          remplacees += r.remplacees
          nouvellesAgences += r.nouvellesAgences
          rejetees += f.lecture.totalLignes - r.importees
          journeesImportees += 1
          derniereDate = f.date
        } catch (err) {
          console.error('Import encaisse interrompu', f.nom, err)
          echec = `${f.nom} : ${err instanceof Error ? err.message : "l'import a échoué."}`
          break
        }
      }
    } finally {
      setEnCours(false)
    }
    const ignores = fichiers.length - aImporter.length
    if (echec) {
      toastError(`${echec}${journeesImportees > 0 ? ` ${journeesImportees} journée(s) importée(s) avant l'échec.` : ''}`, {
        title: "Échec de l'import",
      })
      setResultMessage(journeesImportees > 0 ? `${journeesImportees} journée(s) importée(s) avant l'échec.` : null)
      if (journeesImportees > 0) onImported(derniereDate)
      return
    }

    const message =
      `${journeesImportees} journée(s) importée(s) (${agences} ligne(s))` +
      (remplacees > 0 ? `, ${remplacees} ligne(s) précédentes remplacées` : '') +
      (nouvellesAgences > 0 ? `, ${nouvellesAgences} nouvelle(s) agence(s) enregistrée(s) dans l'onglet Agences` : '') +
      (rejetees > 0 ? `, ${rejetees} ligne(s) rejetée(s)` : '') +
      (ignores > 0 ? `, ${ignores} fichier(s) ignoré(s)` : '') +
      '.'
    onImported(derniereDate)
    if (rejetees > 0 || ignores > 0) {
      // Import partiel : le panneau reste ouvert, l'aperçu et le rapport d'erreurs sont encore nécessaires.
      setResultMessage(message)
      toastError(`${message} Certaines données manquent : consultez le rapport d'erreurs.`, { title: 'Import partiel' })
      return
    }
    toastSuccess(message, { title: 'Import' })
    fermer()
  }

  const extraFooter = fichiers.length > 0 && (
    <div className="flex flex-1 flex-col gap-2 text-[10.5px] text-neutral-600">
      <p className="text-[10px] font-semibold uppercase tracking-wide text-neutral-500">
        {fichiers.length} fichier(s) · {nbPrets} prêt(s) à importer
        {fichiers.length - nbPrets > 0 && <span className="text-red-700"> · {fichiers.length - nbPrets} ignoré(s)</span>}
      </p>
      {fichiers.map((f, i) => {
        const controle = controles[i]
        const statut = statuts[i]
        const dejaImporte = f.date !== '' && encaisses.some((l) => l.devise === DEVISE_XAF && l.dateEncaisse === f.date)
        return (
          <div key={`${i}-${f.nom}`} className="rounded border border-neutral-200 bg-white px-3 py-2">
            <div className="flex flex-wrap items-center gap-3">
              <span className="font-semibold text-neutral-800">{f.nom}</span>
              <label className="flex items-center gap-1.5 font-medium text-neutral-700">
                Date d'encaisse
                <input
                  type="date"
                  value={f.date}
                  onChange={(e) => setDate(i, e.target.value)}
                  className="rounded border border-neutral-300 bg-white px-2 py-1 text-[10.5px]"
                />
              </label>
              {statut === 'ok' ? (
                dejaImporte && <span className="text-amber-700">Un import existe déjà à cette date : il sera remplacé.</span>
              ) : (
                <span className="text-red-700">{LIBELLE_STATUT_FICHIER[statut]}</span>
              )}
            </div>
            {controle && (
              <div className="mt-1">
                <p>
                  {controle.lignesLues} ligne(s) lue(s) · {controle.lignesValides} valide(s) ·{' '}
                  <span className={controle.lignesRejetees > 0 ? 'font-semibold text-red-700' : ''}>
                    {controle.lignesRejetees} rejetée(s)
                  </span>{' '}
                  · Total XAF : <span className="font-semibold text-neutral-800">{controle.total.toLocaleString('fr-FR')}</span>
                </p>
                <ListeAgences titre="agence(s) inconnue(s) du référentiel" agences={controle.codesInconnus} />
                <ListeAgences
                  titre={`agence(s) présente(s) le ${formatDateFr(controle.compareA)} mais absente(s) du fichier`}
                  agences={controle.codesManquants}
                />
                {controle.lignesRejetees > 0 && (
                  <p className="text-red-700">Les lignes rejetées ne seront pas importées : le total de la journée sera incomplet.</p>
                )}
              </div>
            )}
          </div>
        )
      })}
    </div>
  )

  return (
    <ImportPanel
      open={open}
      onClose={fermer}
      title="Import des fichiers d'encaisse (.txt)"
      description="Un ou plusieurs fichiers à la fois (une semaine entière par exemple), une journée par fichier. Chaque ligne : CODE|NOM AGENCE|MONTANT| — code sur 5 chiffres, virgule décimale. La date est lue dans le nom du fichier ; réimporter une date déjà chargée remplace cette journée."
      fileInputRef={fileInputRef}
      fileName={fichiers.length === 0 ? null : fichiers.length === 1 ? fichiers[0].nom : `${fichiers.length} fichiers`}
      parseError={parseError}
      onFileSelected={(e) => void handleFilesSelected(e)}
      onDownloadTemplate={handleDownloadTemplate}
      onDownloadTemplateXlsx={handleDownloadTemplateXlsx}
      columns={COLONNES}
      accept=".txt,text/plain"
      multiple
      fileButtonLabel="Choisir un ou plusieurs fichiers .txt"
      rows={previewRows}
      onDownloadErrorReport={handleDownloadErrorReport}
      onConfirm={() => void handleConfirm()}
      isSubmitting={enCours}
      confirmLabel="Importer"
      resultMessage={resultMessage}
      extraFooter={extraFooter}
    />
  )
}
