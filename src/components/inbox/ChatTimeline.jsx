'use client'
// MSGLIST.1 — an open chat's messages, shared by WhatsApp and Instagram: a line
// for each day, the sender's name above the first of a run, bubbles close
// together inside a run. The rules are shared/inbox-row-text.js (chatItems).
// Display only: the caller draws each message and each request card.
import { Fragment } from 'react'
import { Sparkles } from 'lucide-react'
import { chatItems } from '@shared/inbox-row-text'
import { formatInZone, resolveZone } from '@shared/zoned-time'
import { bubbleClasses } from './styles'

export function ChatTimeline({ items, nowMs, zone, renderMessage, renderApproval, endRef }) {
  const rows = chatItems(items, { nowMs, zone })
  return (
    <div className="flex-1 overflow-y-auto px-4 pb-5 md:px-6">
      {rows.map(item => (
        <Fragment key={item.key}>
          {item.day && <p data-testid="day-line" className="pt-5 text-center text-sm font-semibold text-un1t-subtle">{item.day}</p>}
          {/* The same person's next message sits closer to their last one. */}
          <div className={item.message && !item.first ? 'mt-1' : 'mt-3.5'}>
            {item.kind === 'approval' ? renderApproval(item.request) : renderMessage(item.message, { by: item.by, sender: item.sender })}
          </div>
        </Fragment>
      ))}
      <div ref={endRef} />
    </div>
  )
}

const NAME_LOOK = { mia: 'text-tone-mint-ink', you: 'text-un1t-text' }

// `by` is null for the customer. A message with no person recorded ("Studio")
// looks like a colleague's.
export function ChatBubble({ by, sender, at, zone, children, status = null, reactions = null }) {
  return (
    <div data-by={by || 'customer'} className={`group flex flex-col ${by ? 'items-end' : 'items-start'}`}>
      {sender && (
        <p data-testid="sender" className={`mb-1 inline-flex items-center gap-1 text-sm font-semibold ${NAME_LOOK[sender.by] || 'text-tone-plum-ink'}`}>
          {sender.by === 'mia' && <Sparkles size={14} aria-hidden="true" />}
          {sender.name}
        </p>
      )}
      <div className="flex w-full max-w-[min(82%,520px)] flex-col [align-items:inherit]">
        <div className={bubbleClasses(by || 'customer')}>{children}</div>
        <div className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-un1t-subtle">
          <span>{formatInZone(at, resolveZone(zone), { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })}</span>
          {status}
          {reactions}
        </div>
      </div>
    </div>
  )
}

export const BUBBLE_TEXT = 'whitespace-pre-wrap break-words text-base leading-snug [overflow-wrap:anywhere]'
