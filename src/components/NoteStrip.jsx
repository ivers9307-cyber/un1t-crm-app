// One line of news above a list: a problem (rose) or something to know
// (apricot). With `onDismiss` it gets a close button.
import { AlertCircle, X } from 'lucide-react'

const TONES = {
  rose: 'bg-tone-rose text-tone-rose-ink',
  apricot: 'bg-tone-apricot text-tone-apricot-ink',
}

export default function NoteStrip({ tone = 'rose', onDismiss, dismissLabel = 'Dismiss', className = '', children }) {
  return (
    <div role={tone === 'rose' ? 'alert' : 'status'} className={`flex items-start gap-2 rounded-lg p-3 text-sm ${TONES[tone]} ${className}`}>
      <AlertCircle size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
      <div className="min-w-0 flex-1 break-words">{children}</div>
      {onDismiss && (
        <button type="button" onClick={onDismiss} aria-label={dismissLabel} className="-my-3 -mr-3 grid h-11 w-11 shrink-0 place-items-center">
          <X size={16} aria-hidden="true" />
        </button>
      )}
    </div>
  )
}
