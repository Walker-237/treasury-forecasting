import type { ReactNode } from 'react'
import { SidePanel } from './SidePanel'

interface ModalProps {
  open: boolean
  onClose: () => void
  title: string
  children: ReactNode
  widthClassName?: string
}

/**
 * Every dialog in the app — forms, confirmations, the signature panel —
 * renders as a right-side sliding panel rather than a centered popup, so
 * `Modal` is kept only as the familiar name at ~9 call sites and delegates
 * entirely to `SidePanel`, the actual implementation. Change the panel's
 * look in one place (SidePanel.tsx) and every dialog picks it up.
 */
export function Modal({ open, onClose, title, children, widthClassName = 'w-[420px]' }: ModalProps) {
  return (
    <SidePanel open={open} onClose={onClose} title={title} widthClassName={widthClassName}>
      {children}
    </SidePanel>
  )
}
