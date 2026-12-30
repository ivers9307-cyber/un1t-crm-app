'use client'
// NOTIFCENTRE.1 — the "For me" tab. A row is read once it is pressed, here or on
// the phone; pressing one with a page behind it opens that page.
import { useState } from 'react'
import Link from 'next/link'
import clsx from 'clsx'
import { Bell } from 'lucide-react'
import { Button, EmptyState, PageHeader, Tag } from '@/components/ui'
import { refreshPolledCount } from '@/components/poll-store'
import { formatRecordTime } from '@/lib/record-time'
import { useViewerZone } from '@/lib/use-viewer-zone'
import { groupByDay, KEPT_DAYS } from '@shared/staff-notifications'
import { NotificationTabs, WriteButton, PAGE_WRAP, TIME, loadPage } from './parts'

async function postRead(which) {
  const res = await fetch('/api/me/notifications/read', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(which), keepalive: true,
  }).then((r) => r.json()).catch(() => null)
  refreshPolledCount('/api/me/notifications/count')
  return res?.success === true
}

// A link when there is a page to open, otherwise a button that only marks it read.
function Row({ item, onPress, children }) {
  const look = 'w-full !items-start !gap-3 !px-1 !py-3 text-left hover:bg-un1t-surface'
  return item.href
    ? <Link href={item.href} onClick={onPress} className={`flex rounded-lg ${look}`}>{children}</Link>
    : <Button variant="ghost" onClick={onPress} className={`!h-auto !justify-start ${look}`}>{children}</Button>
}

export default function MyNotifications({ first, canSeeSent, canWrite, nowMs }) {
  const viewerZone = useViewerZone()
  const [items, setItems] = useState(first.items)
  const [next, setNext] = useState(first.next)
  const [unread, setUnread] = useState(first.unread)
  const [busy, setBusy] = useState(null)
  const [error, setError] = useState(null)

  function pressed(item) {
    if (item.read) return
    postRead({ id: item.id })
    setItems((list) => list.map((i) => (i.id === item.id ? { ...i, read: true } : i)))
    setUnread((n) => Math.max(0, n - 1))
  }

  async function readAll() {
    setBusy('read'); setError(null)
    if (await postRead({ up_to: items[0].created_at })) {
      setItems((list) => list.map((i) => ({ ...i, read: true })))
      setUnread(0)
    } else setError('Could not mark them as read. Try again.')
    setBusy(null)
  }

  async function more() {
    setBusy('more'); setError(null)
    try {
      const page = await loadPage(`/api/me/notifications?before=${encodeURIComponent(next)}`)
      setItems((list) => [...list, ...page.items.filter((i) => !list.some((had) => had.id === i.id))])
      setNext(page.next)
    } catch (err) { setError(err.message) }
    setBusy(null)
  }

  const context = first.viewing_as ? null : `${unread === 0 ? 'Nothing unread' : `${unread} unread`}. Kept for ${KEPT_DAYS} days.`
  return (
    <div className={PAGE_WRAP}>
      <PageHeader
        title="Notifications"
        context={context}
        action={(
          <div className="flex flex-wrap gap-2">
            {unread > 0 && items.length > 0 && <Button variant="secondary" loading={busy === 'read'} onClick={readAll}>Mark all as read</Button>}
            {canWrite && <WriteButton />}
          </div>
        )}
      >
        {canSeeSent ? <NotificationTabs activeId="mine" /> : null}
      </PageHeader>
      {error && <p role="alert" className="mb-3 text-sm font-semibold text-un1t-danger">{error}</p>}
      {items.length === 0 ? (
        <EmptyState
          icon={<Bell className="h-6 w-6" aria-hidden="true" />}
          title={first.viewing_as ? 'Not shown while viewing as somebody' : 'No notifications yet'}
          description={first.viewing_as ? 'A person’s notifications are only for them.' : 'What is sent to your phone shows up here too, even without the app.'}
        />
      ) : groupByDay(items, nowMs).map((group) => (
        <section key={group.items[0].id} className="mb-6" aria-label={group.title}>
          <h2 className="border-b border-un1t-border pb-1.5 text-sm font-semibold text-un1t-subtle">{group.title}</h2>
          <ul>
            {group.items.map((item) => (
              <li key={item.id} className="border-b border-un1t-border last:border-b-0">
                <Row item={item} onPress={() => pressed(item)}>
                  <span className={clsx('mt-[7px] h-2.5 w-2.5 shrink-0 rounded-full', !item.read && 'bg-un1t-accent')} aria-hidden="true" />
                  <span className="min-w-0 flex-1">
                    {!item.read && <span className="sr-only">Unread. </span>}
                    <span className={clsx('block text-base text-un1t-text', item.read ? 'font-medium' : 'font-bold')}>{item.title}</span>
                    {item.body && <span className="mt-0.5 block whitespace-pre-line break-words text-sm text-un1t-subtle green:text-[15px]">{item.body}</span>}
                    {item.from && <Tag tone="mint" className="mt-1.5">From {item.from.name}, {item.from.role === 'master' ? 'owner' : item.from.role}</Tag>}
                  </span>
                  <span className="shrink-0 pt-0.5 text-sm tabular-nums text-un1t-subtle">{formatRecordTime(item.created_at, item.zone, TIME, 'en-IE', viewerZone)}</span>
                </Row>
              </li>
            ))}
          </ul>
        </section>
      ))}
      {next && <Button variant="secondary" loading={busy === 'more'} onClick={more}>Show older</Button>}
    </div>
  )
}
