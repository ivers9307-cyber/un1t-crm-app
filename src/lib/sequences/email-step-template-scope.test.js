// An email step that takes its content from a saved template may only use a
// template of the sequence's own studio: at publish (the step is refused) and
// at send (the step fails, nothing is sent). The WhatsApp step and the
// sequence test email already hold their templates to the studio.

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createFakeDb } from '../../../tests/helpers/fake-db.js'

vi.mock('@/lib/postmark', () => ({
  sendMarketingEmail: vi.fn(async () => ({ messageId: 'pm-1' })),
  sendTransactionalEmail: vi.fn(async () => ({ messageId: 'pm-2' })),
  applyMergeTags: vi.fn((s) => s),
  buildUnsubscribeUrl: vi.fn((_contact, baseUrl) => `${baseUrl}/unsubscribe/tok-1`),
  appendUnsubscribeFooter: vi.fn((html) => html),
  getLocationInboxReplyTo: vi.fn(async () => 'inbox@example.test'),
}))
vi.mock('@/lib/app-url', () => ({ getAppUrl: vi.fn(() => 'https://crm.test') }))
vi.mock('@/lib/tenant-host', () => ({ resolveCustomerBaseUrl: vi.fn(async () => 'https://crm.test') }))
vi.mock('@/lib/location-branding', () => ({ getLocationBranding: vi.fn(async () => ({ companyName: 'Studio' })) }))
vi.mock('@/lib/log', () => ({ logWarn: vi.fn(), logInfo: vi.fn(), logError: vi.fn() }))

const { sendEmailStep } = await import('./steps.js')
const { publishSequence } = await import('./publish.js')
const { sendMarketingEmail } = await import('@/lib/postmark')

const ORG_1 = '10000000-0000-4000-8000-000000000001'
const ORG_2 = '10000000-0000-4000-8000-000000000002'
const LOC_A = 'a0000000-0000-4000-8000-00000000000a'
const LOC_B = 'b0000000-0000-4000-8000-00000000000b'
const SEQ = 'c0000000-0000-4000-8000-00000000000c'
const TPL_A = 'd0000000-0000-4000-8000-00000000000a'
const TPL_B = 'd0000000-0000-4000-8000-00000000000b'
const CONTACT = 'e0000000-0000-4000-8000-00000000000e'

function seed({ errors = {} } = {}) {
  return createFakeDb({
    errors,
    rpc: { publish_sequence_steps: () => ({}) },
    tables: {
      locations: [
        { id: LOC_A, organization_id: ORG_1, name: 'Studio A', slug: 'studio-a' },
        { id: LOC_B, organization_id: ORG_2, name: 'Studio B', slug: 'studio-b' },
      ],
      email_templates: [
        { id: TPL_A, location_id: LOC_A, name: 'Welcome', subject: 'OWN-A', html_content: '<p>OWN-A</p>' },
        { id: TPL_B, location_id: LOC_B, name: 'Private', subject: 'OTHER-B', html_content: '<p>OTHER-B</p>' },
      ],
      email_sequences: [{ id: SEQ, location_id: LOC_A, name: 'Flow', status: 'draft', trigger_type: 'manual', trigger_config: {} }],
      sequence_steps: [],
      contacts: [{ id: CONTACT, location_id: LOC_A, name: 'Casey Example', email: 'casey@example.test' }],
    },
  })
}

const contact = {
  id: CONTACT, location_id: LOC_A, name: 'Casey Example', email: 'casey@example.test',
  email_marketing: true, email_status: 'active', email_suppressed_at: null,
  contact_preferences: [{ unsubscribe_token: 'tok-1' }],
  contact_location_preferences: [{ location_id: LOC_A, email_marketing: true, sms_marketing: true, whatsapp_marketing: true }],
}
const sequence = { id: SEQ, name: 'Flow', location_id: LOC_A }
const stepWith = (templateId) => ({ id: 'f0000000-0000-4000-8000-00000000000f', step_order: 1, subject: 'x', html_content: null, template_id: templateId })
const run = (db, templateId) => sendEmailStep(db, {
  enrollment: {}, step: stepWith(templateId), sequence, contact, frequencyCap: { enabled: false },
})

const graphWith = (config) => ({
  version: 1,
  trigger: { type: 'manual', config: {} },
  nodes: [{ id: 'n1', type: 'email', config }],
  edges: [{ from: 'trigger', to: 'n1' }],
})

beforeEach(() => vi.clearAllMocks())

describe('sendEmailStep: the template belongs to the sequence’s studio', () => {
  it('sends a template of the sequence’s own studio', async () => {
    await run(seed(), TPL_A)
    expect(sendMarketingEmail).toHaveBeenCalledTimes(1)
    expect(JSON.stringify(sendMarketingEmail.mock.calls[0])).toContain('OWN-A')
  })

  it('fails the step, sending nothing, for another studio’s template', async () => {
    await expect(run(seed(), TPL_B)).rejects.toThrow(/email template .*not found/i)
    expect(sendMarketingEmail).not.toHaveBeenCalled()
  })

  it('fails the step, sending nothing, when the template cannot be read', async () => {
    const db = seed({ errors: { email_templates: { select: { message: 'read failed' } } } })
    await expect(run(db, TPL_A)).rejects.toThrow(/email template/i)
    expect(sendMarketingEmail).not.toHaveBeenCalled()
  })
})

describe('publishSequence: an email step’s template belongs to the sequence’s studio', () => {
  const published = (db) => db.calls.some((c) => c.rpc === 'publish_sequence_steps')

  it('publishes an email step on a template of the sequence’s own studio', async () => {
    const db = seed()
    expect(await publishSequence(db, { sequenceId: SEQ, graph: graphWith({ subject: 'x', template_id: TPL_A }) }))
      .toEqual({ ok: true, steps: 1 })
    expect(published(db)).toBe(true)
  })

  it('refuses an email step on another studio’s template, and publishes nothing', async () => {
    const db = seed()
    const result = await publishSequence(db, { sequenceId: SEQ, graph: graphWith({ subject: 'x', template_id: TPL_B }) })
    expect(result).toMatchObject({ ok: false, status: 422 })
    expect(result.issues).toEqual([expect.objectContaining({ code: 'email_template_not_found', nodeId: 'n1' })])
    expect(JSON.stringify(result)).not.toContain('OTHER-B')
    expect(published(db)).toBe(false)
    expect(db.tables.email_sequences[0].status).toBe('draft')
  })

  it('refuses an email step on a template that does not exist', async () => {
    const db = seed()
    const result = await publishSequence(db, {
      sequenceId: SEQ, graph: graphWith({ subject: 'x', template_id: 'd0000000-0000-4000-8000-0000000000ff' }),
    })
    expect(result).toMatchObject({ ok: false, status: 422 })
    expect(published(db)).toBe(false)
  })

  it('does not judge a template id the step will never read (it carries its own content)', async () => {
    const db = seed()
    const result = await publishSequence(db, {
      sequenceId: SEQ, graph: graphWith({ subject: 'x', html_content: '<p>inline</p>', template_id: TPL_B }),
    })
    expect(result).toEqual({ ok: true, steps: 1 })
  })

  it('publishes nothing when the templates cannot be read', async () => {
    const db = seed({ errors: { email_templates: { select: { message: 'read failed' } } } })
    const result = await publishSequence(db, { sequenceId: SEQ, graph: graphWith({ subject: 'x', template_id: TPL_A }) })
    expect(result).toMatchObject({ ok: false, status: 503 })
    expect(published(db)).toBe(false)
  })
})
