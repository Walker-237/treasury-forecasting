import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import * as path from 'path'

// https://vite.dev/config/
export default defineConfig({
  base: './',
  server: {
    host: true,
    port: 5173,
  },
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  build: {
    outDir: 'dist',
    assetsDir: 'assets',
    emptyOutDir: true,
    // Brand images load as separate files against an authenticated
    // Power Platform domain that plain <img> requests can't attach a
    // token to (confirmed via imageDiagnostics.ts — every single one
    // 404s in the deployed app while the JS/CSS bundle, fetched through
    // the player's own authenticated loader, loads fine). Inlining them
    // as base64 into that same already-working bundle sidesteps the
    // problem entirely.
    //
    // The bundled .xlsx bank templates (aimTemplateIO/mt320TemplateIO/
    // otherInstitutionTemplateIO/recapTemplateIO/titresTemplateIO) hit the
    // exact same wall, just with a different symptom: the deployed player
    // serves them from a "storageproxy" host that its own CSP connect-src
    // never allowlisted, so loadTemplateWorkbook's fetch() is blocked
    // outright ("Refused to connect... violates the document's Content
    // Security Policy") — confirmed live for Recapitulatif_PIB and
    // Portefeuille_titres, works fine locally where there's no such CSP.
    // Same fix applies: inline them as base64 into the already-loading
    // bundle so there's no separate request to that domain at all — a
    // fetch() against a data: URI isn't a "connection" a browser's CSP
    // connect-src restricts. Capped above the largest template
    // (MT320_PIB_template, ~175KB).
    assetsInlineLimit: (filePath: string, content: Buffer) => {
      if (/\.(png|jpe?g|svg|gif|webp)$/i.test(filePath)) return content.length < 100_000
      if (/\.xlsx$/i.test(filePath)) return content.length < 250_000
      return undefined
    },
  },
  test: {
    // @microsoft/power-apps ships a relative export specifier missing its
    // .js extension (dist/data/index.js -> './multiSelectPicklistUtils'),
    // which vite build's bundling tolerates but Vitest's stricter Node-ESM
    // resolution rejects with "Cannot find module". Forcing it through
    // Vite's own transform pipeline (instead of being externalized to raw
    // Node resolution) sidesteps the bug without touching node_modules.
    server: {
      deps: {
        inline: [/@microsoft\/power-apps/],
      },
    },
  },
})
