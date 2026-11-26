import { describe, expect, it } from 'vitest'
import { computePeriodAverageBalance, type ReservePeriod } from './reservesCalendar'

function period(overrides: Partial<ReservePeriod> & Pick<ReservePeriod, 'debut' | 'fin'>): ReservePeriod {
  return {
    id: `p-${overrides.debut}`,
    annee: 2026,
    numero: 1,
    datesArretesComptables: '',
    montant: 0,
    ...overrides,
  }
}

describe('computePeriodAverageBalance', () => {
  it('runs a cumulative average within a single période', () => {
    // d1=500M, d2=475M, d3=525M -> a1=500M, a2=(500+475)/2, a3=(500+475+525)/3
    const dates = ['2026-02-01', '2026-02-02', '2026-02-03']
    const balances = [500_000_000, 475_000_000, 525_000_000]
    const periods = [period({ debut: '2026-02-01', fin: '2026-05-01' })]

    const result = computePeriodAverageBalance(dates, balances, periods)

    expect(result[0]).toBe(500_000_000)
    expect(result[1]).toBe((500_000_000 + 475_000_000) / 2)
    expect(result[2]).toBe((500_000_000 + 475_000_000 + 525_000_000) / 3)
  })

  it('resets the running average when a new période starts', () => {
    const dates = ['2026-02-01', '2026-02-02', '2026-05-02', '2026-05-03']
    const balances = [500_000_000, 475_000_000, 900_000_000, 800_000_000]
    const periods = [
      period({ id: 'p1', debut: '2026-02-01', fin: '2026-05-01' }),
      period({ id: 'p2', debut: '2026-05-02', fin: '2026-08-01' }),
    ]

    const result = computePeriodAverageBalance(dates, balances, periods)

    expect(result[0]).toBe(500_000_000)
    expect(result[1]).toBe((500_000_000 + 475_000_000) / 2)
    // New période starts on 05-02 — average restarts from that day's balance alone.
    expect(result[2]).toBe(900_000_000)
    expect(result[3]).toBe((900_000_000 + 800_000_000) / 2)
  })

  it('treats a gap with no covering période as its own separate run', () => {
    const dates = ['2026-01-30', '2026-01-31', '2026-02-01', '2026-02-02']
    const balances = [100, 200, 500_000_000, 475_000_000]
    const periods = [period({ id: 'p1', debut: '2026-02-01', fin: '2026-05-01' })]

    const result = computePeriodAverageBalance(dates, balances, periods)

    // Days before the période starts have no covering période — averaged among themselves.
    expect(result[0]).toBe(100)
    expect(result[1]).toBe((100 + 200) / 2)
    // Période start resets the run, unaffected by the uncovered days before it.
    expect(result[2]).toBe(500_000_000)
    expect(result[3]).toBe((500_000_000 + 475_000_000) / 2)
  })
})
