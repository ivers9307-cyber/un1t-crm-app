'use client'
// How staff see an event's waitlist on the Teams page. EventWaitlistPanel loads
// it and acts; this only draws. Hosts keep the panel's own table.
import { Button, Loading, Tag } from '@/components/ui'
import NoteStrip from '@/components/NoteStrip'

const STATUS_TONE = { waiting: 'plum', offered: 'apricot', claimed: 'mint' }

export default function WaitlistRows({ rows, waiting, openNoticesText, error, notice, busy, statusText, fmtWhen, onOfferAll, onOffer, onRemove }) {
  const list = Array.isArray(rows) ? rows : []
  return (
    <section className="mt-8 space-y-3" aria-label="Waitlist">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-base font-semibold text-un1t-text green:text-lg green:font-bold">Waitlist{rows ? ` (${waiting} waiting)` : ''}</h2>
        {waiting > 0 && (
          <Button variant="secondary" size="sm" className="max-md:h-11" onClick={onOfferAll} disabled={busy === 'offer'}>
            {busy === 'offer' ? 'Offering…' : 'Offer now (everyone)'}
          </Button>
        )}
      </div>
      {openNoticesText && <p className="text-sm text-un1t-subtle">{openNoticesText}</p>}
      {error && <NoteStrip>{error}</NoteStrip>}
      {notice && <p role="status" className="rounded-lg bg-tone-mint p-3 text-sm text-tone-mint-ink">{notice}</p>}
      {rows === null && !error && <Loading label="Loading the waitlist…" inline />}
      {rows !== null && list.length === 0 && <p className="text-sm text-un1t-subtle">Nobody is waiting. When the event sells out, people can join from its page.</p>}
      {list.length > 0 && (
        <ul className="divide-y divide-un1t-border border-y border-un1t-border">
          {list.map((row) => {
            const onList = row.status === 'waiting' || row.status === 'offered'
            const size = row.headcount || 1
            return (
              <li key={row.id} className="flex flex-col gap-2 py-3 text-sm md:flex-row md:items-center md:gap-4">
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="break-words font-semibold text-un1t-text">{row.name}</span>
                    <Tag tone={STATUS_TONE[row.status]}>{statusText(row)}</Tag>
                  </p>
                  <p className="flex flex-wrap gap-x-3 text-un1t-subtle">
                    <span className="break-all">{row.email}</span>
                    {row.phone && <span>{row.phone}</span>}
                    <span>{size} {size === 1 ? 'person' : 'people'}</span>
                  </p>
                  <p className="flex flex-wrap gap-x-3 text-un1t-subtle">
                    <span>Joined {fmtWhen(row.created_at)}</span>
                    {row.last_offered_at && <span>Last offered {fmtWhen(row.last_offered_at)}{row.offer_count > 1 ? ` (${row.offer_count} times)` : ''}</span>}
                  </p>
                </div>
                {onList && (
                  <div className="flex shrink-0 gap-2">
                    <Button variant="secondary" size="sm" className="max-md:h-11" onClick={() => onOffer(row)} disabled={busy === row.id}>Offer space</Button>
                    {onRemove && <Button variant="ghost" size="sm" className="max-md:h-11" onClick={() => onRemove(row)} disabled={busy === row.id}>Remove</Button>}
                  </div>
                )}
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
