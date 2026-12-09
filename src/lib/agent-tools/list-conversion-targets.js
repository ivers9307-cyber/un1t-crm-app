// MCPAGENT.3 — `list_conversion_targets`: for each class today at one
// studio, the booked people worth a sales conversation, with the reasons (on a
// trial, a first ever class, a class pack running low, a promo claimed with
// nothing bought, a lapsed member back in the room, a past trialist back in the
// room) and a few fact lines. The
// morning sales brief's job kind reads it through the scheduled-agent door; a
// person's own agent can ask the same question.
//
// It is a roster of names with what the studio knows about each, so it needs
// BOTH permissions at the studio: Contacts (the key search_contacts and
// get_contact stand on) and Class roster (get_class_roster's), and the studio
// must be one the door lets this call read contacts at. Everything is read by
// src/lib/studio-agents/sales-brief/targets.js, scoped to the one studio the
// call resolved to: this file names no table.
//
// The answer carries names (a name that is really a phone number is masked)
// and never a phone number or an email address. Current members and ClassPass
// or other aggregator visitors are never listed, nor (SALESBRIEF.5) a class
// pack holder with more than 2 credits left: they have bought. A fact that
// could not be read is named in `unknown_reads` and is unknown for everyone,
// never "none".
//
// TODAY ONLY. The tool takes no date. What it says about each person (credits,
// trial, classes attended) is read as of now, so another day's roster would
// carry today's facts under the wrong date: "First ever class today" for a
// class next week. The schema is strict, so a `date` is refused, not ignored.
//
// SALESBRIEF.2 — two more answers, read in the same pass. `chase`: the people
// NOT booked in today who are worth a message (on a trial with nothing booked,
// or booked lately and never attended). `previous`: when the caller hands in
// the people of an earlier brief (each with the class they were flagged in),
// what happened to them since: came, missed, became a member, a note written.
// `previous` is the one input besides the studio; its date is the earlier
// brief's own and never moves the roster, which is always today's.
//
// SALESBRIEF.4 — `highlights`: the current MEMBERS booked in today whose class
// today is a milestone number of classes (sales-brief/highlights.js). A
// separate answer: members stay off `classes[].people` and `chase`. Null at a
// studio whose platform keeps no lifetime count (Glofox).
//
// A studio with no membership platform (neither Glofox nor un1t.online) has no
// sales brief: the call is refused in plain words, never answered from another
// studio's Glofox columns.

import { z } from 'zod'
import { uuidLike } from '@/lib/schemas'
import { defineTool, ToolRefusal } from './registry.js'
import { agentContactName } from './_contact-mask.js'
import { readableContactStudios } from './_contact-scope.js'
import { hasPermissionForLocation } from '@/lib/permissions'
import { loadConversionTargets } from '@/lib/studio-agents/sales-brief/targets'
import { NoMembershipPlatformError } from '@/lib/studio-agents/sales-brief/snapshots'

/** The refusal for a studio on neither Glofox nor un1t.online. */
export const NO_MEMBERSHIP_PLATFORM_MESSAGE = 'This studio has no membership platform connected, so there is no sales brief for it.'

/** The most people of an earlier brief one call answers for. */
export const PREVIOUS_PEOPLE_MAX = 200

const mayRead = (user, studioId) => hasPermissionForLocation(user, studioId, 'contacts')
  && hasPermissionForLocation(user, studioId, 'class_roster')

const person = (p) => ({
  contact_id: p.contact_id,
  name: agentContactName(p.name),
  reasons: p.reasons,
  alerts: p.alerts,
  facts: p.facts,
})

