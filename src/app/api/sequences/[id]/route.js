import { randomBytes } from 'node:crypto'
import { createServerClient } from '@/lib/supabase'
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { getCurrentUser, assertLocationAccessOr404 } from '@/lib/auth'
import { canBuildSequencesAt, canBuildSequencesSomewhere, sequencePermissionRequired, sequenceNotFound } from '@/lib/sequence-access'
import { validateBody } from '@/lib/validate'
import { logError } from '@/lib/log'
import { whatsappApprovalIssues, loadTemplatesForApproval } from '@/lib/sequences/template-approval'
import { validateAudienceFilter, InvalidAudienceFilterError } from '@/lib/audience-filter'
import { SEQUENCE_BUILDER_ROW_SELECT, toBuilderSequence } from '@/lib/sequences/builder-shape'
import { uuidLike } from '@/lib/schemas'
import { refuseIfFollowupOwned, isRetiredFollowupSequence, retiredFollowupResponse } from '@/lib/followup-owned-sequences'

const SequenceUpdateSchema = z.object({
  name: z.string().min(1).max(200).optional(),
  description: z.string().max(2000).nullable().optional(),
  // Must match what the runner (lib/sequences.js) handles AND the
  // editor offers (SequenceEditor.jsx TRIGGER_TYPES). FLOW2 (mig
  // 131): added 'webhook' for inbound webhook-fired sequences.
  trigger_type: z.enum([
    'manual', 'audience_match', 'booking_created', 'first_booking', 'status_change',
    'event_reminder', 'tag_added',
    'race_registered', 'race_finished',
    'order_completed', 'order_failed', 'order_abandoned',
    'anniversary', 'inactivity',
    // pipeline_stage_change is the live name (CLASSIFY.2 renamed status_change,
    // kept as a legacy alias until the classic editor retires). segment_* and
    // achievement_unlocked were missing — the runner (triggers.js) fires them
    // but the API rejected them. Now aligned to the engine's trigger vocabulary.
    'pipeline_stage_change', 'segment_added', 'segment_removed', 'membership_state_change', 'achievement_unlocked',
    'webhook', 'contact_created', 'un1t_account_created', 'un1t_paid_trial_purchased', 'paid_trial_checkout_purchased',
    'paid_trial_checkout_abandoned',
  ]).optional(),
  trigger_config: z.unknown().optional(),
  goal_config: z.unknown().nullable().optional(),
  send_window: z.unknown().nullable().optional(),
  // The sequence-level audience gate (contactMatchesSequenceAudience). Same
  // { logic, filters } shape as campaigns/segments. PILLAR2.0b made it editable
  // in the builder so any sequence can be gated by a contact attribute (the
  // "trigger on an attribute, not just a saved segment" gap).
  audience_filter: z.unknown().nullable().optional(),
  // Mig 090 (Tier 3C). See create-route comment for semantics.
  re_enrolment_cooldown_days: z.number().int().min(0).max(3650).nullable().optional(),
  status: z.enum(['draft', 'active', 'paused', 'archived']).optional(),
  // FLOW2 — operator can ROTATE the secret via the editor;
  // null clears it (token-in-URL becomes the only auth). The
  // token itself is not operator-editable (auto-managed below).
  webhook_secret: z.string().min(0).max(128).nullable().optional(),
  // FLOW2 — pseudo-action: client sets this true to ROTATE the
  // webhook_token. We never accept the new value from the
  // client; server generates fresh hex.
  rotate_webhook_token: z.boolean().optional(),
})

// SEQROUTEGATE.1 — every column but webhook_token / webhook_secret (the
// builder's settings panel gets those from the /automations/[id] page's own
// read, and the token from the PUT response below) and the dead `active`,
// and (SEQCOUNTERS.1) the never-maintained total_* counters; the Performance
// panel counts from /stats.
const SEQUENCE_DETAIL_COLUMNS = [
  'id, location_id, name, description, status',
  'trigger_type, trigger_config, audience_filter, goal_config, send_window, re_enrolment_cooldown_days',
  'graph, draft_graph, graph_version',
  'from_email, from_name, reply_to',
  'audience_seeded_at, audience_seeded_by, audience_seed_count',
  'created_by, created_at, updated_at',
  'sequence_steps(*)',
].join(', ')

