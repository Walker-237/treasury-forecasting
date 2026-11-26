import { useEffect, useMemo, useState } from 'react'

/** Sentinel "page size" meaning "show everything" — passed as a pageSize value, it just makes the slice below cover the whole array. */
export const SHOW_ALL = Number.MAX_SAFE_INTEGER

/** Les tailles de page proposées partout ; « Tout » (SHOW_ALL) est toujours offert en plus. */
export const OPTIONS_TAILLE_PAGE: readonly number[] = [10, 25, 50, 100]

const PREFIXE_STOCKAGE = 'treasury-page-size:'

/**
 * Une taille de page enregistrée n'est reprise que si elle est encore proposée (ou « Tout ») ; toute autre
 * valeur — vide, texte, ancienne option retirée, valeur corrompue — retombe sur le défaut de la page plutôt
 * que de casser l'affichage.
 */
export function tailleValide(valeur: unknown, defaut: number, options: readonly number[] = OPTIONS_TAILLE_PAGE): number {
  if (valeur === null || valeur === undefined || valeur === '') return defaut
  const n = typeof valeur === 'number' ? valeur : Number(valeur)
  return Number.isFinite(n) && (options.includes(n) || n === SHOW_ALL) ? n : defaut
}

type Stockage = Pick<Storage, 'getItem' | 'setItem'>

function stockageNavigateur(): Stockage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage
  } catch {
    // Accès au stockage refusé (navigation privée, iframe sans droit) : la taille ne sera simplement pas mémorisée.
    return null
  }
}

/** La taille choisie pour cette page, ou `defaut`. */
export function lireTaillePage(cle: string, defaut: number, stockage: Stockage | null = stockageNavigateur()): number {
  if (!stockage) return defaut
  try {
    return tailleValide(stockage.getItem(PREFIXE_STOCKAGE + cle), defaut)
  } catch {
    return defaut
  }
}

export function ecrireTaillePage(cle: string, taille: number, stockage: Stockage | null = stockageNavigateur()): void {
  if (!stockage) return
  try {
    stockage.setItem(PREFIXE_STOCKAGE + cle, String(taille))
  } catch {
    // Quota dépassé ou stockage bloqué : la taille reste valable pour la session.
  }
}

export interface UsePaginationResult<T> {
  page: number
  pageCount: number
  pageSize: number
  setPage: (page: number) => void
  setPageSize: (size: number) => void
  pageItems: T[]
  totalCount: number
  /** 1-based index of the first item on the current page, 0 when empty. */
  rangeStart: number
  /** 1-based index of the last item on the current page, 0 when empty. */
  rangeEnd: number
}

/**
 * Slices `items` into pages, clamping the current page when the data set shrinks (filter, delete, page-size change).
 *
 * `pageKey` identifie la page (ou le tableau) : la taille choisie y est mémorisée dans localStorage et
 * reprise à la visite suivante, page par page — choisir 10 lignes ici ne change rien ailleurs. Sans
 * `pageKey`, la taille n'est pas mémorisée. `initialPageSize` reste le défaut tant qu'aucun choix n'a été fait.
 */
export function usePagination<T>(items: readonly T[], initialPageSize = 10, pageKey?: string): UsePaginationResult<T> {
  const [page, setPageRaw] = useState(1)
  const [pageSize, setPageSizeRaw] = useState(() => (pageKey ? lireTaillePage(pageKey, initialPageSize) : initialPageSize))

  const totalCount = items.length
  const pageCount = Math.max(1, Math.ceil(totalCount / pageSize))
  const clampedPage = Math.min(page, pageCount)

  useEffect(() => {
    if (page !== clampedPage) setPageRaw(clampedPage)
  }, [clampedPage, page])

  const pageItems = useMemo(() => {
    const start = (clampedPage - 1) * pageSize
    return items.slice(start, start + pageSize)
  }, [items, clampedPage, pageSize])

  return {
    page: clampedPage,
    pageCount,
    pageSize,
    setPage: (p) => setPageRaw(Math.min(Math.max(1, p), pageCount)),
    setPageSize: (size) => {
      setPageSizeRaw(size)
      setPageRaw(1)
      if (pageKey) ecrireTaillePage(pageKey, size)
    },
    pageItems,
    totalCount,
    rangeStart: totalCount === 0 ? 0 : (clampedPage - 1) * pageSize + 1,
    rangeEnd: Math.min(clampedPage * pageSize, totalCount),
  }
}
