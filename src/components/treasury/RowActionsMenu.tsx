import { useState } from 'react'
import { Modal } from '../Modal'
import { MoreHorizontalIcon } from '../icons'

export interface RowAction {
  key: string
  label: string
  icon: (props: { className?: string }) => React.ReactElement
  tone?: 'default' | 'danger'
  disabled?: boolean
  onClick: () => void
}

interface RowActionsMenuProps {
  /** Shown as the modal's title, e.g. the row's name/reference — gives context once actions are no longer inline. */
  title: string
  actions: RowAction[]
}

/**
 * Replaces a row of separate action buttons with a single "⋮" (meatball)
 * button. Clicking it opens a modal listing every action as a full-width
 * row — used once a row has too many actions (edit, delete, details, print,
 * sign…) to keep as inline buttons without the table becoming unreadable.
 */
export function RowActionsMenu({ title, actions }: RowActionsMenuProps) {
  const [open, setOpen] = useState(false)

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label="Actions"
        className="flex h-6 w-6 items-center justify-center rounded border border-neutral-300 text-neutral-500 hover:bg-neutral-50 hover:text-neutral-800"
      >
        <MoreHorizontalIcon className="h-3.5 w-3.5" />
      </button>

      <Modal open={open} onClose={() => setOpen(false)} title={title} widthClassName="w-[320px]">
        <div className="flex flex-col gap-1">
          {actions.map((action) => {
            const Icon = action.icon
            return (
              <button
                key={action.key}
                type="button"
                disabled={action.disabled}
                onClick={() => {
                  setOpen(false)
                  action.onClick()
                }}
                className={`flex items-center gap-2.5 rounded px-2.5 py-2 text-left text-[11.5px] font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
                  action.tone === 'danger'
                    ? 'text-red-600 hover:bg-red-50'
                    : 'text-neutral-700 hover:bg-neutral-50'
                }`}
              >
                <Icon className="h-3.5 w-3.5 shrink-0" />
                {action.label}
              </button>
            )
          })}
        </div>
      </Modal>
    </>
  )
}
