// CARDLENS.8 — one studio's membership, in the left rail, for a person with a
// relationship at two or more studios (a one-studio person keeps the old
// cards). The card follows the studio's platform:
//   glofox      → the full Glofox card (plan, billing, bookings, sign-up
//                 answers, Create in Glofox), in the page's glofoxCardMode
//   un1t_online → that studio's facts (studioMemberships) and what
//                 un1t.online says is owed and paid (Un1tPaymentsCard's block)
//   none        → one line: no membership system at this studio
import { Card } from '@/components/ui'
import GlofoxProfileCard from './GlofoxProfileCard'
import { StudioBlock } from './Un1tPaymentsCard'
import { formatMoney, relativeTime } from './format'
import { Fact } from './profile-ui'

const KIND_LABEL = { member: 'Member', client: 'Client', lead: 'Lead' }

function Row({ label, value }) {
  if (value == null || value === '') return null
  return <Fact label={label} value={value} />
}

// CONTACTDATES.1 — `zone` is this studio's zone (the page's batched read) and
// `viewerZone` the viewer's active studio: the card's dates are on its clock.
export default function StudioMembershipCard({ membership: m, contact = null, glofoxMode, un1tStudio = null, zone = null, viewerZone = null }) {
  if (!m) return null
  if (m.platform === 'glofox') return <GlofoxProfileCard contact={contact} mode={glofoxMode} timezone={zone} viewerZone={viewerZone} />

  const title = <>Membership · {m.name}</>

  if (m.platform !== 'un1t_online') {
    return (
      <Card title={title}>
        <p className="text-sm text-un1t-text">{KIND_LABEL[m.kind] || m.kind || 'Contact'} · {m.status === 'active' ? 'Active' : 'Ended'}</p>
        <p className="mt-1 text-sm text-un1t-subtle">No membership system at this studio.</p>
      </Card>
    )
  }

  return (
    <Card title={title} actions={<span className="text-sm text-un1t-subtle">un1t.online</span>}>
      <div className="space-y-1.5">
        <Row label="Status" value={`${KIND_LABEL[m.kind] || m.kind || 'Client'} · ${m.status === 'active' ? 'Active' : 'Ended'}`} />
        <Row label="Plan" value={m.plan} />
        <Row label="Credits" value={m.creditsLine} />
        <Row label="Attended 30d" value={m.attended30d} />
        <Row label="Last class" value={m.lastAttendedAt ? relativeTime(m.lastAttendedAt) : null} />
        <Row label="Lifetime value" value={m.ltvCents != null ? formatMoney(m.ltvCents, 'EUR') : null} />
        <Row label="Synced" value={m.syncedAt ? relativeTime(m.syncedAt) : null} />
      </div>
      {un1tStudio && (
        <div className="mt-3 border-t border-un1t-border pt-3">
          <StudioBlock studio={{ ...un1tStudio, locationName: 'Payments' }} zone={zone} />
        </div>
      )}
    </Card>
  )
}
