// The open-window WhatsApp composer: the "+" menu, the message box and Send,
// and the card-set row the menu reveals. Display only: WAInbox holds the draft
// and does every send.
import { useEffect, useRef } from 'react'
import { CalendarPlus, Image as ImageIcon, LayoutTemplate, Paperclip, Plus, Send, X } from 'lucide-react'
import { Button, buttonClasses } from '@/components/ui'
import { ICON_BUTTON, INPUT, MENU, MENU_ITEM, TOUCH } from './styles'

export default function WAComposer({ value, onChange, onSend, sending, open, setOpen, onTemplate, onAttachment, canCardSet, onCardSet, canFlow, onFlow, sendingFlow }) {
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
    <div className="flex flex-wrap items-center gap-2 rounded-[14px] border border-un1t-border bg-un1t-control p-2 focus-within:border-un1t-accent green:border-transparent green:focus-within:border-un1t-accent">
      <div className="relative shrink-0">
        <button
          ref={buttonRef}
          type="button"
          onClick={() => setOpen(v => !v)}
          className={buttonClasses({ variant: 'secondary', size: 'icon', className: 'bg-un1t-bg green:bg-un1t-bg max-md:h-11 max-md:w-11' })}
          aria-haspopup="menu"
          aria-expanded={open}
          aria-label="More ways to reply"
          title="More ways to reply"
        >
          <Plus size={18} aria-hidden="true" />
        </button>
        {/* Opens upwards: the button sits at the bottom of the pane. */}
        {open && (
          <div ref={menuRef} role="menu" className={`${MENU} absolute z-20 bottom-full left-0 mb-2`}>
            {item(LayoutTemplate, 'Template', onTemplate)}
            {item(Paperclip, 'Photo or PDF', onAttachment)}
            {canCardSet && item(ImageIcon, 'Card set', onCardSet)}
            {canFlow && item(CalendarPlus, sendingFlow ? 'Sending…' : 'Booking Flow', onFlow, sendingFlow)}
          </div>
        )}
      </div>
      <input
        type="text"
        value={value}
        onChange={e => onChange(e.target.value)}
        onKeyDown={e => e.key === 'Enter' && !e.shiftKey && onSend()}
        placeholder="Type a message..."
        aria-label="Message"
        className="min-w-0 flex-1 bg-transparent px-2 py-2 text-base text-un1t-text placeholder:text-un1t-subtle focus:outline-none md:order-first md:basis-full"
      />
      <Button type="button" size="sm" icon={Send} disabled={sending || !value.trim()} onClick={onSend} className={`ml-auto ${TOUCH}`}>
        {sending ? 'Sending…' : 'Send'}
      </Button>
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
