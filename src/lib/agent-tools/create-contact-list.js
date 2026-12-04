// AUDLISTS.1 — `create_contact_list`: save the people an audience matches as a
// named list at the studio, the same write POST /api/contacts/lists makes.

import { z } from 'zod'
import { uuidLike, audienceFilterSchema } from '@/lib/schemas'
import { canWriteSegmentsAt } from '@/lib/segment-access'
import { InvalidAudienceFilterError } from '@/lib/audience-filter'
import { createContactList, audienceContactIds, ContactListError, LIST_NAME_MAX, LIST_MAX_PEOPLE } from '@/lib/contact-lists'
import { defineTool, ToolRefusal } from './registry.js'
import { emailGate, resolveAudienceFilter } from './_email-campaign.js'

const CODE = { conflict: 'conflict', empty: 'invalid_input', too_large: 'invalid_input', too_many_lists: 'invalid_input' }

export default defineTool({
  name: 'create_contact_list',
  title: 'Save a list of people',
  description: 'Saves everyone an audience matches at the studio as a named list: a fixed snapshot of those people, which '
    + 'later filters can include or exclude with the contact_list field (for example "everyone we sent the sale email to", '
    + `then exclude that list next time). Give exactly one of segment_id or filter. At most ${LIST_MAX_PEOPLE.toLocaleString('en-IE')} people. `
    + 'A list holds people, not consent: a send to it still reaches only people who can be emailed or messaged. '
    + 'Returns the list and how many people it holds. This writes to the CRM: confirm with the user first.',
  inputSchema: z.object({
    studio_id: uuidLike.optional().describe('A studio id; omit for the default studio.'),
    name: z.string().trim().min(1).max(LIST_NAME_MAX).describe('List name, unique at the studio.'),
    description: z.string().trim().max(2000).optional().describe('What the list is for.'),
    segment_id: uuidLike.optional().describe('A saved segment at this studio (see list_email_segments).'),
    filter: audienceFilterSchema.describe('An inline audience filter, instead of segment_id.'),
  }),
  gate: (user, studioId) => emailGate(user, studioId) && canWriteSegmentsAt(user, studioId),
  writes: true,
  run: async (input, ctx) => {
    const { db, user, studio } = ctx
    const filter = await resolveAudienceFilter(db, studio, user, input)
    try {
      const contactIds = await audienceContactIds(db, { filter, locationId: studio.id })
      const list = await createContactList(db, {
        locationId: studio.id, name: input.name, description: input.description ?? null,
        source: 'audience', createdVia: 'mcp', createdBy: user.id, contactIds,
      })
      return { list: { id: list.id, name: list.name }, people: list.people }
    } catch (err) {
      if (err instanceof ContactListError) throw new ToolRefusal(CODE[err.code] || 'invalid_input', err.message)
      if (err instanceof InvalidAudienceFilterError) throw new ToolRefusal('invalid_input', err.message)
      throw err
    }
  },
})
