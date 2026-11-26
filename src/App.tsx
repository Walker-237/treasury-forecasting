import { useCallback, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Sidebar } from './components/layout/Sidebar'
import { TopBar } from './components/layout/TopBar'
import { ToastContainer } from './components/ToastContainer'
import { toastInfo, toastWelcome } from './lib/toast'
import { DashboardPage } from './pages/DashboardPage'
import { AdminDashboardPage } from './pages/AdminDashboardPage'
import { DetailedCashPlanPage } from './pages/DetailedCashPlanPage'
import { RapportGeneralPage } from './pages/RapportGeneralPage'
import { SuiviDecisionPage } from './pages/SuiviDecisionPage'
import { ProjectionTestPage } from './pages/ProjectionTestPage'
import { SaisieAgencesPage } from './pages/SaisieAgencesPage'
import { ValidationTresoreriePage } from './pages/ValidationTresoreriePage'
import { TestLoginPage } from './pages/TestLoginPage'
import { AccessDeniedPage } from './pages/AccessDeniedPage'
import { GestionUtilisateursPage } from './pages/GestionUtilisateursPage'
import { SuiviCaissePage } from './pages/SuiviCaissePage'
import { DevisePage } from './pages/DevisePage'
import { DeviseDisponibilitePage } from './pages/DeviseDisponibilitePage'
import { JournalActivitePage } from './pages/JournalActivitePage'
import { GestionPrivilegesPage } from './pages/GestionPrivilegesPage'
import { EmpruntsPage } from './pages/EmpruntsPage'
import { MesSignaturesPage } from './pages/MesSignaturesPage'
import { ControleMt320Page } from './pages/ControleMt320Page'
import { AmortissementPage } from './pages/AmortissementPage'
import { EmpruntsAutresInstitutionsPage } from './pages/EmpruntsAutresInstitutionsPage'
import { ForecastTestPage } from './pages/ForecastTestPage'
import { PortefeuilleTitresPage } from './pages/PortefeuilleTitresPage'
import { ObligationsPage } from './pages/ObligationsPage'
import { OperationsTitresPage } from './pages/OperationsTitresPage'
import { RemboursementTitresPage } from './pages/RemboursementTitresPage'
import { ReportingTitresPage } from './pages/ReportingTitresPage'
import { ReservesCalendarPage } from './pages/ReservesCalendarPage'
import { SignatureLinkPage } from './pages/SignatureLinkPage'
import { DepassementLinkPage } from './pages/DepassementLinkPage'
import { lireLienDepassement, type LienDepassement } from './lib/depassementLink'
import {
  clearSession,
  loadSession,
  saveSession,
  resolveSessionForCurrentUser,
  UnknownUserError,
  InactiveUserError,
  DirectoryUnavailableError,
  type AppRole,
  type Session,
} from './lib/auth'
import { usePrivileges, usePrivilegesReady } from './lib/rbac'
import { isOperationComplete, pendingSlots, useOperations, type SignatureSlot } from './lib/interbancaire'
import { isPowerAppsEnvironment } from './lib/environment'
import { getContext } from '@microsoft/power-apps/app'
import lavisPapierAEntete from './assets/brand/lavis-papier-a-entete.svg'
import motifMasqueBouclier from './assets/brand/motif-masque-bouclier.svg'

