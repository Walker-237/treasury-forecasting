import { describe, expect, it } from 'vitest'
import { weeksInMonth } from './mockData'

describe('weeksInMonth', () => {
  it('is NOT always 4 — most months need 5 or even 6 Monday-aligned weeks', () => {
    // Ground truth computed independently against the actual 2026 calendar.
    const expected: Record<number, number> = {
      0: 5, // January — starts Thursday
      1: 5, // February — starts Sunday
      2: 6, // March — starts Sunday, 31 days
      3: 5, // April
      4: 5, // May
      5: 5, // June
      6: 5, // July — the case reported: 27-31 July fall in week 5
      7: 6, // August — starts Saturday, 31 days
      8: 5, // September
      9: 5, // October
      10: 6, // November — starts Sunday
      11: 5, // December
    }
    for (const [month, count] of Object.entries(expected)) {
      expect(weeksInMonth(2026, Number(month))).toBe(count)
    }
  })

  it('July 2026 specifically needs a 5th week to reach 27-31 July (the reported bug)', () => {
    expect(weeksInMonth(2026, 6)).toBe(5)
  })

  it('can need exactly 4 weeks — a 28-day February starting on a Monday', () => {
    expect(weeksInMonth(2027, 1)).toBe(4)
  })
})
