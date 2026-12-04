import { NextResponse } from 'next/server'
import { z } from 'zod'
import { withAuth } from '@/lib/with-auth'
import { assertLocationAccessOr404 } from '@/lib/auth'
import { logError } from '@/lib/log'
import { canBuildSequencesAt, canBuildSequencesSomewhere, sequencePermissionRequired, sequenceNotFound } from '@/lib/sequence-access'
import { runFlowAgent } from '@/lib/sequences/agent/run'
import { validateBody } from '@/lib/validate'
import { refuseIfFollowupOwned, isRetiredFollowupSequence, retiredFollowupResponse } from '@/lib/followup-owned-sequences'

const AgentSchema = z.object({
  prompt: z.string().optional(),
}).passthrough()

// FLOW-GRAPH Phase 3 — POST /api/sequences/[id]/graph/agent
// Turn a plain-English ask into a flow graph and save it as a DRAFT for review.
// The agent self-corrects against validateGraph; the result is only ever written
// to draft_graph (never published) — the operator reviews + publishes in the
// builder. The runner is untouched.
export const runtime = 'nodejs'
export const maxDuration = 120 // up to a few opus calls in the self-correct loop

// withAuth only signs the caller in; the builder checks (somewhere, then at
// the sequence's studio, 404 for another studio's) run here in their old order.
export const POST = withAuth({ permission: null, location: false }, async ({ user, db, request, params }) => {
  if (!canBuildSequencesSomewhere(user)) return sequencePermissionRequired()

  const { data: sequence } = await db.from('email_sequences')
    .select('location_id, name, trigger_type, trigger_config, status').eq('id', params.id).single()
  if (!sequence) return sequenceNotFound()
  const guard = assertLocationAccessOr404(user, sequence.location_id)
  if (guard) return guard
  // SEQROUTEGATE.1 — the builder's rule (email or whatsapp) at the sequence.
  if (!canBuildSequencesAt(user, sequence.location_id)) return sequencePermissionRequired()
  const owned = await refuseIfFollowupOwned(db, { id: params.id, location_id: sequence.location_id })
  if (owned) return owned
  // PIPEBUILD.5n — this route rewrites trigger_type / trigger_config, which
  // would take a retired follow-up sequence out of the retired rule (the same
  // refusal PUT /api/sequences/[id] gives).
  if (isRetiredFollowupSequence(sequence)) return retiredFollowupResponse()

  const validation = await validateBody(request, AgentSchema, { allowEmpty: true })
  if (!validation.ok) return validation.response
  const body = validation.data
  const prompt = typeof body?.prompt === 'string' ? body.prompt.trim() : ''
  if (!prompt) return NextResponse.json({ success: false, error: 'Describe the sequence you want.' }, { status: 400 })
  if (prompt.length > 4000) return NextResponse.json({ success: false, error: 'That description is too long.' }, { status: 400 })

  const apiKey = process.env.ANTHROPIC_API_KEY
  if (!apiKey) return NextResponse.json({ success: false, error: 'AI is not configured.' }, { status: 500 })

  const trigger = { type: sequence.trigger_type || 'manual', config: sequence.trigger_config || {} }
  const result = await runFlowAgent({ apiKey, prompt, trigger, locationId: sequence.location_id })
  if (!result.ok) return NextResponse.json({ success: false, error: result.error || 'The AI could not build a flow.' }, { status: 502 })

  // Save the agent's draft + its RECOMMENDED trigger + name so the settings
  // panel shows them. The graph goes to draft_graph (never published — the
  // operator reviews + Publishes). The trigger is a recommendation persisted to
  // the sequence's columns; if the agent picks the webhook trigger, the settings
  // panel's Regenerate generates the token (none is created here).
  const update = {
    draft_graph: result.graph,
    trigger_type: result.graph.trigger?.type || sequence.trigger_type,
    trigger_config: result.graph.trigger?.config || {},
  }
  // A webhook address belongs to the webhook trigger it was made for: when
  // the trigger type changes here, in either direction, any stored token goes.
  if (update.trigger_type !== sequence.trigger_type) update.webhook_token = null
  // Adopt the AI's name only while the sequence is still untitled — don't clobber a name the operator chose.
  const isUntitled = !sequence.name || /^untitled/i.test(sequence.name)
  if (result.name && isUntitled) update.name = result.name

  const { error } = await db.from('email_sequences').update(update).eq('id', params.id)
  if (error) {
    logError('sequences', 'flow agent draft save failed', { sequenceId: params.id, code: error.code ?? null, message: error.message })
    return NextResponse.json({ success: false, error: 'Could not save the draft just now.' }, { status: 500 })
  }

  return NextResponse.json({ success: true, graph: result.graph, validation: result.validation, name: update.name || sequence.name, exhausted: !!result.exhausted })
})
