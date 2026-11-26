interface WeekendCellProps {
  dark?: boolean
}

export function WeekendCell({ dark = false }: WeekendCellProps) {
  return (
    <div
      className={`flex flex-col items-center justify-center gap-0 px-1 py-1 text-center ${
        dark ? 'border border-black bg-neutral-900' : 'border border-neutral-200 bg-neutral-100'
      }`}
    >
      <span className={`text-[9px] font-medium ${dark ? 'text-neutral-400' : 'text-neutral-400'}`}>Reporté</span>
    </div>
  )
}