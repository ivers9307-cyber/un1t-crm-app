// The open-window WhatsApp composer: how long is left to reply, the "+" menu, the
// message box and Send, and the card-set row the menu reveals. Display only: WAInbox holds the draft
// and does every send.
import { useEffect, useRef } from 'react'
import { CalendarPlus, Image as ImageIcon, LayoutTemplate, Paperclip, Plus, X } from 'lucide-react'
import { Button } from '@/components/ui'
import { CLOSED_CHAT_TITLE } from '@shared/inbox-row-text'
import { ChatField, SendButton } from './ChatField'
import { ICON_BUTTON, INPUT, MENU, MENU_ITEM, TOUCH } from './styles'

export default function WAComposer({ firstName, timeLeft, value, onChange, onSend, sending, open, setOpen, onTemplate, onAttachment, canCardSet, onCardSet, canFlow, onFlow, sendingFlow }) {
  const buttonRef = useRef(null)
  const menuRef = useRef(null)
  useEffect(() => {
    if (!open) return
    function onClick(e) {
      if (buttonRef.current?.contains(e.target)) return
      if (menuRef.current?.contains(e.target)) return
      setOpen(false)
    }
    document.addEventListener('mousedown', onClick)
    return () => document.removeEventListener('mousedown', onClick)
  }, [open, setOpen])
  const item = (Icon, label, onClick, disabled = false) => (
    <button type="button" role="menuitem" disabled={disabled} onClick={() => { setOpen(false); onClick() }} className={MENU_ITEM}>
      <Icon size={16} aria-hidden="true" />
      {label}
    </button>
  )
  return (
    <div>
      {timeLeft && <p data-testid="time-left" className="mb-2 text-sm font-semibold text-tone-apricot-ink">{timeLeft}</p>}
      <div className="flex items-center gap-2">
        <div className="relative shrink-0">
          <button
            ref={buttonRef}
            type="button"
            onClick={() => setOpen(v => !v)}
            className="grid h-11 w-11 place-items-center rounded-full bg-un1t-control text-un1t-text transition-colors hover:bg-un1t-control-hover"
            aria-haspopup="menu"
            aria-expanded={open}
            aria-label="More ways to reply"
            title="More ways to reply"
          >
            <Plus size={20} aria-hidden="true" />
          </button>
          {/* Opens upwards: the button sits at the bottom of the pane. */}
          {open && (
            <div ref={menuRef} role="menu" className={`${MENU} absolute z-20 bottom-full left-0 mb-2`}>
              {item(LayoutTemplate, 'Template', onTemplate)}
              {item(Paperclip, 'Photo or PDF', onAttachment)}
              {canCardSet && item(ImageIcon, 'Cards', onCardSet)}
              {canFlow && item(CalendarPlus, sendingFlow ? 'Sending…' : 'Booking form', onFlow, sendingFlow)}
            </div>
          )}
        </div>
        <ChatField
          value={value}
          onChange={e => onChange(e.target.value)}
          onKeyDown={e => e.key === 'Enter' && !e.shiftKey && !sending && onSend()}
          placeholder={firstName ? `Message ${firstName}` : 'Write a message'}
        />
        <SendButton sending={sending} disabled={!value.trim()} onClick={onSend} />
      </div>
    </div>
  )
}

// What stands in for the message box once the 24 hours are over.
export function WAClosedChat({ text, onChoose }) {
  return (
    <div className="rounded-2xl bg-un1t-control p-4">
      <h3 className="text-base font-semibold text-un1t-text">{CLOSED_CHAT_TITLE}</h3>
      <p className="mb-3 mt-1 text-sm text-un1t-subtle">{text}</p>
      <Button type="button" onClick={onChoose} className="min-h-[44px] w-full">Choose a template</Button>
    </div>
  )
}

export function WACardSetRow({ cardSets, selectedId, onSelect, sending, onSend, onClose }) {
  return (
    <div className="mt-2 flex flex-wrap items-center gap-2">
      <select
        value={selectedId}
        onChange={e => onSelect(e.target.value)}
        disabled={sending}
        aria-label="Card set to send"
        className={`${INPUT} min-w-0 flex-1 disabled:opacity-60`}
      >
        <option value="">Send cards…</option>
        {cardSets.map(s => (
          <option key={s.id} value={s.id}>{s.name} ({s.cards?.length || 0} cards)</option>
        ))}
      </select>
      <Button type="button" size="sm" variant="secondary" onClick={onSend} disabled={sending || !selectedId} className={TOUCH}>
        {sending ? 'Sending…' : 'Send cards'}
      </Button>
      <Button type="button" variant="ghost" size="icon" icon={X} aria-label="Close" onClick={onClose} className={ICON_BUTTON} />
    </div>
  )
}
