import type { ReactNode } from 'react'

/** Wraps printable content — see usePrint.ts and the `.print-area` rules in index.css. */
export function PrintArea({ children }: { children: ReactNode }) {
  return <div className="print-area">{children}</div>
}
