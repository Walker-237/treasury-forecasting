import { useTranslation } from 'react-i18next'
import {
  BanknoteIcon,
  BriefcaseIcon,
  CalendarIcon,
  CheckCheckIcon,
  ClipboardIcon,
  ClockIcon,
  EyeIcon,
  FileTextIcon,
  GlobeIcon,
  GridIcon,
  HomeIcon,
  InfoIcon,
  LandmarkIcon,
  LayersIcon,
  LockIcon,
  PenIcon,
  ReceiptIcon,
  RefreshIcon,
  RotateCcwIcon,
  SendIcon,
  TrendingUpIcon,
  UsersIcon,
} from '../icons'
import { StatusPill } from '../treasury/StatusPill'
import lavisPapierAEntete from '../../assets/brand/lavis-papier-a-entete.svg'
import motifMasqueBouclier from '../../assets/brand/motif-masque-bouclier.svg'
import logo from '../../assets/brand/logo.svg'
import { logImageError } from '../../lib/imageDiagnostics'

/**
 * Grouped by workflow rather than one flat list, so the sidebar reads as a
 * map of the app instead of a memorization exercise. Each item keeps a
 * distinct icon (previously three unrelated items shared the same calendar
 * glyph) so the icon-only collapsed rail stays scannable on its own.
 *
 * 'projection-test' (Prévision) and 'test-prevision' (Test prévision 52 lundis) are
 * deactivated — kept out of the nav/privileges but their pages/routes are untouched
 * so they can be re-enabled later without rebuilding anything.
 */
const NAV_SECTIONS = [
  {
    sectionLabelKey: 'sidebar.sectionOverview',
    items: [
      { id: 'dashboard', labelKey: 'sidebar.dashboard', icon: HomeIcon },
      { id: 'projection', labelKey: 'sidebar.projection', icon: TrendingUpIcon },
      { id: 'rapport-general', labelKey: 'sidebar.rapportGeneral', icon: ClipboardIcon },
      { id: 'reporting-titres', labelKey: 'sidebar.reportingTitres', icon: GridIcon },
      { id: 'suivi-decision', labelKey: 'sidebar.suiviDecision', icon: CheckCheckIcon },
    ],
  },
  {
    sectionLabelKey: 'sidebar.sectionOperations',
    items: [
      { id: 'saisie-agences', labelKey: 'sidebar.saisieAgences', icon: SendIcon },
      { id: 'validation-tresorerie', labelKey: 'sidebar.validationTresorerie', icon: CheckCheckIcon },
      { id: 'suivi-caisse', labelKey: 'sidebar.suiviCaisse', icon: BanknoteIcon },
    ],
  },
  {
    sectionLabelKey: 'sidebar.sectionFinancing',
    items: [
      { id: 'emprunts', labelKey: 'sidebar.emprunts', icon: LandmarkIcon },
      { id: 'mes-signatures', labelKey: 'sidebar.mesSignatures', icon: PenIcon },
      { id: 'amortissement', labelKey: 'sidebar.amortissement', icon: FileTextIcon },
      { id: 'emprunts-autres-institutions', labelKey: 'sidebar.empruntsAutresInstitutions', icon: LayersIcon },
    ],
  },
  {
    sectionLabelKey: 'sidebar.sectionSecurities',
    items: [
      { id: 'releves-beac', labelKey: 'sidebar.relevesBeac', icon: ReceiptIcon },
      { id: 'portefeuille-titres', labelKey: 'sidebar.portefeuilleTitres', icon: BriefcaseIcon },
      { id: 'swap-titres', labelKey: 'sidebar.swapTitres', icon: RefreshIcon },
      { id: 'achat-vente-titres', labelKey: 'sidebar.achatVenteTitres', icon: ReceiptIcon },
      { id: 'pension-livree', labelKey: 'sidebar.pensionLivree', icon: LockIcon },
      { id: 'remboursement-titres', labelKey: 'sidebar.remboursementTitres', icon: RotateCcwIcon },
      { id: 'obligations', labelKey: 'sidebar.obligations', icon: FileTextIcon },
      { id: 'reserves-obligatoires', labelKey: 'sidebar.reservesObligatoires', icon: CalendarIcon },
    ],
  },
  {
    sectionLabelKey: 'sidebar.sectionAdmin',
    items: [
      { id: 'controle-mt320', labelKey: 'sidebar.controleMt320', icon: EyeIcon },
      { id: 'devise', labelKey: 'sidebar.devise', icon: GlobeIcon },
      { id: 'devise-disponibilite', labelKey: 'sidebar.deviseDisponibilite', icon: InfoIcon },
      { id: 'journal-activite', labelKey: 'sidebar.journalActivite', icon: ClockIcon },
      { id: 'gestion-utilisateurs', labelKey: 'sidebar.gestionUtilisateurs', icon: UsersIcon },
      { id: 'gestion-privileges', labelKey: 'sidebar.gestionPrivileges', icon: LockIcon },
    ],
  },
] as const

