// One booking in a list: its day, who, what and when, with the caller's
// controls on the right (under the text on a phone). Used by the bookings list
// and by one booking type's page.
import Link from 'next/link'
import { Tag } from '@/components/ui'
import { TEXT_LINK } from './field-classes'

export function formatTime(time) {
  if (!time) return ''
  const [h, m] = time.split(':')
  const hour = parseInt(h)
  const ampm = hour >= 12 ? 'PM' : 'AM'
  const h12 = hour % 12 || 12
  return `${h12}:${m} ${ampm}`
}

/** `today`: the studio's calendar day. Leave it out to mark no row as today. */
export default function BookingRow({ booking, today = null, showType = false, children }) {
  const day = new Date(booking.booking_date + 'T00:00:00')
  const isPast = today != null && booking.booking_date < today
  return (
    <li className="flex flex-col gap-3 py-3.5 md:flex-row md:items-center md:justify-between md:gap-6">
      <div className="flex min-w-0 items-start gap-3.5">
        <div className={`w-11 shrink-0 text-center ${isPast ? 'text-un1t-subtle' : 'text-un1t-text'}`}>
          <p className="text-sm text-un1t-subtle">{day.toLocaleDateString('en-IE', { month: 'short' })}</p>
          <p className="text-xl font-bold leading-tight">{day.getDate()}</p>
        </div>
        {showType && (
          <div className="w-1 shrink-0 self-stretch rounded-full" style={{ backgroundColor: booking.event_types?.color || '#6B7280' }} />
        )}
        <div className="min-w-0">
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="break-words font-semibold text-un1t-text">{booking.contacts?.name || booking.customer_name}</span>
            {booking.booking_date === today && <Tag tone="mint">Today</Tag>}
            {showType && <Tag>{booking.event_types?.name || 'Event'}</Tag>}
          </p>
          <p className="mt-0.5 text-sm text-un1t-subtle">
            {formatTime(booking.start_time)} to {formatTime(booking.end_time)}
          </p>
          <p className="break-words text-sm text-un1t-subtle">
            {[booking.customer_email, showType && booking.customer_phone].filter(Boolean).join(' · ')}
          </p>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2 pl-[58px] md:shrink-0 md:justify-end md:pl-0">
        {booking.contacts?.id && (
          <Link href={`/contacts/${booking.contacts.id}`} className={`${TEXT_LINK} inline-flex min-h-[44px] items-center pr-1 text-sm md:min-h-0`}>
            View contact
          </Link>
        )}
        {children}
      </div>
    </li>
  )
}
