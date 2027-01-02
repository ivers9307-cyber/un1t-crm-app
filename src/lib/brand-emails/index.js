// TPLLOCK.1 — the approved email templates, and the one function that turns a
// filled-in one into an email. Pure: the same blanks give the same bytes, and
// the sha256 in the mark is how a later edit by a person is noticed.
//
// A change to how a template looks is a new `version` of it. Emails already
// made keep the HTML they were approved with.

import { createHash } from 'node:crypto'
import { escapeHtml } from '@/lib/html-escape'
import { resolveZone, zonedWallClockToInstant } from '@/lib/location-time'
import { words } from './fields.js'
import { document } from './layout.js'
import bigOffer from './templates/big-offer.js'
import lastCall from './templates/last-call.js'
import threeWays from './templates/three-ways.js'
import firstWeek from './templates/first-week.js'
import straightAnswers from './templates/straight-answers.js'
import comeBack from './templates/come-back.js'
import event from './templates/event.js'
import bringAFriend from './templates/bring-a-friend.js'
import memberStory from './templates/member-story.js'
import coachWorkout from './templates/coach-workout.js'
import challenge from './templates/challenge.js'
import monthly from './templates/monthly.js'
import needToKnow from './templates/need-to-know.js'

export const BRAND_TEMPLATES = Object.freeze([
  bigOffer, lastCall, threeWays, firstWeek, straightAnswers, comeBack,
  event, bringAFriend, memberStory, coachWorkout, challenge,
  monthly, needToKnow,
])

/** The template with this id, or null. */
export const brandTemplate = (id) => BRAND_TEMPLATES.find((t) => t.id === id) ?? null

export const htmlSha256 = (html) => createHash('sha256').update(html).digest('hex')

/** A blank's checked value as safe HTML. Dates and choices reach the template as they are. */
function drawn(field, value, photoUrl) {
  switch (field.kind) {
    case 'line': case 'text': return words(value)
    case 'photo': return { url: escapeHtml(photoUrl), alt: escapeHtml(value.alt) }
    case 'link': case 'price': return escapeHtml(value)
    default: return value
  }
}

/**
 * @param {{ template: object, values: Record<string, any>, photoUrl?: string | null,
 *   studio: { name: string, zone: string }, logoUrl?: string | null }} input
 *   values: from checkFields. photoUrl: the cropped copy of values.photo.
 * @returns {{ html: string, mark: { v: 1, id: string, version: number, fields: object,
 *   html_sha256: string, ends_at: string | null, event_on: string | null } }}
 *   mark.fields holds every blank, null where it was left out, so filling it
 *   again gives the same email.
 */
export function fillBrandEmail({ template, values, photoUrl = null, studio, logoUrl = null }) {
  if (values.photo && !photoUrl) throw new Error('fillBrandEmail: a photo needs its cropped copy')
  const blanks = Object.fromEntries(template.fields.filter((f) => f.key in values).map((f) => [f.key, drawn(f, values[f.key], photoUrl)]))
  const studioName = escapeHtml(studio.name)
  const html = document({
    body: template.body(blanks, { studio: studioName }),
    studio: studioName,
    logoUrl: logoUrl && /^https:\/\//i.test(logoUrl) ? escapeHtml(logoUrl) : null,
    isUpdate: template.type === 'update',
  })
  const [endDay, endTime] = (values.ends_at || '').split('T')
  return {
    html,
    mark: {
      v: 1,
      id: template.id,
      version: template.version,
      fields: Object.fromEntries(template.fields.map((f) => [f.key, values[f.key] ?? null])),
      html_sha256: htmlSha256(html),
      ends_at: endDay ? new Date(zonedWallClockToInstant(endDay, endTime, resolveZone(studio.zone))).toISOString() : null,
      event_on: values.event_on ?? null,
    },
  }
}
