// MCPINBOX.1 — `get_inbox_catchup`: a period's WhatsApp and Instagram
// conversations at the studio with their messages, in one call, so a client
// can summarise a day without opening every thread. Read-only.

import { z } from 'zod'
import { uuidLike } from '@/lib/schemas'
import { defineTool } from './registry.js'
import { reportPeriodError } from '@/lib/report-period'
import {
  readInboxCatchupForAgent, CATCHUP_MAX_DAYS, CATCHUP_THREADS, CATCHUP_MESSAGES_PER_THREAD, CATCHUP_TEXT_CHARS,
} from '@/lib/inbox-for-agents'
import { inboxGate, channelField, INBOX_RULES } from './_inbox.js'

export default defineTool({
  name: 'get_inbox_catchup',
  title: 'Inbox catch-up',
  description: 'A catch-up of the studio\'s inbox for a period: every WhatsApp and Instagram conversation where a customer '
    + 'wrote, or a person or Mia replied, between two studio calendar days (default today; at most '
    + `${CATCHUP_MAX_DAYS} days), with its messages in that period, totals, and the queue counts as of now. `
    + 'Conversations whose only traffic was a broadcast or an automated send (a reminder, a confirmation) are left out, '
    + 'and automated_messages counts only those inside the listed conversations. '
    + `Returns up to ${CATCHUP_THREADS} conversations, the latest ${CATCHUP_MESSAGES_PER_THREAD} messages of each, text cut at `
    + `${CATCHUP_TEXT_CHARS} characters; "truncated" names anything cut, so narrow the dates or open a conversation `
    + 'with get_inbox_conversation.'
    + INBOX_RULES,
  inputSchema: z.object({
    studio_id: uuidLike.optional().describe('A studio id; omit for the default studio.'),
    start: z.string().optional().describe('First day, YYYY-MM-DD, on the studio\'s calendar. Default: today.'),
    end: z.string().optional().describe('Last day (inclusive), YYYY-MM-DD. Default: the start day.'),
    channel: channelField,
  }).superRefine((value, ctx) => {
    if (value.start === undefined && value.end === undefined) return
    if (value.start === undefined) return ctx.addIssue({ code: 'custom', message: 'start is required when end is given.' })
    const message = reportPeriodError(value.start, value.end ?? value.start, {
      startName: 'start', endName: 'end', maxDays: CATCHUP_MAX_DAYS, what: 'An inbox catch-up',
    })
    if (message) ctx.addIssue({ code: 'custom', message })
  }),
  gate: (user, studioId) => inboxGate(user, studioId),
  run: async (input, ctx) => {
    const { db, studio, nowMs, zone, today } = ctx
    const start = input.start ?? today
    const end = input.end ?? start
    const result = await readInboxCatchupForAgent(db, {
      locationId: studio.id, start, end, channel: input.channel ?? 'all', nowMs, zone,
    })
    return { studio: { id: studio.id, name: studio.name }, ...result }
  },
})
