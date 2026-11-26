import { useEffect, useState } from 'react'

/**
 * Drives "print this one item" actions: call `print(item)` from a row's
 * action menu, render `<PrintArea>{target && <ItemPrintView item={target} />}</PrintArea>`
 * once in the page, and the browser's print dialog opens automatically once
 * the target is in the DOM. See the `.print-area` / `@media print` rules in
 * index.css for how everything else gets hidden during printing.
 */
export function usePrint<T>() {
  const [target, setTarget] = useState<T | null>(null)

  useEffect(() => {
    if (!target) return
    // Let the print-area content commit to the DOM before opening the dialog.
    const id = window.setTimeout(() => window.print(), 50)
    return () => window.clearTimeout(id)
  }, [target])

  useEffect(() => {
    const onAfterPrint = () => setTarget(null)
    window.addEventListener('afterprint', onAfterPrint)
    return () => window.removeEventListener('afterprint', onAfterPrint)
  }, [])

  return { target, print: setTarget }
}
