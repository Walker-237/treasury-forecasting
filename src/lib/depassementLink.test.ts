import { describe, expect, it } from 'vitest'
import { construireLienDepassement, lireLienDepassement } from './depassementLink'

const APP = 'https://apps.powerapps.com/play/e/Default-x/a/abc?tenantId=t'

describe('construireLienDepassement', () => {
  it('ajoute dep et date au lien de l’application, avec ou sans requête déjà présente', () => {
    expect(construireLienDepassement(APP, '00001', '2026-09-23')).toBe(`${APP}&dep=00001&date=2026-09-23`)
    expect(construireLienDepassement('https://x.test/app', '00006', '2026-09-23')).toBe('https://x.test/app?dep=00006&date=2026-09-23')
  })
})

describe('lireLienDepassement', () => {
  it('relit un lien produit par construireLienDepassement, depuis une URL', () => {
    const lien = construireLienDepassement('https://x.test/app', '00001', '2026-09-23')
    expect(lireLienDepassement(new URL(lien).searchParams)).toEqual({ code: '00001', date: '2026-09-23' })
  })

  it('lit aussi les paramètres que Power Apps expose sous forme d’objet', () => {
    expect(lireLienDepassement({ dep: '00047', date: '2026-01-05', tenantId: 't' })).toEqual({ code: '00047', date: '2026-01-05' })
  })

  it('complète un code amputé de ses zéros (un tableur les fait sauter)', () => {
    expect(lireLienDepassement({ dep: '6', date: '2026-09-23' })).toEqual({ code: '00006', date: '2026-09-23' })
  })

  it('refuse un lien incomplet ou invalide plutôt que d’ouvrir une autre agence', () => {
    expect(lireLienDepassement({ dep: '00001' })).toBeNull()
    expect(lireLienDepassement({ date: '2026-09-23' })).toBeNull()
    expect(lireLienDepassement({})).toBeNull()
    expect(lireLienDepassement({ dep: 'ABC', date: '2026-09-23' })).toBeNull()
    expect(lireLienDepassement({ dep: '123456', date: '2026-09-23' })).toBeNull()
    expect(lireLienDepassement({ dep: '00001', date: '23/09/2026' })).toBeNull()
  })

  it('refuse une date qui n’existe pas au calendrier', () => {
    expect(lireLienDepassement({ dep: '00001', date: '2026-02-30' })).toBeNull()
    expect(lireLienDepassement({ dep: '00001', date: '2026-13-01' })).toBeNull()
    expect(lireLienDepassement({ dep: '00001', date: '2026-02-28' })).not.toBeNull()
  })
})
