// MCPWRITES.2 — `delete_email_segment`: delete a saved audience segment.
// Stricter than the CRM's own delete on purpose (Richard, 30 Nov 2026): a
// segment a sequence starts from is never deleted here, whatever the
// sequence's status, because that changes who an automatic sequence emails
// with nobody approving it. The same rule update_email_segment holds. A count
// that cannot be read refuses; it is never "no sequences".
// A campaign copied the segment's filter when it was chosen (MCPEMAIL.1), so
// no drafted or scheduled campaign changes.
// Gate: Email, and the CRM's segment-write rule (Contacts AND Email).

import { z } from 'zod'
import { uuidLike } from '@/lib/schemas'
import { defineTool, ToolRefusal } from './registry.js'
import { canWriteSegmentsAt, countSequencesUsingSegment } from '@/lib/segment-access'
import { emailGate } from './_email-campaign.js'

export default defineTool({
  name: 'delete_email_segment',
  title: 'Delete email segment',
  description: 'Deletes a saved audience segment at the studio (see list_email_segments). A segment a sequence starts '
    + 'from is refused: delete that one in the CRM. Campaigns already drafted from the segment keep their audience. '
    + 'This cannot be undone: confirm the segment by name with the user first and never retry on your own.',
  inputSchema: z.object({
    studio_id: uuidLike.optional().describe('A studio id; omit for the default studio.'),
    segment_id: uuidLike.describe('The segment (list_email_segments).'),
  }),
  gate: (user, studioId) => emailGate(user, studioId) && canWriteSegmentsAt(user, studioId),
  writes: true,
  run: async (input, ctx) => {
    const { db, studio } = ctx
    const { data: segment, error: readErr } = await db
      .from('contact_segments')
      .select('id, location_id, name, filter')
      .eq('id', input.segment_id)
      .eq('location_id', studio.id)
      .maybeSingle()
    if (readErr) throw new Error(`Failed to load segment: ${readErr.message}`)
    if (!segment) throw new ToolRefusal('not_found', 'Segment not found.')

    // A failed read is never "no sequences": deleting could strand a live sequence's audience.
    const used = await countSequencesUsingSegment(db, segment)
    if (used.error || used.count == null) {
      throw new Error(`Failed to check which sequences use this segment: ${used.error?.message || 'no count'}`)
    }
    if (used.count > 0) {
      throw new ToolRefusal('conflict', 'A sequence starts from this segment. Delete it in the CRM.')
    }

    const { data, error } = await db
      .from('contact_segments')
      .delete()
      .eq('id', segment.id)
      .eq('location_id', studio.id)
      .select('id')
    if (error) throw new Error(`Failed to delete the segment: ${error.message}`)
    if (!Array.isArray(data) || data.length === 0) throw new ToolRefusal('not_found', 'Segment not found.')
    return { success: true, deleted: { id: segment.id, name: segment.name } }
  },
})
