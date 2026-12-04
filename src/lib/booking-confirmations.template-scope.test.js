// A booking type's confirmation email template is read at the booking type's
// OWN studio. A pointer to a template held by another studio reads as a missing
// template: nothing of that template is sent, and the booking is unaffected
// (the confirmation is best-effort, so the channel is recorded as failed).

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createFakeDb } from '../../tests/helpers/fake-db.js'

const sendTransactionalEmail = vi.fn(async () => ({ ok: true }))

vi.mock('./postmark', () => ({
  sendTransactionalEmail: (...a) => sendTransactionalEmail(...a),
  applyMergeTags: (s) => s,
}))
vi.mock('./wallet-enforcement', () => ({ logTransactionalWalletState: vi.fn() }))
vi.mock('./log', () => ({ logWarn: vi.fn() }))
vi.mock('./location-branding', () => ({ getLocationBranding: vi.fn(async () => ({ locationName: 'Studio One', companyName: 'Studio One' })) }))
vi.mock('@/lib/tenant-host', () => ({ resolveCustomerBaseUrl: vi.fn(async () => 'https://studio.example.test') }))
vi.mock('@/lib/booking-manage-tokens', () => ({ bookingManageUrl: vi.fn(() => '') }))
vi.mock('@/lib/automations/booking-whatsapp-confirm', () => ({ maybeSendBookingWhatsappConfirm: vi.fn() }))

import { sendBookingConfirmation } from './booking-confirmations'

const L1 = 'a0000000-0000-4000-8000-00000000000a'
const L2 = 'd0000000-0000-4000-8000-00000000000d'
const T1 = 'aaaaaaaa-0000-4000-8000-000000000001'
const T2 = 'aaaaaaaa-0000-4000-8000-000000000002'
const E1 = 'eeeeeeee-0000-4000-8000-000000000001'
const C1 = 'cccccccc-0000-4000-8000-000000000001'
const B1 = 'bbbbbbbb-0000-4000-8000-000000000001'

const seed = (templateId) => createFakeDb({
  tables: {
    email_templates: [
      { id: T1, location_id: L1, name: 'Ours', subject: 'Booked', html_content: '<p>OWN-STUDIO-BODY</p>' },
      { id: T2, location_id: L2, name: 'Theirs', subject: 'Other studio subject', html_content: '<p>OTHER-STUDIO-BODY</p>' },
    ],
    event_types: [{
      id: E1, name: 'Consultation', slug: 'consultation', location_id: L1,
      confirmation_enabled: true, confirmation_channels: ['email'],
      confirmation_email_template_id: templateId, confirmation_email_subject: null,
      confirmation_whatsapp_template_id: null,
    }],
    contacts: [{ id: C1, location_id: L1, first_name: 'Pat', name: 'Pat Example', email: 'pat@example.test', email_status: 'active' }],
    contact_preferences: [],
    bookings: [{
      id: B1, event_type_id: E1, contact_id: C1, customer_name: 'Pat Example', customer_email: 'pat@example.test',
      booking_date: '2026-12-10', start_time: '17:00:00',
    }],
  },
})

beforeEach(() => vi.clearAllMocks())

describe('sendBookingConfirmation — the email template is read at the booking type\'s studio', () => {
  it('sends the studio\'s own template', async () => {
    const r = await sendBookingConfirmation(seed(T1), B1)
    expect(r.sent).toEqual(['email'])
    expect(sendTransactionalEmail).toHaveBeenCalledTimes(1)
    expect(sendTransactionalEmail.mock.calls[0][0]).toMatchObject({ to: 'pat@example.test', htmlBody: '<p>OWN-STUDIO-BODY</p>', locationId: L1 })
  })

  it('never sends a template held by another studio; the pointer reads as a missing template', async () => {
    const r = await sendBookingConfirmation(seed(T2), B1)
    expect(sendTransactionalEmail).not.toHaveBeenCalled()
    expect(r.sent).toEqual([])
    expect(r.failed).toEqual(['email:Email template not found'])
  })
})
