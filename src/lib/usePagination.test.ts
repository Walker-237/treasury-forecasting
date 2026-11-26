import { describe, expect, it } from 'vitest'
import { OPTIONS_TAILLE_PAGE, SHOW_ALL, ecrireTaillePage, lireTaillePage, tailleValide } from './usePagination'

/** Un stockage en mémoire, pour ne pas dépendre du navigateur. */
function faux(initial: Record<string, string> = {}) {
  const donnees = { ...initial }
  return {
    donnees,
    getItem: (k: string) => (k in donnees ? donnees[k] : null),
    setItem: (k: string, v: string) => {
      donnees[k] = v
    },
  }
}

describe('tailleValide', () => {
  it('reprend une des tailles proposées, ou « Tout »', () => {
    for (const n of OPTIONS_TAILLE_PAGE) expect(tailleValide(n, 10)).toBe(n)
    expect(tailleValide(String(25), 10)).toBe(25)
    expect(tailleValide(SHOW_ALL, 10)).toBe(SHOW_ALL)
    expect(tailleValide(String(SHOW_ALL), 10)).toBe(SHOW_ALL)
  })

  it('retombe sur le défaut pour tout le reste : vide, texte, taille retirée, négatif', () => {
    expect(tailleValide(null, 25)).toBe(25)
    expect(tailleValide(undefined, 25)).toBe(25)
    expect(tailleValide('', 25)).toBe(25)
    expect(tailleValide('beaucoup', 25)).toBe(25)
    expect(tailleValide(20, 25)).toBe(25) // ancienne option [20, 40, 80]
    expect(tailleValide(-5, 25)).toBe(25)
    expect(tailleValide(0, 25)).toBe(25)
    expect(tailleValide(Number.NaN, 25)).toBe(25)
  })
})

describe('lireTaillePage / ecrireTaillePage', () => {
  it('donne le défaut tant que rien n’a été choisi', () => {
    expect(lireTaillePage('obligations', 20, faux())).toBe(20)
  })

  it('mémorise le choix, page par page', () => {
    const s = faux()
    ecrireTaillePage('journal', 10, s)
    ecrireTaillePage('emprunts', 50, s)
    expect(lireTaillePage('journal', 25, s)).toBe(10)
    expect(lireTaillePage('emprunts', 25, s)).toBe(50)
    expect(lireTaillePage('autre-page', 25, s)).toBe(25)
  })

  it('mémorise aussi « Tout »', () => {
    const s = faux()
    ecrireTaillePage('journal', SHOW_ALL, s)
    expect(lireTaillePage('journal', 10, s)).toBe(SHOW_ALL)
  })

  it('ignore une valeur enregistrée devenue invalide', () => {
    const s = faux({ 'treasury-page-size:journal': '17' })
    expect(lireTaillePage('journal', 25, s)).toBe(25)
  })

  it('sans stockage, ou avec un stockage qui plante, ne casse rien', () => {
    expect(lireTaillePage('journal', 25, null)).toBe(25)
    expect(() => ecrireTaillePage('journal', 10, null)).not.toThrow()
    const casse = {
      getItem: () => {
        throw new Error('bloqué')
      },
      setItem: () => {
        throw new Error('quota')
      },
    }
    expect(lireTaillePage('journal', 25, casse)).toBe(25)
    expect(() => ecrireTaillePage('journal', 10, casse)).not.toThrow()
  })
})
