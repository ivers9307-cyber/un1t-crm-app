// NOTIFCENTRE.1 — what the website and the phone both need to show a person's
// notifications and to write one. Pure: no reads, no clock of its own.
// Who may read or send is judged by the server (src/lib/staff-notifications/).
import { dayStrIn, addDaysISO, formatInZone } from './zoned-time.js'

export const MESSAGE_TITLE_MAX = 60
export const MESSAGE_BODY_MAX = 300
export const EVERYONE_PER_DAY = 5
export const ONE_PER_DAY = 30
export const KEPT_DAYS = 90

// How a message's ring ended for one person, in the order the sender sees it.
// 'waiting' is a message written at night: the phone rings at 07:00.
export const PUSH_STATES = Object.freeze([
  { key: 'sent', label: 'Sent to a phone', short: 'sent to a phone', tone: 'mint' },
  { key: 'waiting', label: 'Phone rings at 07:00', short: 'ring at 07:00', tone: 'plum' },
  { key: 'no_phone', label: 'No phone set up', short: 'no phone', tone: 'apricot' },
  { key: 'off', label: 'Notifications off', short: 'notifications off', tone: 'neutral' },
  { key: 'failed', label: 'The phone could not be reached', short: 'could not be reached', tone: 'rose' },
])

/**
 * Who a message reached, by state, empty states left out.
 * @param {Array<{ name: string, state: string }>} people
 */
export function reachOf(people) {
  return PUSH_STATES
    .map((s) => ({ ...s, names: (people || []).filter((p) => (p.state === 'sending' ? 'waiting' : p.state) === s.key).map((p) => p.name) }))
    .filter((s) => s.names.length > 0)
}

/** "9 sent to a phone", "2 no phone: Ann, Bo". Names are left out where all is well. */
export function reachText(group) {
  const names = group.key === 'sent' || group.key === 'waiting' ? '' : `: ${group.names.join(', ')}`
  return `${group.names.length} ${group.short}${names}`
}

const people = (n) => `${n} ${n === 1 ? 'person' : 'people'}`
export const peopleText = people

/**
 * What the review step says will happen to the phones.
 * @param {Array<{ phone: 'yes'|'no_phone'|'off' }>} recipients
 * @param {boolean} ringsNow  false outside 07:00 to 22:00 at the studio
 */
export function ringPreview(recipients, ringsNow) {
  const count = (state) => (recipients || []).filter((r) => r.phone === state).length
  const [yes, none, off] = [count('yes'), count('no_phone'), count('off')]
  const when = ringsNow ? 'now' : 'at 07:00'
  const ring = yes === 0 ? 'No phone will ring.' : `${yes} ${yes === 1 ? 'person’s phone' : 'people’s phones'} will ring ${when}.`
  const quiet = [
    none && `${people(none)} ${none === 1 ? 'has' : 'have'} no phone set up`,
    off && `${people(off)} ${off === 1 ? 'has' : 'have'} notifications off`,
  ].filter(Boolean)
  if (!quiet.length) return ring
  return `${ring} ${quiet.join(' and ')}. ${none + off === 1 ? 'That person' : 'They'} will see it in the app or on the website.`
}

/** "Today", "Yesterday" or "22 Dec", on the given clock. */
export function dayHeading(iso, zone, nowMs) {
  const day = dayStrIn(new Date(iso), zone)
  const today = dayStrIn(new Date(nowMs), zone)
  if (day === today) return 'Today'
  if (day === addDaysISO(today, -1)) return 'Yesterday'
  return formatInZone(new Date(iso), zone, { day: 'numeric', month: 'short' })
}

/** The rows under a heading per day, each on its own studio's clock, in the order they came. */
export function groupByDay(items, nowMs) {
  const groups = []
  for (const item of items || []) {
    const title = dayHeading(item.created_at, item.zone, nowMs)
    const last = groups[groups.length - 1]
    if (last?.title === title) last.items.push(item)
    else groups.push({ title, items: [item] })
  }
  return groups
}
