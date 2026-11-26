/**
 * Local-dev mock data, shaped exactly like the generated SharePoint Read
 * models so it can flow through the same recordToXxx() mappers the real
 * data hooks already use — the mapping logic stays single-sourced, only the
 * origin of the records differs (see lib/environment.ts).
 */

import type { Tresorerie_HistoriqueRead } from '../generated/models/Tresorerie_HistoriqueModel'
import type { Tresorerie_Soumissions_AgencesRead } from '../generated/models/Tresorerie_Soumissions_AgencesModel'
import { ROW_LABEL_BY_ID } from '../components/treasury/mockData'

function isoDaysAgo(days: number): string {
  const d = new Date()
  d.setDate(d.getDate() - days)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function isoDateTimeDaysAgo(days: number): string {
  const d = new Date()
  d.setDate(d.getDate() - days)
  return d.toISOString()
}

const MOCK_ROW_IDS = Object.keys(ROW_LABEL_BY_ID)

/**
 * Both lists' columns are plain text on the live SharePoint lists (generic
 * field_N internal names, not typed Person/Choice/Number columns) — see
 * rbac.ts's recordToUser comment for how that was confirmed. Historique:
 * field_1=LigneId, field_2=DateMouvement, field_3=AncienneValeur (number),
 * field_4=NouvelleValeur (text), field_5=ModifiePar, field_6=ModifieLe.
 */

/** A small, plausible set of past edits across a few rows/dates — enough to make the cash-flow matrix non-empty locally without a real SharePoint connection. */
export function mockHistoriqueRecords(): Tresorerie_HistoriqueRead[] {
  const amounts = [12_500_000, 8_750_000, 21_300_000, 4_200_000, 15_600_000, 9_900_000]
  return MOCK_ROW_IDS.slice(0, 6).map((rowId, index) => ({
    ID: index + 1,
    Title: `${rowId}:${isoDaysAgo(6 - index)}`,
    field_1: rowId,
    field_2: isoDaysAgo(6 - index),
    field_3: 0,
    field_4: String(amounts[index]),
    field_5: 'Démo locale',
    field_6: isoDateTimeDaysAgo(6 - index),
    Created: isoDateTimeDaysAgo(6 - index),
  }))
}

// Soumissions_Agences: field_1=AgenceUnite, field_2=LigneId, field_3=DateMouvement,
// field_4=MontantPropose (text), field_5=Statut, field_6=SaisiePar, field_7=DateSaisie,
// field_8=ValidePar, field_9=DateValidation, field_10=Commentaire.
/** A few agency submissions spanning all three statuses, for local previews of Saisie agences / Validation trésorerie. */
export function mockSoumissionsRecords(): Tresorerie_Soumissions_AgencesRead[] {
  const rows = MOCK_ROW_IDS.slice(0, 3)
  const statuses: { value: 'En Attente' | 'Valide' | 'Rejete'; id: number }[] = [
    { value: 'En Attente', id: 1 },
    { value: 'Valide', id: 2 },
    { value: 'Rejete', id: 3 },
  ]

  return rows.map((rowId, index) => {
    const status = statuses[index % statuses.length]
    return {
      ID: index + 1,
      Title: `Agence Démo - ${rowId} - ${isoDaysAgo(index + 1)}`,
      field_1: `Agence Démo ${index + 1}`,
      field_2: rowId,
      field_3: isoDaysAgo(index + 1),
      field_4: String(5_000_000 * (index + 1)),
      field_5: status.value,
      field_6: 'Agent démo',
      field_7: isoDateTimeDaysAgo(index + 1),
      field_8: status.value === 'Valide' ? 'Trésorier démo' : undefined,
      field_9: status.value === 'Valide' ? isoDateTimeDaysAgo(index) : undefined,
      field_10: status.value === 'Rejete' ? 'Montant à vérifier\n\n[Motif du rejet] Justificatif manquant' : undefined,
    }
  })
}