export default defineTool({
  name: 'list_conversion_targets',
  title: 'Conversion targets',
  description: 'For each class today at a studio (always today on the studio\'s calendar: it takes no date), '
    + 'the booked people worth a sales conversation: each person\'s contact id and name, the reasons (on a '
    + 'trial, a trial ending or on its final class, a first ever class at any studio of the organisation, a '
    + 'class pack with 1 or 2 credits left, a promo claimed with nothing bought since, a lapsed member back in the '
    + 'room, someone who took a trial before and is back in the room) and fact lines (first class at this studio, '
    + 'a trial that ended lately, classes attended, pipeline board and column, the last note). A trial is whatever '
    + 'the studio\'s Trial products list, a trial landing page or the platform\'s own free trial says it is, and '
    + 'the trial reason\'s label is the product\'s own name (Paid trial or Free trial when it has none); a person '
    + 'on a listed trial is shown as on that trial even when the platform calls the product a membership. Classes are in '
    + 'timetable order; a class with nobody to flag is listed with no people. At most 15 people a class (more '
    + 'counts the rest). Current members of this studio or of another studio of the same organisation, and '
    + 'ClassPass or other aggregator visitors, are never listed, and neither is a class pack holder with more '
    + 'than 2 credits left who is not on a trial (they have bought). unknown_reads names any fact that could not be '
    + 'read: it is unknown for everyone, not absent. Each person also carries alerts (for example nothing booked '
    + 'after today). chase lists the people NOT booked in today who are worth a message: on a trial with nothing '
    + 'booked, or booked in the last 14 days and never attended (null when it could not be worked out). Given '
    + 'previous (an earlier brief\'s date and its people, each with the class they were flagged in), previous '
    + 'answers what happened to them: how many came, missed, became members, and had a note written since. '
    + 'highlights is separate from the sales lists: the current members of this studio booked in today whose '
    + 'class today is a milestone number of classes attended at this studio (the 10th, 25th, 50th, 100th, 150th, '
    + '200th, then every 100th), each with the milestone and the class. It is null where the count is not a '
    + 'lifetime count (a Glofox studio, whose history starts in June 2026) or could not be read: null is not known, '
    + 'never nobody. '
    + 'No phone number or email address is returned. A studio with '
    + 'no membership platform connected has no sales brief and is refused. Needs the Contacts and Class roster '
    + 'permissions at the studio.',
  // Strict: a `date` (or anything else) is refused, never quietly ignored and answered for today.
  inputSchema: z.object({
    studio_id: uuidLike.optional().describe('A studio id; omit for the default studio.'),
    previous: z.object({
      date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).describe('The date of an earlier brief, YYYY-MM-DD.'),
      people: z.array(z.object({ class_id: uuidLike, contact_id: uuidLike }).strict()).max(PREVIOUS_PEOPLE_MAX)
        .describe('The people on that brief, each with the class they were flagged in.'),
    }).strict().optional().describe('An earlier brief, to be told what happened to its people since.'),
  }).strict(),
  gate: (user, studioId) => mayRead(user, studioId),
  run: async (input, ctx) => {
    const { db, user, studio, zone, today, nowMs } = ctx
    // The door decides where this call may read contacts (_contact-scope.js).
    if (!readableContactStudios(user, ctx).includes(studio.id)) {
      throw new ToolRefusal('forbidden', `Contacts cannot be read at ${studio.name} through this connection.`)
    }

    let targets
    try {
      targets = await loadConversionTargets(db, { studio, today, zone, nowMs, previous: input?.previous ?? null })
    } catch (err) {
      if (err instanceof NoMembershipPlatformError) throw new ToolRefusal('invalid_input', NO_MEMBERSHIP_PLATFORM_MESSAGE)
      throw err
    }
    return {
      date: targets.date,
      studio: targets.studio,
      classes: targets.classes.map((c) => ({
        id: c.id,
        name: c.name,
        starts_at: c.starts_at,
        time_label: c.time_label,
        booked: c.booked,
        people: c.people.map(person),
        more: c.more,
      })),
      chase: targets.chase ? { people: targets.chase.people.map(person), more: targets.chase.more } : null,
      previous: targets.previous
        ? {
          ...targets.previous,
          missed_names: targets.previous.missed_names.map(agentContactName),
          no_note_names: targets.previous.no_note_names ? targets.previous.no_note_names.map(agentContactName) : null,
        }
        : null,
      highlights: targets.highlights
        ? { people: targets.highlights.people.map((h) => ({ ...h, name: agentContactName(h.name) })), more: targets.highlights.more }
        : null,
      unknown_reads: targets.unknown_reads,
    }
  },
})
