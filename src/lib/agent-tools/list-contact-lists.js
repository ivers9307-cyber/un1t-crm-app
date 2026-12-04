// AUDLISTS.1 — `list_contact_lists`: the studio's saved lists of people.

import { z } from 'zod'
import { uuidLike } from '@/lib/schemas'
import { canReadSegmentsAt } from '@/lib/segment-access'
import { listContactLists } from '@/lib/contact-lists'
import { defineTool } from './registry.js'
import { emailGate, LIST_CAP } from './_email-campaign.js'

export default defineTool({
  name: 'list_contact_lists',
  title: 'Saved lists',
  description: 'Lists the studio\'s saved lists of people (id, name, description, how many people, how it was made), '
    + `up to ${LIST_CAP}. A saved list is a fixed set of people: use its id with the contact_list audience field `
    + '(eq = on the list, neq = not on it) in count_email_audience or a campaign.',
  inputSchema: z.object({
    studio_id: uuidLike.optional().describe('A studio id; omit for the default studio.'),
  }),
  gate: (user, studioId) => emailGate(user, studioId) && canReadSegmentsAt(user, studioId),
  run: async (_input, ctx) => {
    const { db, studio } = ctx
    const lists = await listContactLists(db, studio.id)
    return {
      lists: lists.slice(0, LIST_CAP).map((l) => ({
        id: l.id, name: l.name, description: l.description ?? null, people: l.people, made_from: l.source, made_by_claude: l.created_via === 'mcp',
      })),
      capped: lists.length > LIST_CAP,
    }
  },
})
