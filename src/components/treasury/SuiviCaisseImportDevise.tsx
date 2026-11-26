import { useMemo, useRef, useState } from 'react'
import { ImportPanel, type ImportPreviewRow } from './ImportPanel'
import { downloadImportErrorReport, exportRowsToXlsx } from './importExport'
import { formatDateFr } from './format'
import { downloadBlob } from '../../lib/downloadBlob'
import { toastError, toastSuccess } from '../../lib/toast'
import { AGENCES_INITIALES } from '../../lib/suiviCaisseSeed'
import { remplacerEncaisseDevises } from '../../lib/suiviCaisseStore'
import {
  DEVISES_ETRANGERES,
  DEVISE_XAF,
  LIBELLE_STATUT_FICHIER,
  dateDepuisNomFichier,
  fusionnerAgencesConnues,
  statutsDuLot,
  type EncaisseLigne,
} from '../../lib/suiviCaisse'
import {
  agregerSoldesDevises,
  construireModeleCaisses,
  ecartsAvecImportXaf,
  lireFichierCaisses,
  type AgregatCaisses,
  type ResultatLectureCaisses,
} from '../../lib/suiviCaisseCaisses'

const COLONNES = ['Fichier', 'Date', 'Code', 'Agence', 'Devise', 'Solde', 'Caisses']

const fmt = (n: number) => n.toLocaleString('fr-FR', { maximumFractionDigits: 2 })

interface FichierLot {
  nom: string
  /** Null quand le fichier n'a pas pu être lu du tout. */
  lecture: ResultatLectureCaisses | null
  erreurLecture: string | null
  /** Date du solde AAAA-MM-JJ, pré-remplie depuis le nom du fichier, modifiable. */
  date: string
}

interface SuiviCaisseImportDeviseProps {
  open: boolean
  onClose: () => void
  encaisses: readonly EncaisseLigne[]
  /** Appelé après un import réussi, avec la date la plus récente importée. */
  onImported: (date: string) => void
}