/** Built inside App() via useTranslation — see buildPageTitles/buildRoleLabels below. Kept as functions (not top-level consts) so they re-resolve on every language change. */
function buildPageTitles(t: (key: string) => string): Record<string, string> {
  return {
    dashboard: t('sidebar.dashboard'),
    projection: t('pageTitles.projection'),
    'rapport-general': t('sidebar.rapportGeneral'),
    'suivi-decision': t('sidebar.suiviDecision'),
    'projection-test': t('pageTitles.previsionTresorerie'),
    'saisie-agences': t('sidebar.saisieAgences'),
    'validation-tresorerie': t('sidebar.validationTresorerie'),
    'suivi-caisse': t('sidebar.suiviCaisse'),
    devise: t('sidebar.devise'),
    'devise-disponibilite': t('sidebar.deviseDisponibilite'),
    'releves-beac': t('sidebar.relevesBeac'),
    'portefeuille-titres': t('sidebar.portefeuilleTitres'),
    'swap-titres': t('sidebar.swapTitres'),
    'achat-vente-titres': t('sidebar.achatVenteTitres'),
    'pension-livree': t('sidebar.pensionLivree'),
    'remboursement-titres': t('sidebar.remboursementTitres'),
    'reporting-titres': t('sidebar.reportingTitres'),
    obligations: t('sidebar.obligations'),
    'reserves-obligatoires': t('sidebar.reservesObligatoires'),
    emprunts: t('sidebar.emprunts'),
    'mes-signatures': t('sidebar.mesSignatures'),
    amortissement: t('sidebar.amortissement'),
    'emprunts-autres-institutions': t('sidebar.empruntsAutresInstitutions'),
    'controle-mt320': t('sidebar.controleMt320'),
    'journal-activite': t('sidebar.journalActivite'),
    'gestion-utilisateurs': t('sidebar.gestionUtilisateurs'),
    'gestion-privileges': t('sidebar.gestionPrivileges'),
    'test-prevision': t('sidebar.testPrevision'),
  }
}

function buildRoleLabels(t: (key: string) => string): Record<AppRole, string> {
  return {
    SuperTresorier: t('roles.SuperTresorier'),
    Administrateur: t('roles.Administrateur'),
    Tresorier: t('roles.Tresorier'),
    Agent: t('roles.Agent'),
    Controleur: t('roles.Controleur'),
  }
}

// Which pages each role can reach now lives in src/lib/rbac.ts (editable
// from the "Privilèges" admin screen). Anything not in that list for the
// active role falls back to the first page the role does have access to.

/**
 * Deep-link support: a reminder email can link straight to `?op=<SharePoint ID>`
 * to open that operation's signature page directly (see SignatureLinkPage), or to
 * `&dep=<code agence>&date=<AAAA-MM-JJ>` to open the comment page of an agency's
 * cash-limit overrun (see DepassementLinkPage and lib/depassementLink.ts).
 *
 * Inside Power Apps the code app runs in an iframe whose own `window.location`
 * does NOT carry the query string appended to the outer apps.powerapps.com
 * play URL — the host consumes that URL itself and only exposes the extra
 * params through the SDK's `getContext().app.queryParams`, not the DOM. Outside
 * Power Apps (local dev), there's no host to ask, so `window.location.search`
 * is the only source and works fine there.
 */
interface DeepLink {
  operationId: string | null
  depassement: LienDepassement | null
}

async function resolveDeepLink(): Promise<DeepLink> {
  const aucun: DeepLink = { operationId: null, depassement: null }
  if (typeof window === 'undefined') return aucun
  if (!isPowerAppsEnvironment()) {
    const params = new URLSearchParams(window.location.search)
    return { operationId: params.get('op'), depassement: lireLienDepassement(params) }
  }
  try {
    const context = await getContext()
    const params = context.app.queryParams ?? {}
    return { operationId: params.op ?? null, depassement: lireLienDepassement(params) }
  } catch (err) {
    console.error('Failed to read Power Apps query params for deep link', err)
    return aucun
  }
}

interface AuthErrorState {
  message: string
  identity?: { displayName?: string; email?: string }
}

