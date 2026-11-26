/**
 * French — canonical source of truth for translation keys (the app's
 * original/default language). en.ts and ar.ts must have exactly the same
 * key shape; i18n/index.ts's dev-mode check warns if they drift.
 */
const fr = {
  app: {
    welcomeBackTitle: 'Bienvenue',
    welcomeBackMessage: 'Ravi de vous revoir, {{name}} ({{role}}).',
    loggedOutTitle: 'À bientôt',
    loggedOutMessage: 'Vous avez été déconnecté en toute sécurité.',
  },
  common: {
    appName: 'Trésorerie',
    currency: 'XAF',
    referenceCurrency: 'Monnaie de référence : XAF',
    version: 'Version 1.0.0',
    online: 'En ligne',
  },
  sidebar: {
    sectionOverview: "Vue d'ensemble",
    sectionOperations: 'Opérations',
    sectionFinancing: 'Financement',
    sectionSecurities: 'Titres & réserves',
    sectionAdmin: 'Contrôle & administration',
    dashboard: 'Tableau de bord',
    projection: 'Projection',
    rapportGeneral: 'Rapport général',
    suiviDecision: 'Synthèse',
    prevision: 'Prévision',
    saisieAgences: 'Saisie agences',
    validationTresorerie: 'Validation trésorerie',
    relevesBeac: 'Relevés BEAC',
    portefeuilleTitres: 'Portefeuille titres (BTA - OTA)',
    portefeuilleTitresClients: 'Portefeuille titres (BTA - OTA)',
    swapTitres: 'Swap des titres',
    achatVenteTitres: 'Vente de titres',
    pensionLivree: 'Pension livrée',
    remboursementTitres: 'Remboursement titres',
    reportingTitres: 'Reporting titres',
    reservesObligatoires: 'Réserves obligatoires',
    obligations: 'Obligations',
    emprunts: 'EIB - PIB',
    mesSignatures: 'Mes signatures',
    amortissement: 'Emprunts BEAC AIM',
    empruntsAutresInstitutions: "Emprunts d'autres institutions",
    controleMt320: 'Contrôle MT320',
    journalActivite: "Journal d'activité",
    suiviCaisse: 'Suivi de caisse',
    devise: 'Devise',
    deviseDisponibilite: 'Devise — disponibilité',
    gestionUtilisateurs: 'Gestion des utilisateurs',
    gestionPrivileges: 'Privilèges',
    testPrevision: 'Test prévision (52 lundis)',
  },
  pageTitles: {
    projection: 'Projection de liquidité',
    previsionTresorerie: 'Prévision de trésorerie',
  },
  topbar: {
    searchPlaceholder: 'Rechercher une opération, un titre, une page...',
    notifications: 'Notifications',
    noNotifications: 'Aucune nouvelle notification pour le moment.',
    pendingSignature: 'Signature en attente —',
    viewAllSignatures: 'Voir mes signatures',
    mySignature: 'Ma signature',
    logout: 'Déconnexion',
    breadcrumbSection: 'Trésorerie',
  },
  search: {
    pages: 'Pages',
    operations: 'Opérations interbancaires',
    titres: 'Titres',
    noResults: 'Aucun résultat pour « {{query}} ».',
  },
  roles: {
    SuperTresorier: 'Super Trésorier',
    Administrateur: 'Administrateur',
    Tresorier: 'Trésorier',
    Agent: 'Agent',
    Controleur: 'Contrôleur',
  },
  login: {
    title: 'Identification',
    subtitle: 'Trésorerie — projection de liquidité',
    devModeNotice:
      "Mode développement local. Une fois l'application déployée dans Power Apps, l'identité Microsoft 365 réelle est utilisée automatiquement — cet écran ne s'affiche plus.",
    identifierLabel: 'Identifiant',
    identifierPlaceholder: 'agent@demobank.example',
    submitting: 'Connexion en cours…',
    submit: 'Se connecter',
    unknownError: 'Erreur inconnue.',
    connectionFailedTitle: 'Connexion impossible',
    restrictedAccessTitle: 'Accès réservé',
    restrictedAccessBody:
      'Outil interne de la Direction de la trésorerie, réservé aux collaborateurs habilités. Les connexions et les opérations de saisie sont horodatées et journalisées. Les données consultées relèvent du secret professionnel et ne peuvent être diffusées hors de la banque.',
  },
  accessDenied: {
    title: 'Accès refusé',
    subtitle: 'Trésorerie — projection de liquidité',
    connectedAs: 'Connecté en tant que',
    retry: 'Réessayer',
    retrying: 'Vérification…',
    restrictedAccessTitle: 'Accès réservé',
    restrictedAccessBody:
      "Outil interne de la Direction de la trésorerie, réservé aux collaborateurs habilités. Si vous pensez devoir y accéder, transmettez les informations ci-dessus à un administrateur pour qu'il vous ajoute à la liste des utilisateurs autorisés.",
  },
  dashboard: {
    greetingMorning: 'Bonjour',
    greetingAfternoon: 'Bon après-midi',
    greetingEvening: 'Bonsoir',
    subtitle: 'Tableau de bord trésorerie · Toutes les positions à jour',
    statPortefeuilleTitres: 'Portefeuille titres',
    statPretsPib: 'Prêts PIB',
    statEmpruntsEib: 'Emprunts EIB',
    statEmpruntBeacAim: 'Emprunt BEAC AIM',
    statValidationsAttente: 'Validations en attente',
    hintTitreCount: '{{count}} titre(s)',
    hintOperationCount: '{{count}} opération(s)',
    hintCapitalEmprunte: 'Capital emprunté',
    hintNonDefini: 'Non défini',
    hintFileAttente: "File d'attente trésorerie",
    none: 'Aucun',
  },
}

export default fr

/** Recursively widens every leaf string to `string` — en.ts/ar.ts must match this SHAPE, not fr's exact literal wording. */
type DeepStringSchema<T> = { [K in keyof T]: T[K] extends string ? string : DeepStringSchema<T[K]> }
export type TranslationSchema = DeepStringSchema<typeof fr>
