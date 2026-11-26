import { useTranslation } from 'react-i18next'
import { SUPPORTED_LANGUAGES, setLanguage, type SupportedLanguage } from '../../i18n'

const LANGUAGE_LABELS: Record<SupportedLanguage, string> = {
  fr: 'FR',
  en: 'EN',
  ar: 'ع',
}

/** Compact FR/EN/AR toggle — three small buttons, not a dropdown, since there are only three and the state should be visible at a glance. */
export function LanguageSwitcher() {
  const { i18n } = useTranslation()
  const current = (i18n.language in LANGUAGE_LABELS ? i18n.language : 'fr') as SupportedLanguage

  return (
    <div className="flex items-center gap-0.5 rounded-full border border-neutral-200 bg-neutral-50 p-0.5">
      {SUPPORTED_LANGUAGES.map((lang) => (
        <button
          key={lang}
          type="button"
          onClick={() => setLanguage(lang)}
          aria-pressed={current === lang}
          className={`flex h-6 min-w-6 items-center justify-center rounded-full px-1.5 text-[10px] font-bold transition ${
            current === lang ? 'bg-brand-red text-white' : 'text-neutral-500 hover:bg-neutral-100'
          }`}
        >
          {LANGUAGE_LABELS[lang]}
        </button>
      ))}
    </div>
  )
}