interface SidebarProps {
  activeItemId?: string
  onNavigate?: (id: string) => void
  /** If provided, only these item ids are shown (role-based gating). */
  allowedItemIds?: string[]
}

/**
 * Collapses to an icon-only rail below the `lg` breakpoint (narrower
 * windows/laptops) so the content area keeps its room, and expands to the
 * full labeled sidebar at `lg` and above — purely CSS-driven (Tailwind
 * responsive classes), no JS resize listener needed. Labels/footer text are
 * hidden rather than removed, so screen readers/tab order stay intact;
 * `title` on each nav button covers the icon-only tooltip.
 */
export function Sidebar({ activeItemId = 'projection', onNavigate, allowedItemIds }: SidebarProps) {
  const { t } = useTranslation()
  const visibleSections = NAV_SECTIONS.map((section) => ({
    ...section,
    items: allowedItemIds ? section.items.filter((item) => allowedItemIds.includes(item.id)) : section.items,
  })).filter((section) => section.items.length > 0)

  return (
    <aside className="relative flex h-full w-16 shrink-0 flex-col overflow-hidden bg-brand-black lg:w-64">
      {/* Fond patrimonial plein cadre, désaturé, sous un voile sombre pour que
          la navigation blanche reste lisible — même recette que la bannière
          d'accueil du tableau de bord et l'écran d'identification (§8.6). */}
      <img
        src={lavisPapierAEntete}
        alt=""
        aria-hidden
        onError={logImageError('Sidebar: lavisPapierAEntete')}
        className="pointer-events-none absolute inset-0 h-full w-full object-cover object-top opacity-80 grayscale"
      />
      <img
        src={motifMasqueBouclier}
        alt=""
        aria-hidden
        onError={logImageError('Sidebar: motifMasqueBouclier')}
        className="pointer-events-none absolute inset-x-0 bottom-0 h-[280px] w-full object-cover object-bottom opacity-[0.16] grayscale"
      />
      <div className="pointer-events-none absolute inset-0 bg-brand-black/72" />
      <div className="pointer-events-none absolute inset-y-0 left-0 w-[3px] bg-brand-red" />

      {/* Logo — plaque blanche pour rester lisible sur fond sombre. */}
      <div className="relative flex flex-col items-center gap-1 border-b border-white/10 px-2 py-3 lg:items-stretch lg:px-5">
        <div className="inline-flex w-fit rounded-md px-1 py-1 lg:px-2.5">
          <img
            src={logo}
            alt="Demo Bank"
            onError={logImageError('Sidebar: logo')}
            className="h-5 w-auto object-contain lg:h-6"
          />
        </div>
        <span className="hidden text-[9.5px] font-semibold uppercase tracking-wide text-white/40 lg:block">
          {t('common.appName')}
        </span>
      </div>

      {/* Nav */}
      <nav className="relative flex-1 overflow-y-auto py-1.5">
        {visibleSections.map((section, index) => (
          <div key={section.sectionLabelKey} className={index > 0 ? 'mt-1.5 border-t border-white/10 pt-1.5' : undefined}>
            <span className="hidden px-5 pb-0.5 text-[8.5px] font-bold uppercase tracking-wider text-white/30 lg:block">
              {t(section.sectionLabelKey)}
            </span>
            {section.items.map((item) => {
              const isActive = item.id === activeItemId
              const Icon = item.icon
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onNavigate?.(item.id)}
                  title={t(item.labelKey)}
                  className={`flex w-full items-center justify-center gap-2.5 border-l-[3px] px-2 py-[7px] text-left text-[12px] transition lg:justify-start lg:px-5 ${
                    isActive
                      ? 'border-brand-red bg-brand-red/20 font-medium text-white'
                      : 'border-transparent text-white/55 hover:bg-white/5 hover:text-white/85'
                  }`}
                >
                  <Icon className={`h-3.5 w-3.5 shrink-0 ${isActive ? 'text-brand-red' : 'text-white/35'}`} />
                  <span className="hidden lg:inline">{t(item.labelKey)}</span>
                </button>
              )
            })}
          </div>
        ))}
      </nav>

      {/* Informations système — juste un point de statut sur le rail réduit, le détail complet à partir de lg. */}
      <div className="relative flex flex-col items-center gap-1 border-t border-white/10 px-2 py-2 text-[9.5px] text-white/35 lg:items-start lg:px-5">
        <span
          className="h-2 w-2 rounded-full bg-status-online [animation:dot-pulse_2.4s_ease-in-out_infinite] lg:hidden"
          aria-hidden
          title={t('common.online')}
        />
        <div className="hidden lg:block">
          <StatusPill status="online" />
        </div>
        <span className="hidden lg:inline">{t('common.version')}</span>
        <span className="hidden lg:inline">{t('common.referenceCurrency')}</span>
      </div>
    </aside>
  )
}
