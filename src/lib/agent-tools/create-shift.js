// MCP.1 — `create_shift`: put one person on one shift template on one date.
// Writes through upsertShiftAssignment, the helper the roster routes and the
// in-app assistant use: it checks the template and the person belong to this
// studio, refuses a deactivated or deleted person, finds or creates the day's
// block (joining a published roster when one covers it) and records the
// caller as the one who assigned it.
//
// CROSSGAP.1 — a person already on a shift then (at this studio or another of
// the organisation), or with too little time to reach a class at the other
// studio, is refused ('conflict', in the web's own sentence) until the caller
// passes allow_clash: true, which the description says only the user's go-ahead
// earns. A shift written anyway tells the other studio's managers, as the web
// does (src/lib/shift-clash-notices.js). The check only narrows: an unreadable
// answer writes and says it could not check, as the web's paths do.

import { z } from 'zod'
import { defineTool, ToolRefusal } from './registry.js'
import { isManagerAt } from '@/lib/mcp/context'
import { isRealCalendarDate, uuidLike } from '@/lib/schemas'
import { upsertShiftAssignment } from '@/lib/roster-write'
import { findShiftClashes, clashQuestion, clashForClient, CLASH_UNCHECKED_LINE } from '@/lib/shift-overlaps'
import { recordAndSendClashNotices } from '@/lib/shift-clash-notices'

// The window the person would work: the day's block when one exists (a
// manager may have edited it), else the template's own times. Both reads are
// this studio's rows only. null when it cannot be told: the writer then
// refuses or fails on its own terms, and the check says it could not look.
async function shiftWindow(db, { studioId, templateId, date }) {
  const { data: template, error: tErr } = await db
    .from('shift_templates')
    .select('name, start_time, end_time, kind')
    .eq('id', templateId)
    .eq('location_id', studioId)
    .maybeSingle()
  if (tErr || !template) return { window: null, readFailed: !!tErr }
  const { data: block, error: bErr } = await db
    .from('shift_blocks')
    .select('id, start_time, end_time')
    .eq('location_id', studioId)
    .eq('template_id', templateId)
    .eq('block_date', date)
    .maybeSingle()
  if (bErr) return { window: null, readFailed: true }
  return {
    window: {
      blockId: block?.id ?? undefined,
      start_time: block?.start_time || template.start_time,
      end_time: block?.end_time || template.end_time,
      kind: template.kind ?? null,
      name: template.name ?? null,
    },
    readFailed: false,
  }
}

export default defineTool({
  name: 'create_shift',
  title: 'Create shift',
  description: 'Put a staff member on a shift template for a date at the studio (get ids from list_staff and '
    + 'list_shift_templates). This changes the live roster: confirm the person, template and date with the '
    + 'user first, and never retry on your own. If the person is already on '
    + 'that shift the call succeeds with created: false. A person already on a shift then, here or at the '
    + 'other studio, or with under 30 minutes to get between two classes at two studios, is refused with '
    + 'the clash in words: tell the user, and call again with allow_clash: true only if they say to go '
    + 'ahead (the other studio\'s managers are then told). For managers.',
  inputSchema: z.object({
    studio_id: uuidLike.optional().describe('A studio id; omit for the default studio.'),
    profile_id: uuidLike.describe('The staff member (list_staff).'),
    shift_template_id: uuidLike.describe('The shift template (list_shift_templates).'),
    date: z.string().refine(isRealCalendarDate, 'date must be a real calendar date, YYYY-MM-DD').describe('The shift date, YYYY-MM-DD.'),
    allow_clash: z.boolean().optional().describe('Only after the user has seen the clash this tool refused with and said to go ahead.'),
  }),
  gate: (user, studioId) => isManagerAt(user, studioId),
  writes: true,
  run: async (input, ctx) => {
    const { db, user, studio } = ctx
    // The person must work HERE before their other shifts are read: a clash
    // names shifts across the organisation, so an id from a sister studio's
    // staff must not be a way to read their week. The same rule and words as
    // upsertShiftAssignment (SAAS-1), which checks it again before writing.
    const { data: link, error: linkErr } = await db
      .from('profile_locations')
      .select('profile_id')
      .eq('profile_id', input.profile_id)
      .eq('location_id', studio.id)
      .maybeSingle()
    if (linkErr) throw new Error(`Failed to create the shift: ${linkErr.message}`)
    if (!link) throw new ToolRefusal('not_found', 'profile not linked to this location')
    const { window, readFailed } = await shiftWindow(db, { studioId: studio.id, templateId: input.shift_template_id, date: input.date })
    const check = window
      ? await findShiftClashes(db, [{
        key: 'new', profileId: input.profile_id, locationId: studio.id, blockId: window.blockId,
        blockDate: input.date, start_time: window.start_time, end_time: window.end_time, kind: window.kind, shiftName: window.name,
      }], { logTag: 'mcp-create-shift' })
      : { byKey: new Map(), checked: !readFailed }
    const clashes = check.byKey.get('new') || []
    if (clashes.length > 0 && input.allow_clash !== true) {
      throw new ToolRefusal('conflict', `${clashQuestion(clashes)} Nothing was written. Ask the user; call again with allow_clash: true only if they say to go ahead.`)
    }
    const result = await upsertShiftAssignment(db, {
      locationId: studio.id,
      profileId: input.profile_id,
      shiftTemplateId: input.shift_template_id,
      shiftDate: input.date,
      actorId: user.id,
    })
    if (result.error) {
      const { error } = result
      // A PostgREST error (it carries details and hint) is a failed call:
      // logged, generic to the client. Everything else is the helper's own
      // refusal, which the client can act on.
      if ('details' in error || 'hint' in error) throw new Error(`Failed to create the shift: ${error.message}`)
      // A deactivated or deleted person: the studio holds them but they cannot be rostered.
      if (error.code === 'profile_not_rosterable') throw new ToolRefusal('conflict', error.message)
      // "profile not linked to this location", "shift_template not found".
      throw new ToolRefusal('not_found', error.message)
    }
    if (result.created && clashes.length > 0 && result.assignment?.id) {
      await recordAndSendClashNotices(db, {
        clashes: clashes.map((c) => ({ ...c, assignmentId: result.assignment.id })),
        fromLocationId: studio.id,
        blockDate: input.date,
        actorId: user.id,
      })
    }
    return {
      success: true,
      created: result.created,
      studio: { id: studio.id, name: studio.name },
      date: input.date,
      template: result.template?.name ?? null,
      block_id: result.blockId,
      assignment: result.assignment,
      ...(clashes.length > 0 ? { clashes: clashes.map(clashForClient) } : {}),
      ...(check.checked ? {} : { warning: CLASH_UNCHECKED_LINE }),
    }
  },
})
