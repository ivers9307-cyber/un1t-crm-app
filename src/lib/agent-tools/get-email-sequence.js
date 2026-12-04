// MCPWRITES.2 part C — `get_email_sequence`: one sequence at this studio: what
// is live, any unpublished draft, and (for manager tier, the CRM stats page's
// own rule) its numbers. Counts only: nobody who is enrolled is named.
// Read only. Gate: Email and the sequence-builder rule.

import { z } from 'zod'
import { uuidLike } from '@/lib/schemas'
import { defineTool } from './registry.js'
import { isManagerAt } from '@/lib/mcp/context'
import { sequenceGate, sequenceAtStudio } from './_email-sequence.js'
import { describeGraph, publishedGraphOf, graphIsAgentExpressible, sequenceIsFollowupOwned } from '@/lib/sequences-for-agents'
import { loadSequenceStats } from '@/lib/sequences/stats'
import { describeAgentTrigger, triggerIsAgentSettable } from '@/lib/sequence-triggers-for-agents'

export default defineTool({
  name: 'get_email_sequence',
  title: 'Email sequence',
  description: 'Returns one automatic sequence: its status and what starts it (trigger, in the shape '
    + 'update_email_sequence_draft takes; a trigger chosen in the CRM from outside that list shows as '
    + '{ type: "set_in_crm", crm_trigger }), the steps that are live (waits, emails '
    + 'with subject and wording, other step types by name), any unpublished draft, whether update_email_sequence_draft '
    + 'can change it, and for managers its numbers: people enrolled, active, completed and exited, and per email step '
    + 'sent, opened, clicked and bounced. Totals only, never who.',
  inputSchema: z.object({
    studio_id: uuidLike.optional().describe('A studio id; omit for the default studio.'),
    sequence_id: uuidLike.describe('The sequence (list_email_sequences).'),
  }),
  gate: (user, studioId) => sequenceGate(user, studioId),
  run: async (input, ctx) => {
    const { db, user, studio } = ctx
    const sequence = await sequenceAtStudio(db, studio, input.sequence_id)
    const published = describeGraph(publishedGraphOf(sequence))
    const draft = describeGraph(sequence.draft_graph)

    let editable = true
    // The trigger can be set on any draft that is not a board's own, whatever its steps hold.
    let triggerSettable = triggerIsAgentSettable(sequence)
    let why = null
    if (sequence.status !== 'draft') {
      editable = false
      triggerSettable = false
      why = `This sequence is ${sequence.status}. Only a draft can be changed here; change this one in the CRM.`
    } else if (await sequenceIsFollowupOwned(db, studio.id, sequence.id)) {
      editable = false
      triggerSettable = false
      why = 'This follow-up belongs to a pipeline board. Change it in Settings, Pipelines.'
    } else if (!graphIsAgentExpressible(sequence.draft_graph ?? publishedGraphOf(sequence))) {
      editable = false
      why = 'It has steps other than emails and waits, or it branches. Change it in the CRM.'
    }

    let numbers = null
    if (isManagerAt(user, studio.id)) {
      // Called for the studio-scoped sequence's id only.
      const stats = await loadSequenceStats(db, sequence.id)
      if (!stats.ok) throw new Error(`Failed to load the sequence's numbers: ${stats.error}`)
      // per_step is keyed by step id; say which step each is.
      const stepOf = new Map((sequence.sequence_steps || []).map((s) => [s.id, s]))
      numbers = {
        enrolments: stats.enrolments,
        exit_reasons: stats.exit_reasons,
        ...(stats.warning ? { warning: stats.warning } : {}),
        email_steps: Object.entries(stats.per_step).map(([id, n]) => ({
          step_order: stepOf.get(id)?.step_order ?? null,
          subject: stepOf.get(id)?.subject ?? null,
          ...n,
        })).sort((a, b) => (a.step_order ?? 1e9) - (b.step_order ?? 1e9)),
      }
    }

    return {
      sequence: {
        id: sequence.id,
        name: sequence.name,
        description: sequence.description ?? null,
        status: sequence.status,
        // MCPSEQTRIGGER.1 — the shape the draft tools take.
        trigger: describeAgentTrigger(sequence),
      },
      live: published,
      unpublished_draft: draft,
      editable_from_claude: editable,
      trigger_settable_from_claude: triggerSettable,
      ...(why ? { not_editable_because: why } : {}),
      numbers,
      ...(numbers ? {} : { numbers_note: 'The numbers are shown to managers.' }),
    }
  },
})
