# Treasury & Liquidity Forecasting

A treasury management application for a bank's treasury department. It replaces a workflow built on Excel workbooks and daily text exports: agencies submit their cash figures, the treasury team validates them, and the application consolidates everything into a cash-flow projection, cash tracking, funding and securities follow-up, regulatory documents and reports.

It is built as a **Power Apps Code App** (a React single-page app hosted by Microsoft Power Platform) that stores its data in **SharePoint lists**.

> **Demo data only.** This is a public version of an internship project. The organisation name, branding, people, agencies, amounts and platform identifiers are fictional or placeholders.

---

## Technologies

| Area | Technology |
|---|---|
| **UI** | React 19, TypeScript, Tailwind CSS 4 |
| **Build** | Vite 5 |
| **Platform** | Power Apps Code Apps, SharePoint Online connector, Office 365 Users connector, Power Automate |
| **Charts** | Recharts |
| **Excel** | ExcelJS (styled templates and exports), SheetJS (reading workbooks) |
| **PDF / printing** | jsPDF, jspdf-autotable, html2canvas-pro, print stylesheets |
| **Internationalisation** | i18next: French, English and Arabic (right-to-left) |
| **Testing / linting** | Vitest, oxlint |
| **Provisioning** | PowerShell scripts with PnP.PowerShell |

---

## Main features

### Cash-flow projection
- Weekly cash-flow matrix (operating, investing and financing flows) with a detailed daily cash plan.
- Agency submissions that the treasurer approves or rejects, with an audit trail.
- Excel import and export, and a printable general report.

### Forecasting (experimental)
- Seasonal weighted moving average, exponential smoothing, Holt-Winters and a business-day-aware model.
- Walk-forward backtest and fixed-horizon projection, on public FX data or a local treasury-plan export.
- These models are a test bench: they are not accurate enough yet to rely on for production decisions.

### Cash tracking
- Daily position per agency and currency, with cash limits, overrun detection and reminders.

### Funding, securities and regulatory follow-up
- BEAC facilities, borrowings from other institutions and amortisation schedules.
- Own and client securities portfolios, operations, repayments and reporting.
- Interbank operations, obligations register and reserve requirements calendar.
- MT320 documents with an electronic signature workflow.

### Administration
- Role-based access with built-in and custom roles, user and privilege management, activity journal.

---

## Getting started

**Prerequisites:** Node.js 20 or newer.

```bash
npm install
npm run dev      # development server
npm test         # unit tests
npm run build    # type-check and production build
```

Outside Power Apps the app uses local fallback accounts and local data. The values in `power.config.json` are placeholders: to deploy, replace them with your own environment, connections and SharePoint site. The Power Automate flow URLs in `src/lib/fileUploadFlow.ts` are left empty, so file upload and signature retrieval are disabled until you configure your own flows.

## Project structure

```
src/
  pages/                 one file per screen
  components/treasury/   shared treasury components and printable documents
  lib/                   state, business calculations and unit tests
    forecast/            forecasting models, backtest and horizon engines
  i18n/                  French, English and Arabic resources
scripts/                 PowerShell scripts that create the SharePoint lists
```

Code comments and domain terms are mostly in French.

## Authors

Bryan Dongmo Djouaka (Walker-237), with contributions from belx22.
