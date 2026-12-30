'use client'
// NOTIFCENTRE.1 — the "Sent" tab: what was sent to staff at this studio and
// whose phone it reached. "Sent to a phone" is what we can know; whether it was
// read is not shown.
import { useState } from 'react'
import { Send } from 'lucide-react'
import { Button, EmptyState, PageHeader, Tag } from '@/components/ui'
import { formatRecordTime } from '@/lib/record-time'
import { useViewerZone } from '@/lib/use-viewer-zone'
import { dayHeading, peopleText, reachOf, reachText } from '@shared/staff-notifications'
import { NotificationTabs, WriteButton, PAGE_WRAP, TIME, loadPage } from './parts'

const whoLine = (m) => `${m.from} to ${m.audience === 'everyone' ? `everyone at ${m.studio} (${peopleText(m.people.length)})` : m.people[0]?.name || 'one person'}`

export default function SentMessages({ studio, first, nowMs }) {
  const viewerZone = useViewerZone()
  const [items, setItems] = useState(first.items)
  const [next, setNext] = useState(first.next)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)

  async function more() {
    setBusy(true); setError(null)
    try {
      const page = await loadPage(`/api/staff-messages?location_id=${studio.id}&before=${encodeURIComponent(next)}`)
      setItems((list) => [...list, ...page.items])
      setNext(page.next)
    } catch (err) { setError(err.message) }
    setBusy(false)
  }

  return (
    <div className={PAGE_WRAP}>
      <PageHeader title="Notifications" context={`Messages sent to staff at ${studio.name}`} action={<WriteButton />}>
        <NotificationTabs activeId="sent" />
      </PageHeader>
      {items.length === 0 ? (
        <EmptyState icon={<Send className="h-6 w-6" aria-hidden="true" />} title="Nothing sent yet" description="A message you write to one person or to everyone shows up here, with who it reached." />
      ) : (
        <ul className="border-t border-un1t-border">
          {items.map((m) => (
            <li key={m.id} className="flex items-start gap-3 border-b border-un1t-border py-3">
              <div className="min-w-0 flex-1">
                <h2 className="text-base font-semibold text-un1t-text">{m.title}</h2>
                <p className="mt-0.5 whitespace-pre-line break-words text-sm text-un1t-text green:text-[15px]">{m.body}</p>
                <p className="mt-0.5 text-sm text-un1t-subtle green:text-[15px]">{whoLine(m)}</p>
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {reachOf(m.people).map((g) => (
                    <Tag key={g.key} tone={g.tone} className="!whitespace-normal">{m.audience === 'one' ? g.label : reachText(g)}</Tag>
                  ))}
                </div>
              </div>
              <span className="shrink-0 pt-0.5 text-sm tabular-nums text-un1t-subtle">
                {dayHeading(m.created_at, m.zone, nowMs)} {formatRecordTime(m.created_at, m.zone, TIME, 'en-IE', viewerZone)}
              </span>
            </li>
          ))}
        </ul>
      )}
      {error && <p role="alert" className="mt-3 text-sm font-semibold text-un1t-danger">{error}</p>}
      {next && <Button variant="secondary" className="mt-4" loading={busy} onClick={more}>Show older</Button>}
    </div>
  )
}
