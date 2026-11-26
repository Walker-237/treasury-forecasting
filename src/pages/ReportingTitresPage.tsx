import { useMemo, useRef, useState } from 'react'
import { PageHeader } from '../components/treasury/PageHeader'
import {
  Bar,
  BarChart,
  Cell,
  Legend,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { PrintArea } from '../components/treasury/PrintArea'
import { formatDateFr } from '../components/treasury/format'
import { exportReportingToXlsx, type BlocReporting } from '../lib/reportingTitresExport'
import { exportDocumentElementToPdf } from '../lib/suiviDecisionExport'
import { ReportingTitresDocument } from '../components/treasury/ReportingTitresDocument'
import type { Session } from '../lib/auth'
import { useTitres } from '../lib/titres'
import { useObligations } from '../lib/obligations'
import { useOperationsTitres } from '../lib/operationsTitres'
import {
  AUTRES_INSTITUTIONS,
  DIVISEUR_UNITE,
  EMETTEURS_REPORTING,
  LIBELLE_UNITE,
  LIGNES_EMETTEUR,
  NATURES_REPORTING,
  calculerAchatVente,
  calculerEncours,
  calculerParCorrespondant,
  calculerProduitsMoisSuivant,
  calculerRemboursementsMoisSuivant,
  calculerSwaps,
  comparerHebdomadaire,
  comparerMensuel,
  type UniteReporting,
} from '../lib/reportingTitres'
import { toastSuccess } from '../lib/toast'

function todayIso(): string {
  const now = new Date()
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
}

const UNITES: UniteReporting[] = ['FCFA', 'milliers', 'millions']

/** Un zéro exact s'affiche « — » : sur une grille de 14 colonnes, une colonne de 0 masque les montants réels. */
function nf(value: number, diviseur: number): string {
  const v = value / diviseur
  if (Math.abs(v) < 0.005) return '—'
  return v.toLocaleString('fr-FR', { maximumFractionDigits: diviseur === 1 ? 0 : 2 })
}

function pct(value: number): string {
  if (!Number.isFinite(value) || value === 0) return '—'
  return `${(value * 100).toLocaleString('fr-FR', { maximumFractionDigits: 2 })} %`
}

interface BlocProps {
  titre: string
  sousTitre?: string
  children: React.ReactNode
}

function Bloc({ titre, sousTitre, children }: BlocProps) {
  return (
    // shrink-0: this page's outer container is a scrolling flex column with more
    // content than fits — without it, `overflow-hidden` below forces this
    // section's flex automatic-minimum-size to 0 (spec behavior for non-visible
    // overflow), so the flex-shrink algorithm can crush a large Bloc down to
    // ~0px instead of letting the column scroll, which is the whole point of
    // `overflow-y-auto` on that container.
    <section className="shrink-0 overflow-hidden rounded border border-neutral-200 bg-white">
      {/* Charte Demo Bank : bandeau noir, filet rouge, comme les documents imprimés. */}
      <header className="flex items-baseline justify-between border-b-2 border-brand-red bg-brand-black px-3 py-1.5">
        <h2 className="text-[11px] font-bold uppercase tracking-wide text-white">{titre}</h2>
        {sousTitre && <span className="text-[9.5px] text-neutral-300">{sousTitre}</span>}
      </header>
      <div className="overflow-auto">{children}</div>
    </section>
  )
}

/**
 * Palette de la charte : rouge et noir de Demo Bank, déclinés en gris pour les
 * séries supplémentaires. Les couleurs sont lues depuis les variables CSS de
 * index.css, pour qu'un changement de charte n'ait qu'un seul point d'entrée.
 */
/**
 * Palette des graphiques — teintes franchement distinctes.
 *
 * La version précédente déclinait le rouge et le noir de la charte en nuances
 * de gris : sur sept émetteurs, elle produisait trois rouges et trois gris
 * voisins, et la légende devenait impossible à rattacher aux parts. Le rouge de
 * marque reste en tête, parce que c'est lui qui porte l'identité ; les suivants
 * s'en écartent en teinte, pas seulement en clarté, de sorte qu'ils restent
 * séparables même imprimés en noir et blanc.
 */
const PALETTE = [
  'var(--color-brand-red)', // Demo Bank
  '#1f4e79', // bleu ardoise
  '#2e7d5b', // vert
  '#c77c1e', // ambre
  '#6a4c93', // violet
  '#2f2b28', // noir de marque
  '#0f8b9e', // sarcelle
  '#a03e6f', // prune
]

const TH =
  'border border-neutral-200 bg-neutral-100 px-2 py-1 text-[9px] font-semibold uppercase tracking-wide text-brand-black'
const TD = 'border border-neutral-100 px-2 py-1 text-right tabular-nums text-neutral-800'
const TD_LABEL = 'border border-neutral-100 px-2 py-1 text-left text-neutral-700'
const TR_TOTAL = 'bg-neutral-100 font-semibold text-neutral-900'

export function ReportingTitresPage({ session }: { session: Session }) {
  const titres = useTitres()
  const obligations = useObligations()
  const operations = useOperationsTitres()

  const [dateArrete, setDateArrete] = useState(todayIso())
  const [unite, setUnite] = useState<UniteReporting>('millions')
  const [vueEncours, setVueEncours] = useState<'separee' | 'croisee'>('separee')
  const d = DIVISEUR_UNITE[unite]

  const encours = useMemo(() => calculerEncours(titres, obligations, dateArrete, operations), [titres, obligations, dateArrete, operations])
  const hebdo = useMemo(() => comparerHebdomadaire(titres, obligations, dateArrete), [titres, obligations, dateArrete])
  const mensuel = useMemo(() => comparerMensuel(titres, obligations, dateArrete), [titres, obligations, dateArrete])
  const remboursements = useMemo(
    () => calculerRemboursementsMoisSuivant(titres, obligations, dateArrete),
    [titres, obligations, dateArrete],
  )
  const produits = useMemo(
    () => calculerProduitsMoisSuivant(titres, obligations, dateArrete),
    [titres, obligations, dateArrete],
  )
  const achatVente = useMemo(() => calculerAchatVente(operations), [operations])
  const pension = useMemo(() => calculerParCorrespondant(operations, 'pension'), [operations])
  const swaps = useMemo(() => calculerSwaps(operations), [operations])

  /**
   * Définition unique des blocs, consommée par l'export XLS comme par l'export
   * PDF — aucune des deux sorties ne redéclare ses colonnes, donc elles ne
   * peuvent pas diverger. Mémoïsée sur les mêmes dépendances que les calculs
   * eux-mêmes.
   */
  const blocs = useMemo<BlocReporting[]>(() => {
    const out: BlocReporting[] = []
    const bloc = (titre: string, entetes: string[], corps: (string | number)[][]) => {
      out.push({ titre, entetes, corps })
    }

    bloc(
      `ENCOURS PORTEFEUILLE TITRES au ${dateArrete} (${LIBELLE_UNITE[unite]})`,
      ['ÉMETTEUR', ...NATURES_REPORTING, 'TOTAL', 'POIDS'],
      LIGNES_EMETTEUR.map((e) => [
        e,
        ...NATURES_REPORTING.map((n) => encours.parEmetteur[e][n] / d),
        encours.totalParEmetteur[e] / d,
        encours.poidsParEmetteur[e],
      ]),
    )

    bloc(
      `REMBOURSEMENT TITRES — ${remboursements.fenetre.libelle} (${LIBELLE_UNITE[unite]})`,
      ['ÉMETTEUR', 'OTA nominal', 'OTA intérêts', 'Obligation nominal', 'Obligation intérêts', 'BTA nominal', 'TOTAL'],
      remboursements.lignes.map((l) => [
        l.emetteur,
        l.otaNominal / d,
        l.otaInterets / d,
        l.obligationNominal / d,
        l.obligationInterets / d,
        l.btaNominal / d,
        l.total / d,
      ]),
    )

    bloc(
      `PRODUITS PRÉVISIONNELS — ${produits.fenetre.libelle} (${LIBELLE_UNITE[unite]})`,
      ['ÉMETTEUR', 'OTA', 'OBLIGATION', 'TOTAL'],
      produits.lignes.map((l) => [l.emetteur, l.ota / d, l.obligation / d, l.total / d]),
    )

    bloc(
      `ACHAT/VENTE DE TITRES (${LIBELLE_UNITE[unite]})`,
      ['ÉMETTEUR', 'OTA nominal', 'OTA produit généré', 'BTA nominal', 'BTA produit généré', 'TOTAL'],
      achatVente.lignes.map((l) => [l.emetteur, l.otaNominal / d, l.otaProduit / d, l.btaNominal / d, l.btaProduit / d, l.total / d]),
    )

    bloc(
      `PENSION LIVRÉE (${LIBELLE_UNITE[unite]})`,
      ['CORRESPONDANT', 'DURÉE (j)', 'Emprunt nominal', 'Emprunt intérêts', 'Prêt nominal', 'Prêt intérêts', 'Montant mis en pension'],
      pension.lignes.map((l) => [
        l.correspondant,
        l.dureeJours,
        l.empruntNominal / d,
        l.empruntInterets / d,
        l.pretNominal / d,
        l.pretInterets / d,
        l.montantEngage / d,
      ]),
    )

    bloc(
      `SWAP DE TITRES (${LIBELLE_UNITE[unite]})`,
      ['CORRESPONDANT', ...EMETTEURS_REPORTING.flatMap((e) => [`${e} OTA`, `${e} BTA`]), 'TOTAL'],
      swaps.lignes.map((l) => [
        l.correspondant,
        ...EMETTEURS_REPORTING.flatMap((e) => [l.parEmetteur[e].OTA / d, l.parEmetteur[e].BTA / d]),
        l.total / d,
      ]),
    )

    return out
  }, [dateArrete, unite, d, encours, remboursements, produits, achatVente, pension, swaps])

  const handleExport = () => {
    exportReportingToXlsx(blocs, dateArrete)
    toastSuccess('Le reporting a été exporté au format Excel.', { title: 'Export' })
  }

  /**
   * Le PDF rastérise le document à la charte, pas les tableaux de l'écran —
   * même mécanique que la Synthèse (SuiviDecisionPage).
   *
   * Le nœud rastérisé est le hors-champ ci-dessous, pas le <PrintArea> : ce
   * dernier est en `visibility: hidden` hors impression, et html2canvas rend
   * alors une page blanche. Un décalage en `left` laisse au contraire
   * l'élément mis en page et visible pour le rastériseur.
   */
  // Séries des graphiques, tirées du même encours que le bloc 1 — aucun calcul
  // parallèle, donc aucun risque qu'un graphique contredise son tableau. Les
  // émetteurs à encours nul sont écartés : ils produiraient des parts
  // invisibles et une légende illisible.
  const donneesParEmetteur = useMemo(
    () =>
      LIGNES_EMETTEUR.map((e) => ({ emetteur: e, valeur: encours.totalParEmetteur[e] / d })).filter(
        (x) => x.valeur > 0,
      ),
    [encours, d],
  )

  const donneesParNature = useMemo(
    () => NATURES_REPORTING.map((n) => ({ nature: n, valeur: encours.totalParNature[n] / d })),
    [encours, d],
  )

  /** Vue croisée : les mêmes montants que le bloc 1, un émetteur par barre, une nature par segment empilé. */
  const donneesCroisees = useMemo(
    () =>
      LIGNES_EMETTEUR.map((e) => {
        const row: Record<string, string | number> = { emetteur: e }
        for (const n of NATURES_REPORTING) row[n] = encours.parEmetteur[e][n] / d
        return row
      }).filter((row) => NATURES_REPORTING.some((n) => Number(row[n]) > 0)),
    [encours, d],
  )

  const documentRef = useRef<HTMLDivElement>(null)

  const handleExportPdf = () => {
    const node = documentRef.current?.querySelector<HTMLElement>('.rapport-general-document')
    if (!node) return
    void exportDocumentElementToPdf(node, `Reporting_titres_${dateArrete}.pdf`)
    toastSuccess('Le reporting a été exporté au format PDF.', { title: 'Export' })
  }

  const documentProps = {
    blocs,
    dateArreteLabel: formatDateFr(dateArrete),
    libelleUnite: LIBELLE_UNITE[unite],
    generatedBy: session.displayName,
  }

  return (
    <div className="flex flex-1 flex-col overflow-hidden bg-white/60">
      <PageHeader
        title="Reporting titres"
        badge="Titres"
        onPrint={() => window.print()}
        onExport={handleExport}
        onExportPdf={handleExportPdf}
      />

      <div className="flex flex-wrap items-end gap-3 border-b border-neutral-200 bg-neutral-50 px-4 py-2">
        <label className="flex flex-col gap-1 text-[10px] font-medium text-neutral-600">
          Arrêté au
          <input
            type="date"
            value={dateArrete}
            onChange={(e) => setDateArrete(e.target.value)}
            className="rounded border border-neutral-300 px-2 py-1 text-[10.5px] outline-none focus:border-brand-red"
          />
        </label>
        <label className="flex flex-col gap-1 text-[10px] font-medium text-neutral-600">
          Unité
          <select
            value={unite}
            onChange={(e) => setUnite(e.target.value as UniteReporting)}
            className="rounded border border-neutral-300 bg-white px-2 py-1 text-[10.5px] outline-none focus:border-brand-red"
          >
            {UNITES.map((u) => (
              <option key={u} value={u}>
                {LIBELLE_UNITE[u]}
              </option>
            ))}
          </select>
        </label>
        <span className="pb-1 text-[10px] text-neutral-400">
          Tous les blocs sont exprimés {LIBELLE_UNITE[unite]} — portefeuille compte propre, obligations et opérations sur
          titres.
        </span>
      </div>

      <div className="flex flex-1 flex-col gap-4 overflow-y-auto bg-neutral-50/55 p-4">
        {/* Graphiques de synthèse — même source que le bloc 1 ci-dessous. */}
        <div className="flex items-center justify-end gap-1.5">
          <span className="text-[10px] font-medium text-neutral-500">Vue</span>
          <div className="flex overflow-hidden rounded border border-neutral-300">
            <button
              type="button"
              onClick={() => setVueEncours('separee')}
              className={`px-2.5 py-1 text-[10.5px] font-medium transition-colors ${
                vueEncours === 'separee' ? 'bg-brand-red text-white' : 'bg-white text-neutral-600 hover:bg-neutral-50'
              }`}
            >
              Par émetteur / par nature
            </button>
            <button
              type="button"
              onClick={() => setVueEncours('croisee')}
              className={`border-l border-neutral-300 px-2.5 py-1 text-[10.5px] font-medium transition-colors ${
                vueEncours === 'croisee' ? 'bg-brand-red text-white' : 'bg-white text-neutral-600 hover:bg-neutral-50'
              }`}
            >
              Croisée (émetteur × nature)
            </button>
          </div>
        </div>

        {vueEncours === 'separee' ? (
          <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
            <Bloc titre="Répartition de l'encours par émetteur" sousTitre={LIBELLE_UNITE[unite]}>
              <div className="h-64 p-2">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={donneesParEmetteur}
                      dataKey="valeur"
                      nameKey="emetteur"
                      innerRadius="45%"
                      outerRadius="78%"
                      paddingAngle={1}
                    >
                      {donneesParEmetteur.map((_, i) => (
                        <Cell key={i} fill={PALETTE[i % PALETTE.length]} />
                      ))}
                    </Pie>
                    <Tooltip formatter={(v) => `${nf(Number(v) * d, d)} ${LIBELLE_UNITE[unite]}`} />
                    <Legend wrapperStyle={{ fontSize: 10 }} />
                  </PieChart>
                </ResponsiveContainer>
              </div>
            </Bloc>

            <Bloc titre="Encours par nature de titre" sousTitre={LIBELLE_UNITE[unite]}>
              <div className="h-64 p-2">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={donneesParNature} margin={{ top: 8, right: 8, bottom: 4, left: 8 }}>
                    <XAxis dataKey="nature" tick={{ fontSize: 10 }} />
                    <YAxis tick={{ fontSize: 9 }} width={64} />
                    <Tooltip formatter={(v) => `${nf(Number(v) * d, d)} ${LIBELLE_UNITE[unite]}`} />
                    <Bar dataKey="valeur" radius={[2, 2, 0, 0]}>
                      {donneesParNature.map((_, i) => (
                        <Cell key={i} fill={PALETTE[i % PALETTE.length]} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </Bloc>
          </div>
        ) : (
          <Bloc titre="Répartition de l'encours par émetteur et par nature" sousTitre={LIBELLE_UNITE[unite]}>
            <div className="h-80 p-2">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={donneesCroisees} margin={{ top: 8, right: 8, bottom: 24, left: 8 }}>
                  <XAxis dataKey="emetteur" tick={{ fontSize: 9 }} interval={0} angle={-25} textAnchor="end" height={56} />
                  <YAxis tick={{ fontSize: 9 }} width={64} />
                  <Tooltip formatter={(v) => `${nf(Number(v) * d, d)} ${LIBELLE_UNITE[unite]}`} />
                  <Legend wrapperStyle={{ fontSize: 10 }} />
                  {NATURES_REPORTING.map((n, i) => (
                    <Bar
                      key={n}
                      dataKey={n}
                      stackId="encours"
                      name={n}
                      fill={PALETTE[i % PALETTE.length]}
                      stroke="#fff"
                      strokeWidth={1}
                      radius={i === NATURES_REPORTING.length - 1 ? [2, 2, 0, 0] : undefined}
                    />
                  ))}
                </BarChart>
              </ResponsiveContainer>
            </div>
          </Bloc>
        )}

        {/* Bloc 1 — encours et poids par émetteur */}
        <Bloc titre="Encours portefeuille titres" sousTitre={`Placements et investissements au ${formatDateFr(dateArrete)} · ${LIBELLE_UNITE[unite]}`}>
          <table className="w-full border-collapse text-[10.5px]">
            <thead>
              <tr>
                <th className={`${TH} text-left`}>Émetteur</th>
                {NATURES_REPORTING.map((n) => (
                  <th key={n} className={`${TH} text-right`}>
                    {n}
                  </th>
                ))}
                <th className={`${TH} text-right`}>Total</th>
                <th className={`${TH} text-right`}>Poids</th>
              </tr>
            </thead>
            <tbody>
              {LIGNES_EMETTEUR.filter((e) => e !== AUTRES_INSTITUTIONS).map((e) => (
                <tr key={e}>
                  <td className={TD_LABEL}>{e}</td>
                  {NATURES_REPORTING.map((n) => (
                    <td key={n} className={TD}>
                      {nf(encours.parEmetteur[e][n], d)}
                    </td>
                  ))}
                  <td className={TD}>{nf(encours.totalParEmetteur[e], d)}</td>
                  <td className={TD}>{pct(encours.poidsParEmetteur[e])}</td>
                </tr>
              ))}
              <tr className={TR_TOTAL}>
                <td className={TD_LABEL}>Sous-total titres publics</td>
                {NATURES_REPORTING.map((n) => (
                  <td key={n} className={TD}>
                    {nf(
                      LIGNES_EMETTEUR.filter((e) => e !== AUTRES_INSTITUTIONS).reduce((acc, e) => acc + encours.parEmetteur[e][n], 0),
                      d,
                    )}
                  </td>
                ))}
                <td className={TD}>{nf(encours.sousTotalPublics, d)}</td>
                <td className={TD}>—</td>
              </tr>
              <tr>
                <td className={TD_LABEL}>{AUTRES_INSTITUTIONS}</td>
                {NATURES_REPORTING.map((n) => (
                  <td key={n} className={TD}>
                    {nf(encours.parEmetteur[AUTRES_INSTITUTIONS][n], d)}
                  </td>
                ))}
                <td className={TD}>{nf(encours.totalParEmetteur[AUTRES_INSTITUTIONS], d)}</td>
                <td className={TD}>—</td>
              </tr>
              <tr className={TR_TOTAL}>
                <td className={TD_LABEL}>Total</td>
                {NATURES_REPORTING.map((n) => (
                  <td key={n} className={TD}>
                    {nf(encours.totalParNature[n], d)}
                  </td>
                ))}
                <td className={TD}>{nf(encours.total, d)}</td>
                <td className={TD}>—</td>
              </tr>
            </tbody>
          </table>
        </Bloc>

        {/* Blocs 2 et 3 — variations hebdomadaire et mensuelle */}
        {[
          { cle: 'hebdo', data: hebdo, titre: 'Encours — variation hebdomadaire', labels: ['S-1', 'S'] },
          { cle: 'mensuel', data: mensuel, titre: 'Encours — variation mensuelle', labels: ['M-1', 'M'] },
        ].map(({ cle, data, titre, labels }) => (
          <Bloc
            key={cle}
            titre={titre}
            sousTitre={`${formatDateFr(data.datePrecedente)} → ${formatDateFr(data.dateCourante)} · ${LIBELLE_UNITE[unite]}`}
          >
            <table className="w-full border-collapse text-[10.5px]">
              <thead>
                <tr>
                  <th className={`${TH} text-left`} rowSpan={2}>
                    Émetteur
                  </th>
                  {NATURES_REPORTING.map((n) => (
                    <th key={n} className={`${TH} text-center`} colSpan={2}>
                      {n}
                    </th>
                  ))}
                  <th className={`${TH} text-center`} colSpan={2}>
                    Total
                  </th>
                  <th className={`${TH} text-right`} rowSpan={2}>
                    Variation
                  </th>
                </tr>
                <tr>
                  {[...NATURES_REPORTING, 'TOTAL'].flatMap((n) =>
                    labels.map((l) => (
                      <th key={`${n}-${l}`} className={`${TH} text-right`}>
                        {l}
                      </th>
                    )),
                  )}
                </tr>
              </thead>
              <tbody>
                {LIGNES_EMETTEUR.map((e) => (
                  <tr key={e}>
                    <td className={TD_LABEL}>{e}</td>
                    {NATURES_REPORTING.flatMap((n) => [
                      <td key={`${n}-prec`} className={TD}>
                        {nf(data.precedent.parEmetteur[e][n], d)}
                      </td>,
                      <td key={`${n}-cour`} className={TD}>
                        {nf(data.courant.parEmetteur[e][n], d)}
                      </td>,
                    ])}
                    <td className={TD}>{nf(data.precedent.totalParEmetteur[e], d)}</td>
                    <td className={TD}>{nf(data.courant.totalParEmetteur[e], d)}</td>
                    <td
                      className={`${TD} ${
                        data.variationParEmetteur[e] > 0
                          ? 'text-emerald-700'
                          : data.variationParEmetteur[e] < 0
                            ? 'text-red-600'
                            : ''
                      }`}
                    >
                      {nf(data.variationParEmetteur[e], d)}
                    </td>
                  </tr>
                ))}
                <tr className={TR_TOTAL}>
                  <td className={TD_LABEL}>Total</td>
                  {NATURES_REPORTING.flatMap((n) => [
                    <td key={`${n}-tprec`} className={TD}>
                      {nf(data.precedent.totalParNature[n], d)}
                    </td>,
                    <td key={`${n}-tcour`} className={TD}>
                      {nf(data.courant.totalParNature[n], d)}
                    </td>,
                  ])}
                  <td className={TD}>{nf(data.precedent.total, d)}</td>
                  <td className={TD}>{nf(data.courant.total, d)}</td>
                  <td className={TD}>{nf(data.variationTotale, d)}</td>
                </tr>
              </tbody>
            </table>
          </Bloc>
        ))}

        <div className="grid grid-cols-1 gap-4 2xl:grid-cols-2">
          {/* Bloc 4 — remboursements M+1 */}
          <Bloc titre="Remboursement titres mensuel (M+1)" sousTitre={`${remboursements.fenetre.libelle} · ${LIBELLE_UNITE[unite]}`}>
            <table className="w-full border-collapse text-[10.5px]">
              <thead>
                <tr>
                  <th className={`${TH} text-left`} rowSpan={2}>
                    Émetteur
                  </th>
                  <th className={`${TH} text-center`} colSpan={2}>
                    OTA
                  </th>
                  <th className={`${TH} text-center`} colSpan={2}>
                    Obligation
                  </th>
                  <th className={`${TH} text-right`}>BTA</th>
                  <th className={`${TH} text-right`} rowSpan={2}>
                    Total
                  </th>
                </tr>
                <tr>
                  <th className={`${TH} text-right`}>Nominal</th>
                  <th className={`${TH} text-right`}>Intérêts</th>
                  <th className={`${TH} text-right`}>Nominal</th>
                  <th className={`${TH} text-right`}>Intérêts</th>
                  <th className={`${TH} text-right`}>Nominal</th>
                </tr>
              </thead>
              <tbody>
                {remboursements.lignes.map((l) => (
                  <tr key={l.emetteur}>
                    <td className={TD_LABEL}>{l.emetteur}</td>
                    <td className={TD}>{nf(l.otaNominal, d)}</td>
                    <td className={TD}>{nf(l.otaInterets, d)}</td>
                    <td className={TD}>{nf(l.obligationNominal, d)}</td>
                    <td className={TD}>{nf(l.obligationInterets, d)}</td>
                    <td className={TD}>{nf(l.btaNominal, d)}</td>
                    <td className={TD}>{nf(l.total, d)}</td>
                  </tr>
                ))}
                <tr className={TR_TOTAL}>
                  <td className={TD_LABEL}>Total</td>
                  <td className={TD}>{nf(remboursements.total.otaNominal, d)}</td>
                  <td className={TD}>{nf(remboursements.total.otaInterets, d)}</td>
                  <td className={TD}>{nf(remboursements.total.obligationNominal, d)}</td>
                  <td className={TD}>{nf(remboursements.total.obligationInterets, d)}</td>
                  <td className={TD}>{nf(remboursements.total.btaNominal, d)}</td>
                  <td className={TD}>{nf(remboursements.total.total, d)}</td>
                </tr>
              </tbody>
            </table>
          </Bloc>

          {/* Bloc 6 — produits prévisionnels M+1 */}
          <Bloc titre="Produits prévisionnels mensuels de titres (M+1)" sousTitre={`${produits.fenetre.libelle} · ${LIBELLE_UNITE[unite]}`}>
            <table className="w-full border-collapse text-[10.5px]">
              <thead>
                <tr>
                  <th className={`${TH} text-left`}>Émetteur</th>
                  <th className={`${TH} text-right`}>OTA</th>
                  <th className={`${TH} text-right`}>Obligation</th>
                  <th className={`${TH} text-right`}>Total</th>
                </tr>
              </thead>
              <tbody>
                {produits.lignes.map((l) => (
                  <tr key={l.emetteur}>
                    <td className={TD_LABEL}>{l.emetteur}</td>
                    <td className={TD}>{nf(l.ota, d)}</td>
                    <td className={TD}>{nf(l.obligation, d)}</td>
                    <td className={TD}>{nf(l.total, d)}</td>
                  </tr>
                ))}
                <tr className={TR_TOTAL}>
                  <td className={TD_LABEL}>Total</td>
                  <td className={TD}>{nf(produits.total.ota, d)}</td>
                  <td className={TD}>{nf(produits.total.obligation, d)}</td>
                  <td className={TD}>{nf(produits.total.total, d)}</td>
                </tr>
              </tbody>
            </table>
          </Bloc>
        </div>

        {/* Bloc 5 — achat/vente */}
        <Bloc
          titre="Achat / vente de titres"
          sousTitre={`Ventes en positif, achats en négatif · ${LIBELLE_UNITE[unite]}`}
        >
          <table className="w-full border-collapse text-[10.5px]">
            <thead>
              <tr>
                <th className={`${TH} text-left`} rowSpan={2}>
                  Émetteur
                </th>
                <th className={`${TH} text-center`} colSpan={2}>
                  OTA
                </th>
                <th className={`${TH} text-center`} colSpan={2}>
                  BTA
                </th>
                <th className={`${TH} text-right`} rowSpan={2}>
                  Total
                </th>
              </tr>
              <tr>
                <th className={`${TH} text-right`}>Nominal</th>
                <th className={`${TH} text-right`}>Produit généré</th>
                <th className={`${TH} text-right`}>Nominal</th>
                <th className={`${TH} text-right`}>Produit généré</th>
              </tr>
            </thead>
            <tbody>
              {achatVente.lignes.map((l) => (
                <tr key={l.emetteur}>
                  <td className={TD_LABEL}>{l.emetteur}</td>
                  <td className={TD}>{nf(l.otaNominal, d)}</td>
                  <td className={TD}>{nf(l.otaProduit, d)}</td>
                  <td className={TD}>{nf(l.btaNominal, d)}</td>
                  <td className={TD}>{nf(l.btaProduit, d)}</td>
                  <td className={TD}>{nf(l.total, d)}</td>
                </tr>
              ))}
              <tr className={TR_TOTAL}>
                <td className={TD_LABEL}>Total</td>
                <td className={TD}>{nf(achatVente.total.otaNominal, d)}</td>
                <td className={TD}>{nf(achatVente.total.otaProduit, d)}</td>
                <td className={TD}>{nf(achatVente.total.btaNominal, d)}</td>
                <td className={TD}>{nf(achatVente.total.btaProduit, d)}</td>
                <td className={TD}>{nf(achatVente.total.total, d)}</td>
              </tr>
            </tbody>
          </table>
        </Bloc>

        {/* Bloc 7 — pension livrée */}
        <div className="grid grid-cols-1 gap-4 2xl:grid-cols-2">
          {[
            { cle: 'pension', data: pension, titre: 'Pension livrée', colonne: 'Montant mis en pension' },
          ].map(({ cle, data, titre, colonne }) => (
            <Bloc key={cle} titre={titre} sousTitre={LIBELLE_UNITE[unite]}>
              <table className="w-full border-collapse text-[10.5px]">
                <thead>
                  <tr>
                    <th className={`${TH} text-left`} rowSpan={2}>
                      Correspondant
                    </th>
                    <th className={`${TH} text-right`} rowSpan={2}>
                      Durée (j)
                    </th>
                    <th className={`${TH} text-center`} colSpan={2}>
                      Emprunt
                    </th>
                    <th className={`${TH} text-center`} colSpan={2}>
                      Prêt
                    </th>
                    <th className={`${TH} text-right`} rowSpan={2}>
                      {colonne}
                    </th>
                  </tr>
                  <tr>
                    <th className={`${TH} text-right`}>Nominal</th>
                    <th className={`${TH} text-right`}>Intérêts</th>
                    <th className={`${TH} text-right`}>Nominal</th>
                    <th className={`${TH} text-right`}>Intérêts</th>
                  </tr>
                </thead>
                <tbody>
                  {data.lignes.length === 0 ? (
                    <tr>
                      <td className="px-3 py-3 text-[10.5px] text-neutral-400" colSpan={7}>
                        Aucune opération enregistrée.
                      </td>
                    </tr>
                  ) : (
                    data.lignes.map((l) => (
                      <tr key={l.correspondant}>
                        <td className={TD_LABEL}>{l.correspondant}</td>
                        <td className={TD}>{l.dureeJours || '—'}</td>
                        <td className={TD}>{nf(l.empruntNominal, d)}</td>
                        <td className={TD}>{nf(l.empruntInterets, d)}</td>
                        <td className={TD}>{nf(l.pretNominal, d)}</td>
                        <td className={TD}>{nf(l.pretInterets, d)}</td>
                        <td className={TD}>{nf(l.montantEngage, d)}</td>
                      </tr>
                    ))
                  )}
                  <tr className={TR_TOTAL}>
                    <td className={TD_LABEL}>Total</td>
                    <td className={TD}>{data.total.dureeJours || '—'}</td>
                    <td className={TD}>{nf(data.total.empruntNominal, d)}</td>
                    <td className={TD}>{nf(data.total.empruntInterets, d)}</td>
                    <td className={TD}>{nf(data.total.pretNominal, d)}</td>
                    <td className={TD}>{nf(data.total.pretInterets, d)}</td>
                    <td className={TD}>{nf(data.total.montantEngage, d)}</td>
                  </tr>
                </tbody>
              </table>
            </Bloc>
          ))}
        </div>

        {/* Bloc 9 — swap de titres */}
        <Bloc titre="Swap de titres" sousTitre={`Par correspondant et par émetteur · ${LIBELLE_UNITE[unite]}`}>
          <table className="w-full border-collapse text-[10.5px]">
            <thead>
              <tr>
                <th className={`${TH} text-left`} rowSpan={2}>
                  Correspondant
                </th>
                {EMETTEURS_REPORTING.map((e) => (
                  <th key={e} className={`${TH} text-center`} colSpan={2}>
                    {e}
                  </th>
                ))}
                <th className={`${TH} text-right`} rowSpan={2}>
                  Total
                </th>
              </tr>
              <tr>
                {EMETTEURS_REPORTING.flatMap((e) => [
                  <th key={`${e}-ota`} className={`${TH} text-right`}>
                    OTA
                  </th>,
                  <th key={`${e}-bta`} className={`${TH} text-right`}>
                    BTA
                  </th>,
                ])}
              </tr>
            </thead>
            <tbody>
              {swaps.lignes.length === 0 ? (
                <tr>
                  <td className="px-3 py-3 text-[10.5px] text-neutral-400" colSpan={EMETTEURS_REPORTING.length * 2 + 2}>
                    Aucun swap enregistré.
                  </td>
                </tr>
              ) : (
                swaps.lignes.map((l) => (
                  <tr key={l.correspondant}>
                    <td className={TD_LABEL}>{l.correspondant}</td>
                    {EMETTEURS_REPORTING.flatMap((e) => [
                      <td key={`${e}-ota`} className={TD}>
                        {nf(l.parEmetteur[e].OTA, d)}
                      </td>,
                      <td key={`${e}-bta`} className={TD}>
                        {nf(l.parEmetteur[e].BTA, d)}
                      </td>,
                    ])}
                    <td className={TD}>{nf(l.total, d)}</td>
                  </tr>
                ))
              )}
              <tr className={TR_TOTAL}>
                <td className={TD_LABEL}>Total</td>
                {EMETTEURS_REPORTING.flatMap((e) => [
                  <td key={`${e}-tota`} className={TD}>
                    {nf(swaps.total.parEmetteur[e].OTA, d)}
                  </td>,
                  <td key={`${e}-tbta`} className={TD}>
                    {nf(swaps.total.parEmetteur[e].BTA, d)}
                  </td>,
                ])}
                <td className={TD}>{nf(swaps.total.total, d)}</td>
              </tr>
            </tbody>
          </table>
        </Bloc>
      </div>

      <PrintArea>{null}</PrintArea>

      <div
        ref={documentRef}
        aria-hidden
        className="pointer-events-none fixed top-0 left-[-20000px] w-[880px]"
      >
        <ReportingTitresDocument {...documentProps} />
      </div>

      <PrintArea>
        <ReportingTitresDocument {...documentProps} />
      </PrintArea>
    </div>
  )
}
