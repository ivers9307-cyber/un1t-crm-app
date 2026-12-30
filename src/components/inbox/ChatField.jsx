// MSGLIST.1 — the message box and the round Send button, shared by the WhatsApp
// and Instagram composers.
import { ArrowUp, Loader2 } from 'lucide-react'

export function ChatField(props) {
  return (
    <input
      type="text"
      aria-label="Message"
      className="min-h-[46px] min-w-0 flex-1 rounded-full border border-un1t-border bg-un1t-bg px-4 text-base text-un1t-text placeholder:text-un1t-subtle focus:border-un1t-accent focus:outline-none"
      {...props}
    />
  )
}

export function SendButton({ sending, disabled, type = 'button', onClick }) {
  return (
    <button
      type={type}
      onClick={onClick}
      disabled={disabled || sending}
      aria-label={sending ? 'Sending' : 'Send'}
      title="Send"
      className="grid h-[46px] w-[46px] shrink-0 place-items-center rounded-full bg-un1t-accent text-white transition-colors enabled:hover:bg-un1t-accent-hover disabled:cursor-not-allowed disabled:bg-un1t-control disabled:text-un1t-disabled-text"
    >
      {sending ? <Loader2 size={20} className="animate-spin motion-reduce:animate-none" aria-hidden="true" /> : <ArrowUp size={20} aria-hidden="true" />}
    </button>
  )
}
