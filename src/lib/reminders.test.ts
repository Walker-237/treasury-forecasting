import { describe, expect, it } from 'vitest'
import { buildOperationLink, buildReminderPayload } from './reminders'
import type { OperationInterbancaire } from './interbancaire'
import type { AppUser } from './rbac'

const op = {
  id: '42',
  sens: 'pib',
  reference: 'PIB516/DEMOGALX/26',
  contrepartieBic: 'DEMOGALX',
  currency: 'XAF',
  montant: 1_000_000,
  signedSlots: ['autorisation'],
} as unknown as OperationInterbancaire

const user = (overrides: Partial<AppUser>): AppUser => ({
  id: overrides.email ?? 'x',
  email: 'x@bank.com',
  displayName: 'X',
  role: 'Tresorier',
  actif: true,
  ...overrides,
})

describe('buildOperationLink', () => {
  it('appends op with & when the link already has a query string', () => {
    expect(buildOperationLink('https://a/play?tenantId=t', '42')).toBe('https://a/play?tenantId=t&op=42')
  })
  it('appends op with ? otherwise', () => {
    expect(buildOperationLink('https://a/play', '42')).toBe('https://a/play?op=42')
  })
})

describe('buildReminderPayload', () => {
  const users = [
    user({ email: 'Verif@bank.com', signerActor: 'verificateur' }),
    user({ email: 'verif2@bank.com', signerActor: 'verificateur' }),
    user({ email: 'verif@bank.com', signerActor: 'verificateur' }),
    user({ email: 'off@bank.com', signerActor: 'back-office', actif: false }),
    user({ email: 'admin@bank.com', role: 'Administrateur', signerActor: 'back-office' }),
    user({ email: 'op@bank.com', signerActor: 'operateur' }),
  ]
  const { payload, slotsWithoutRecipient } = buildReminderPayload(op, users, 'https://a/play?tenantId=t')

  it('groups active Trésoriers by pending slot, excluding Opérateur and signed slots', () => {
    expect(payload.destinataires).toEqual([
      { colonne: 'VerificateurSignataire', libelle: expect.any(String), emails: 'verif@bank.com;verif2@bank.com' },
    ])
  })
  it('reports pending slots nobody can be reminded for (inactive users and Administrateurs excluded)', () => {
    expect(slotsWithoutRecipient).toEqual(['back-office'])
  })
  it('fills the operation fields and deep link', () => {
    expect(payload.operationId).toBe(42)
    expect(payload.reference).toBe('PIB516/DEMOGALX/26')
    expect(payload.lien).toBe('https://a/play?tenantId=t&op=42')
    expect(payload.resume).toContain('PIB — DEMOGALX')
  })
})
