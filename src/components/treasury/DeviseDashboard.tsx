import { useState, type ReactNode } from 'react'
import { Bar, BarChart, CartesianGrid, Cell, LabelList, Line, LineChart, ReferenceDot, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import logo from '../../assets/brand/logo.svg'
import { Modal } from '../Modal'
import { usePagination } from '../../lib/usePagination'
import { Pagination } from './Pagination'
import { formatDateFr } from './format'
import {
  COULEURS_DEVISES,
  type KpiDevise,
  type PositionDevise,
  type ReseauDevise,
  type RotationDevise,
  type TableauDevise,
} from '../../lib/deviseDashboard'
import type { DeviseEtrangere } from '../../lib/suiviCaisse'

/**
 * Tableau de bord « Devise ». Un seul composant pour l'écran et pour le PDF : la page
 * l'affiche à l'écran (variante « ecran ») et en garde un exemplaire hors champ, à
 * largeur fixe (variante « pdf »), que exportDocumentElementToPdf rastérise — le PDF est
 * donc exactement ce que l'utilisateur voit. La variante PDF ajoute le bandeau logo et retire
 * ce qui n'a de sens qu'à l'écran (infobulles, tableau de valeurs repliable).
 *
 * Chaque devise garde son unité et sa couleur partout ; rien n'est converti ni additionné
 * entre devises (aucun cours de change dans les données). Chaque graphique a son équivalent
 * en tableau : la couleur n'est jamais le seul porteur d'information.
 */

interface DeviseDashboardProps {
  tableau: TableauDevise
  variante: 'ecran' | 'pdf'
  generePar?: string
  /** Rappel des filtres actifs (agence, devises, période), imprimé dans l'en-tête du PDF. */
  filtreLabel?: string
}

// Encres du graphique : les textes portent des jetons de texte, jamais la couleur de la série.
const ENCRE = '#2d2926'
const ENCRE_2 = '#6b6864'
const GRILLE = '#ecebe6'
const AXE = '#d8d6ce'
const ATTENUE = '#b9b7b0'
const BLANC = '#ffffff'

const nombre = (n: number) => n.toLocaleString('fr-FR', { maximumFractionDigits: Math.abs(n) >= 1000 ? 0 : 2 })
const signe = (n: number) => (n > 0 ? `+${nombre(n)}` : nombre(n))
const compact = (n: number) => new Intl.NumberFormat('fr-FR', { notation: 'compact', maximumFractionDigits: 1 }).format(n)
const pourcent = (x: number, decimales = 1) => `${(x * 100).toLocaleString('fr-FR', { minimumFractionDigits: decimales, maximumFractionDigits: decimales })} %`
const jourMois = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`
const formatRotation = (r: Pick<RotationDevise, 'rotation'>) =>
  `${r.rotation.toLocaleString('fr-FR', { minimumFractionDigits: r.rotation >= 100 ? 0 : 1, maximumFractionDigits: r.rotation >= 100 ? 0 : 1 })} ×`
const tronquer = (s: string, max = 24) => (s.length > max ? `${s.slice(0, max - 1)}…` : s)

// --- éléments de base -------------------------------------------------------

function Section({ titre, note, children }: { titre: string; note?: string; children: ReactNode }) {
  return (
    <section className="report-section mt-5">
      <h2 className="flex items-baseline justify-between gap-2 border-b-2 border-brand-red pb-1">
        <span className="text-[12px] font-bold uppercase tracking-wide text-neutral-900">{titre}</span>
        {note && <span className="text-[9px] font-normal normal-case text-neutral-500">{note}</span>}
      </h2>
      <div className="mt-3">{children}</div>
    </section>
  )
}

function Pastille({ devise }: { devise: DeviseEtrangere }) {
  return <span className="inline-block h-2.5 w-2.5 rounded-full" style={{ backgroundColor: COULEURS_DEVISES[devise] }} aria-hidden />
}

/** Variation signée avec une flèche : la direction se lit sans couleur, et sans jugement (plus de cash n'est pas « bien »). */
function Delta({ variation, pct, contre }: { variation: number; pct: number | null; contre: string | null }) {
  if (contre === null) return <span className="text-[10px] text-neutral-400">Première journée : pas de comparaison</span>
  const fleche = variation > 0 ? '▲' : variation < 0 ? '▼' : '■'
  return (
    <span className="text-[10.5px] text-neutral-700">
      <span aria-hidden>{fleche}</span> {variation === 0 ? 'stable' : signe(variation)}
      {pct !== null && variation !== 0 && <span className="text-neutral-500"> ({pct > 0 ? '+' : ''}{pourcent(pct)})</span>}
      <span className="text-neutral-400"> vs {jourMois(contre)}</span>
    </span>
  )
}

/** Mini-courbe de tendance : ligne discrète en gris, journée courante en couleur de la devise. */
function Sparkline({ valeurs, couleur }: { valeurs: number[]; couleur: string }) {
  if (valeurs.length < 2) return <div className="h-[26px] w-[88px]" aria-hidden />
  const w = 88
  const h = 26
  const min = Math.min(...valeurs)
  const max = Math.max(...valeurs)
  const etendue = max - min || 1
  const points = valeurs.map((v, i) => [(i / (valeurs.length - 1)) * (w - 8) + 4, h - 4 - ((v - min) / etendue) * (h - 8)] as const)
  const [dx, dy] = points[points.length - 1]
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden>
      <polyline points={points.map(([x, y]) => `${x},${y}`).join(' ')} fill="none" stroke={ATTENUE} strokeWidth={1.5} strokeLinejoin="round" strokeLinecap="round" />
      <circle cx={dx} cy={dy} r={3.5} fill={couleur} stroke={BLANC} strokeWidth={2} />
    </svg>
  )
}

const rangLabel = (r: ReseauDevise) =>
  r.rang === null ? 'aucune position' : `${r.rang}${r.rang === 1 ? 'ʳᵉ' : 'ᵉ'} sur ${r.nbDetentrices} agence(s)`

function TuileDevise({ kpi, precedente, reseau }: { kpi: KpiDevise; precedente: string | null; reseau?: ReseauDevise }) {
  const couleur = COULEURS_DEVISES[kpi.devise]
  return (
    <div className="report-card rounded border border-neutral-200 bg-white p-3">
      <div className="flex items-center gap-1.5 text-[10.5px] font-semibold uppercase tracking-wide text-neutral-600">
        <Pastille devise={kpi.devise} />
        {reseau ? 'Solde' : 'Total'} {kpi.devise}
      </div>
      <div className="mt-1 text-[22px] font-semibold leading-tight text-neutral-900">{nombre(kpi.total)}</div>
      <div className="mt-0.5">
        <Delta variation={kpi.variation} pct={kpi.variationPct} contre={precedente} />
      </div>
      <div className="mt-2 flex items-end justify-between gap-2">
        <span className="text-[10px] text-neutral-500">
          {reseau ? (
            rangLabel(reseau)
          ) : (
            <>
              {kpi.nbAgences} agence(s)
              {precedente !== null && kpi.nbAgences !== kpi.nbAgencesPrecedent && (
                <span className="text-neutral-400"> ({kpi.nbAgences - kpi.nbAgencesPrecedent > 0 ? '+' : ''}{kpi.nbAgences - kpi.nbAgencesPrecedent})</span>
              )}
            </>
          )}
        </span>
        <Sparkline valeurs={kpi.serie.slice(-12).map((p) => p.total)} couleur={couleur} />
      </div>
    </div>
  )
}

function TuileSimple({ titre, valeur, detail }: { titre: string; valeur: ReactNode; detail?: ReactNode }) {
  return (
    <div className="report-card rounded border border-neutral-200 bg-neutral-50/60 p-3">
      <div className="text-[10px] font-semibold uppercase tracking-wide text-neutral-500">{titre}</div>
      <div className="mt-1 text-[15px] font-semibold leading-tight text-neutral-900">{valeur}</div>
      {detail && <div className="mt-0.5 text-[10px] text-neutral-500">{detail}</div>}
    </div>
  )
}

// --- graphiques --------------------------------------------------------------

function Vide({ texte }: { texte: string }) {
  return <div className="flex h-[150px] items-center justify-center text-[10.5px] text-neutral-400">{texte}</div>
}

function CourbeDevise({ kpi, interactif }: { kpi: KpiDevise; interactif: boolean }) {
  const couleur = COULEURS_DEVISES[kpi.devise]
  const dernier = kpi.serie[kpi.serie.length - 1]
  const aucune = kpi.serie.every((p) => p.total === 0)
  return (
    <div className="report-card rounded border border-neutral-200 bg-white p-3">
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 text-[10.5px] font-semibold uppercase tracking-wide text-neutral-600">
          <Pastille devise={kpi.devise} />
          {kpi.devise}
        </span>
        <span className="text-[10px] text-neutral-500">{kpi.serie.length} journée(s)</span>
      </div>
      {aucune ? (
        <Vide texte={`Aucun solde en ${kpi.devise} sur la période`} />
      ) : (
        <div className="mt-1 h-[150px]">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={kpi.serie} margin={{ top: 18, right: 22, bottom: 0, left: 0 }}>
              <CartesianGrid stroke={GRILLE} vertical={false} />
              <XAxis dataKey="date" tickFormatter={jourMois} tick={{ fontSize: 9, fill: ENCRE_2 }} axisLine={{ stroke: AXE }} tickLine={false} minTickGap={22} />
              <YAxis width={46} tickFormatter={compact} tick={{ fontSize: 9, fill: ENCRE_2 }} axisLine={false} tickLine={false} domain={[0, 'auto']} />
              {interactif && (
                <Tooltip
                  cursor={{ stroke: AXE }}
                  labelFormatter={(d) => formatDateFr(String(d))}
                  formatter={(v) => [`${nombre(Number(v))} ${kpi.devise}`, 'Total réseau']}
                  contentStyle={{ fontSize: 11, borderRadius: 4, border: '1px solid #e6e6e6' }}
                />
              )}
              <Line type="monotone" dataKey="total" stroke={couleur} strokeWidth={2} dot={false} activeDot={{ r: 4, fill: couleur, stroke: BLANC, strokeWidth: 2 }} isAnimationActive={false} strokeLinecap="round" strokeLinejoin="round" />
              {dernier && (
                <ReferenceDot
                  x={dernier.date}
                  y={dernier.total}
                  r={4.5}
                  fill={couleur}
                  stroke={BLANC}
                  strokeWidth={2}
                  ifOverflow="extendDomain"
                  label={{ value: nombre(dernier.total), position: 'top', fontSize: 9.5, fill: ENCRE, fontWeight: 600 }}
                />
              )}
            </LineChart>
          </ResponsiveContainer>
        </div>
      )}
    </div>
  )
}

function BarresTop({ kpi, interactif, onVoirTout }: { kpi: KpiDevise; interactif: boolean; onVoirTout?: () => void }) {
  const couleur = COULEURS_DEVISES[kpi.devise]
  const donnees = [
    ...kpi.top.map((a) => ({ nom: tronquer(a.agence), complet: a.agence, montant: a.montant, part: a.part, autres: false })),
    ...(kpi.autres > 0 ? [{ nom: 'Autres agences', complet: 'Autres agences', montant: kpi.autres, part: kpi.total > 0 ? kpi.autres / kpi.total : 0, autres: true }] : []),
  ]
  const max = Math.max(0, ...donnees.map((d) => d.montant))
  return (
    <div className="report-card rounded border border-neutral-200 bg-white p-3">
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 text-[10.5px] font-semibold uppercase tracking-wide text-neutral-600">
          <Pastille devise={kpi.devise} />
          {kpi.devise}
        </span>
        {kpi.top.length > 0 && (
          <span className="flex items-center gap-2 text-[10px] text-neutral-500">
            <span>
              {kpi.top.length} premières : <span className="font-semibold text-neutral-800">{pourcent(kpi.partTop, 0)}</span> du total
            </span>
            {onVoirTout && kpi.toutes.length > kpi.top.length && (
              <button
                type="button"
                onClick={onVoirTout}
                className="rounded border border-neutral-300 bg-white px-1.5 py-0.5 text-[10px] font-semibold text-neutral-700 hover:bg-neutral-50"
              >
                Voir les {kpi.toutes.length}
              </button>
            )}
          </span>
        )}
      </div>
      {donnees.length === 0 ? (
        <Vide texte={`Aucune agence ne détient de ${kpi.devise}`} />
      ) : (
        <div style={{ height: 34 + donnees.length * 24 }} className="mt-1">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={donnees} layout="vertical" margin={{ top: 4, right: 64, bottom: 0, left: 0 }} barCategoryGap={6}>
              <XAxis type="number" hide domain={[0, max * 1.05 || 1]} />
              <YAxis type="category" dataKey="nom" width={128} tick={{ fontSize: 9.5, fill: ENCRE_2 }} axisLine={{ stroke: AXE }} tickLine={false} />
              {interactif && (
                <Tooltip
                  cursor={{ fill: '#f4f3ef' }}
                  formatter={(v, _n, item) => [`${nombre(Number(v))} ${kpi.devise} (${pourcent((item.payload as { part: number }).part)})`, (item.payload as { complet: string }).complet]}
                  contentStyle={{ fontSize: 11, borderRadius: 4, border: '1px solid #e6e6e6' }}
                  separator=" : "
                />
              )}
              <Bar dataKey="montant" barSize={14} radius={[0, 4, 4, 0]} isAnimationActive={false}>
                {donnees.map((d) => (
                  <Cell key={d.complet} fill={d.autres ? ATTENUE : couleur} />
                ))}
                <LabelList dataKey="montant" position="right" formatter={(v: unknown) => nombre(Number(v))} style={{ fontSize: 9.5, fill: ENCRE }} />
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}
    </div>
  )
}

const hexVersRgb = (hex: string): [number, number, number] => [
  parseInt(hex.slice(1, 3), 16),
  parseInt(hex.slice(3, 5), 16),
  parseInt(hex.slice(5, 7), 16),
]

/** Encre ou blanc selon la luminance du fond réellement affiché (teinte fondue dans le blanc) : le texte reste lisible à toute intensité. */
function encreSur(hex: string, alpha: number): string {
  const [r, g, b] = hexVersRgb(hex).map((c) => c * alpha + 255 * (1 - alpha)).map((c) => {
    const x = c / 255
    return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b < 0.32 ? '#ffffff' : ENCRE
}

/**
 * Carte de chaleur « qui détient quoi » : une ligne par agence, une colonne par devise ; plus la
 * cellule est foncée, plus le solde pèse dans SA devise (échelle propre à chaque colonne, en
 * racine carrée pour que les petits soldes restent visibles à côté d'un très gros). Chaque cellule
 * porte son montant : la teinte n'est jamais le seul porteur d'information.
 */
function CarteChaleur({ tableau, limite }: { tableau: TableauDevise; limite?: number }) {
  const maxParDevise = new Map(tableau.kpis.map((k) => [k.devise, k.toutes[0]?.montant ?? 0]))
  const intensite = (montant: number, devise: DeviseEtrangere) => {
    const max = maxParDevise.get(devise) ?? 0
    return max > 0 && montant > 0 ? Math.sqrt(Math.min(1, montant / max)) : 0
  }
  const lignes = tableau.agences
    .map((a) => ({ a, force: Math.max(0, ...tableau.devises.map((d) => intensite(a.soldes[d]?.montant ?? 0, d))) }))
    .sort((x, y) => y.force - x.force || x.a.agence.localeCompare(y.a.agence, 'fr'))
  const visibles = limite ? lignes.slice(0, limite) : lignes
  const colonnes = `minmax(140px, 1.7fr) repeat(${tableau.devises.length}, minmax(64px, 1fr))`

  if (lignes.length === 0) return <Vide texte="Aucune agence ne détient de solde en devise à cette date" />

  return (
    <div className="report-card rounded border border-neutral-200 bg-white p-3">
      <div className={limite ? '' : 'max-h-[440px] overflow-auto'}>
        <div className="grid gap-[2px]" style={{ gridTemplateColumns: colonnes }}>
          <div />
          {tableau.kpis.map((k) => (
            <div key={k.devise} className="sticky top-0 z-10 flex flex-col items-center justify-end gap-0.5 bg-white pb-1 text-[10px] font-semibold text-neutral-700">
              <span className="flex items-center gap-1.5"><Pastille devise={k.devise} />{k.devise}</span>
              <span className="text-[9px] font-normal text-neutral-400">{k.nbAgences} agence(s)</span>
            </div>
          ))}
          {visibles.map(({ a }) => (
            <div key={a.code} className="contents">
              <div className="flex items-center truncate pr-2 text-[10px] font-medium text-neutral-800">{tronquer(a.agence, 30)}</div>
              {tableau.devises.map((d) => {
                const s = a.soldes[d]
                const alpha = s && s.montant > 0 ? 0.14 + 0.82 * intensite(s.montant, d) : 0
                return s && s.montant !== 0 ? (
                  <div
                    key={d}
                    title={`${a.agence} — ${nombre(s.montant)} ${d}`}
                    className="flex h-6 items-center justify-center rounded-[3px] text-[9.5px] font-semibold tabular-nums"
                    style={
                      s.montant > 0
                        ? { backgroundColor: `rgba(${hexVersRgb(COULEURS_DEVISES[d]).join(',')},${alpha})`, color: encreSur(COULEURS_DEVISES[d], alpha) }
                        : { backgroundColor: '#fbe9e9', color: '#a62626' }
                    }
                  >
                    {compact(s.montant)}
                  </div>
                ) : (
                  <div key={d} className="flex h-6 items-center justify-center rounded-[3px] bg-neutral-50 text-[9.5px] text-neutral-300">—</div>
                )
              })}
            </div>
          ))}
        </div>
      </div>
      <p className="mt-2 text-[9.5px] text-neutral-500">
        Plus la case est foncée, plus le solde pèse dans sa devise (échelle propre à chaque colonne, en racine carrée).
        {limite && lignes.length > limite ? ` ${limite} agences sur ${lignes.length} — toutes figurent dans « Positions par agence ».` : ''}
        {' '}Une case rosée est un solde négatif.
      </p>
    </div>
  )
}

/** Toutes les agences détentrices d'une devise, dans une fenêtre : le graphique de concentration en entier, pas seulement les cinq premières. */
function ModalToutesAgences({ kpi, onClose }: { kpi: KpiDevise | null; onClose: () => void }) {
  if (!kpi) return null
  const couleur = COULEURS_DEVISES[kpi.devise]
  const max = kpi.toutes[0]?.montant ?? 0
  return (
    <Modal open onClose={onClose} title={`Répartition ${kpi.devise} — toutes les agences`} widthClassName="w-[640px]">
      <p className="mb-3 text-[11px] text-neutral-600">
        <span className="font-semibold text-neutral-900">{nombre(kpi.total)} {kpi.devise}</span> répartis sur {kpi.toutes.length} agence(s) ·
        les 5 premières pèsent {pourcent(kpi.partTop, 0)} du total.
      </p>
      <ol>
        {kpi.toutes.map((a, i) => (
          <li key={a.code} className="grid grid-cols-[26px_minmax(0,1fr)_92px_50px] items-center gap-2 border-b border-neutral-100 py-1.5 text-[11px]">
            <span className="text-right text-[10px] text-neutral-400">{i + 1}</span>
            <div className="min-w-0">
              <div className="truncate font-medium text-neutral-800">{a.agence}</div>
              <div className="mt-1 h-2 rounded-full bg-neutral-100">
                <div className="h-2 rounded-full" style={{ width: `${max > 0 ? (a.montant / max) * 100 : 0}%`, backgroundColor: couleur }} />
              </div>
            </div>
            <span className="text-right font-semibold tabular-nums text-neutral-900">{nombre(a.montant)}</span>
            <span className="text-right tabular-nums text-neutral-500">{pourcent(a.part)}</span>
          </li>
        ))}
      </ol>
    </Modal>
  )
}

/** Classement des rotations : à quel point le solde d'une devise bouge dans une agence. */
function TableauRotations({ tableau }: { tableau: TableauDevise }) {
  const { rotations, fenetre, nbJourneesHistorique } = tableau
  if (rotations.length === 0) {
    // Trois causes différentes, trois messages : l'utilisateur ne doit pas croire qu'un réglage manque quand ce sont les données.
    return (
      <p className="text-[10.5px] text-neutral-500">
        {nbJourneesHistorique < 2
          ? `Pas encore assez d'historique : ${nbJourneesHistorique} journée avec des soldes en devise a été importée. La rotation apparaîtra dès la 2ᵉ journée, sur tout l'historique par défaut.`
          : fenetre < 2
            ? `La période choisie ne couvre qu'une journée alors que ${nbJourneesHistorique} sont disponibles : élargissez-la avec le filtre « Période ».`
            : 'Aucune agence ne détient une même devise sur au moins deux journées de la période.'}
      </p>
    )
  }
  const meilleure = rotations[0].rotation
  return (
    <table className="w-full text-left text-[10.5px]">
      <thead className="bg-neutral-50 text-[9.5px] uppercase tracking-wide text-neutral-500">
        <tr>
          <th className={`${TH} w-8 text-right`}>#</th>
          <th className={TH}>Agence</th>
          <th className={TH}>Devise</th>
          <th className={`${TH} text-right`}>Solde moyen</th>
          <th className={`${TH} text-right`}>Mouvements cumulés</th>
          <th className={`${TH} text-right`}>Journées</th>
          <th className={TH}>Rotation</th>
        </tr>
      </thead>
      <tbody className="divide-y divide-neutral-100">
        {rotations.slice(0, 10).map((r, i) => (
          <tr key={`${r.code}-${r.devise}`} className="report-row">
            <td className={`${TD} text-right text-neutral-400`}>{i + 1}</td>
            <td className={`${TD} font-medium text-neutral-800`}>{r.agence}</td>
            <td className={TD}><span className="inline-flex items-center gap-1.5"><Pastille devise={r.devise} />{r.devise}</span></td>
            <td className={`${TD} text-right tabular-nums`}>{nombre(r.soldeMoyen)}</td>
            <td className={`${TD} text-right tabular-nums`}>{nombre(r.mouvement)}</td>
            <td className={`${TD} text-right tabular-nums text-neutral-500`}>{r.journeesDetenues}/{fenetre}</td>
            <td className={TD}>
              <div className="flex items-center gap-2">
                <div className="h-2 w-16 rounded-full" style={{ backgroundColor: `${COULEURS_DEVISES[r.devise]}26` }} aria-hidden>
                  <div className="h-2 rounded-full" style={{ width: `${(r.rotation / meilleure) * 100}%`, backgroundColor: COULEURS_DEVISES[r.devise] }} />
                </div>
                <span className="font-semibold tabular-nums">{formatRotation(r)}</span>
              </div>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

/** Place d'une agence dans le réseau pour une devise : sa part du total, son rang, et une jauge. */
function CartePart({ devise, reseau }: { devise: DeviseEtrangere; reseau: ReseauDevise }) {
  const couleur = COULEURS_DEVISES[devise]
  const largeur = reseau.part === null ? 0 : Math.max(0, Math.min(1, reseau.part)) * 100
  return (
    <div className="report-card rounded border border-neutral-200 bg-white p-3">
      <div className="flex items-center gap-1.5 text-[10.5px] font-semibold uppercase tracking-wide text-neutral-600">
        <Pastille devise={devise} />
        {devise}
      </div>
      <div className="mt-1 text-[22px] font-semibold leading-tight text-neutral-900">
        {reseau.part === null ? '—' : pourcent(reseau.part)}
      </div>
      <div className="text-[10px] text-neutral-500">du total réseau ({nombre(reseau.totalReseau)} {devise})</div>
      <div className="mt-2 h-2 w-full overflow-hidden rounded-full" style={{ backgroundColor: `${couleur}26` }} aria-hidden>
        <div className="h-full rounded-full" style={{ width: `${largeur}%`, backgroundColor: couleur }} />
      </div>
      <div className="mt-1.5 text-[10px] text-neutral-500">
        {reseau.rang === null ? `Aucune position en ${devise} pour cette agence` : `${rangLabel(reseau)} détentrice(s)`}
      </div>
    </div>
  )
}

// --- tableaux ----------------------------------------------------------------

const TH = 'whitespace-nowrap px-2 py-1.5 font-semibold'
const TD = 'px-2 py-1'

function Montant({ n, devise }: { n: number; devise?: string }) {
  return (
    <span className={`tabular-nums ${n < 0 ? 'text-red-700' : ''}`}>
      {nombre(n)}
      {devise && <span className="text-neutral-400"> {devise}</span>}
    </span>
  )
}

function TableauPositions({ lignes, vide }: { lignes: PositionDevise[]; vide: string }) {
  if (lignes.length === 0) return <p className="text-[10.5px] text-neutral-400">{vide}</p>
  return (
    <table className="w-full text-left text-[10.5px]">
      <thead className="bg-neutral-50 text-[9.5px] uppercase tracking-wide text-neutral-500">
        <tr>
          <th className={TH}>Agence</th>
          <th className={TH}>Devise</th>
          <th className={`${TH} text-right`}>Veille</th>
          <th className={`${TH} text-right`}>Jour</th>
          <th className={`${TH} text-right`}>Variation</th>
          <th className={`${TH} text-right`}>%</th>
        </tr>
      </thead>
      <tbody className="divide-y divide-neutral-100">
        {lignes.map((p) => (
          <tr key={`${p.code}-${p.devise}`} className="report-row">
            <td className={`${TD} font-medium text-neutral-800`}>{p.agence}</td>
            <td className={TD}>
              <span className="inline-flex items-center gap-1.5"><Pastille devise={p.devise} />{p.devise}</span>
            </td>
            <td className={`${TD} text-right text-neutral-500`}><Montant n={p.precedent} /></td>
            <td className={`${TD} text-right font-semibold`}><Montant n={p.montant} /></td>
            <td className={`${TD} text-right tabular-nums`}>{signe(p.variation)}</td>
            <td className={`${TD} text-right tabular-nums text-neutral-500`}>
              {p.variationPct === null ? 'nouveau' : `${p.variationPct > 0 ? '+' : ''}${pourcent(p.variationPct)}`}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

function ListeCourte({ titre, lignes, vide }: { titre: string; lignes: PositionDevise[]; vide: string }) {
  return (
    <div className="report-card rounded border border-neutral-200 bg-white p-3">
      <h3 className="text-[10.5px] font-semibold uppercase tracking-wide text-neutral-600">
        {titre} <span className="font-normal text-neutral-400">({lignes.length})</span>
      </h3>
      {lignes.length === 0 ? (
        <p className="mt-1 text-[10.5px] text-neutral-400">{vide}</p>
      ) : (
        <ul className="mt-1 space-y-0.5 text-[10.5px]">
          {lignes.slice(0, 8).map((p) => (
            <li key={`${p.code}-${p.devise}`} className="flex items-center justify-between gap-2">
              <span className="flex min-w-0 items-center gap-1.5 truncate text-neutral-800">
                <Pastille devise={p.devise} />
                <span className="truncate">{p.agence}</span>
              </span>
              <span className="shrink-0"><Montant n={p.montant !== 0 ? p.montant : p.precedent} devise={p.devise} /></span>
            </li>
          ))}
          {lignes.length > 8 && <li className="text-[10px] text-neutral-400">… et {lignes.length - 8} autre(s)</li>}
        </ul>
      )}
    </div>
  )
}

function TableauAgences({ tableau, pagine }: { tableau: TableauDevise; pagine: boolean }) {
  // Le PDF montre toutes les agences ; seul l'écran découpe en pages (et mémorise la taille choisie).
  const pagination = usePagination(tableau.agences, 25, 'devise-positions')
  const lignes = pagine ? pagination.pageItems : tableau.agences
  return (
    <>
    <table className="w-full text-left text-[10.5px]">
      <thead className="bg-neutral-50 text-[9.5px] uppercase tracking-wide text-neutral-500">
        <tr>
          <th className={TH} rowSpan={2}>Agence</th>
          {tableau.devises.map((d) => (
            <th key={d} colSpan={2} className={`${TH} border-l border-neutral-200 text-center`}>
              <span className="inline-flex items-center gap-1.5"><Pastille devise={d} />{d}</span>
            </th>
          ))}
        </tr>
        <tr>
          {tableau.devises.flatMap((d) => [
            <th key={`${d}-s`} className={`${TH} border-l border-neutral-200 text-right font-medium normal-case`}>Solde</th>,
            <th key={`${d}-v`} className={`${TH} text-right font-medium normal-case`}>Var.</th>,
          ])}
        </tr>
      </thead>
      <tbody className="divide-y divide-neutral-100">
        {tableau.agences.length === 0 ? (
          <tr>
            <td colSpan={1 + tableau.devises.length * 2} className="px-2 py-3 text-neutral-400">Aucune agence ne détient de solde en devise à cette date.</td>
          </tr>
        ) : (
          lignes.map((a) => (
            <tr key={a.code} className="report-row">
              <td className={`${TD} font-medium text-neutral-800`}>{a.agence}</td>
              {tableau.devises.flatMap((d) => {
                const s = a.soldes[d]
                return [
                  <td key={`${d}-s`} className={`${TD} border-l border-neutral-100 text-right font-semibold`}>{s ? <Montant n={s.montant} /> : <span className="text-neutral-300">—</span>}</td>,
                  <td key={`${d}-v`} className={`${TD} text-right tabular-nums text-neutral-500`}>{s && tableau.precedente ? signe(s.variation) : ''}</td>,
                ]
              })}
            </tr>
          ))
        )}
      </tbody>
      <tfoot className="bg-neutral-100 text-[10.5px] font-bold">
        <tr className="report-row">
          <td className={TD}>TOTAL RÉSEAU</td>
          {tableau.kpis.flatMap((k) => [
            <td key={`${k.devise}-s`} className={`${TD} border-l border-neutral-200 text-right tabular-nums`}>{nombre(k.total)}</td>,
            <td key={`${k.devise}-v`} className={`${TD} text-right tabular-nums text-neutral-500`}>{tableau.precedente ? signe(k.variation) : ''}</td>,
          ])}
        </tr>
      </tfoot>
    </table>
    {pagine && (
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
    )}
    </>
  )
}

/** Équivalent tableau des courbes (écran seulement) : chaque valeur tracée reste lisible sans le graphique. */
function TableauSeries({ tableau }: { tableau: TableauDevise }) {
  const dates = tableau.kpis[0]?.serie.map((p) => p.date) ?? []
  return (
    <details className="mt-2 rounded border border-neutral-200 bg-white">
      <summary className="cursor-pointer px-3 py-1.5 text-[10.5px] font-medium text-neutral-600">Afficher les valeurs des courbes</summary>
      <div className="max-h-[240px] overflow-auto">
        <table className="w-full text-left text-[10.5px]">
          <thead className="sticky top-0 bg-neutral-50 text-[9.5px] uppercase tracking-wide text-neutral-500">
            <tr>
              <th className={TH}>Journée</th>
              {tableau.devises.map((d) => (
                <th key={d} className={`${TH} text-right`}>{d}</th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-neutral-100">
            {[...dates].reverse().map((date, i) => (
              <tr key={date}>
                <td className={TD}>{formatDateFr(date)}</td>
                {tableau.kpis.map((k) => (
                  <td key={k.devise} className={`${TD} text-right`}><Montant n={[...k.serie].reverse()[i].total} /></td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  )
}

// --- composant ---------------------------------------------------------------

export function DeviseDashboard({ tableau, variante, generePar, filtreLabel }: DeviseDashboardProps) {
  const pdf = variante === 'pdf'
  const [devisePlein, setDevisePlein] = useState<DeviseEtrangere | null>(null)
  const { kpis, precedente, agence, reseau, meilleureRotation, fenetre, periodeDebut, nbJourneesHistorique } = tableau
  const periodeLabel = !periodeDebut
    ? ''
    : periodeDebut === tableau.date
      ? `le ${formatDateFr(periodeDebut)}`
      : `du ${formatDateFr(periodeDebut)} au ${formatDateFr(tableau.date)}`
  const dateLabel = formatDateFr(tableau.date)
  const grille4 = pdf ? 'grid-cols-4' : 'grid-cols-2 xl:grid-cols-4'
  const grille5 = pdf ? 'grid-cols-5' : 'grid-cols-2 xl:grid-cols-5'
  const grille2 = pdf ? 'grid-cols-2' : 'grid-cols-1 lg:grid-cols-2'

  return (
    <div className={`rapport-general-document bg-white text-neutral-900 ${pdf ? 'p-6' : ''}`}>
      {pdf && (
        <header className="flex items-center justify-between border-b-2 border-brand-black pb-3">
          <div className="flex items-center gap-3">
            <img src={logo} alt="Demo Bank" className="h-9 w-auto object-contain" />
            <div>
              <h1 className="text-[16px] font-bold uppercase tracking-wide text-neutral-900">Devise — tableau de bord</h1>
              <p className="text-[10px] text-neutral-500">
                Journée du {dateLabel}
                {precedente ? ` · comparée au ${formatDateFr(precedente)}` : ' · première journée, sans comparaison'}
              </p>
              {filtreLabel && <p className="text-[10px] font-semibold text-neutral-700">{filtreLabel}</p>}
            </div>
          </div>
          <div className="text-right text-[9.5px] text-neutral-500">
            {generePar && <p>Généré par {generePar}</p>}
            <p>Le {new Date().toLocaleDateString('fr-FR')}</p>
          </div>
        </header>
      )}

      <p className={`${pdf ? 'mt-3' : ''} text-[10px] text-neutral-500`}>
        Chaque devise est exprimée dans son unité d'origine : aucun cours de change n'est appliqué, aucune somme n'est faite entre devises.
        {precedente
          ? ` Les variations comparent le ${dateLabel} au ${formatDateFr(precedente)}, journée précédente portant des soldes en devise.`
          : ''}
      </p>

      <Section titre={agence ? `Indicateurs clés — ${agence.agence}` : 'Indicateurs clés'} note={`Journée du ${dateLabel}${agence ? ` · agence ${agence.code}` : ''}`}>
        <div className={`grid gap-3 ${grille4}`}>
          {kpis.map((k) => (
            <TuileDevise key={k.devise} kpi={k} precedente={precedente} reseau={reseau?.[k.devise]} />
          ))}
        </div>
        {!agence && (
        <div className={`mt-3 grid gap-3 ${grille5}`}>
          <TuileSimple
            titre="Agences avec un solde en devise"
            valeur={tableau.agencesAvecSolde}
            detail={tableau.agencesXaf !== null ? `sur ${tableau.agencesXaf} agences de l'import XAF (${pourcent(tableau.agencesAvecSolde / tableau.agencesXaf, 0)})` : 'pas d\'import XAF à cette date'}
          />
          <TuileSimple
            titre="Plus forte position"
            valeur={tableau.plusForte ? <Montant n={tableau.plusForte.montant} devise={tableau.plusForte.devise} /> : '—'}
            detail={tableau.plusForte?.agence}
          />
          <TuileSimple
            titre="Plus forte variation"
            valeur={tableau.plusGrosseVariation ? <span className="tabular-nums">{signe(tableau.plusGrosseVariation.variation)}<span className="text-neutral-400"> {tableau.plusGrosseVariation.devise}</span></span> : '—'}
            detail={tableau.plusGrosseVariation ? tableau.plusGrosseVariation.agence : precedente ? 'aucune variation' : 'pas de comparaison'}
          />
          <TuileSimple
            titre="Meilleure rotation"
            valeur={meilleureRotation ? <span className="tabular-nums">{formatRotation(meilleureRotation)}<span className="text-neutral-400"> {meilleureRotation.devise}</span></span> : '—'}
            detail={
              meilleureRotation
                ? `${meilleureRotation.agence} · ${periodeLabel}`
                : nbJourneesHistorique < 2
                  ? "pas encore assez d'historique (1 journée)"
                  : 'période trop étroite : élargissez-la'
            }
          />
          <TuileSimple
            titre="Soldes négatifs"
            valeur={<span className={tableau.negatifs.length > 0 ? 'text-red-700' : ''}>{tableau.negatifs.length}</span>}
            detail={tableau.negatifs.length > 0 ? 'à vérifier — voir la liste ci-dessous' : 'aucun'}
          />
        </div>
        )}
      </Section>

      <Section titre={agence ? "Évolution du solde de l'agence" : 'Évolution du total réseau'} note={`Une courbe par devise, échelle propre à chacune — ${kpis[0]?.serie.length ?? 0} journée(s)`}>
        <div className={`grid gap-3 ${grille2}`}>
          {kpis.map((k) => (
            <CourbeDevise key={k.devise} kpi={k} interactif={!pdf} />
          ))}
        </div>
        {!pdf && <TableauSeries tableau={tableau} />}
      </Section>

      {!agence && (
        <Section titre="Qui détient quoi" note={`Carte de chaleur des soldes du ${dateLabel}, une colonne par devise`}>
          <CarteChaleur tableau={tableau} limite={pdf ? 15 : undefined} />
        </Section>
      )}

      <Section
        titre={agence ? "Rotation des devises de l'agence" : 'Rotation des devises'}
        note={`${periodeLabel} · ${fenetre} journée(s) · modifiable avec le filtre Période`}
      >
        <div className="report-card rounded border border-neutral-200 bg-white p-3">
          <TableauRotations tableau={tableau} />
          {(() => {
            const explication =
              "Rotation = somme des écarts d'une journée à l'autre du solde ÷ solde moyen de la période : un ratio sans unité, comparable d'une agence et d'une devise à l'autre. Elle se calcule sur les soldes de fin de journée : des mouvements qui s'annulent dans la même journée ne se voient pas, la rotation réelle est donc au moins celle-ci. Une devise détenue une seule journée n'est pas classée."
            return pdf ? (
              <p className="mt-2 text-[9.5px] text-neutral-500">{explication}</p>
            ) : (
              <details className="mt-2">
                <summary className="cursor-pointer text-[10px] font-medium text-neutral-500">Comment la rotation est-elle calculée ?</summary>
                <p className="mt-1 text-[9.5px] text-neutral-500">{explication}</p>
              </details>
            )
          })()}
        </div>
      </Section>

      {agence && reseau ? (
        <Section titre="Place de l'agence dans le réseau" note={`Part du total réseau de chaque devise, journée du ${dateLabel}`}>
          <div className={`grid gap-3 ${grille2}`}>
            {kpis.map((k) => (
              <CartePart key={k.devise} devise={k.devise} reseau={reseau[k.devise]} />
            ))}
          </div>
        </Section>
      ) : (
        <Section titre="Concentration par agence" note="Les 5 premières agences de chaque devise et leur part du total réseau">
          <div className={`grid gap-3 ${grille2}`}>
            {kpis.map((k) => (
              <BarresTop key={k.devise} kpi={k} interactif={!pdf} onVoirTout={pdf ? undefined : () => setDevisePlein(k.devise)} />
            ))}
          </div>
        </Section>
      )}

      <Section titre="Mouvements et points d'attention" note={precedente ? `Par rapport au ${formatDateFr(precedente)}` : 'Aucune journée antérieure : comparaison impossible'}>
        <div className="report-card rounded border border-neutral-200 bg-white p-3">
          <h3 className="mb-2 text-[10.5px] font-semibold uppercase tracking-wide text-neutral-600">Plus fortes variations</h3>
          <TableauPositions lignes={tableau.mouvements} vide={precedente ? 'Aucune variation depuis la journée précédente.' : 'Première journée : pas de variation à calculer.'} />
        </div>
        <div className={`mt-3 grid gap-3 ${pdf ? 'grid-cols-3' : 'grid-cols-1 lg:grid-cols-3'}`}>
          <ListeCourte titre="Nouvelles positions" lignes={tableau.nouvelles} vide="Aucune nouvelle position." />
          <ListeCourte titre="Positions soldées" lignes={tableau.soldees} vide="Aucune position soldée." />
          <ListeCourte titre="Soldes négatifs" lignes={tableau.negatifs} vide="Aucun solde négatif." />
        </div>
      </Section>

      <Section titre="Positions par agence" note={`${tableau.agences.length} agence(s) · soldes du ${dateLabel}, variation vs la journée précédente`}>
        <TableauAgences tableau={tableau} pagine={!pdf} />
      </Section>

      {!pdf && <ModalToutesAgences kpi={kpis.find((k) => k.devise === devisePlein) ?? null} onClose={() => setDevisePlein(null)} />}

      {pdf && (
        <p className="mt-6 border-t border-neutral-200 pt-2 text-[8px] text-neutral-400">
          Document interne de la Direction de la trésorerie — Demo Bank. Les données présentées relèvent du
          secret professionnel et ne peuvent être diffusées hors de la banque.
        </p>
      )}
    </div>
  )
}
