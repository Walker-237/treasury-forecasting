import { PageHeader } from '../components/treasury/PageHeader'
import { ReservesCalendarPanel } from '../components/treasury/ReservesCalendarPanel'

/** Dedicated sidebar page for the "Calendrier de constitution des réserves obligatoires" — see ReservesCalendarPanel for the actual table/form/import. */
export function ReservesCalendarPage() {
  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      <PageHeader title="Réserves obligatoires" badge="Trésorerie" />
      <ReservesCalendarPanel />
    </div>
  )
}
