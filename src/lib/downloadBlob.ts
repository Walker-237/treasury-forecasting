/**
 * Triggers a browser download of a Blob — the one shared mechanism every
 * export/template-download in the app should go through (see
 * excelTemplateIO.ts and every `exportXToXlsx` in components/treasury and
 * lib/forecast, which previously each rolled their own `<a download>` click
 * or called `XLSX.writeFile`, which does the same thing internally).
 *
 * Why this needed unifying: a plain `<a download>` synthetic click can fail
 * completely silently — no thrown error, nothing to catch — when the page
 * runs inside a sandboxed iframe without download permission. That's exactly
 * how Power Apps hosts this Code App (see isPowerAppsEnvironment): the app
 * never runs top-level in a real browser tab there, only inside
 * apps.powerapps.com's player iframe. `window.open` — a full top-level
 * navigation in a NEW browsing context — survives that restriction in cases
 * where an in-frame anchor click doesn't, and if popups themselves are
 * blocked, the browser shows a visible "popup blocked" affordance instead of
 * nothing happening at all.
 *
 * Two things changed since the first version of this fix, both confirmed
 * live against the deployed Power Apps player:
 *
 * 1. Navigating that new window straight to a blob: URL carries no
 *    filename, so the browser falls back to the blob's own UUID
 *    ("00000000-0000-0000-0000-000000000000.xlsx") — fixed by injecting a
 *    real `<a download="…">` instead of navigating directly.
 *
 * 2. That still wasn't reliable: the download manager would show the
 *    CORRECT name on the first attempt, then fail with "Network issue",
 *    and only succeed on retry — back with the UUID name. blob: URLs are
 *    registered per browsing context; created in this document, handed to
 *    a *different* window via window.open, they don't reliably resolve
 *    there. So there's no blob: URL at all anymore for the Power Apps
 *    path — the Blob is read into a self-contained base64 `data:` URI
 *    first (FileReader, not fetch: a `data:` URI fetch is what CSP
 *    connect-src blocks here, per excelTemplateIO.ts's identical lesson —
 *    a *navigation* to one, which is what an <a download> click triggers,
 *    is a different thing CSP doesn't restrict). No cross-window lookup,
 *    nothing to revoke.
 *
 * Outside Power Apps (local dev, a standalone browser tab), the plain anchor
 * click on a blob: URL is used as before — same document, no cross-window
 * issue, and it's the more standard, unsurprising behavior there (starts the
 * download without leaving/adding a tab).
 */
import { isPowerAppsEnvironment } from './environment'
import { toastError, toastInfo } from './toast'

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result as string)
    reader.onerror = () => reject(reader.error ?? new Error('FileReader failed'))
    reader.readAsDataURL(blob)
  })
}

export async function downloadBlob(blob: Blob, filename: string): Promise<void> {
  try {
    if (isPowerAppsEnvironment()) {
      const dataUrl = await blobToDataUrl(blob)
      // Not using the 'noopener' window feature here: it forces window.open
      // to return null, which would leave nothing to inject the named
      // download link into. win.opener is nulled out by hand below instead,
      // once it's no longer needed, for the same reverse-tabnabbing
      // protection 'noopener' would have given.
      const win = window.open('', '_blank')
      if (!win) {
        toastError(
          `"${filename}" est prêt mais le téléchargement a été bloqué. Autorisez les fenêtres popup pour ce site, puis réessayez.`,
          { title: 'Téléchargement bloqué' },
        )
        return
      }
      const link = win.document.createElement('a')
      link.href = dataUrl
      link.download = filename
      win.document.body.appendChild(link)
      link.click()
      try {
        win.opener = null
      } catch {
        // Best-effort only — some browsers make this read-only; not worth failing the download over.
      }
      toastInfo(`"${filename}" s'ouvre dans un nouvel onglet.`, { title: 'Téléchargement' })
    } else {
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = filename
      document.body.appendChild(link)
      link.click()
      link.remove()
      setTimeout(() => URL.revokeObjectURL(url), 30_000)
    }
  } catch (err) {
    console.error('Download failed', filename, err)
    toastError(`Le téléchargement de "${filename}" a échoué.`, { title: 'Téléchargement' })
  }
}

/** Convenience wrapper for the common case: an in-memory .xlsx buffer. */
export async function downloadXlsxBuffer(buffer: ArrayBuffer | Uint8Array, filename: string): Promise<void> {
  const blob = new Blob([buffer as BlobPart], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
  await downloadBlob(blob, filename)
}
