import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { SearchIcon } from '../icons'
import { useOperations } from '../../lib/interbancaire'
import { useTitres } from '../../lib/titres'

interface GlobalSearchProps {
  /** Page ids the current role is allowed to see — both for "go to page" results and to gate operation/titre results behind whether the user can even reach that page. */
  allowedPageIds: string[]
  pageTitles: Record<string, string>
  onNavigate: (pageId: string) => void
}

type ResultKind = 'page' | 'operation' | 'titre'

interface SearchResult {
  id: string
  kind: ResultKind
  label: string
  sublabel: string
  pageId: string
}

/**
 * The top-bar search — was previously a decorative `<input>` with no
 * onChange at all. Searches across the three concrete, already-loaded
 * datasets that make sense for a global "find something" box: navigable
 * pages (by title), interbancaire operations (by reference/contrepartie),
 * and titres (by ISIN/émetteur/contrepartie). Selecting a result navigates
 * to the relevant page — it doesn't deep-link into a specific row within
 * that page's own filters, which would need each target page to accept a
 * "focus this record" prop; landing on the right page and letting the
 * page's own search/filters take it from there is the pragmatic first cut.
 */
export function GlobalSearch({ allowedPageIds, pageTitles, onNavigate }: GlobalSearchProps) {
  const { t } = useTranslation()
  const KIND_LABEL: Record<ResultKind, string> = {
    page: t('search.pages'),
    operation: t('search.operations'),
    titre: t('search.titres'),
  }
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState(false)
  const containerRef = useRef<HTMLDivElement>(null)
  const operations = useOperations()
  const titres = useTitres()

  useEffect(() => {
    if (!open) return
    function onPointerDown(event: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) setOpen(false)
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('mousedown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  const results = useMemo<SearchResult[]>(() => {
    const q = query.trim().toLowerCase()
    if (q.length < 2) return []

    const pageResults: SearchResult[] = allowedPageIds
      .filter((id) => (pageTitles[id] ?? '').toLowerCase().includes(q))
      .map((id) => ({ id: `page:${id}`, kind: 'page' as const, label: pageTitles[id], sublabel: 'Page', pageId: id }))

    const opResults: SearchResult[] = allowedPageIds.includes('emprunts')
      ? operations
          .filter((op) => op.reference.toLowerCase().includes(q) || op.contrepartieBic.toLowerCase().includes(q))
          .slice(0, 8)
          .map((op) => ({
            id: `op:${op.id}`,
            kind: 'operation' as const,
            label: op.reference,
            sublabel: `${op.sens.toUpperCase()} · ${op.contrepartieBic}`,
            pageId: 'emprunts',
          }))
      : []

    const titreResults: SearchResult[] = allowedPageIds.includes('portefeuille-titres')
      ? titres
          .filter(
            (t) =>
              t.codeIsin.toLowerCase().includes(q) ||
              t.emetteur.toLowerCase().includes(q) ||
              t.contrepartie.toLowerCase().includes(q),
          )
          .slice(0, 8)
          .map((t) => ({
            id: `titre:${t.id}`,
            kind: 'titre' as const,
            label: t.codeIsin || t.emetteur,
            sublabel: `${t.emetteur} · ${t.contrepartie}`,
            pageId: 'portefeuille-titres',
          }))
      : []

    return [...pageResults, ...opResults, ...titreResults].slice(0, 20)
  }, [query, allowedPageIds, pageTitles, operations, titres])

  const grouped = useMemo(() => {
    const groups = new Map<ResultKind, SearchResult[]>()
    for (const r of results) {
      const arr = groups.get(r.kind) ?? []
      arr.push(r)
      groups.set(r.kind, arr)
    }
    return groups
  }, [results])

  const handleSelect = (result: SearchResult) => {
    onNavigate(result.pageId)
    setQuery('')
    setOpen(false)
  }

  return (
    <div ref={containerRef} className="relative flex flex-1 justify-center">
      <label className="flex w-full max-w-md items-center gap-2 rounded-full border border-neutral-200 bg-neutral-50 px-4 py-1.5 text-[11px] text-neutral-500 focus-within:border-neutral-400">
        <SearchIcon className="h-3.5 w-3.5" />
        <input
          type="text"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value)
            setOpen(true)
          }}
          onFocus={() => setOpen(true)}
          placeholder={t('topbar.searchPlaceholder')}
          className="w-full bg-transparent text-neutral-700 outline-none placeholder:text-neutral-400"
        />
      </label>

      {open && query.trim().length >= 2 && (
        <div className="absolute top-[calc(100%+8px)] z-30 w-full max-w-md overflow-hidden rounded-lg border border-neutral-200 bg-white shadow-[0_8px_28px_rgba(17,17,17,0.14)] [animation:flash-in_0.15s_ease-out]">
          {results.length === 0 ? (
            <div className="px-3.5 py-4 text-center text-[10.5px] text-neutral-400">{t('search.noResults', { query })}</div>
          ) : (
            <div className="max-h-80 overflow-y-auto py-1">
              {Array.from(grouped.entries()).map(([kind, items]) => (
                <div key={kind}>
                  <div className="px-3.5 pb-1 pt-2 text-[9px] font-bold uppercase tracking-wide text-neutral-400">
                    {KIND_LABEL[kind]}
                  </div>
                  {items.map((r) => (
                    <button
                      key={r.id}
                      type="button"
                      onClick={() => handleSelect(r)}
                      className="flex w-full flex-col items-start px-3.5 py-1.5 text-left hover:bg-neutral-50"
                    >
                      <span className="text-[11px] font-medium text-neutral-800">{r.label}</span>
                      <span className="text-[10px] text-neutral-500">{r.sublabel}</span>
                    </button>
                  ))}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
