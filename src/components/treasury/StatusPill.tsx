import { LockIcon } from '../icons'

type StatusKind = 'online' | 'locked'

interface StatusPillProps {
  status: StatusKind
  /** Libellé personnalisé ; les libellés de marque sont utilisés par défaut. */
  label?: string
}

/**
 * Pastille de statut du système Demo Bank (design system §8.2 et §10).
 *
 * Deux états seulement, et leur vocabulaire est verrouillé : point vert +
 * « EN LIGNE » pour un service disponible, cadenas gris + « CONNEXION
 * REQUISE » pour un service derrière authentification. Cette paire est
 * employée telle quelle sur tout l'écosystème (portail Digit'Afreeland,
 * site institutionnel) : elle se traite comme un composant, pas comme une
 * mise en forme ponctuelle.
 */
export function StatusPill({ status, label }: StatusPillProps) {
  if (status === 'online') {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full border border-neutral-200 bg-white px-2 py-0.5 text-[9px] font-bold uppercase tracking-wide text-neutral-700">
        <span className="h-1.5 w-1.5 rounded-full bg-status-online [animation:dot-pulse_2.4s_ease-in-out_infinite]" aria-hidden />
        {label ?? 'En ligne'}
      </span>
    )
  }

  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-neutral-200 bg-neutral-50 px-2 py-0.5 text-[9px] font-bold uppercase tracking-wide text-status-locked">
      <LockIcon className="h-2.5 w-2.5" aria-hidden />
      {label ?? 'Connexion requise'}
    </span>
  )
}
