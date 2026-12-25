// CC.2 — CRM-native event-registration cards (workshops, masterclasses,
// open days, races — the /events flow), moved verbatim from the old
// Activity tab. Distinct from Glofox class bookings, which live in the
// Glofox Profile card. Upcoming renders in the what's-next rail; past
// in the centre history column.

import { Card, Tag } from '@/components/ui'
import { formatTime } from './format'
import { ROW } from './profile-ui'
import StudioTag from './StudioTag'

const STATUS_TONES = { confirmed: 'mint', completed: 'mint', cancelled: 'rose', no_show: 'apricot' }

const StatusTag = ({ status }) => {
  const words = String(status || '').replaceAll('_', ' ')
  return <Tag tone={STATUS_TONES[status] || 'neutral'} className="shrink-0">{words.charAt(0).toUpperCase() + words.slice(1)}</Tag>
}

export function UpcomingEventsCard({ bookings, studioNames = null }) {
  if (bookings.length === 0) return null
  return (
    <Card title="Upcoming event registrations">
      {bookings.map(b => (
        <div key={b.id} className={`flex items-start gap-3 ${ROW}`}>
          <div
            aria-hidden="true"
            className="mt-0.5 h-8 w-1 shrink-0 rounded-full bg-un1t-muted"
            style={b.event_types?.color ? { backgroundColor: b.event_types.color } : undefined}
          />
          <div className="flex-1 min-w-0">
            <p className="flex flex-wrap items-center gap-1.5 text-sm font-medium text-un1t-text">{b.event_types?.name || 'Event'} <StudioTag locationId={b.location_id} names={studioNames} /></p>
            <p className="mt-0.5 text-sm text-un1t-subtle">
              {new Date(b.booking_date + 'T00:00:00').toLocaleDateString('en-IE', { weekday: 'short', day: 'numeric', month: 'short' })}
              {' · '}
              {formatTime(b.start_time)} — {formatTime(b.end_time)}
            </p>
          </div>
          <StatusTag status={b.status} />
        </div>
      ))}
    </Card>
  )
}

export function PastEventsCard({ bookings, studioNames = null }) {
  if (bookings.length === 0) return null
  return (
    <Card title="Past event registrations">
      {bookings.map(b => (
        <div key={b.id} className={`flex items-start gap-3 ${ROW}`}>
          <div
            aria-hidden="true"
            className="mt-0.5 h-8 w-1 shrink-0 rounded-full bg-un1t-muted"
            style={b.event_types?.color ? { backgroundColor: b.event_types.color } : undefined}
          />
          <div className="flex-1 min-w-0">
            <p className="flex flex-wrap items-center gap-1.5 text-sm text-un1t-text">{b.event_types?.name || 'Event'} <StudioTag locationId={b.location_id} names={studioNames} /></p>
            <p className="mt-0.5 text-sm text-un1t-subtle">
              {new Date(b.booking_date + 'T00:00:00').toLocaleDateString('en-IE', { day: 'numeric', month: 'short' })}
              {' · '}
              {formatTime(b.start_time)}
            </p>
          </div>
          <StatusTag status={b.status} />
        </div>
      ))}
    </Card>
  )
}