// GET /api/sequences/[id]
export async function GET(request, props) {
  const params = await props.params;
  const user = await getCurrentUser()
  if (!user) return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 })
  if (!canBuildSequencesSomewhere(user)) return sequencePermissionRequired()

  const db = createServerClient()
  const { data, error } = await db.from('email_sequences')
    .select(SEQUENCE_DETAIL_COLUMNS)
    .eq('id', params.id)
    .maybeSingle()

  // SEQROUTEGATE.1 — a failed read is a 500 (logged; PostgREST's message stays
  // server-side), only an absent row is a 404.
  if (error) {
    logError('sequences', 'sequence detail read failed', { sequenceId: params.id, code: error.code, err: error.message })
    return NextResponse.json({ success: false, error: 'Could not load the sequence' }, { status: 500 })
  }
  if (!data) return sequenceNotFound()

  const guard = assertLocationAccessOr404(user, data.location_id)
  if (guard) return guard
  // SEQROUTEGATE.1 — the builder's rule (email or whatsapp) at the sequence.
  if (!canBuildSequencesAt(user, data.location_id)) return sequencePermissionRequired()

  // Sort steps by step_order
  if (data.sequence_steps) {
    data.sequence_steps.sort((a, b) => a.step_order - b.step_order)
  }

  return NextResponse.json({ success: true, sequence: data })
}

// Key-order-independent JSON, so a trigger_config read back from jsonb compares
// equal to the one the settings panel posts.
function stableJson(v) {
  if (Array.isArray(v)) return `[${v.map(stableJson).join(',')}]`
  // A missing key and a null value are the same trigger; so are null and {}.
  if (v && typeof v === 'object') return `{${Object.keys(v).filter((k) => v[k] != null).sort().map((k) => `${JSON.stringify(k)}:${stableJson(v[k])}`).join(',')}}`
  return JSON.stringify(v ?? null)
}
const sameTriggerConfig = (a, b) => stableJson(a ?? {}) === stableJson(b ?? {})

