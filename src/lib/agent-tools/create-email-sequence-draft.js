// MCPWRITES.2 part C — `create_email_sequence_draft`: a new, empty sequence at
// the studio, ALWAYS a draft (createDraftSequenceForAgent). It can do nothing
// until a person opens it in the CRM's builder and presses Publish. No tool
// switches a sequence on, and no tool enrols anyone.
// MCPSEQTRIGGER.1 — it may carry a trigger from the fixed list, checked
// against the studio's real tags and boards (checkedTrigger); without one, the
// manual trigger. A trigger on a draft starts nothing.
// Gate: Email and the sequence-builder rule.

import { z } from 'zod'
import { uuidLike } from '@/lib/schemas'
import { defineTool } from './registry.js'
import { sequenceGate, checkedTrigger, IN_THE_BUILDER } from './_email-sequence.js'
import { createDraftSequenceForAgent } from '@/lib/sequences-for-agents'
import { describeAgentTrigger, AGENT_TRIGGER_HELP } from '@/lib/sequence-triggers-for-agents'

export default defineTool({
  name: 'create_email_sequence_draft',
  title: 'Create email sequence draft',
  description: 'Creates a new automatic sequence at the studio as an empty draft (a name, an optional description '
    + 'and an optional trigger: what will start it, from a short fixed list checked against this studio\'s real tags '
    + 'and pipeline stages; without one it is manual). Add its emails and waits with update_email_sequence_draft. It '
    + 'sends nothing and enrols nobody: it stays a draft until a person switches it on in the CRM. This writes to the '
    + 'CRM: confirm with the user first and never retry on your own.',
  inputSchema: z.object({
    studio_id: uuidLike.optional().describe('A studio id; omit for the default studio.'),
    name: z.string().trim().min(1).max(200).describe('The sequence name, as it will show in the CRM.'),
    description: z.string().trim().max(2000).optional(),
    // Loose on purpose: checkedTrigger refuses with a sentence naming the valid choices.
    trigger: z.union([z.object({}).passthrough(), z.string()]).optional().describe(AGENT_TRIGGER_HELP),
  }),
  gate: (user, studioId) => sequenceGate(user, studioId),
  writes: true,
  run: async (input, ctx) => {
    const { db, user, studio } = ctx
    const trigger = input.trigger === undefined ? undefined : await checkedTrigger(db, studio, input.trigger)
    const sequence = await createDraftSequenceForAgent(db, {
      locationId: studio.id, userId: user.id, name: input.name, description: input.description,
      ...(trigger ? { trigger: { trigger_type: trigger.trigger_type, trigger_config: trigger.trigger_config } } : {}),
    })
    return {
      sequence: { id: sequence.id, name: sequence.name, status: sequence.status, trigger: describeAgentTrigger(trigger ?? sequence) },
      ...(trigger?.warnings.length ? { warnings: trigger.warnings } : {}),
      note: `This is an empty draft. ${IN_THE_BUILDER}`,
    }
  },
})
