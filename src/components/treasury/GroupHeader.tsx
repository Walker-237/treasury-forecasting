interface GroupHeaderProps {
  label: string
  rowSpan: number
}

export function GroupHeader({ label, rowSpan }: GroupHeaderProps) {
  return (
    <div
      className="sticky left-0 z-10 flex items-center justify-center break-words border border-neutral-300 bg-white px-1.5 text-center text-[10px] font-bold uppercase leading-tight tracking-wide text-neutral-900"
      style={{ gridRow: `span ${rowSpan}`, gridColumn: 1 }}
    >
      {label}
    </div>
  )
}