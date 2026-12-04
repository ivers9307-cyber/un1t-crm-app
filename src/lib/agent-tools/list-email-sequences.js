// MCPWRITES.2 part C — `list_email_sequences`: the studio's automatic
// sequences. Read only. Gate: Email and the sequence-builder rule.

import { z } from 'zod'
import { uuidLike } from '@/lib/schemas'
import { defineTool } from './registry.js'
import { sequenceGate } from './_email-sequence.js'
import { listSequencesForAgent, SEQUENCE_STATUSES } from '@/lib/sequences-for-agents'

export default defineTool({
  name: 'list_email_sequences',
  title: 'Email sequences',
  description: 'Lists the studio\'s automatic sequences (id, name, status, what starts it, how many published steps, '
    + 'and whether an unpublished draft is waiting), most recently changed first, up to 50. status narrows it: '
    + 'draft, active, paused or archived. Use get_email_sequence for the steps and the numbers.',
  inputSchema: z.object({
    studio_id: uuidLike.optional().describe('A studio id; omit for the default studio.'),
    status: z.enum(SEQUENCE_STATUSES).optional().describe('Only sequences in this status.'),
  }),
  gate: (user, studioId) => sequenceGate(user, studioId),
  run: async (input, ctx) => listSequencesForAgent(ctx.db, ctx.studio.id, { status: input.status }),
})
