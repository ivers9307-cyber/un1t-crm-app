// NOTEAUTHOR.1 — save_lead_details writes Mia's note on the contact. The row
// says Mia wrote it (notes.author, mig 909), so the profile never shows it as
// a note a person left.
import { describe, it, expect } from 'vitest'
import { executeBookingTool } from './booking-tools'

function fakeDb(existing = { first_name: 'Alex', last_name: null, email: null }) {
  const inserts = []
  const db = {
    from(table) {
      if (table === 'contacts') {
        const chain = {
          select: () => chain,
          eq: () => chain,
          maybeSingle: async () => ({ data: existing, error: null }),
        }
        return chain
      }
      if (table === 'notes') {
        return { insert: async (row) => { inserts.push(row); return { error: null } } }
      }
      throw new Error(`unexpected table: ${table}`)
    },
  }
  return { db, inserts }
}

describe("save_lead_details: Mia's note on the contact", () => {
  it('records on the row that Mia wrote it', async () => {
    const { db, inserts } = fakeDb()
    const out = await executeBookingTool(
      'save_lead_details',
      { interest: 'Asked about the six week programme.' },
      { db, contactId: 'c1', locationId: 'L1' },
    )
    expect(out).toMatchObject({ saved: true, note_added: true })
    expect(inserts).toEqual([
      { contact_id: 'c1', content: '[Mia] Asked about the six week programme.', author: 'mia' },
    ])
  })
})
