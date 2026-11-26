import { useEffect, useState } from 'react'
import { loadEditHistoryEntries } from './editHistoryLoader'
import type { EditRecord } from './types'

/**
 * Read-only view of the full cash-flow edit audit trail, for the admin
 * "Journal d'activité" page. Unlike useCashFlowData, this doesn't also load
 * AIM/titres/interbancaire data or expose a write path — it only needs the
 * history itself.
 */
export function useEditHistoryLog() {
  const [history, setHistory] = useState<EditRecord[]>([])
  const [isLoading, setIsLoading] = useState(true)

  useEffect(() => {
    let cancelled = false
    loadEditHistoryEntries().then((entries) => {
      if (cancelled) return
      setHistory(entries)
      setIsLoading(false)
    })
    return () => {
      cancelled = true
    }
  }, [])

  return { history, isLoading }
}