/** Maps a resolution failure to what the "Accès refusé" screen shows. Identity fields let the person hand an admin exactly what to add. */
function toAuthErrorState(err: unknown): AuthErrorState {
  if (err instanceof DirectoryUnavailableError) {
    return {
      message:
        "Impossible de vérifier votre accès pour le moment : la liste des utilisateurs autorisés n'a pas pu être chargée depuis SharePoint (problème technique de connexion, pas un problème avec votre compte). Réessayez dans un instant — si le problème persiste, signalez-le à un administrateur.",
      identity: { displayName: err.displayName, email: err.email },
    }
  }
  if (err instanceof UnknownUserError) {
    return {
      message:
        "Votre compte n'est pas encore autorisé à accéder à cet outil. Transmettez les informations ci-dessous à un administrateur pour qu'il vous ajoute à la liste des utilisateurs autorisés.",
      identity: { displayName: err.displayName, email: err.email },
    }
  }
  if (err instanceof InactiveUserError) {
    return {
      message: "Votre compte a été suspendu par un administrateur. Contactez-le si vous pensez qu'il s'agit d'une erreur.",
      identity: { displayName: err.displayName, email: err.email },
    }
  }
  return { message: err instanceof Error ? err.message : 'Une erreur inconnue est survenue lors de la vérification de votre accès.' }
}

