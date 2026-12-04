// MCPWABROADCAST.2 — THE ONE SEND AN AGENT TOOL CAN MAKE: a test of a
// broadcast, to the signed-in person's OWN WhatsApp number and nowhere else.
// Richard, 30 Nov 2026: "Yes, to my own number only".
//
// The fence, policed by tests/whatsapp-broadcast-test-for-agents-guard.test.js:
//   - ONE call of sendTemplateMessage in this file, and its recipient is the
//     value read from `staff_whatsapp_test_numbers` for `user.id` (ownTestNumber).
//     No exported function takes a number, a phone or a contact: there is no
//     way to name another destination.
//   - That table is written ONLY by /api/account/whatsapp-test-number, a
//     signed-in session route (an OAuth token opens /api/mcp only, and the
//     route refuses a "View as" or support session). No agent tool writes it,
//     so an agent cannot point the test at someone else. It is deliberately
//     NOT a contact's phone: an agent can edit contacts (update_contact).
//   - This file reads that one table and writes nothing. It never touches a
//     broadcast row: a test changes no status, claims no recipient, stamps no
//     sign-off and counts nothing as sent.
//   - Nothing else in src/lib/agent-tools/ or the agent modules may import a
//     send helper (tests/agent-tools-guard.test.js rules 7 and 8;
//     tests/whatsapp-broadcasts-for-agents-guard.test.js).
//
// A test goes from the number the broadcast itself would use (the studio's
// number on the template's account), with the draft's own variables, filled in
// for the person as if they were the recipient. At most TEST_LIMIT.max an hour
// per person: each one is a real, billed WhatsApp message.

import { maskPhone } from '@/lib/audience-preview'
import { buildTemplateComponents, sendTemplateMessage } from '@/lib/whatsapp'
import { isWhatsAppNumberMissing } from '@/lib/whatsapp-number-missing'
import { urlButtonSendBlock, flowButtonIndex } from '@/lib/whatsapp-template-buttons'
import { getLocationBranding } from '@/lib/location-branding'
import { checkRateLimit } from '@/lib/rate-limit'
import { getAppUrl } from '@/lib/app-url'
import { BroadcastDraftProblem, templateBlock } from '@/lib/whatsapp-broadcasts-for-agents'

export const TEST_LIMIT = Object.freeze({ max: 5, windowMs: 60 * 60_000 })
/** The statuses a test can be sent for: nothing that has started. */
export const TESTABLE_STATUSES = Object.freeze(['draft', 'scheduled'])
/** Where the person sets their own number, signed in. */
export const TEST_NUMBER_PAGE = '/account#whatsapp-test-number'

const problem = (code, message) => new BroadcastDraftProblem(code, message)

/** The person's own test number (E.164 digits), or null when they have set none. Throws on a failed read. */
export async function ownTestNumber(db, profileId) {
  const { data, error } = await db.from('staff_whatsapp_test_numbers')
    .select('wa_phone')
    .eq('profile_id', profileId)
    .maybeSingle()
  if (error) throw new Error(`Failed to read the test number: ${error.message}`)
  return data?.wa_phone || null
}

function personAsRecipient(user, number) {
  const parts = String(user?.full_name ?? '').trim().split(/\s+/).filter(Boolean)
  return { id: null, name: parts.join(' '), first_name: parts[0] || '', wa_phone: number }
}

/**
 * Send `broadcast` (already resolved at `studio`) as ONE test message to the
 * person behind `user`, at the number they set themselves. Returns
 * `{ sent_to }` (masked). A refusal the person can act on is a
 * BroadcastDraftProblem; nothing is sent in that case.
 */
export async function sendBroadcastTestToSelf(db, { studio, user, broadcast, template }) {
  if (!TESTABLE_STATUSES.includes(broadcast?.status)) {
    throw problem('conflict', `This broadcast is ${broadcast?.status}, so a test of it cannot be sent.`)
  }
  if (!template) throw problem('conflict', 'This broadcast has no template yet, so there is nothing to test.')
  const block = templateBlock(template) || urlButtonSendBlock(template, broadcast.variable_mapping || {})
  if (block) throw problem('conflict', block)
  if (flowButtonIndex(template.components) >= 0) {
    throw problem('conflict', 'This template has a form button, which a test message cannot carry. Check it in the CRM instead.')
  }

  const number = await ownTestNumber(db, user.id)
  if (!number) {
    throw problem('conflict', 'You have not set a WhatsApp number for test messages. Add your own number, signed in, at '
      + `${getAppUrl()}${TEST_NUMBER_PAGE} and ask again. A test can only go to that number.`)
  }

  const limit = await checkRateLimit(db, `wa-broadcast-test:${user.id}`, TEST_LIMIT)
  if (!limit.allowed) {
    throw problem('conflict', `That is ${TEST_LIMIT.max} test messages in an hour, the most allowed. Try again in ${Math.ceil(limit.retryAfterSec / 60)} minutes.`)
  }

  const branding = await getLocationBranding(db, studio.id)
  const components = buildTemplateComponents(
    template, personAsRecipient(user, number), broadcast.variable_mapping || {}, broadcast.header_media_url || null,
    { companyName: branding?.companyName, locationName: branding?.locationName },
  )
  try {
    await sendTemplateMessage(number, template.name, template.language, components, {
      locationId: studio.id, businessAccountId: template.business_account_id || null,
    })
  } catch (e) {
    if (isWhatsAppNumberMissing(e)) {
      throw problem('conflict', `No WhatsApp number is switched on at ${studio.name || 'this studio'} for this template, so a test cannot be sent.`)
    }
    throw problem('conflict', `WhatsApp refused the test message: ${String(e?.message || 'no reason given').slice(0, 300)}`)
  }
  return { sent_to: maskPhone(number) }
}
