/**
 * i18n bootstrap — French/English/Arabic. Language choice persists to
 * localStorage (per-browser, same "Phase 1 local" caveat as rbac.ts/
 * predictionSourceStore.ts — nothing here is shared across devices yet).
 *
 * RTL: Arabic flips `<html dir="rtl">` (and back to "ltr" for fr/en) on
 * every language change, including the initial one — Tailwind's own
 * utilities don't auto-mirror, but the browser's native bidi algorithm plus
 * `dir` on the root handles text direction and block-level layout mirroring
 * for the vast majority of this app's mostly-vertical, mostly-text UI. A few
 * hand-built horizontal layouts (the treasury matrix grids especially) are
 * NOT yet verified to mirror sensibly in RTL — see follow-up note in the
 * chat. `lang` is kept in sync too, for screen readers and font selection.
 */
import i18n from 'i18next'
import { initReactI18next } from 'react-i18next'
import fr from './resources/fr'
import en from './resources/en'
import ar from './resources/ar'

export const SUPPORTED_LANGUAGES = ['fr', 'en', 'ar'] as const
export type SupportedLanguage = (typeof SUPPORTED_LANGUAGES)[number]

const RTL_LANGUAGES = new Set<SupportedLanguage>(['ar'])

const LANGUAGE_STORAGE_KEY = 'treasury-language'

function loadStoredLanguage(): SupportedLanguage {
  if (typeof window === 'undefined') return 'fr'
  const stored = window.localStorage.getItem(LANGUAGE_STORAGE_KEY)
  return (SUPPORTED_LANGUAGES as readonly string[]).includes(stored ?? '') ? (stored as SupportedLanguage) : 'fr'
}

function applyDocumentDirection(lang: string) {
  if (typeof document === 'undefined') return
  document.documentElement.lang = lang
  document.documentElement.dir = RTL_LANGUAGES.has(lang as SupportedLanguage) ? 'rtl' : 'ltr'
}

const initialLanguage = loadStoredLanguage()
applyDocumentDirection(initialLanguage)

void i18n
  .use(initReactI18next)
  .init({
    resources: {
      fr: { translation: fr },
      en: { translation: en },
      ar: { translation: ar },
    },
    lng: initialLanguage,
    fallbackLng: 'fr',
    interpolation: { escapeValue: false }, // React already escapes
    returnNull: false,
  })

i18n.on('languageChanged', (lang) => {
  applyDocumentDirection(lang)
  if (typeof window !== 'undefined') window.localStorage.setItem(LANGUAGE_STORAGE_KEY, lang)
})

export function setLanguage(lang: SupportedLanguage): void {
  void i18n.changeLanguage(lang)
}

export default i18n