function App() {
  const { t } = useTranslation()
  const PAGE_TITLES = buildPageTitles(t)
  const ROLE_LABELS = buildRoleLabels(t)
  const [session, setSession] = useState<Session | null | undefined>(undefined)
  const [authError, setAuthError] = useState<AuthErrorState | null>(null)
  const [isRetrying, setIsRetrying] = useState(false)
  const [deepLinkOperationId, setDeepLinkOperationId] = useState<string | null>(null)
  const [deepLinkDepassement, setDeepLinkDepassement] = useState<LienDepassement | null>(null)
  const [deepLinkResolved, setDeepLinkResolved] = useState(false)
  const [activePageId, setActivePageId] = useState('dashboard')
  const privileges = usePrivileges()
  const privilegesReady = usePrivilegesReady()
  // Feeds the top-bar notification bell: every still-pending operation whose
  // current signature slot falls to this specific person (or, for
  // SuperTresorier, any still-pending operation) — same rule as "Mes
  // signatures" and every other signing surface, see useSignatureActions.
  const operations = useOperations()
  const myPendingOps = useMemo(() => {
    if (!session) return []
    return operations.filter((op) => {
      if (isOperationComplete(op)) return false
      const pending = pendingSlots(op)
      return session.role === 'SuperTresorier' ? pending.length > 0 : pending.includes(session.signerActor as SignatureSlot)
    })
  }, [operations, session])
  // Gates the "arriving on the platform" entrance animation (shell-in-from-*)
  // vs. the ordinary page-switch one (page-in): true once the entrance has
  // had time to play, reset on every fresh login so it plays again next time.
  const [hasEnteredShell, setHasEnteredShell] = useState(false)

  // Inside Power Apps, resolve the real signed-in Microsoft 365 identity and
  // check it against the admin-managed allowlist (lib/auth.ts) — no typing,
  // no form. Outside Power Apps (local dev has no real M365 session), fall
  // back to whatever dev session was cached, else TestLoginPage below.
  const resolveIdentity = useCallback(async () => {
    try {
      const resolved = await resolveSessionForCurrentUser()
      saveSession(resolved)
      setAuthError(null)
      setSession(resolved)
    } catch (err) {
      clearSession()
      setSession(null)
      setAuthError(toAuthErrorState(err))
    }
  }, [])

  useEffect(() => {
    if (!isPowerAppsEnvironment()) {
      setSession(loadSession())
      return
    }
    void resolveIdentity()
  }, [resolveIdentity])

  useEffect(() => {
    let cancelled = false
    void resolveDeepLink().then(({ operationId, depassement }) => {
      if (cancelled) return
      setDeepLinkOperationId(operationId)
      setDeepLinkDepassement(depassement)
      setDeepLinkResolved(true)
    })
    return () => {
      cancelled = true
    }
  }, [])

  const handleRetryAuth = async () => {
    setIsRetrying(true)
    await resolveIdentity()
    setIsRetrying(false)
  }

  useEffect(() => {
    if (!session) return
    setHasEnteredShell(false)
    const timer = setTimeout(() => setHasEnteredShell(true), 500)
    return () => clearTimeout(timer)
  }, [session])

  useEffect(() => {
    if (!session) return
    const allowed = privileges[session.role] ?? []
    if (allowed.length > 0 && !allowed.includes(activePageId)) {
      setActivePageId(allowed[0])
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session, privileges])

  // Still resolving the identity or the deep-link query param — avoid a flash
  // of the login/dashboard screen before a signature link redirects.
  // Les privilèges se lisent dans SharePoint : tant qu'ils ne sont pas là, un utilisateur d'un rôle personnalisé verrait « aucun accès » à tort.
  if ((session === undefined || !deepLinkResolved || (session && !privilegesReady)) && !authError) {
    return (
      <>
        <div className="flex h-screen w-screen items-center justify-center bg-neutral-50" />
        <ToastContainer />
      </>
    )
  }

  if (authError) {
    return (
      <>
        <AccessDeniedPage
          identity={authError.identity}
          message={authError.message}
          onRetry={handleRetryAuth}
          isRetrying={isRetrying}
        />
        <ToastContainer />
      </>
    )
  }

  if (!session) {
    return (
      <>
        <TestLoginPage
          onLoggedIn={(s) => {
            setSession(s)
            toastWelcome(t('app.welcomeBackMessage', { name: s.displayName, role: ROLE_LABELS[s.role] ?? s.role }), {
              title: t('app.welcomeBackTitle'),
            })
          }}
        />
        <ToastContainer />
      </>
    )
  }

  if (deepLinkOperationId) {
    return (
      <>
        <SignatureLinkPage
          session={session}
          operationId={deepLinkOperationId}
          onOpenFullApp={() => setDeepLinkOperationId(null)}
        />
        <ToastContainer />
      </>
    )
  }

  if (deepLinkDepassement) {
    return (
      <>
        <DepassementLinkPage
          session={session}
          lien={deepLinkDepassement}
          onOpenFullApp={() => setDeepLinkDepassement(null)}
        />
        <ToastContainer />
      </>
    )
  }

  const allowedPages = privileges[session.role] ?? []

  const handleLogout = () => {
    clearSession()
    setSession(null)
    toastInfo(t('app.loggedOutMessage'), { title: t('app.loggedOutTitle') })
  }

  const renderPage = () => {
    switch (activePageId) {
      case 'dashboard':
        // Administrateur is now a limited technical role (see rbac.ts's
        // DEFAULT_PRIVILEGES) — it never reaches treasury metrics, so the
        // same sidebar entry renders a different page for it.
        return session.role === 'Administrateur' ? (
          <AdminDashboardPage session={session} />
        ) : (
          <DashboardPage
            session={session}
            onNavigateToValidations={
              allowedPages.includes('validation-tresorerie') ? () => setActivePageId('validation-tresorerie') : undefined
            }
          />
        )
      case 'saisie-agences':
        return <SaisieAgencesPage />
      case 'validation-tresorerie':
        return <ValidationTresoreriePage />
      case 'suivi-caisse':
        return <SuiviCaissePage session={session} />
      case 'devise':
        return <DevisePage session={session} />
      case 'devise-disponibilite':
        return <DeviseDisponibilitePage />
      case 'projection':
        return <DetailedCashPlanPage readOnly={session.role === 'Agent'} session={session} />
      case 'rapport-general':
        return <RapportGeneralPage session={session} />
      case 'suivi-decision':
        return <SuiviDecisionPage session={session} />
      case 'projection-test':
        return <ProjectionTestPage />
      case 'portefeuille-titres':
        return <PortefeuilleTitresPage />
      case 'swap-titres':
        return <OperationsTitresPage key="swap" familleInitiale="swap" />
      case 'achat-vente-titres':
        return <OperationsTitresPage key="achat-vente" familleInitiale="achat-vente" />
      case 'pension-livree':
        return <OperationsTitresPage key="pension" familleInitiale="pension" />
      case 'remboursement-titres':
        return <RemboursementTitresPage />
      case 'reporting-titres':
        return <ReportingTitresPage session={session} />
      case 'obligations':
        return <ObligationsPage />
      case 'reserves-obligatoires':
        return <ReservesCalendarPage />
      case 'emprunts':
        return <EmpruntsPage session={session} />
      case 'mes-signatures':
        return <MesSignaturesPage session={session} />
      case 'amortissement':
        return <AmortissementPage />
      case 'emprunts-autres-institutions':
        return <EmpruntsAutresInstitutionsPage />
      case 'controle-mt320':
        return <ControleMt320Page session={session} />
      case 'journal-activite':
        return <JournalActivitePage session={session} />
      case 'gestion-utilisateurs':
        return <GestionUtilisateursPage />
      case 'gestion-privileges':
        return <GestionPrivilegesPage />
      case 'test-prevision':
        return <ForecastTestPage />
      default:
        // Pages not yet built (Relevés BEAC) fall back to the projection
        // view rather than a dead end.
        return <DetailedCashPlanPage readOnly={session.role === 'Agent'} session={session} />
    }
  }

  return (
    <div className="relative flex h-screen w-screen overflow-hidden bg-neutral-100 [animation:shell-fade-in_0.3s_ease-out]">
      {/* Fond patrimonial plein cadre derrière tout le tableau de bord — même
          filigrane que l'écran d'identification (§8.6), atténué pour rester
          lisible derrière les tableaux de données mais réellement visible
          dans les zones dégagées. */}
      <div
        className="pointer-events-none fixed inset-0 bg-cover bg-center opacity-45 grayscale"
        style={{ backgroundImage: `url("${lavisPapierAEntete}")` }}
        aria-hidden
      />
      <div
        className="pointer-events-none fixed -bottom-12 -right-12 h-[440px] w-[440px] bg-contain bg-right-bottom bg-no-repeat opacity-[0.16] grayscale"
        style={{ backgroundImage: `url("${motifMasqueBouclier}")` }}
        aria-hidden
      />

      <div className="h-full [animation:shell-in-from-left_0.4s_ease-out]">
        <Sidebar activeItemId={activePageId} onNavigate={setActivePageId} allowedItemIds={allowedPages} />
      </div>

      <div className="relative flex flex-1 flex-col overflow-hidden">
        <div className="[animation:shell-in-from-top_0.4s_ease-out]">
          <TopBar
            section={t('topbar.breadcrumbSection')}
            page={PAGE_TITLES[activePageId] ?? t('pageTitles.projection')}
            userName={session.displayName}
            userRole={ROLE_LABELS[session.role] ?? session.role}
            userEmail={session.email}
            isAdministrator={session.role === 'SuperTresorier'}
            onLogout={isPowerAppsEnvironment() ? undefined : handleLogout}
            allowedPageIds={allowedPages}
            pageTitles={PAGE_TITLES}
            onNavigate={setActivePageId}
            notifications={myPendingOps.map((op) => ({ id: op.id, label: op.reference }))}
            onOpenNotification={allowedPages.includes('mes-signatures') ? () => setActivePageId('mes-signatures') : undefined}
            onOpenNotificationItem={setDeepLinkOperationId}
          />
        </div>

        <div
          key={activePageId}
          className={`flex flex-1 overflow-hidden ${
            hasEnteredShell ? '[animation:page-in_0.22s_ease-out]' : '[animation:shell-in-from-bottom_0.45s_ease-out_0.05s_backwards]'
          }`}
        >
          {renderPage()}
        </div>
      </div>

      <ToastContainer />
    </div>
  )
}

export default App
