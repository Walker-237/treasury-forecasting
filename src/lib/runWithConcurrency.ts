/**
 * Runs `worker` over every item in `items`, at most `limit` in flight at a
 * time — bounded enough to not trip a SharePoint connector's throttling on a
 * bulk action (import, bulk delete, …), high enough to not take forever.
 * Same pattern already used ad hoc in useCashFlowData.ts's bulk import and
 * JournalActivitePage.tsx's history wipe; pulled out here so a third/fourth
 * caller (bulk row deletion) doesn't reimplement it again.
 */
export async function runWithConcurrency<T>(items: readonly T[], limit: number, worker: (item: T) => Promise<void>): Promise<void> {
  let cursor = 0
  async function lane(): Promise<void> {
    while (cursor < items.length) {
      const item = items[cursor++]
      await worker(item)
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, lane))
}
