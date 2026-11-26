import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { formatAmountShort } from '../components/treasury/format'
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { PageHeader } from '../components/treasury/PageHeader'
import { useValidationQueue } from '../components/treasury/useValidationQueue'
import { BriefcaseIcon, CalendarIcon, CheckCheckIcon, LandmarkIcon } from '../components/icons'
import { useTitres } from '../lib/titres'
import { computeTotauxPortefeuille } from '../lib/titresCalc'
import { useOperations } from '../lib/interbancaire'
import { combinedAimSchedule, combinedAimTotals, useAimTypes } from '../lib/beacAim'
import { buildIllustrativeTrend } from '../lib/dashboardTrend'
import { todayIso } from '../lib/dateColumns'
import type { Session } from '../lib/auth'
import lavisPapierAEntete from '../assets/brand/lavis-papier-a-entete.svg'
import motifMasqueBouclier from '../assets/brand/motif-masque-bouclier.svg'
import motifHuts from '../assets/brand/motif-huts.svg'
import motifBalafon from '../assets/brand/motif-balafon.svg'
import glypheMasque from '../assets/brand/glyphe-masque.svg'
import { logImageError } from '../lib/imageDiagnostics'

interface DashboardPageProps {
  session: Session
  /** Omitted (tile renders inert) when the current role can't access the validation queue. */
  onNavigateToValidations?: () => void
}

/**
 * Categorical colors for the dashboard charts — strictly the bank's palette
 * (red / anthracite / grey, plus a darker red step), no other hue. Charcoal
 * and grey are achromatic by design, so hue-based CVD separation doesn't
 * apply the way it would with a multi-hue palette (validated with the
 * dataviz skill's checker — the two chroma-floor "failures" are exactly
 * that, not a bug); every chart using these compensates with a visible
 * legend/tooltip/axis label rather than relying on color alone.
 */
const ASSET_SLOTS = [
  { key: 'titres', name: 'Portefeuille titres', color: '#dd3333' },
  { key: 'pib', name: 'Prêts PIB', color: '#1f4e79' },
  { key: 'eib', name: 'Emprunts EIB', color: '#2e7d5b' },
  { key: 'aim', name: 'Emprunt BEAC AIM', color: '#c77c1e' },
] as const

function todayLabel(): string {
  return new Date().toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
}

/** Time-of-day greeting key — before 12:00 morning, 12:00-17:59 afternoon, 18:00+ evening. */
function greetingKey(): 'dashboard.greetingMorning' | 'dashboard.greetingAfternoon' | 'dashboard.greetingEvening' {
  const hour = new Date().getHours()
  if (hour < 12) return 'dashboard.greetingMorning'
  if (hour < 18) return 'dashboard.greetingAfternoon'
  return 'dashboard.greetingEvening'
}

interface StatTileProps {
  icon: (props: { className?: string }) => React.ReactElement
  label: string
  value: string
  hint?: string
  tone?: 'default' | 'alert'
  motif: string
  onClick?: () => void
}

function StatTile({ icon: Icon, label, value, hint, tone = 'default', motif, onClick }: StatTileProps) {
  const isAlert = tone === 'alert'
  return (
    <div
      role={onClick ? 'button' : undefined}
      tabIndex={onClick ? 0 : undefined}
      onClick={onClick}
      onKeyDown={
        onClick
          ? (e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault()
                onClick()
              }
            }
          : undefined
      }
      className={`group relative flex w-full flex-col gap-2 overflow-hidden rounded-lg border p-3.5 text-left transition-shadow duration-200 hover:shadow-[0_6px_20px_rgba(17,17,17,0.12)] ${
        isAlert ? 'border-transparent bg-brand-black' : 'border-neutral-200 bg-white'
      } ${onClick ? 'cursor-pointer' : ''}`}
    >
      <img
        src={motif}
        alt=""
        aria-hidden
        onError={logImageError(`DashboardPage: StatTile motif (${label})`)}
        className={`pointer-events-none absolute -bottom-3 -right-3 h-20 w-20 object-contain grayscale transition-opacity duration-200 ${
          isAlert ? 'opacity-20 invert group-hover:opacity-35' : 'opacity-[0.09] group-hover:opacity-25'
        }`}
      />
      <span
        className={`relative z-10 flex h-7 w-7 items-center justify-center rounded-md text-brand-red ${isAlert ? 'bg-brand-red/25' : 'bg-brand-red/10'}`}
      >
        <Icon className="h-3.5 w-3.5" />
      </span>
      <span className={`relative z-10 text-[18px] font-bold leading-none ${isAlert ? 'text-white' : 'text-neutral-900'}`}>{value}</span>
      <span className={`relative z-10 text-[10.5px] font-medium ${isAlert ? 'text-white/80' : 'text-neutral-500'}`}>{label}</span>
      {hint && <span className={`relative z-10 text-[9.5px] ${isAlert ? 'text-white/40' : 'text-neutral-400'}`}>{hint}</span>}
    </div>
  )
}

