// The limits one visitor meets on the public booking form (POST /api/public/book).
//
// A public booking is confirmed at once: it holds its slot against everyone
// else and sends the booking type's confirmation, and nothing proves who made
// it. The route's short burst limit (five in fifteen minutes per address) says
// nothing about a day, so here each booking type also has:
//
//   - a daily budget of attempts per client address;
//   - a daily budget of attempts per submitted email and per submitted phone
//     (the phone is counted however it is typed);
//   - a ceiling on the upcoming bookings one email or phone holds at a time.
//
// Every number is well above what a real customer does. Staff bookings, the
// WhatsApp Flow and Mia do not come through here.
//
// What the ceiling cannot do: it is keyed on a typed email or phone, so three
// bookings made in someone else's name use up that person's ceiling for this
// booking type until one is cancelled or its date passes. That is the lesser
// harm (without it the same caller puts any number of bookings in their name),
// and the person holds the remedy: each booking's confirmation carries their
// own manage link, and staff can cancel or book for them. Only a step that
// proves who is booking would remove it.
//
// The budgets use the shared limiter, which fails open, and the held-bookings
// read fails open too: a limit that cannot be read never stops a booking.

import { createHash } from 'node:crypto'
import { checkRateLimit } from '@/lib/rate-limit'
import { escapeLikePattern } from '@/lib/like-escape'
import { waPhoneFromPhone } from '@/lib/phone-validate'
import { todayStrIn } from '@/lib/location-time'
import { eventTypeZone } from '@/lib/booking-slots'
import { logWarn } from '@/lib/log'

const DAY_MS = 24 * 60 * 60_000

/** Attempts one client address may make on one booking type in a day. */
export const BOOK_DAILY_PER_ADDRESS = 10
/**
 * Attempts naming one email, or one phone, on one booking type in a day.
 *
 * The email and phone are whatever the caller typed, so this allowance belongs
 * to nobody who can prove it is theirs. It is therefore three times one
 * address's budget on purpose: one client address, spending its whole day on
 * one person, can never use up that person's allowance and stop them booking.
 * It is only the backstop against many addresses naming one person.
 */
export const BOOK_DAILY_PER_PERSON = BOOK_DAILY_PER_ADDRESS * 3
/** Upcoming bookings of one type that one email or phone may hold. */
export const BOOK_MAX_LIVE_PER_PERSON = 3

// A limiter key never carries an email or a phone, only a fingerprint of it.
const fingerprint = (value) => createHash('sha256').update(value).digest('hex').slice(0, 32)

/** One spelling per phone for the budget key; null when there is no usable number. */
function phoneIdentity(phone) {
  const digits = String(phone || '').replace(/[^0-9]/g, '')
  if (digits.length < 7) return null
  return waPhoneFromPhone(phone) || digits
}

/**
 * Whether this public booking attempt is over a limit.
 *
 * @param {object} db service-role client
 * @param {{ event: { id: string, location_id?: string|null, locations?: object }, ip: string, email: string, phone?: string|null, nowMs?: number }} args
 * @returns {Promise<null | { reason: 'budget', limit: import('@/lib/rate-limit').RateLimitResult } | { reason: 'held' }>}
 */
export async function publicBookingRefusal(db, { event, ip, email, phone = null, nowMs = Date.now() }) {
  const emailKey = String(email || '').toLowerCase().trim()
  const phoneKey = phoneIdentity(phone)

  // One at a time, the address first: an address that is over its budget must
  // not spend from the budget of the email or phone it names.
  const budgets = [[`book-day:${event.id}:ip:${ip}`, BOOK_DAILY_PER_ADDRESS]]
  if (emailKey) budgets.push([`book-day:${event.id}:email:${fingerprint(emailKey)}`, BOOK_DAILY_PER_PERSON])
  if (phoneKey) budgets.push([`book-day:${event.id}:phone:${fingerprint(phoneKey)}`, BOOK_DAILY_PER_PERSON])
  for (const [key, max] of budgets) {
    const limit = await checkRateLimit(db, key, { max, windowMs: DAY_MS })
    if (!limit.allowed) return { reason: 'budget', limit }
  }

  try {
    const today = todayStrIn(await eventTypeZone(db, event), nowMs)
    const held = () => db.from('bookings').select('id')
      .eq('event_type_id', event.id)
      .eq('status', 'confirmed')
      .gte('booking_date', today)
      .limit(BOOK_MAX_LIVE_PER_PERSON)
    const reads = []
    if (emailKey) reads.push(held().ilike('customer_email', escapeLikePattern(emailKey)))
    if (phoneKey) {
      // The booking keeps the phone as it was typed; the form sends E.164.
      const spellings = [...new Set([String(phone).trim(), phoneKey, `+${phoneKey}`])]
      reads.push(held().in('customer_phone', spellings))
    }
    for (const { data, error } of await Promise.all(reads)) {
      if (error) throw error
      if ((data || []).length >= BOOK_MAX_LIVE_PER_PERSON) return { reason: 'held' }
    }
  } catch (e) {
    logWarn('booking', 'held-bookings read failed; the booking is not limited by it', { err: e, eventTypeId: event.id })
  }
  return null
}
