'use client'

import { X } from 'lucide-react'
import { FOCUS } from './rota-styles'

// Shows after a successful assign that closed select mode, so the operator
// sees what happened.
export default function RotaToast({ toast, onDismiss }) {
  return (
    <div key={toast.id} data-toast-id={toast.id} className={`fixed bottom-[calc(1rem+var(--phone-bar,0px))] right-4 z-40 max-w-md rounded-xl px-4 py-3 text-sm font-medium shadow-lg max-md:left-4 ${
      toast.kind === 'error' ? 'bg-tone-rose text-tone-rose-ink' :
      toast.kind === 'warning' ? 'bg-tone-apricot text-tone-apricot-ink' :
      'bg-tone-mint text-tone-mint-ink'
    }`}>
      <div className="flex items-start justify-between gap-3">
        <span>{toast.message}</span>
        <button type="button" onClick={onDismiss} aria-label="Dismiss this message" className={`-m-2 grid h-9 w-9 shrink-0 place-items-center rounded-lg max-md:-m-3 max-md:h-11 max-md:w-11 ${FOCUS}`}>
          <X size={16} aria-hidden="true" />
        </button>
      </div>
    </div>
  )
}
