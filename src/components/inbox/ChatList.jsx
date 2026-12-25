// One channel's own list of chats, for when WAInbox or IGInbox stands alone
// (the unified inbox embeds them and shows its own queue instead). Display only.
import Link from 'next/link'
import { ArrowLeft, CheckCircle2, MessageCircle, RefreshCw } from 'lucide-react'
import { Button, EmptyState, Loading } from '@/components/ui'
import { ICON_BUTTON, UNREAD, pillClasses, rowClasses } from './styles'

export function formatTime(dateStr) {
  if (!dateStr) return ''
  const d = new Date(dateStr)
  const diffDays = Math.floor((new Date() - d) / 86400000)
  if (diffDays === 0) return d.toLocaleTimeString('en-IE', { hour: '2-digit', minute: '2-digit' })
  if (diffDays === 1) return 'Yesterday'
  if (diffDays < 7) return d.toLocaleDateString('en-IE', { weekday: 'short' })
  return d.toLocaleDateString('en-IE', { month: 'short', day: 'numeric' })
}

export default function ChatList({ title, backHref, conversations, visibleConversations, needsReply, selectedId, onSelect, queueFilter, onQueueFilter, loading, onRefresh, nameOf, rowTag, emptyHint, className = '' }) {
  const waiting = conversations.filter(needsReply).length
  return (
    <div className={`flex w-full shrink-0 flex-col border-r border-un1t-border bg-un1t-surface green:border-r-0 md:w-80 ${className}`}>
      <div className="flex items-center gap-2 px-4 pt-4">
        {backHref && (
          <Link href={backHref} aria-label="Back to Messages" className="grid h-11 w-11 place-items-center rounded-lg text-un1t-subtle hover:text-un1t-text md:h-8 md:w-8">
            <ArrowLeft size={18} aria-hidden="true" />
          </Link>
        )}
        <h2 className="flex-1 text-lg font-bold">{title}</h2>
        <Button type="button" variant="ghost" size="icon" icon={RefreshCw} aria-label="Refresh" onClick={onRefresh} className={ICON_BUTTON} />
      </div>
      <div className="flex gap-2 px-4 py-3">
        {[['needs_reply', 'Needs reply'], ['all', 'Everything']].map(([key, label]) => (
          <button key={key} type="button" aria-pressed={queueFilter === key} onClick={() => onQueueFilter(key)} className={pillClasses(queueFilter === key)}>
            {label}
            {key === 'needs_reply' && waiting > 0 && <span className="tabular-nums">{` ${waiting}`}</span>}
          </button>
        ))}
      </div>
      <div className="flex-1 overflow-y-auto px-2 pb-3">
        {loading && <Loading />}
        {!loading && conversations.length === 0 && (
          <EmptyState icon={<MessageCircle className="h-6 w-6" aria-hidden="true" />} title="No conversations yet" description={emptyHint} />
        )}
        {!loading && conversations.length > 0 && visibleConversations.length === 0 && (
          <EmptyState title="Nothing needs a reply." description="Choose Everything to see older chats." />
        )}
        {visibleConversations.map(conv => (
          <button key={conv.id} type="button" onClick={() => onSelect(conv.id)} className={`${rowClasses(selectedId === conv.id)} mb-1 block w-full px-3 py-2.5 text-left`}>
            <span className="flex items-baseline gap-2">
              <span className="min-w-0 flex-1 truncate font-semibold text-un1t-text">{nameOf(conv)}</span>
              <span className="shrink-0 text-xs text-un1t-subtle">{formatTime(conv.last_message_at)}</span>
            </span>
            <span className="mt-0.5 flex items-center gap-2">
              <span className="min-w-0 flex-1 truncate text-sm text-un1t-subtle">
                {conv.last_message_direction === 'outbound' && 'You: '}
                {conv.last_message_preview || 'No messages'}
              </span>
              {conv.resolved_at && <span className="inline-flex items-center gap-1 text-xs text-un1t-subtle"><CheckCircle2 size={14} aria-hidden="true" />Handled</span>}
              {conv.unread_count > 0 && <span className={UNREAD}>{conv.unread_count}</span>}
            </span>
            {rowTag?.(conv)}
          </button>
        ))}
      </div>
    </div>
  )
}
