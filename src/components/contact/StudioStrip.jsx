// CARDLENS.8 — the studios strip under the contact header, for a person with
// a relationship at two or more studios. One tile per studio
// (studioMemberships(), src/lib/contact-studio-memberships.js): its platform,
// kind and status, what it says is owed, plan, attendance, last class and last
// sync. A tile is a ?studio= link where the viewer can act there
// (actingStudioOptions); "All studios" shows everything and acts nowhere.
// Server component, no state. Replaces CARDLENS.6's ActingStudioBar.
import Link from 'next/link'
import { Tag } from '@/components/ui'
import { chipClasses } from '@/components/field-classes'
import { formatMoney, relativeTime } from './format'

const PLATFORM = {
  glofox: { label: 'Glofox' },
  un1t_online: { label: 'un1t.online' },
  none: { label: 'CRM only' },
}
const KIND_LABEL = { member: 'Member', client: 'Client', lead: 'Lead' }

export function owedLabel(m) {
  if (m.overdue) {
    const amount = m.owedCents > 0 ? formatMoney(m.owedCents, 'EUR') : null
    return { text: amount ? `${amount} overdue` : `Overdue · amount not ${m.amountNotEur ? 'in EUR' : 'reported'}`, tone: 'rose' }
  }
  if (m.owedCents === 0) return { text: 'Nothing owed', tone: 'neutral' }
  return null
}

function Fact({ label, value }) {
  return (
    <>
      <dt className="text-un1t-subtle">{label}</dt>
      <dd className="font-medium text-un1t-text truncate">{value ?? '—'}</dd>
    </>
  )
}

function Tile({ m }) {
  const p = PLATFORM[m.platform] || PLATFORM.none
  const owed = owedLabel(m)
  return (
    <>
      <span className="flex w-full items-center justify-between gap-2">
        <span className="min-w-0 truncate font-semibold text-un1t-text">{m.name}</span>
        <span className="shrink-0 text-sm text-un1t-subtle">{p.label}</span>
      </span>
      <span className="flex flex-wrap gap-1.5">
        {m.primary && <Tag>Primary</Tag>}
        <Tag tone={m.status === 'active' ? 'mint' : 'neutral'}>
          {KIND_LABEL[m.kind] || m.kind || 'Studio'} · {m.status === 'active' ? 'Active' : 'Ended'}
        </Tag>
        {owed && <Tag tone={owed.tone} className="max-md:whitespace-normal">{owed.text}</Tag>}
      </span>
      <dl className="grid w-full grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-sm">
        <Fact label="Plan" value={m.plan} />
        {m.creditsLine && <Fact label="Credits" value={m.creditsLine} />}
        <Fact label="Attended 30d" value={m.attended30d} />
        <Fact label="Last class" value={m.lastAttendedAt ? relativeTime(m.lastAttendedAt) : null} />
        {m.syncedAt && <Fact label="Synced" value={relativeTime(m.syncedAt)} />}
      </dl>
    </>
  )
}

const TILE = 'flex flex-col items-start gap-2.5 rounded-xl p-4 text-left'

// CARDLENS.11 — a studio link keeps the rest of the page's query (the first
// value of a repeated key), replacing only `studio`.
export function studioHref(query, studio) {
  const params = new URLSearchParams()
  for (const [k, v] of Object.entries(query || {})) {
    if (k === 'studio') continue
    const first = Array.isArray(v) ? v[0] : v
    if (typeof first === 'string') params.set(k, first)
  }
  params.set('studio', studio)
  return `?${params.toString()}`
}

export default function StudioStrip({ memberships = [], options = [], actingId = null, lensAll = false, query = null }) {
  if (!Array.isArray(memberships) || memberships.length < 2) return null
  const actable = new Set((options || []).map((o) => o.locationId))
  const acting = lensAll ? null : (options || []).find((o) => o.locationId === actingId) || null
  const actingMembership = acting ? memberships.find((x) => x.locationId === acting.locationId) : null
  const bookings = acting ? (PLATFORM[actingMembership?.platform || acting.source]?.label || 'the CRM') : null
  return (
    <section aria-label="Studios" className="mb-5 space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold text-un1t-text">Studios</h2>
        <Link href={studioHref(query, 'all')} aria-current={lensAll ? 'true' : undefined} className={chipClasses(lensAll)}>All studios</Link>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {memberships.map((m) => {
          const on = !lensAll && m.locationId === actingId
          const border = on ? 'border border-un1t-accent bg-un1t-selected ring-1 ring-un1t-accent' : 'border border-un1t-border bg-un1t-bg'
          return actable.has(m.locationId) ? (
            <Link key={m.locationId} href={studioHref(query, m.locationId)} aria-current={on ? 'true' : undefined} className={`${TILE} ${border} hover:border-un1t-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-un1t-accent`}>
              <Tile m={m} />
            </Link>
          ) : (
            <div key={m.locationId} className={`${TILE} ${border}`}>
              <Tile m={m} />
            </div>
          )
        })}
      </div>
      <p className="text-sm text-un1t-subtle">
        {lensAll
          ? 'Viewing all studios. Pick a studio to message, book or add a note.'
          : acting
            ? <><span className="font-semibold text-un1t-text">Acting at {acting.name}.</span> Messages, notes and tasks are for {acting.name}; bookings go through {bookings}.</>
            : null}
      </p>
    </section>
  )
}