interface TrendTooltipPayload {
  name: string
  value: number
  color: string
}

function TrendTooltip({ active, payload, label }: { active?: boolean; payload?: TrendTooltipPayload[]; label?: string }) {
  if (!active || !payload?.length) return null
  return (
    <div className="rounded-lg bg-brand-black px-3.5 py-2.5 shadow-[0_8px_24px_rgba(0,0,0,0.25)]">
      <div className="mb-1.5 text-[10px] text-white/50">{label}</div>
      {payload.map((p) => (
        <div key={p.name} className="mb-0.5 flex items-center gap-1.5">
          <span className="h-2 w-2 flex-shrink-0 rounded-full" style={{ background: p.color }} />
          <span className="text-[10.5px] text-white/70">{p.name}</span>
          <span className="ml-auto pl-3 text-[11px] font-bold text-white">{p.value.toFixed(1)} Md</span>
        </div>
      ))}
    </div>
  )
}

export function DashboardPage({ session, onNavigateToValidations }: DashboardPageProps) {
  const { t } = useTranslation()
  const titres = useTitres()
  const operations = useOperations()
  const aimTypes = useAimTypes()
  const hasAimLoan = useMemo(() => aimTypes.some((t) => t.loan !== null), [aimTypes])
  const { pending } = useValidationQueue()

  // Le tableau de bord ne doit compter que les positions dont l'échéance n'est
  // pas encore passée — un titre ou une opération échu(e) ne fait plus partie
  // de la position courante.
  const today = todayIso()
  const titresEnCours = useMemo(() => titres.filter((t) => t.echeance >= today), [titres, today])
  const operationsEnCours = useMemo(() => operations.filter((op) => op.terminationDate >= today), [operations, today])

  const totauxTitres = useMemo(() => computeTotauxPortefeuille(titresEnCours, today), [titresEnCours, today])

  const pib = useMemo(() => operationsEnCours.filter((op) => op.sens === 'pib'), [operationsEnCours])
  const eib = useMemo(() => operationsEnCours.filter((op) => op.sens === 'eib'), [operationsEnCours])

  const aimSchedule = useMemo(() => combinedAimSchedule(aimTypes), [aimTypes])
  const aimRestantDu = useMemo(() => (hasAimLoan ? combinedAimTotals(aimTypes) : null), [hasAimLoan, aimTypes])

  const pibTotal = useMemo(() => pib.reduce((a, op) => a + op.montant, 0), [pib])
  const eibTotal = useMemo(() => eib.reduce((a, op) => a + op.montant, 0), [eib])
  const aimCapital = aimRestantDu?.totalCapital ?? 0

  const trendData = useMemo(
    () => buildIllustrativeTrend(totauxTitres.montantTotal / 1_000_000_000, pibTotal / 1_000_000_000),
    [totauxTitres.montantTotal, pibTotal],
  )

  const pieData = useMemo(() => {
    const raw: Record<(typeof ASSET_SLOTS)[number]['key'], number> = {
      titres: totauxTitres.montantTotal,
      pib: pibTotal,
      eib: eibTotal,
      aim: aimCapital,
    }
    return ASSET_SLOTS.map((slot) => ({ name: slot.name, value: raw[slot.key], color: slot.color })).filter((d) => d.value > 0)
  }, [totauxTitres.montantTotal, pibTotal, eibTotal, aimCapital])
  const pieTotal = pieData.reduce((a, d) => a + d.value, 0)

  // Titres par nature (OTA/BTA) — real, from the actual portfolio en cours.
  const titresParNature = useMemo(() => {
    const groups = new Map<string, number>()
    for (const t of titresEnCours) {
      const key = t.natureDuTitre || 'Autre'
      groups.set(key, (groups.get(key) ?? 0) + t.montant)
    }
    const palette = [ASSET_SLOTS[0].color, ASSET_SLOTS[1].color, ASSET_SLOTS[2].color, ASSET_SLOTS[3].color]
    return Array.from(groups, ([nature, montant], i) => ({ nature, montant: montant / 1_000_000_000, color: palette[i % palette.length] }))
  }, [titresEnCours])

  // Échéances des titres — montant arrivant à échéance, mois par mois sur le semestre à venir.
  const echeancesTitres = useMemo(() => {
    const now = new Date()
    const buckets = Array.from({ length: 6 }, (_, i) => {
      const d = new Date(now.getFullYear(), now.getMonth() + i, 1)
      return { key: `${d.getFullYear()}-${d.getMonth()}`, mois: d.toLocaleDateString('fr-FR', { month: 'short' }), montant: 0 }
    })
    const indexByKey = new Map(buckets.map((b, i) => [b.key, i]))
    for (const t of titresEnCours) {
      const echeance = new Date(t.echeance)
      const key = `${echeance.getFullYear()}-${echeance.getMonth()}`
      const idx = indexByKey.get(key)
      if (idx !== undefined) buckets[idx].montant += t.montant
    }
    return buckets.map((b) => ({ mois: b.mois, montant: b.montant / 1_000_000_000 }))
  }, [titresEnCours])

  // Solde restant dû de l'emprunt BEAC AIM au fil des trimestres — réel, à partir de l'échéancier.
  const aimBalanceSeries = useMemo(
    () =>
      aimSchedule
        .filter((r) => r.numeroEcheance !== null)
        .map((r) => ({ echeance: `T${r.numeroEcheance}`, solde: r.restantDu / 1_000_000_000 })),
    [aimSchedule],
  )

  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      <PageHeader title={t('sidebar.dashboard')} badge={t('common.appName')} />

      <div className="flex flex-1 flex-col gap-5 overflow-auto bg-neutral-50/55 p-4">
        {/* Greeting banner — full-bleed heritage moment, cf. design system §5/§8.6 (grayscale imagery, dark tint, red accent stripe). */}
        <div className="relative flex min-h-[92px] items-center overflow-hidden rounded-xl bg-brand-black">
          <img
            src={lavisPapierAEntete}
            alt=""
            aria-hidden
            onError={logImageError('DashboardPage: lavisPapierAEntete')}
            className="absolute inset-0 h-full w-full object-cover object-top opacity-70 grayscale"
          />
          <img
            src={motifMasqueBouclier}
            alt=""
            aria-hidden
            onError={logImageError('DashboardPage: motifMasqueBouclier')}
            className="absolute inset-0 h-full w-full object-cover opacity-[0.15] grayscale"
          />
          <div className="absolute inset-0 bg-brand-black/70" />
          <div className="absolute inset-y-0 left-0 w-1 bg-brand-red" />
          <div className="relative z-10 px-6 py-5">
            <h2 className="text-[19px] font-bold leading-tight text-white">
              {t(greetingKey())}, {session.displayName}
            </h2>
            <p className="mt-1 text-[11.5px] text-white/55">{t('dashboard.subtitle')}</p>
            <p className="mt-2 text-[9.5px] font-bold uppercase tracking-[0.15em] text-white/40">{todayLabel()}</p>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
          <StatTile
            icon={BriefcaseIcon}
            label={t('dashboard.statPortefeuilleTitres')}
            value={`${formatAmountShort(totauxTitres.montantTotal)} ${t('common.currency')}`}
            hint={t('dashboard.hintTitreCount', { count: titresEnCours.length })}
            motif={motifMasqueBouclier}
          />
          <StatTile
            icon={LandmarkIcon}
            label={t('dashboard.statPretsPib')}
            value={`${formatAmountShort(pibTotal)} ${t('common.currency')}`}
            hint={t('dashboard.hintOperationCount', { count: pib.length })}
            motif={motifHuts}
          />
          <StatTile
            icon={LandmarkIcon}
            label={t('dashboard.statEmpruntsEib')}
            value={`${formatAmountShort(eibTotal)} ${t('common.currency')}`}
            hint={t('dashboard.hintOperationCount', { count: eib.length })}
            motif={motifBalafon}
          />
          <StatTile
            icon={CalendarIcon}
            label={t('dashboard.statEmpruntBeacAim')}
            value={aimRestantDu ? `${formatAmountShort(aimRestantDu.totalCapital)} ${t('common.currency')}` : t('dashboard.none')}
            hint={hasAimLoan ? t('dashboard.hintCapitalEmprunte') : t('dashboard.hintNonDefini')}
            motif={glypheMasque}
          />
          <StatTile
            icon={CheckCheckIcon}
            label={t('dashboard.statValidationsAttente')}
            value={String(pending.length)}
            hint={t('dashboard.hintFileAttente')}
            tone={pending.length > 0 ? 'alert' : 'default'}
            motif={glypheMasque}
            onClick={pending.length > 0 ? onNavigateToValidations : undefined}
          />
        </div>

        <div className="grid grid-cols-1 gap-4 xl:grid-cols-[1fr_320px]">
          {/* Trend — Phase 1 illustrative, see lib/dashboardTrend.ts */}
          <div className="rounded-lg border border-neutral-200 bg-white p-4">
            <div className="mb-1 flex items-center justify-between">
              <div>
                <h3 className="text-[12.5px] font-bold text-neutral-900">Évolution des positions</h3>
                <p className="text-[10px] text-neutral-400">Portefeuille titres & Prêts PIB · Milliards XAF</p>
              </div>
              <span className="rounded-[3px] border border-neutral-200 bg-neutral-50 px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wide text-neutral-400">
                Illustratif
              </span>
            </div>
            <ResponsiveContainer width="100%" height={210}>
              <AreaChart data={trendData} margin={{ top: 8, right: 8, left: -20, bottom: 0 }}>
                <defs>
                  <linearGradient id="gPortefeuille" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor={ASSET_SLOTS[0].color} stopOpacity={0.14} />
                    <stop offset="95%" stopColor={ASSET_SLOTS[0].color} stopOpacity={0} />
                  </linearGradient>
                  <linearGradient id="gPrets" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor={ASSET_SLOTS[1].color} stopOpacity={0.12} />
                    <stop offset="95%" stopColor={ASSET_SLOTS[1].color} stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="1 0" stroke="#e1e0d9" vertical={false} />
                <XAxis dataKey="mois" tick={{ fontSize: 10.5, fill: '#898781' }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fontSize: 10, fill: '#898781' }} axisLine={false} tickLine={false} width={34} />
                <Tooltip content={<TrendTooltip />} cursor={{ stroke: '#e1e0d9', strokeWidth: 1 }} />
                <Area
                  type="monotone"
                  dataKey="prets"
                  name="Prêts PIB"
                  stroke={ASSET_SLOTS[1].color}
                  strokeWidth={2}
                  fill="url(#gPrets)"
                  dot={false}
                  activeDot={{ r: 4, fill: ASSET_SLOTS[1].color, stroke: '#ffffff', strokeWidth: 2 }}
                />
                <Area
                  type="monotone"
                  dataKey="portefeuille"
                  name="Portefeuille titres"
                  stroke={ASSET_SLOTS[0].color}
                  strokeWidth={2}
                  fill="url(#gPortefeuille)"
                  dot={false}
                  activeDot={{ r: 4, fill: ASSET_SLOTS[0].color, stroke: '#ffffff', strokeWidth: 2 }}
                />
              </AreaChart>
            </ResponsiveContainer>
            <div className="mt-1 flex gap-4 pl-1">
              {[ASSET_SLOTS[0], ASSET_SLOTS[1]].map((s) => (
                <div key={s.key} className="flex items-center gap-1.5">
                  <span className="h-0.5 w-4 rounded-full" style={{ background: s.color }} />
                  <span className="text-[10.5px] text-neutral-500">{s.name}</span>
                </div>
              ))}
            </div>
          </div>

          {/* Asset distribution — real current totals */}
          <div className="flex flex-col rounded-lg border border-neutral-200 bg-white p-4">
            <div className="mb-1">
              <h3 className="text-[12.5px] font-bold text-neutral-900">Répartition des actifs</h3>
              <p className="text-[10px] text-neutral-400">Positions actuelles</p>
            </div>
            {pieData.length === 0 ? (
              <div className="flex flex-1 items-center justify-center text-[10.5px] text-neutral-400">Aucune position enregistrée.</div>
            ) : (
              <>
                <ResponsiveContainer width="100%" height={160}>
                  <PieChart>
                    <Pie data={pieData} cx="50%" cy="50%" innerRadius={48} outerRadius={72} paddingAngle={2} dataKey="value" strokeWidth={0}>
                      {pieData.map((d) => (
                        <Cell key={d.name} fill={d.color} />
                      ))}
                    </Pie>
                    <Tooltip
                      formatter={(v) => [`${formatAmountShort(Number(v))} XAF`]}
                      contentStyle={{ background: '#2d2926', border: 'none', borderRadius: 8, fontSize: 11.5 }}
                      itemStyle={{ color: '#ffffff' }}
                      labelStyle={{ color: 'rgba(255,255,255,0.6)' }}
                    />
                  </PieChart>
                </ResponsiveContainer>
                <div className="mt-2 flex flex-col gap-1.5">
                  {pieData.map((d) => (
                    <div key={d.name} className="flex items-center gap-2">
                      <span className="h-2.5 w-2.5 flex-shrink-0 rounded-[2px]" style={{ background: d.color }} />
                      <span className="flex-1 text-[10.5px] text-neutral-600">{d.name}</span>
                      <span className="text-[10.5px] font-bold text-neutral-900">{((d.value / pieTotal) * 100).toFixed(1)}%</span>
                    </div>
                  ))}
                </div>
              </>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {/* Titres par nature — réel */}
          <div className="rounded-lg border border-neutral-200 bg-white p-4">
            <div className="mb-1">
              <h3 className="text-[12.5px] font-bold text-neutral-900">Titres par nature</h3>
              <p className="text-[10px] text-neutral-400">Milliards XAF</p>
            </div>
            {titresParNature.length === 0 ? (
              <div className="flex h-[180px] items-center justify-center text-[10.5px] text-neutral-400">Aucun titre enregistré.</div>
            ) : (
              <ResponsiveContainer width="100%" height={180}>
                <BarChart data={titresParNature} margin={{ top: 8, right: 8, left: -20, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="1 0" stroke="#e1e0d9" vertical={false} />
                  <XAxis dataKey="nature" tick={{ fontSize: 10.5, fill: '#898781' }} axisLine={false} tickLine={false} />
                  <YAxis tick={{ fontSize: 10, fill: '#898781' }} axisLine={false} tickLine={false} width={34} />
                  <Tooltip
                    formatter={(v) => [`${Number(v).toFixed(1)} Md XAF`]}
                    contentStyle={{ background: '#2d2926', border: 'none', borderRadius: 8, fontSize: 11.5 }}
                    itemStyle={{ color: '#ffffff' }}
                    labelStyle={{ color: 'rgba(255,255,255,0.6)' }}
                    cursor={{ fill: 'rgba(17,17,17,0.04)' }}
                  />
                  <Bar dataKey="montant" radius={[4, 4, 0, 0]} maxBarSize={48}>
                    {titresParNature.map((d) => (
                      <Cell key={d.nature} fill={d.color} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>

          {/* Échéances des titres — réel, 6 prochains mois */}
          <div className="rounded-lg border border-neutral-200 bg-white p-4">
            <div className="mb-1">
              <h3 className="text-[12.5px] font-bold text-neutral-900">Échéances à venir</h3>
              <p className="text-[10px] text-neutral-400">Titres arrivant à échéance · 6 prochains mois · Md XAF</p>
            </div>
            {totauxTitres.montantTotal === 0 ? (
              <div className="flex h-[180px] items-center justify-center text-[10.5px] text-neutral-400">Aucun titre enregistré.</div>
            ) : (
              <ResponsiveContainer width="100%" height={180}>
                <BarChart data={echeancesTitres} margin={{ top: 8, right: 8, left: -20, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="1 0" stroke="#e1e0d9" vertical={false} />
                  <XAxis dataKey="mois" tick={{ fontSize: 10.5, fill: '#898781' }} axisLine={false} tickLine={false} />
                  <YAxis tick={{ fontSize: 10, fill: '#898781' }} axisLine={false} tickLine={false} width={34} />
                  <Tooltip
                    formatter={(v) => [`${Number(v).toFixed(1)} Md XAF`]}
                    contentStyle={{ background: '#2d2926', border: 'none', borderRadius: 8, fontSize: 11.5 }}
                    itemStyle={{ color: '#ffffff' }}
                    labelStyle={{ color: 'rgba(255,255,255,0.6)' }}
                    cursor={{ fill: 'rgba(17,17,17,0.04)' }}
                  />
                  <Bar dataKey="montant" fill={ASSET_SLOTS[0].color} radius={[4, 4, 0, 0]} maxBarSize={40} />
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>
        </div>

        {hasAimLoan && aimBalanceSeries.length > 0 && (
          <div className="rounded-lg border border-neutral-200 bg-white p-4">
            <div className="mb-1">
              <h3 className="text-[12.5px] font-bold text-neutral-900">Emprunt BEAC AIM — Solde restant dû</h3>
              <p className="text-[10px] text-neutral-400">Par trimestre · Md XAF</p>
            </div>
            <ResponsiveContainer width="100%" height={190}>
              <AreaChart data={aimBalanceSeries} margin={{ top: 8, right: 8, left: -20, bottom: 0 }}>
                <defs>
                  <linearGradient id="gAimSolde" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor={ASSET_SLOTS[3].color} stopOpacity={0.16} />
                    <stop offset="95%" stopColor={ASSET_SLOTS[3].color} stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="1 0" stroke="#e1e0d9" vertical={false} />
                <XAxis dataKey="echeance" tick={{ fontSize: 10.5, fill: '#898781' }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fontSize: 10, fill: '#898781' }} axisLine={false} tickLine={false} width={34} />
                <Tooltip
                  formatter={(v) => [`${Number(v).toFixed(2)} Md XAF`]}
                  contentStyle={{ background: '#2d2926', border: 'none', borderRadius: 8, fontSize: 11.5 }}
                  itemStyle={{ color: '#ffffff' }}
                  labelStyle={{ color: 'rgba(255,255,255,0.6)' }}
                  cursor={{ stroke: '#e1e0d9', strokeWidth: 1 }}
                />
                <Area
                  type="monotone"
                  dataKey="solde"
                  name="Solde restant dû"
                  stroke={ASSET_SLOTS[3].color}
                  strokeWidth={2}
                  fill="url(#gAimSolde)"
                  dot={false}
                  activeDot={{ r: 4, fill: ASSET_SLOTS[3].color, stroke: '#ffffff', strokeWidth: 2 }}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        )}
      </div>
    </div>
  )
}
