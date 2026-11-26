import { describe, expect, it } from 'vitest'
import {
  cleRole,
  estRoleIntegre,
  fusionnerPrivileges,
  nomCanonique,
  ordonnerRoles,
  pagesDepuisTexte,
  pagesVersTexte,
  validerNomRole,
} from './roles'

const PAGES = ['dashboard', 'projection', 'obligations', 'devise', 'gestion-privileges']
const DEFAUTS = {
  SuperTresorier: PAGES,
  Administrateur: ['dashboard', 'devise'],
  Tresorier: ['dashboard', 'obligations'],
  Agent: ['dashboard'],
  Controleur: ['dashboard', 'devise'],
}

describe('noms de rôles', () => {
  it('ignore accents, casse et espaces multiples', () => {
    expect(cleRole('  Trésorier  ')).toBe('tresorier')
    expect(cleRole('CONTRÔLEUR')).toBe('controleur')
    expect(estRoleIntegre('trésorier')).toBe(true)
    expect(estRoleIntegre('Comptable')).toBe(false)
  })

  it('ramène un rôle intégré à son nom canonique, garde les autres tels quels', () => {
    expect(nomCanonique(' tresorier ')).toBe('Tresorier')
    expect(nomCanonique('Chef  de   caisse')).toBe('Chef de caisse')
  })

  it('accepte un nom nouveau et propre', () => {
    expect(validerNomRole('Chef de caisse', ['Administrateur', 'Agent'])).toBeNull()
  })

  it('refuse un nom trop court, trop long ou contenant un séparateur', () => {
    expect(validerNomRole(' A ', [])).toMatch(/au moins/)
    expect(validerNomRole('x'.repeat(41), [])).toMatch(/dépasser/)
    expect(validerNomRole('Chef, adjoint', [])).toMatch(/ne peut pas contenir/)
    expect(validerNomRole('a|b', [])).toMatch(/ne peut pas contenir/)
  })

  it('refuse un doublon, rôles intégrés compris, sans tenir compte des accents ni de la casse', () => {
    expect(validerNomRole('trésorier', ['Administrateur', 'Tresorier'])).toBe('Un rôle porte déjà ce nom.')
    expect(validerNomRole('CHEF DE CAISSE', ['Chef de caisse'])).toBe('Un rôle porte déjà ce nom.')
  })

  it('ordonne : Super Trésorier, autres intégrés, puis personnalisés alphabétiques', () => {
    expect(
      ordonnerRoles(['Zèbre', 'Controleur', 'Comptable', 'Agent', 'Administrateur', 'Tresorier', 'SuperTresorier']),
    ).toEqual(['SuperTresorier', 'Administrateur', 'Tresorier', 'Agent', 'Controleur', 'Comptable', 'Zèbre'])
  })
})

describe('colonne Pages', () => {
  it('écrit les ids séparés par des virgules, sans doublon', () => {
    expect(pagesVersTexte(['dashboard', 'devise', 'dashboard'])).toBe('dashboard,devise')
    expect(pagesVersTexte([])).toBe('')
  })

  it('relit la colonne en ignorant les ids inconnus et les séparateurs variés', () => {
    expect(pagesDepuisTexte('dashboard, devise;page-disparue\nobligations', PAGES)).toEqual(['dashboard', 'devise', 'obligations'])
    expect(pagesDepuisTexte('', PAGES)).toEqual([])
    expect(pagesDepuisTexte(undefined, PAGES)).toEqual([])
  })
})

describe('fusionnerPrivileges', () => {
  it('sans ligne enregistrée, les rôles intégrés gardent leurs valeurs par défaut', () => {
    const { privileges, ids } = fusionnerPrivileges(DEFAUTS, [], PAGES)
    expect(privileges.Tresorier).toEqual(['dashboard', 'obligations'])
    expect(ids.size).toBe(0)
  })

  it('une ligne remplace le défaut d’un rôle intégré et en garde l’identifiant', () => {
    const { privileges, ids } = fusionnerPrivileges(DEFAUTS, [{ id: '7', role: 'tresorier', pages: ['devise'] }], PAGES)
    expect(privileges.Tresorier).toEqual(['devise'])
    expect(ids.get('Tresorier')).toBe('7')
  })

  it('une ligne inconnue crée un rôle personnalisé, limité aux pages qui existent', () => {
    const { privileges } = fusionnerPrivileges(DEFAUTS, [{ id: '9', role: 'Chef de caisse', pages: ['dashboard', 'obligations', 'page-disparue'] }], PAGES)
    expect(privileges['Chef de caisse']).toEqual(['dashboard', 'obligations'])
    expect(Object.keys(privileges)).toContain('Agent')
  })

  it('le Super Trésorier garde toutes les pages quoi qu’une ligne enregistrée en dise', () => {
    const { privileges } = fusionnerPrivileges(DEFAUTS, [{ id: '1', role: 'SuperTresorier', pages: ['dashboard'] }], PAGES)
    expect(privileges.SuperTresorier).toEqual(PAGES)
  })

  it('deux lignes pour le même rôle : la dernière l’emporte', () => {
    const { privileges, ids } = fusionnerPrivileges(
      DEFAUTS,
      [
        { id: '3', role: 'Agent', pages: ['dashboard'] },
        { id: '5', role: 'Agent', pages: ['projection'] },
      ],
      PAGES,
    )
    expect(privileges.Agent).toEqual(['projection'])
    expect(ids.get('Agent')).toBe('5')
  })

  it('ne modifie pas les valeurs par défaut fournies', () => {
    fusionnerPrivileges(DEFAUTS, [{ role: 'Agent', pages: ['devise'] }], PAGES)
    expect(DEFAUTS.Agent).toEqual(['dashboard'])
  })
})
