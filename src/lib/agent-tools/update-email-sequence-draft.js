// MCPWRITES.2 part C — `update_email_sequence_draft`: name, description and
// the steps of a sequence that is STILL A DRAFT. Richard, 30 Nov 2026: Claude
// builds drafts; switching one on, and changing a live one, stay in the CRM.
//
// `steps` is the whole list and replaces the unpublished draft: a straight
// line of emails and waits, compiled to a graph and judged by the builder's
// own publish validation (buildLinearGraph), then written to draft_graph only
// (saveDraftSequenceForAgent, pinned to status 'draft' in the write). Email
// bodies are rendered by the server from blocks, with merge tags checked, or
// name a marketing template the studio already has.
//
// Refused, never flattened: a sequence that is not a draft; a pipeline board's
// own follow-up; and a draft that already holds something this tool cannot
// express (a WhatsApp step, a branch, a tag or task step).
// Nothing here publishes or enrols anyone.
//
// MCPSEQTRIGGER.1 — `trigger` sets what will start the draft, from the fixed
// list only, checked against the studio's real tags and boards
// (checkedTrigger). It rides the same draft-pinned write, so it can never land
// on a live sequence, and a trigger on a draft starts nothing. A trigger set in
// the CRM to something outside the list is not replaced here.
// Gate: Email and the sequence-builder rule.

import { z } from 'zod'
import { uuidLike } from '@/lib/schemas'
import { defineTool, ToolRefusal } from './registry.js'
import { sequenceGate, sequenceAtStudio, checkedTrigger, IN_THE_BUILDER } from './_email-sequence.js'
import { EmailBlocksSchema, MERGE_TAG_HELP, buildBody, checkSubject } from './_email-draft.js'
import {
  SEQUENCE_STEP_CAP, buildLinearGraph, graphIsAgentExpressible, publishedGraphOf, saveDraftSequenceForAgent,
  sequenceIsFollowupOwned,
} from '@/lib/sequences-for-agents'
import { loadMarketingTemplate } from '@/lib/email-templates-for-agents'
import { describeAgentTrigger, triggerIsAgentSettable, AGENT_TRIGGER_HELP } from '@/lib/sequence-triggers-for-agents'
import { parseGraphShape } from '@/lib/sequences/graph/schema'

const WaitStep = z.object({
  type: z.literal('wait'),
  days: z.number().int().min(0).max(365).default(0),
  hours: z.number().int().min(0).max(23).default(0),
}).refine((w) => w.days > 0 || w.hours > 0, 'A wait needs at least one hour.')

const EmailStep = z.object({
  type: z.literal('email'),
  subject: z.string().trim().min(1).max(200).optional().describe(`The subject line. ${MERGE_TAG_HELP}`),
  blocks: EmailBlocksSchema.optional().describe('The body as blocks, as for create_email_draft. Give blocks or template_id, not both.'),
  template_id: uuidLike.optional().describe('A marketing template (list_email_templates) to send instead of blocks.'),
})