// PUT /api/sequences/[id]
export async function PUT(request, props) {
  const params = await props.params;
  const user = await getCurrentUser()
  if (!user) return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 })
  if (!canBuildSequencesSomewhere(user)) return sequencePermissionRequired()

  // SEQPAGEGATE.1: a malformed id is a missing sequence, never a PostgREST
  // 22P02 surfacing as the 500 below.
  if (!uuidLike.safeParse(params.id).success) return sequenceNotFound()

  const db = createServerClient()

  // Verify caller can write to this sequence's location. trigger_type /
  // trigger_config / status feed the activation guard below (effective
  // values = request merged over the stored row).
  // SEQPAGEGATE.1: a failed read is a logged 500 (it used to be discarded
  // and answer 404 as if the sequence were gone); only no row is a 404.
  const { data: existing, error: existingErr } = await db.from('email_sequences')
    .select('location_id, trigger_type, trigger_config, status')
    .eq('id', params.id)
    .maybeSingle()
  if (existingErr) {
    logError('sequences', 'sequence update: read failed', { sequenceId: params.id, code: existingErr.code || null, err: existingErr.message })
    return NextResponse.json({ success: false, error: 'Could not load the sequence' }, { status: 500 })
  }
  if (!existing) return sequenceNotFound()
  const guard = assertLocationAccessOr404(user, existing.location_id)
  if (guard) return guard
  // SEQROUTEGATE.1 — the builder's rule (email or whatsapp) at the sequence.
  if (!canBuildSequencesAt(user, existing.location_id)) return sequencePermissionRequired()
  const owned = await refuseIfFollowupOwned(db, { id: params.id, location_id: existing.location_id })
  if (owned) return owned

  const validation = await validateBody(request, SequenceUpdateSchema)
  if (!validation.ok) return validation.response
  const updates = { ...validation.data }
  // PIPEBUILD.5l — a follow-up sequence a board retired (archived when its
  // row moved to a new sequence, or its stage was removed) never comes back:
  // switching it on would run a second follow-up on that stage. Refuse any
  // move off 'archived' (paused too, the step before active) and any trigger
  // edit (which would take it out of this rule and then let it back on).
  // Every other archived sequence keeps archive / unarchive as before.
  if (isRetiredFollowupSequence(existing)) {
    const leavesArchived = updates.status !== undefined && updates.status !== 'archived'
    // Only a trigger that CHANGES is refused: the settings panel always sends
    // both fields, so a rename carries the stored trigger back unchanged.
    const touchesTrigger =
      (updates.trigger_type !== undefined && updates.trigger_type !== existing.trigger_type) ||
      (updates.trigger_config !== undefined && !sameTriggerConfig(updates.trigger_config, existing.trigger_config))
    if (leavesArchived || touchesTrigger) return retiredFollowupResponse()
  }
  // SEQPAGEGATE.1: '' and null both mean "no secret" (the inbound webhook
  // and has_webhook_secret agree); store the one spelling, null.
  if (updates.webhook_secret === '') updates.webhook_secret = null

  // COMMSFIX.B.7 — reject an invalid audience_filter at save time. A bad
  // filter used to save cleanly, then contactMatchesSequenceAudience failed
  // closed at every trigger evaluation — the sequence silently enrolled
  // NOBODY with only a server log line as evidence. null clears the gate.
  if (updates.audience_filter != null) {
    try {
      validateAudienceFilter(updates.audience_filter)
    } catch (e) {
      if (e instanceof InvalidAudienceFilterError) {
        return NextResponse.json({ success: false, error: e.message }, { status: 400 })
      }
      throw e
    }
  }

  // AUDIENCEMATCH.1 — editing the audience REVOKES the enrolment confirmation.
  //
  // audience_seeded_at records that a human saw a specific headcount and said
  // "enrol those people". Widen the filter afterwards and that consent no
  // longer covers who it would now sweep in — the number they agreed to is not
  // the number that would be enrolled. Clearing the stamp makes them re-confirm
  // against the new figure; it does NOT un-enrol anyone already in, which is
  // impossible anyway (full unique index on sequence_enrollments).
  //
  // Deliberately fires on ANY audience_filter write, including a narrowing or a
  // no-op re-save. Deciding whether an edit widened the set means comparing two
  // filters against live data, which is exactly the judgement the operator is
  // being asked to make. Re-confirming a narrowed audience costs one click;
  // getting the comparison wrong costs an unintended mass-enrol.
  if (Object.hasOwn(updates, 'audience_filter')) {
    updates.audience_seeded_at = null
    updates.audience_seeded_by = null
    updates.audience_seed_count = null
  }

  // COMMSFIX.E.5 — refuse to ACTIVATE a sequence that can never fire.
  // segment_added/segment_removed triggers require trigger_config.
  // segment_id (triggers.js skips any sequence without it), yet two
  // dunning sequences sat in the DB with an empty config, so activating
  // them would have enrolled nobody with no signal to the operator. Gate
  // on EFFECTIVE values so a status-only PUT on a stored segment sequence
  // is caught too. Drafts stay saveable without a segment — only
  // activation is gated.
  //
  // Sibling of the B.7 check above: both refuse to persist a sequence that
  // silently enrols nobody, one via a broken audience, one via a trigger
  // that can never match.
  const effTriggerType = updates.trigger_type ?? existing.trigger_type
  const effStatus = updates.status ?? existing.status
  if (effStatus === 'active' && ['segment_added', 'segment_removed'].includes(effTriggerType)) {
    const effTriggerConfig = updates.trigger_config !== undefined ? updates.trigger_config : existing.trigger_config
    const segmentId = (effTriggerConfig && typeof effTriggerConfig === 'object') ? effTriggerConfig.segment_id : null
    if (!segmentId) {
      return NextResponse.json({
        success: false,
        error: 'This sequence fires when contacts enter or leave a segment, but no segment is selected — it would never enrol anyone. Pick a segment in the trigger settings, then activate.',
      }, { status: 400 })
    }
  }

  // PIPEBUILD.1a — refuse to ACTIVATE a sequence whose WhatsApp step uses a
  // template Meta has not approved (it would go live and pause at the first
  // send). Only on the move TO active; any other edit of a live sequence skips
  // the read.
  if (effStatus === 'active' && existing.status !== 'active') {
    const { data: waSteps, error: waStepsErr } = await db.from('sequence_steps')
      .select('whatsapp_template_id, step_order')
      .eq('sequence_id', params.id)
      .eq('step_type', 'whatsapp')
      .order('step_order', { ascending: true })
    const unreadable = () => NextResponse.json({
      success: false,
      error: 'Could not check the WhatsApp templates just now. The sequence was not activated.',
    }, { status: 503 })
    if (waStepsErr) {
      logError('sequences', 'sequence activate: steps read failed', { sequenceId: params.id, err: waStepsErr.message })
      return unreadable()
    }
    const refs = (waSteps || [])
      .filter(r => r.whatsapp_template_id)
      .map(r => ({ stepNumber: r.step_order, templateId: r.whatsapp_template_id }))
    if (refs.length) {
      const loaded = await loadTemplatesForApproval(db, {
        locationId: existing.location_id,
        templateIds: refs.map(r => r.templateId),
      })
      if (!loaded.ok) {
        logError('sequences', 'sequence activate: whatsapp_templates read failed', { sequenceId: params.id, err: loaded.error?.message || String(loaded.error) })
        return unreadable()
      }
      const [issue] = whatsappApprovalIssues(refs, loaded.rows)
      if (issue) {
        return NextResponse.json({
          success: false,
          error: issue.code === 'template_not_approved'
            ? `${issue.message} Activate it once the template is approved.`
            : issue.message,
        }, { status: 400 })
      }
    }
  }

  // FLOW2 webhook handling:
  // 1. Auto-generate webhook_token when the operator switches an
  //    existing sequence TO trigger_type='webhook'. Always a new one:
  //    a token left over from an earlier spell on the webhook trigger
  //    is never brought back into use.
  // 2. Honour explicit rotate_webhook_token=true from the client
  //    by generating a fresh token (operator clicked Regenerate).
  // 3. Strip rotate_webhook_token before passing updates to the
  //    DB — it's a pseudo-action, not a column.
  // 4. A sequence saved onto any other trigger loses its token: the
  //    address belongs to the webhook trigger, and the panel shows
  //    (and can rotate) it only there.
  const wantsRotate = updates.rotate_webhook_token === true
  delete updates.rotate_webhook_token
  if (updates.trigger_type === 'webhook' || wantsRotate) {
    const { data: cur } = await db.from('email_sequences')
      .select('webhook_token, trigger_type')
      .eq('id', params.id)
      .single()
    const switchingToWebhook = updates.trigger_type === 'webhook' && cur?.trigger_type !== 'webhook'
    const needsToken = wantsRotate || switchingToWebhook
    if (needsToken) updates.webhook_token = randomBytes(16).toString('hex')
  }
  if (updates.trigger_type !== undefined && updates.trigger_type !== 'webhook') {
    updates.webhook_token = null
  }

  // SEQPAGEGATE.1 — the builder shape: the settings fields, the token (the
  // panel shows the URL) and has_webhook_secret. The secret itself never
  // goes back to the browser, not even to the editor who just set it (the
  // panel still holds what they typed).
  const { data, error } = await db.from('email_sequences')
    .update(updates)
    .eq('id', params.id)
    .select(SEQUENCE_BUILDER_ROW_SELECT)
    .single()

  if (error) return NextResponse.json({ success: false, error: error.message }, { status: 500 })
  return NextResponse.json({ success: true, sequence: toBuilderSequence(data) })
}

// DELETE /api/sequences/[id]
export async function DELETE(request, props) {
  const params = await props.params;
  const user = await getCurrentUser()
  if (!user) return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 })
  if (!canBuildSequencesSomewhere(user)) return sequencePermissionRequired()

  const db = createServerClient()

  const { data: existing } = await db.from('email_sequences')
    .select('location_id')
    .eq('id', params.id)
    .single()
  if (!existing) return sequenceNotFound()
  const guard = assertLocationAccessOr404(user, existing.location_id)
  if (guard) return guard
  // SEQROUTEGATE.1 — the builder's rule (email or whatsapp) at the sequence.
  if (!canBuildSequencesAt(user, existing.location_id)) return sequencePermissionRequired()
  const owned = await refuseIfFollowupOwned(db, { id: params.id, location_id: existing.location_id })
  if (owned) return owned

  // Delete steps first
  await db.from('sequence_steps').delete().eq('sequence_id', params.id)
  const { error } = await db.from('email_sequences').delete().eq('id', params.id)
  if (error) return NextResponse.json({ success: false, error: error.message }, { status: 500 })
  return NextResponse.json({ success: true })
}
