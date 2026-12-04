// BIZBRIEF.1 — `get_business_metrics`: how one studio's member base and
// activity moved over the last seven complete days against the seven before.
// The weekly business brief's job kind reads it through the scheduled-agent
// door; an owner's own agent can ask the same question.
//
// COUNTS ONLY. No name, no contact id, no phone number, no email address and
// no money: not revenue, not what anyone owes. Every number is read by
// src/lib/studio-agents/business-brief/metrics.js, scoped to the one studio
// the call resolved to: this file names no table.
//
// These are the Business dashboard's numbers, so the gate is that dashboard's
// own permission at the studio (`dashboard_business`: owner-level by default).
//
// A number that could not be read is null and its read is named in
// `unknown_reads`: unknown, never zero. THE LAST SEVEN DAYS ONLY: the tool
// takes no dates, because "now" is read live and a past week would carry
// today's standing under the wrong date. The schema is strict, so a date is
// refused, not ignored. A studio with no membership platform (neither Glofox
// nor un1t.online) is refused in plain words.

import { z } from 'zod'
import { uuidLike } from '@/lib/schemas'
import { defineTool, ToolRefusal } from './registry.js'
import { hasPermissionForLocation } from '@/lib/permissions'
import { loadBusinessMetrics, NoBusinessPlatformError } from '@/lib/studio-agents/business-brief/metrics'

/** The refusal for a studio on neither Glofox nor un1t.online. */
export const NO_BUSINESS_PLATFORM_MESSAGE = 'This studio has no membership platform connected, so there are no business numbers for it.'

/** The web permission these numbers need at the studio: the Business dashboard's own. */
export const BUSINESS_METRICS_PERMISSION = 'dashboard_business'

export default defineTool({
  name: 'get_business_metrics',
  title: 'Business numbers, week over week',
  description: 'How a studio\'s business moved over the last seven complete days (this_week: the seven days that end '
    + 'yesterday on the studio\'s calendar) against the seven before (last_week). It takes no dates. Members: active '
    + '(a membership that is billing), paused and behind on payment, each as it stands now and as it stood a week '
    + 'ago; class pack holders; the active count on the same weekday of the last four weeks; and how many joined, '
    + 'cancelled, started or ended a pause, fell behind or cleared a debt in each week. Activity in each week: class '
    + 'visits (attended bookings), classes run, trials bought on the website and new contacts. Counts only: no '
    + 'names, no contact details and no money. A null is a number that could not be read or that the studio\'s '
    + 'platform keeps no record of (unknown, never zero); unknown_reads names any read that failed. A studio with '
    + 'no membership platform connected is refused. Needs the Business dashboard permission at the studio.',
  // Strict: a date (or anything else) is refused, never quietly ignored.
  inputSchema: z.object({
    studio_id: uuidLike.optional().describe('A studio id; omit for the default studio.'),
  }).strict(),
  gate: (user, studioId) => hasPermissionForLocation(user, studioId, BUSINESS_METRICS_PERMISSION),
  run: async (_input, ctx) => {
    const { db, studio, zone, today } = ctx
    try {
      return await loadBusinessMetrics(db, { studio, today, zone })
    } catch (err) {
      if (err instanceof NoBusinessPlatformError) throw new ToolRefusal('invalid_input', NO_BUSINESS_PLATFORM_MESSAGE)
      throw err
    }
  },
})
