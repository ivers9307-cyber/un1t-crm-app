// MSGLIST.1 — one chat in the Messages list: who, when, the last message, and at
// most one label. The words come from shared/inbox-row-text.js (the phone shows
// the same ones); the caller passes the clock, the follow-up config and the
// studio's zone.
import { Check, UserRound } from 'lucide-react'
import { Button, Tag } from '@/components/ui'
import { rowLabel, rowPreview, rowTimeLabel } from '@shared/inbox-row-text'
import { ChannelMark } from './ChannelBits'
import OwnerTag from './OwnerTag'
import { ICON_BUTTON, UNREAD } from './styles'

// "Niamh Example" is NE; a number has no letters, so it gets a plain figure.
export function initialsOf(name) {
  const words = String(name || '').split(/[\s._]+/).map(w => w.replace(/[^\p{L}]/gu, '')).filter(Boolean)
  return words.slice(0, 2).map(w => Array.from(w)[0].toUpperCase()).join('')
}

export default function ChatRow({ conv, name, selected, onOpen, onDone, doneLabel, snippet = null, nowMs, cfg, zone, userId }) {
  const label = rowLabel({ conv, nowMs, cfg, zone })
  const unread = conv.unread_count > 0
  const initials = initialsOf(name)
  return (
    <div className={`relative border-t border-un1t-border transition-colors first:border-t-0 ${selected ? 'bg-un1t-control-hover green:bg-un1t-selected' : 'hover:bg-un1t-surface'}`}>
      <button
        type="button"
        aria-current={selected ? 'true' : undefined}
        onClick={onOpen}
        className="flex w-full items-start gap-3 px-4 py-3 text-left focus-visible:-outline-offset-2 md:px-5"
      >
        <span className="relative shrink-0">
          <span className="grid h-[46px] w-[46px] place-items-center rounded-full bg-tone-mint text-base font-semibold text-tone-mint-ink" aria-hidden="true">
            {initials || <UserRound size={20} />}
          </span>
          <ChannelMark channel={conv._ch} className="absolute -bottom-0.5 -right-0.5" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline gap-2">
            <span className="min-w-0 flex-1 truncate text-base font-semibold text-un1t-text">{name}</span>
            <span className="shrink-0 text-sm text-un1t-subtle">{rowTimeLabel(conv.last_message_at, nowMs, zone)}</span>
          </span>
          <span className={`mt-0.5 flex min-h-[24px] items-center gap-2 ${onDone ? 'pr-11 md:pr-9' : ''}`}>
            {/* WAMSGSEARCH.1 — a thread found by its message text shows the matching words. */}
            {snippet
              ? <span className="min-w-0 flex-1 truncate text-sm text-un1t-subtle" data-search-snippet>{snippet}</span>
              : <span data-testid="row-preview" className={`min-w-0 flex-1 truncate text-sm ${unread ? 'text-un1t-text' : 'text-un1t-subtle'}`}>{rowPreview(conv)}</span>}
            {unread && <span className={UNREAD}>{conv.unread_count}<span className="sr-only"> unread</span></span>}
          </span>
          <span className="mt-1.5 flex flex-wrap items-center gap-2 empty:hidden">
            {label && <Tag data-testid="row-label" tone={label.tone}>{label.text}</Tag>}
            <OwnerTag plain row={conv} userId={userId} />
          </span>
        </span>
      </button>
      {onDone && (
        <Button
          type="button"
          variant="ghost"
          size="icon"
          icon={Check}
          title={doneLabel}
          aria-label={`${doneLabel} (${name})`}
          onClick={onDone}
          className={`absolute right-1 top-7 md:right-3 md:top-[30px] ${ICON_BUTTON}`}
        />
      )}
    </div>
  )
}
