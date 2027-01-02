// TPLLOCK.1 — whether an email made from a template still makes sense at the
// moment it goes out. Asked wherever a campaign is released: before
// the test, at the approval press, by the CRM's own Send and Schedule, and by
// the resend. `mark` is campaigns.brand_template; null on any other email.

import { dayStrIn, formatInZone } from '@shared/zoned-time'
import { getLocationZone } from '@/lib/location-time'

const DAY = { day: 'numeric', month: 'long' }
const CLOCK = { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }

/**
 * Why this email cannot go out at `atMs`, in a sentence for a person, or null.
 * @param {object | null | undefined} mark
 * @param {{ atMs: number, zone: string }} when the studio's zone
 */
export function dateProblem(mark, { atMs, zone }) {
  if (mark?.id === 'last-call' && mark.ends_at) {
    const ends = new Date(mark.ends_at)
    if (atMs >= ends.getTime()) {
      return `This email says the offer ends at ${formatInZone(ends, zone, CLOCK)} on ${formatInZone(ends, zone, DAY)}, and it would go out after that.`
    }
    if (mark.fields?.big_word === 'tonight' && dayStrIn(new Date(atMs), zone) !== dayStrIn(ends, zone)) {
      return `This email says “Tonight”, and the offer ends on ${formatInZone(ends, zone, DAY)}. Send it that day, or show the day instead.`
    }
  }
  if (mark?.id === 'event' && mark.event_on && dayStrIn(new Date(atMs), zone) > mark.event_on) {
    return `This email is for an event on ${formatInZone(`${mark.event_on}T12:00:00Z`, 'UTC', DAY)}, and it would go out after that day.`
  }
  return null
}

/** Whether a second send, to people who did not open the first, would be wrong by then. */
export function resendMisses(mark, { resendAtMs, zone }) {
  if (mark?.id === 'last-call' || mark?.id === 'need-to-know') return true
  return Boolean(mark?.id === 'event' && mark.event_on && dayStrIn(new Date(resendAtMs), zone) >= mark.event_on)
}

/** dateProblem for a campaign row, on its studio's clock. Nothing is read for any other email. */
export async function templateDateProblem(db, campaign, atMs) {
  if (!campaign.brand_template) return null
  return dateProblem(campaign.brand_template, { atMs, zone: await getLocationZone(db, campaign.location_id) })
}
