// MCPWRITES.1 — `update_contact`: correct a contact's details. The write is
// updateContact (src/lib/contact-update.js), the function behind the CRM's own
// contact form (PUT /api/contacts/[id]), so the address-change reset, the
// duplicate-email answer, the tag-added sequence trigger and the Glofox
// duplicate check are the same.
//
// Who: a manager at the studio with Contacts there (the gate), AND the web
// rule canEditContact. Where: the contact must be readable (_contact-scope.js)
// AND at this studio: homed here or holding a contact_studios row here, for
// everyone, a master included. So a call resolved at one studio never edits a
// contact that only lives at another. Missing, unreadable or elsewhere is one
// not_found.
//
// Narrower than the web form on purpose: no Glofox link, trial credits,
// automations-exempt or leaderboard opt-out, and tags are added or removed,
// never replaced (an agent must not wipe tags it did not see). Consent, the
// home studio, merge and delete are other routes and are not here at all.

import { z } from 'zod'
import { defineTool, ToolRefusal } from './registry.js'
import { maskContactForAgent } from './_contact-mask.js'
import { contactReadableAt } from './_contact-scope.js'
import { isManagerAt } from '@/lib/mcp/context'
import { hasPermissionForLocation } from '@/lib/permissions'
import { hasRelationshipAt } from '@/lib/contact-studios'
import { canEditContact } from '@/lib/contact-edit-gates'
import { updateContact } from '@/lib/contact-update'
import { email, phone, leadSourceSchema, uuidLike } from '@/lib/schemas'

const tag = z.string().trim().min(1).max(64)
const FIELDS = ['name', 'first_name', 'last_name', 'email', 'phone', 'label', 'lead_source']
const MAX_TAGS = 50

export default defineTool({
  name: 'update_contact',
  title: 'Update contact',
  description: 'Correct a contact\'s details at the studio (get the contact id from search_contacts): name, first '
    + 'and last name, email, phone, label, lead source, and tags to add or remove. Send only the fields that change. '
    + 'The phone number comes back masked to its last four digits. Consent, marketing preferences and the contact\'s home studio cannot be changed here. This writes to the CRM: '
    + 'confirm the change with the user first and never retry on your own. For managers with the Contacts permission.',
  inputSchema: z.object({
    studio_id: uuidLike.optional().describe('A studio id; omit for the default studio.'),
    contact_id: uuidLike.describe('The contact (search_contacts).'),
    name: z.string().trim().min(1).max(200).optional().describe('Full display name.'),
    first_name: z.string().trim().max(100).nullable().optional(),
    last_name: z.string().trim().max(100).nullable().optional(),
    email: email.optional().describe('A new email address. It must not belong to another contact in the organisation.'),
    phone: phone.nullable().optional().describe('Phone number; null clears it.'),
    label: z.string().trim().max(100).nullable().optional(),
    lead_source: leadSourceSchema.optional(),
    add_tags: z.array(tag).max(MAX_TAGS).optional().describe('Tags to add. A tag already on the contact is left as it is.'),
    remove_tags: z.array(tag).max(MAX_TAGS).optional().describe('Tags to remove. A tag in both lists is removed.'),
  }).refine(
    (v) => FIELDS.some((f) => v[f] !== undefined) || v.add_tags?.length > 0 || v.remove_tags?.length > 0,
    'Give at least one field to change.',
  ),
  gate: (user, studioId) => isManagerAt(user, studioId) && hasPermissionForLocation(user, studioId, 'contacts'),
  writes: true,
  run: async (input, ctx) => {
    const { db, user, studio } = ctx
    const notHere = new ToolRefusal('not_found', 'Contact not found, or not at this studio.')

    const readableAt = await contactReadableAt(db, user, input.contact_id, ctx)
    if (!readableAt) throw notHere
    // contactReadableAt answers the home studio first, so any other answer
    // means the contact is homed elsewhere: it needs a row at this studio.
    if (readableAt !== studio.id) {
      const rel = await hasRelationshipAt(db, input.contact_id, [studio.id])
      if (!rel.ok) throw new Error(`Failed to load the contact's studios: ${rel.error}`)
      if (!rel.at.has(studio.id)) throw notHere
    }

    const { data: oldRow, error: oldErr } = await db.from('contacts')
      .select('id, location_id, tags, email, email_status, glofox_member_id')
      .in('id', [input.contact_id])
      .maybeSingle()
    // A failed read is a failed call: nothing is written on a guess.
    if (oldErr) throw new Error(`Failed to load the contact: ${oldErr.message}`)
    if (!oldRow) throw notHere

    // The web rule, with this studio as the only relationship studio offered:
    // the check above proved the contact is here.
    if (!canEditContact({ user, contact: oldRow, relationshipStudioIds: [studio.id] })) throw notHere

    const updates = {}
    for (const f of FIELDS) if (input[f] !== undefined) updates[f] = input[f]

    if (input.add_tags?.length || input.remove_tags?.length) {
      const remove = new Set(input.remove_tags || [])
      const next = []
      for (const t of [...(oldRow.tags || []), ...(input.add_tags || [])]) {
        if (!remove.has(t) && !next.includes(t)) next.push(t)
      }
      if (next.length > MAX_TAGS) throw new ToolRefusal('invalid_input', `A contact can hold at most ${MAX_TAGS} tags.`)
      const before = oldRow.tags || []
      const changed = next.length !== before.length || next.some((t, i) => t !== before[i])
      if (changed) updates.tags = next
    }
    if (Object.keys(updates).length === 0) {
      return { success: true, changed: false, contact: { id: oldRow.id, tags: oldRow.tags || [] } }
    }

    const result = await updateContact(db, { id: oldRow.id, oldRow, updates })
    if (!result.ok) {
      if (result.code === 'duplicate_email') {
        throw new ToolRefusal('conflict', 'A contact with this email already exists in the organisation.')
      }
      throw new Error('Failed to update the contact')
    }
    const c = result.data
    return {
      success: true,
      changed: true,
      contact: maskContactForAgent({
        id: c.id,
        name: c.name ?? null,
        first_name: c.first_name ?? null,
        last_name: c.last_name ?? null,
        email: c.email ?? null,
        phone: c.phone ?? null,
        label: c.label ?? null,
        lead_source: c.lead_source ?? null,
        tags: c.tags || [],
      }),
    }
  },
})