export function SuiviCaisseImportDevise({ open, onClose, encaisses, onImported }: SuiviCaisseImportDeviseProps) {
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [fichiers, setFichiers] = useState<FichierLot[]>([])
  const [resultMessage, setResultMessage] = useState<string | null>(null)
  const [enCours, setEnCours] = useState(false)

  const connues = useMemo(() => fusionnerAgencesConnues(AGENCES_INITIALES, encaisses), [encaisses])
  const nomParCode = useMemo(() => new Map(connues.map((a) => [a.code, a.agence])), [connues])

  const statuts = useMemo(
    () => statutsDuLot(fichiers.map((f) => ({ date: f.date, lignesValides: f.lecture?.lignes.length ?? 0 }))),
    [fichiers],
  )

  // Le fichier fait 3 600 lignes : l'agrégation se calcule une fois par fichier, pas à chaque frappe de date.
  const agregats = useMemo<(AgregatCaisses | null)[]>(
    () => fichiers.map((f) => (f.lecture ? agregerSoldesDevises(f.lecture.lignes, nomParCode) : null)),
    [fichiers, nomParCode],
  )

  const nbPrets = statuts.filter((s) => s === 'ok').length

  const handleFilesSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const choisis = Array.from(e.target.files ?? [])
    e.target.value = ''
    if (choisis.length === 0) return
    setResultMessage(null)

    const lus = await Promise.all(
      choisis.map(async (file): Promise<FichierLot> => {
        try {
          const lecture = lireFichierCaisses(await file.text())
          return {
            nom: file.name,
            lecture,
            erreurLecture: lecture.totalLignes === 0 ? 'Le fichier est vide.' : null,
            date: dateDepuisNomFichier(file.name) ?? '',
          }
        } catch (err) {
          console.error('Lecture du fichier des caisses impossible', file.name, err)
          return { nom: file.name, lecture: null, erreurLecture: 'Impossible de lire ce fichier (texte attendu).', date: '' }
        }
      }),
    )
    // Triés par date (à défaut par nom) : l'aperçu se lit dans l'ordre des jours.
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
      const agregat = agregats[i]
      if (!f.lecture || !agregat || f.erreurLecture) {
        lignes.push({ fichier: i, ordre: 0, row: { cells: [f.nom, date, '', '', '', '', ''], errors: [f.erreurLecture ?? 'Fichier illisible.'] } })
        return
      }
      for (const s of agregat.soldes) {
        lignes.push({
          fichier: i,
          ordre: 1,
          row: { cells: [f.nom, date, s.code, s.agence, s.devise, fmt(s.montant), String(s.nbCaisses)], errors: motifFichier },
        })
      }
      // Journée sans aucun solde en devise : valide (elle efface les soldes de cette date), donc visible et importable.
      if (agregat.soldes.length === 0 && statut === 'ok') {
        lignes.push({ fichier: i, ordre: 1, row: { cells: [f.nom, date, '—', 'Aucun solde en devise non nul', '', '', ''], errors: [] } })
      }
      for (const err of f.lecture.erreurs) {
        lignes.push({ fichier: i, ordre: 2 + err.ligne, row: { cells: [f.nom, date, `ligne ${err.ligne}`, err.brut, '', '', ''], errors: [err.message] } })
      }
    })
    return lignes.sort((a, b) => a.fichier - b.fichier || a.ordre - b.ordre).map((x) => x.row)
  }, [fichiers, statuts, agregats])

  const handleDownloadErrorReport = () => {
    const erreurs = fichiers.flatMap((f) => [
      ...(f.lecture?.erreurs ?? []).map((e) => ({ row: e.ligne, field: e.colonne, value: e.brut, message: `[${f.nom}] ${e.message}` })),
      ...(f.lecture?.lignes ?? []).flatMap((l) =>
        l.avertissements.map((message) => ({ row: l.ligne, field: 'Code', value: l.code, message: `[${f.nom}] ${message}` })),
      ),
      ...(f.erreurLecture ? [{ row: 0, field: 'Fichier', value: f.nom, message: f.erreurLecture }] : []),
    ])
    downloadImportErrorReport(erreurs, `Erreurs_import_devises_${fichiers.length === 1 ? fichiers[0].nom : 'lot'}.xlsx`)
  }

  /** Ferme le panneau et oublie le lot : rouvrir repart d'un écran vierge, pas des fichiers de l'import précédent. */
  const fermer = () => {
    setFichiers([])
    setResultMessage(null)
    onClose()
  }

  const handleDownloadTemplate = () => {
    const aujourdhui = new Date()
    const jj = String(aujourdhui.getDate()).padStart(2, '0')
    const mm = String(aujourdhui.getMonth() + 1).padStart(2, '0')
    void downloadBlob(
      new Blob([construireModeleCaisses(connues, `${jj}/${mm}/${aujourdhui.getFullYear()}`)], { type: 'text/plain;charset=utf-8' }),
      'Modele_Caisses_Solde.txt',
    )
  }

  const handleDownloadTemplateXlsx = () => {
    const rows: (string | number)[][] = []
    for (const a of connues) {
      for (const devise of DEVISES_ETRANGERES) rows.push([a.code, a.agence, devise, '0,0'])
    }
    exportRowsToXlsx(['Code', 'Agence', 'Devise', 'Solde'], rows, 'Modele_Caisses_Solde.xlsx', 'Caisses', [12, 30, 14, 18])
  }

  const handleConfirm = async () => {
    if (enCours) return
    const aImporter = fichiers
      .map((f, i) => ({ f, agregat: agregats[i], statut: statuts[i] }))
      .filter((x): x is { f: FichierLot & { lecture: ResultatLectureCaisses }; agregat: AgregatCaisses; statut: 'ok' } =>
        x.statut === 'ok' && x.f.lecture !== null && x.agregat !== null,
      )
      .sort((a, b) => a.f.date.localeCompare(b.f.date))
    if (aImporter.length === 0) {
      toastError('Aucun fichier importable : vérifiez les dates et le contenu des fichiers.', { title: 'Import' })
      return
    }

    let soldes = 0
    let remplacees = 0
    let rejetees = 0
    let devisesIgnorees = 0
    let journeesImportees = 0
    let derniereDate = ''
    let echec: string | null = null

    // Une journée à la fois, de la plus ancienne à la plus récente : à la première erreur on s'arrête,
    // les journées déjà faites restent importées et sont rapportées ci-dessous.
    setEnCours(true)
    try {
      for (const { f, agregat } of aImporter) {
        try {
          const r = await remplacerEncaisseDevises(f.date, agregat.soldes, f.nom)
          soldes += r.importees
          remplacees += r.remplacees
          rejetees += f.lecture.totalLignes - f.lecture.lignes.length
          devisesIgnorees += agregat.devisesIgnorees.length
          journeesImportees += 1
          derniereDate = f.date
        } catch (err) {
          console.error('Import des soldes en devise interrompu', f.nom, err)
          echec = `${f.nom} : ${err instanceof Error ? err.message : "l'import a échoué."}`
          break
        }
      }
    } finally {
      setEnCours(false)
    }

    if (echec) {
      const avant = journeesImportees > 0 ? ` ${journeesImportees} journée(s) importée(s) avant l'échec.` : ''
      toastError(`${echec}${avant}`, { title: "Échec de l'import" })
      setResultMessage(journeesImportees > 0 ? `${journeesImportees} journée(s) importée(s) avant l'échec.` : null)
      if (journeesImportees > 0) onImported(derniereDate)
      return
    }

    const ignores = fichiers.length - aImporter.length
    const message =
      `${journeesImportees} journée(s) importée(s) (${soldes} solde(s) en devise)` +
      (remplacees > 0 ? `, ${remplacees} solde(s) précédents remplacés` : '') +
      (rejetees > 0 ? `, ${rejetees} ligne(s) rejetée(s)` : '') +
      (ignores > 0 ? `, ${ignores} fichier(s) ignoré(s)` : '') +
      (devisesIgnorees > 0 ? `, ${devisesIgnorees} devise(s) non suivie(s) avec un solde non nul` : '') +
      '.'
    onImported(derniereDate)
    if (rejetees > 0 || ignores > 0 || devisesIgnorees > 0) {
      // Import partiel : le panneau reste ouvert, le contrôle et le rapport d'erreurs sont encore nécessaires.
      setResultMessage(message)
      toastError(`${message} Certaines données manquent : consultez le contrôle et le rapport d'erreurs.`, { title: 'Import partiel' })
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
        const agregat = agregats[i]
        const statut = statuts[i]
        const deviseDejaImportee =
          f.date !== '' && encaisses.some((l) => l.devise !== DEVISE_XAF && l.dateEncaisse === f.date)
        const codesFichier = new Set(f.lecture?.lignes.map((l) => l.code))
        const inconnus = [...codesFichier].filter((c) => !nomParCode.has(c)).sort()
        const coherence = agregat ? ecartsAvecImportXaf(agregat.xafParAgence, encaisses, f.date) : null
        const totaux = DEVISES_ETRANGERES.map((d) => ({
          devise: d,
          total: agregat?.soldes.filter((s) => s.devise === d).reduce((t, s) => t + s.montant, 0) ?? 0,
        }))

        return (
          <div key={`${i}-${f.nom}`} className="rounded border border-neutral-200 bg-white px-3 py-2">
            <div className="flex flex-wrap items-center gap-3">
              <span className="font-semibold text-neutral-800">{f.nom}</span>
              <label className="flex items-center gap-1.5 font-medium text-neutral-700">
                Date du solde
                <input
                  type="date"
                  value={f.date}
                  onChange={(e) => setDate(i, e.target.value)}
                  className="rounded border border-neutral-300 bg-white px-2 py-1 text-[10.5px]"
                />
              </label>
              {statut === 'ok' ? (
                deviseDejaImportee && (
                  <span className="text-amber-700">
                    Des soldes en devise existent déjà à cette date : ils seront remplacés (saisies manuelles comprises).
                  </span>
                )
              ) : (
                <span className="text-red-700">{LIBELLE_STATUT_FICHIER[statut]}</span>
              )}
            </div>

            {f.lecture && agregat && (
              <div className="mt-1">
                <p>
                  {f.lecture.totalLignes} ligne(s) lue(s) · {f.lecture.lignes.length} valide(s) ·{' '}
                  <span className={f.lecture.totalLignes - f.lecture.lignes.length > 0 ? 'font-semibold text-red-700' : ''}>
                    {f.lecture.totalLignes - f.lecture.lignes.length} rejetée(s)
                  </span>{' '}
                  · {agregat.agences} agence(s) · {agregat.soldes.length} solde(s) en devise retenu(s)
                </p>
                <p>
                  Totaux :{' '}
                  {totaux.map((t, k) => (
                    <span key={t.devise}>
                      {k > 0 && ' · '}
                      {t.devise} <span className="font-semibold text-neutral-800">{fmt(t.total)}</span>
                    </span>
                  ))}
                </p>
                {agregat.devisesIgnorees.length > 0 && (
                  <p className="font-semibold text-amber-700">
                    Devise(s) non suivie(s) avec un solde non nul, NON importée(s) :{' '}
                    {agregat.devisesIgnorees.map((d) => `${d.devise} (${fmt(d.total)})`).join(', ')}.
                  </p>
                )}
                {inconnus.length > 0 && (
                  <p className="text-amber-700" title={inconnus.join('\n')}>
                    {inconnus.length} agence(s) inconnue(s) du référentiel : {inconnus.slice(0, 5).join(', ')}
                    {inconnus.length > 5 ? '…' : ''}
                  </p>
                )}
                {coherence &&
                  (coherence.comparable ? (
                    coherence.ecarts.length === 0 ? (
                      <p className="text-emerald-700">
                        Cohérence XAF : les caisses XAF de ce fichier redonnent exactement l'import XAF du {formatDateFr(f.date)}.
                      </p>
                    ) : (
                      <p className="text-amber-700" title={coherence.ecarts.map((e) => `${e.code} : fichier ${fmt(e.fichier)} / import ${e.importe === null ? '—' : fmt(e.importe)}`).join('\n')}>
                        Cohérence XAF : {coherence.ecarts.length} agence(s) diffèrent de l'import XAF du {formatDateFr(f.date)} (survolez pour le détail).
                      </p>
                    )
                  ) : (
                    <p className="text-neutral-400">
                      Cohérence XAF : non comparable (pas d'import XAF à cette date, ou fichier sans caisses XAF).
                    </p>
                  ))}
                {f.lecture.totalLignes - f.lecture.lignes.length > 0 && (
                  <p className="text-red-700">Les lignes rejetées ne sont pas comptées : les soldes de la journée peuvent être incomplets.</p>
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
      title="Import des fichiers de soldes de caisses (.txt)"
      description="Un ou plusieurs fichiers à la fois (une semaine entière par exemple), une journée par fichier — caisses_solde_JJMMAAAA.txt. Une ligne par caisse : les soldes sont additionnés par agence et par devise (EUR, USD, XOF, CHF). La date est lue dans le nom du fichier ; réimporter une date déjà chargée remplace les soldes en devise de cette journée. « Télécharger le modèle » donne un fichier à compléter : chaque agence dans chaque devise à 0,0 (supprimer une ligne équivaut à 0)."
      fileInputRef={fileInputRef}
      fileName={fichiers.length === 0 ? null : fichiers.length === 1 ? fichiers[0].nom : `${fichiers.length} fichiers`}
      parseError={null}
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