export default defineTool({
  name: 'update_email_sequence_draft',
  title: 'Update email sequence draft',
  description: 'Changes a sequence that is still a draft (see list_email_sequences): its name, description, its '
    + 'steps, or its trigger (what will start it, from a short fixed list checked against this studio\'s real tags '
    + 'and pipeline stages; any other trigger is chosen in the CRM). steps is the WHOLE list in order and replaces what was there: each step is a wait '
    + '({ type: "wait", days, hours }) or an email ({ type: "email", subject, blocks } or '
    + '{ type: "email", template_id }). A sequence that is active, paused or archived, one that belongs to a pipeline '
    + 'board, and a draft holding WhatsApp steps or branches are refused: change those in the CRM. It sends nothing '
    + 'and enrols nobody; a person switches the sequence on in the CRM. This writes to the CRM: confirm with the user '
    + 'first and never retry on your own.',
  inputSchema: z.object({
    studio_id: uuidLike.optional().describe('A studio id; omit for the default studio.'),
    sequence_id: uuidLike.describe('The sequence (list_email_sequences).'),
    name: z.string().trim().min(1).max(200).optional(),
    description: z.string().trim().max(2000).nullable().optional(),
    steps: z.array(z.discriminatedUnion('type', [WaitStep, EmailStep])).min(1).max(SEQUENCE_STEP_CAP).optional()
      .describe(`The whole list of steps, 1 to ${SEQUENCE_STEP_CAP}.`),
    // Loose on purpose: checkedTrigger refuses with a sentence naming the valid choices.
    trigger: z.union([z.object({}).passthrough(), z.string()]).optional().describe(AGENT_TRIGGER_HELP),
  }),
  gate: (user, studioId) => sequenceGate(user, studioId),
  writes: true,
  run: async (input, ctx) => {
    const { db, user, studio } = ctx
    if (input.name === undefined && input.description === undefined && input.steps === undefined && input.trigger === undefined) {
      throw new ToolRefusal('invalid_input', 'Give at least one of name, description, steps and trigger.')
    }
    const sequence = await sequenceAtStudio(db, studio, input.sequence_id)
    if (sequence.status !== 'draft') {
      throw new ToolRefusal('conflict', `This sequence is ${sequence.status}, so it cannot be changed here. Change it in the CRM.`)
    }
    // Throws when unreadable: a failed call, never "not owned".
    if (await sequenceIsFollowupOwned(db, studio.id, sequence.id)) {
      throw new ToolRefusal('conflict', 'This follow-up belongs to a pipeline board. Change it in Settings, Pipelines.')
    }

    let trigger
    if (input.trigger !== undefined) {
      if (!triggerIsAgentSettable(sequence)) {
        throw new ToolRefusal('conflict', `This draft's trigger (${sequence.trigger_type}) was set in the CRM and cannot be expressed here, so it is not replaced. Change it in the CRM.`)
      }
      trigger = await checkedTrigger(db, studio, input.trigger)
    }
    // What the row will hold once this write lands: the graph's trigger follows it.
    const starting = trigger ? { ...sequence, trigger_type: trigger.trigger_type, trigger_config: trigger.trigger_config } : sequence

    let draftGraph
    if (input.steps !== undefined) {
      if (!graphIsAgentExpressible(sequence.draft_graph ?? publishedGraphOf(sequence))) {
        throw new ToolRefusal('conflict', 'This draft has steps other than emails and waits, or it branches, and replacing its steps here would lose them. Change it in the CRM.')
      }
      const built = []
      for (const [i, step] of input.steps.entries()) {
        const where = `Step ${i + 1}`
        if (step.type === 'wait') {
          built.push({ type: 'wait', config: { days: step.days, hours: step.hours, minutes: 0 } })
          continue
        }
        if ((step.blocks === undefined) === (step.template_id === undefined)) {
          throw new ToolRefusal('invalid_input', `${where}: give exactly one of blocks and template_id.`)
        }
        checkSubject(step.subject, `${where}: the subject`)
        if (step.blocks !== undefined) {
          if (!step.subject) throw new ToolRefusal('invalid_input', `${where}: an email written as blocks needs a subject.`)
          const body = await buildBody(db, user, studio, step.blocks)
          built.push({ type: 'email', config: { subject: step.subject, html_content: body.html_content, template_id: null, agent_blocks: body.agent_blocks } })
        } else {
          const template = await loadMarketingTemplate(db, studio.id, step.template_id)
          if (!template) throw new ToolRefusal('not_found', `${where}: template not found.`)
          const subject = step.subject ?? template.subject
          if (!subject) throw new ToolRefusal('invalid_input', `${where}: this template has no subject of its own, so give one.`)
          built.push({ type: 'email', config: { subject, html_content: null, template_id: template.id } })
        }
      }
      const graph = buildLinearGraph(starting, built)
      if (!graph.ok) throw new ToolRefusal('invalid_input', `The steps do not make a valid sequence: ${graph.errors.join('; ')}`)
      draftGraph = graph.graph
    } else if (trigger && sequence.draft_graph) {
      // The row is what the engine reads; an unpublished draft's own copy is
      // kept in step, steps untouched (whatever they are). A draft that does
      // not parse is left exactly as it is.
      const mirrored = parseGraphShape({ ...sequence.draft_graph, trigger: { type: trigger.trigger_type, config: trigger.trigger_config } })
      if (mirrored.ok) draftGraph = mirrored.data
    }

    const saved = await saveDraftSequenceForAgent(db, {
      locationId: studio.id, sequenceId: sequence.id, name: input.name, description: input.description, draftGraph,
      ...(trigger ? { trigger: { trigger_type: trigger.trigger_type, trigger_config: trigger.trigger_config } } : {}),
    })
    // The write is pinned to status 'draft': switched on in between, it matches nothing.
    if (!saved) throw new ToolRefusal('conflict', 'This sequence is no longer a draft, so nothing was changed. Check it with get_email_sequence.')
    return {
      sequence: { id: saved.id, name: saved.name, status: saved.status, trigger: describeAgentTrigger(starting) },
      ...(input.steps !== undefined ? { steps_saved: draftGraph.nodes.length } : {}),
      ...(trigger?.warnings.length ? { warnings: trigger.warnings } : {}),
      note: `Saved as an unpublished draft. Nothing is sent and nobody is enrolled. ${IN_THE_BUILDER}`,
    }
  },
})
