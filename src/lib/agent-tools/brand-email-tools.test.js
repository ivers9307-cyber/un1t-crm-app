// TPLLOCK.1 — the approved templates through Claude's email tools.
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/lib/log', () => ({ logError: vi.fn(), logWarn: vi.fn(), logInfo: vi.fn() }))
vi.mock('@/lib/email-audience-counts', () => ({ emailAudienceCounts: vi.fn() }))
vi.mock('@/lib/from-address', () => ({ describeFromAddress: vi.fn(async () => ({ sends_as: 'Dublin <hi@d.test>', on_verified_domain: true })) }))
vi.mock('@/lib/landing-media-library', () => ({ listLandingMediaForUser: vi.fn() }))
vi.mock('@/lib/email-templates-for-agents', async (orig) => ({ ...(await orig()), listMarketingTemplates: vi.fn(async () => ({ templates: [], capped: false })) }))
vi.mock('@/lib/brand-emails/photo.js', () => ({ cropEmailPhoto: vi.fn() }))

import { createFakeDb } from '../../../tests/helpers/fake-db.js'
import { runTool } from './registry.js'
import { TOOLS } from './index.js'
import { SAMPLES } from '@/lib/brand-emails/samples.js'
import { BRAND_TEMPLATES, htmlSha256 } from '@/lib/brand-emails/index.js'
import { cropEmailPhoto } from '@/lib/brand-emails/photo.js'
import { listLandingMediaForUser } from '@/lib/landing-media-library'

const DUB = '0b6d5d8e-6f0c-4a49-9a8e-2b8f0c6d1a01'
const ME = '0b6d5d8e-6f0c-4a49-9a8e-2b8f0c6d1b01'
const OLD = '0b6d5d8e-6f0c-4a49-9a8e-2b8f0c6d1c02'
const NOW = Date.parse('2027-01-10T12:00:00Z')
const LIBRARY = SAMPLES['big-offer'].photo.url

const auth = (timezone = 'Europe/Dublin') => {
  const studio = { id: DUB, name: 'North & South', timezone, organization_id: 'org-1' }
  return {
    token: 't', clientId: 'client-1', scopes: [],
    extra: {
      user: {
        id: ME, full_name: 'Pat', role: 'manager', isMaster: false, locations: [studio], activeLocation: studio,
        rolesByLocation: { [DUB]: 'manager' },
        assignmentsByLocation: { [DUB]: { role: 'manager', permissions: { mcp_access: true, email: true } } },
      },
      enabledOrgIds: ['org-1'], mcpAccessAnywhere: true,
    },
  }
}

const makeDb = ({ mode = 'try', settings = [], campaigns = [], ...rest } = {}) => createFakeDb({
  tables: {
    agent_email_modes: mode ? [{ location_id: DUB, mode }] : [],
    agent_email_template_settings: settings.map((s) => ({ organization_id: 'org-1', enabled: true, starter: {}, ...s })),
    campaigns, company_settings: [], mcp_tool_calls: [], campaign_release_approvals: [], campaign_recipients: [],
  },
  ...rest,
})
const call = (db, name, input = {}) => runTool(TOOLS.find((t) => t.name === name), input, auth(), { db, nowMs: NOW })
const fill = (db, template, extra = {}) => call(db, 'create_email_draft_from_template', { template, name: 'N', subject: 'S', fields: SAMPLES[template], ...extra })
const only = (db) => db.tables.campaigns[0]
/** A draft as the tool stores it, then changed by `patch`. */
async function draft(template = 'big-offer', patch = {}) {
  const db = makeDb()
  const r = await fill(db, template, template === 'member-story' ? { member_agreed: true } : {})
  if (!r.ok) throw new Error(JSON.stringify(r))
  Object.assign(only(db), patch)
  return db
}

beforeEach(() => {
  vi.clearAllMocks()
  listLandingMediaForUser.mockResolvedValue({ items: [{ location_id: DUB, url: LIBRARY }] })
  cropEmailPhoto.mockImplementation(async (_db, { url, allowed }) => (allowed.has(url)
    ? { ok: true, url: 'https://cdn.example.test/cropped.jpg' } : { ok: false, message: 'That photo is not in this studio’s library.' }))
})

describe('list_email_templates', () => {
  it('lists the 13 with their blanks when the studio is trying them', async () => {
    const r = await call(makeDb(), 'list_email_templates')
    expect(r.data.brand_templates.map((t) => t.template)).toEqual(BRAND_TEMPLATES.map((t) => t.id))
    const offer = r.data.brand_templates[0]
    expect(offer).toMatchObject({ name: 'The big offer', type: 'sales', photo_shape: '16:9' })
    expect(offer.fields.find((f) => f.key === 'button')).toEqual({ key: 'button', label: 'Button words', kind: 'line', max: 28, required: true, starter: 'Claim my spot' })
    expect(offer.fields.find((f) => f.key === 'price')).not.toHaveProperty('starter')
  })
  it('leaves out one that is switched off, and shows the organisation’s own starter wording', async () => {
    const r = await call(makeDb({ settings: [{ template_id: 'event', enabled: false }, { template_id: 'big-offer', starter: { button: 'GO', price: '€39' } }] }), 'list_email_templates')
    expect(r.data.brand_templates).toHaveLength(12)
    expect(r.data.brand_templates[0].fields.find((f) => f.key === 'button').starter).toBe('GO')
    expect(r.data.brand_templates[0].fields.find((f) => f.key === 'price')).not.toHaveProperty('starter')
  })
  it('is exactly as before when the setting is off', async () => {
    expect((await call(makeDb({ mode: null }), 'list_email_templates')).data).toEqual({ templates: [], capped: false })
  })
})

describe('create_email_draft_from_template with an approved template', () => {
  it.each(BRAND_TEMPLATES.map((t) => t.id))('%s becomes a marked draft', async (id) => {
    const db = makeDb()
    const r = await fill(db, id, id === 'member-story' ? { member_agreed: true } : {})
    expect(r.ok, JSON.stringify(r)).toBe(true)
    const row = only(db)
    expect(row).toMatchObject({ location_id: DUB, status: 'draft', created_via: 'mcp', postmark_stream: 'broadcast', created_by: ME, design_json: null, agent_blocks: null, template_id: null })
    expect(row.brand_template).toMatchObject({ v: 1, id, html_sha256: htmlSha256(row.html_content) })
    expect(row.html_content).toContain('North &amp; South')
    expect(r.data).toMatchObject({ body_editable_from_claude: true, campaign: { status: 'draft' } })
  })
  it('works at a studio with no clock set', async () => {
    const r = await runTool(TOOLS.find((t) => t.name === 'create_email_draft_from_template'),
      { template: 'event', name: 'N', subject: 'S', fields: SAMPLES.event }, auth(null), { db: makeDb(), nowMs: NOW })
    expect(r.ok, JSON.stringify(r)).toBe(true)
  })
  it('is refused while the setting is off', async () => {
    const db = makeDb({ mode: null })
    expect(await fill(db, 'big-offer')).toMatchObject({ ok: false, code: 'conflict' })
    expect(db.tables.campaigns).toHaveLength(0)
  })
  it('writes nothing when the setting cannot be read', async () => {
    const db = makeDb({ errors: { agent_email_modes: { select: { message: 'down' } } } })
    expect((await fill(db, 'big-offer')).ok).toBe(false)
    expect(db.tables.campaigns).toHaveLength(0)
  })
  it('is refused when that template is switched off', async () => {
    const db = makeDb({ settings: [{ template_id: 'big-offer', enabled: false }] })
    expect((await fill(db, 'big-offer')).message).toMatch(/switched off/)
  })
  it('needs one of template and template_id, and a subject', async () => {
    const db = makeDb()
    expect((await call(db, 'create_email_draft_from_template', { name: 'N', subject: 'S' })).code).toBe('invalid_input')
    expect((await fill(db, 'big-offer', { template_id: OLD })).code).toBe('invalid_input')
    expect((await fill(db, 'big-offer', { subject: undefined })).message).toMatch(/subject/)
    expect((await fill(db, 'big-offer', { subject: 'Hi {{nope}}' })).ok).toBe(false)
  })
  it('passes on the sentence about a blank that is wrong', async () => {
    const r = await fill(makeDb(), 'big-offer', { fields: { ...SAMPLES['big-offer'], price: '€XX' } })
    expect(r).toMatchObject({ ok: false, code: 'invalid_input' })
    expect(r.message).toMatch(/Price/)
  })
  it('refuses a photo from another studio', async () => {
    const r = await fill(makeDb(), 'big-offer', { fields: { ...SAMPLES['big-offer'], photo: { url: 'https://cdn.example.test/other.jpg', alt: 'A' } } })
    expect(r.message).toMatch(/library/)
  })
  it('asks about the member before using their story', async () => {
    expect((await fill(makeDb(), 'member-story')).message).toMatch(/Ask.*member/i)
    expect((await fill(makeDb(), 'member-story', { member_agreed: false })).ok).toBe(false)
  })
  it('names any link that leaves our sites', async () => {
    const r = await fill(makeDb(), 'come-back', { fields: { ...SAMPLES['come-back'], link: 'https://example.test/x' } })
    expect(r.data.notes.join(' ')).toMatch(/example\.test/)
    expect((await fill(makeDb(), 'come-back')).data.notes ?? []).toEqual([])
  })
  it('a last call never goes out twice, and never once it has ended', async () => {
    const db = makeDb()
    await fill(db, 'last-call')
    expect(only(db).resend_enabled).toBe(false)
    expect((await fill(makeDb(), 'last-call', { resend: { after_hours: 2 } })).message).toMatch(/resen/i)
    expect((await fill(makeDb(), 'last-call', { fields: { ...SAMPLES['last-call'], ends_at: '2027-01-09T18:00' } })).message).toMatch(/after that/)
  })
  it('an update tells the person to send it from the CRM', async () => {
    const db = makeDb()
    const r = await fill(db, 'need-to-know')
    expect(only(db).resend_enabled).toBe(false)
    expect(r.data.notes.join(' ')).toMatch(/CRM/)
  })
  it('the others keep the next-day resend', async () => {
    const db = makeDb()
    await fill(db, 'big-offer')
    expect(only(db)).not.toHaveProperty('resend_enabled', false)
  })
  it('uses the organisation’s own starter wording', async () => {
    const db = makeDb({ settings: [{ template_id: 'big-offer', starter: { button: 'OUR WORDS' } }] })
    const { button: _b, ...fields } = SAMPLES['big-offer']
    await fill(db, 'big-offer', { fields })
    expect(only(db).html_content).toContain('OUR WORDS')
  })
})

describe('update_email_draft on an approved template', () => {
  const update = (db, input) => call(db, 'update_email_draft', { campaign_id: only(db).id, ...input })
  it('changes the blanks given and keeps the rest', async () => {
    const db = await draft()
    const r = await update(db, { fields: { price: '€49' } })
    expect(r.ok, JSON.stringify(r)).toBe(true)
    expect(only(db).html_content).toContain('€49')
    expect(only(db).html_content).toContain('14 Day Reset')
    expect(only(db).brand_template).toMatchObject({ fields: { price: '€49', offer_name: '14 Day Reset' }, html_sha256: htmlSha256(only(db).html_content) })
  })
  it('an optional blank is cleared with null, and stays cleared', async () => {
    const db = await draft('last-call')
    await update(db, { fields: { note: null } })
    expect(only(db).html_content).not.toContain('Already booked')
    await update(db, { fields: { deal: '€29' } })
    expect(only(db).html_content).not.toContain('Already booked')
  })
  it('leaves a body a person has edited alone, and still changes the subject', async () => {
    const edited = '<p>Mine</p>'
    const db = await draft('big-offer', { html_content: edited })
    expect(await update(db, { fields: { price: '€49' } })).toMatchObject({ ok: false, code: 'conflict' })
    expect((await update(db, { subject: 'New' })).ok).toBe(true)
    expect(only(db)).toMatchObject({ html_content: edited, subject: 'New' })
  })
  it('a template switched off since can still be changed', async () => {
    const db = await draft()
    db.tables.agent_email_template_settings.push({ organization_id: 'org-1', template_id: 'big-offer', enabled: false, starter: {} })
    expect((await update(db, { fields: { price: '€49' } })).ok).toBe(true)
  })
  it('takes no blocks, even to replace the whole body', async () => {
    const db = await draft()
    expect((await update(db, { blocks: [{ type: 'paragraph', text: 'x' }], replace_body: true })).message).toMatch(/fields/)
  })
  it('fields are only for an email made from an approved template', async () => {
    const db = makeDb({ campaigns: [{ id: OLD, location_id: DUB, name: 'O', subject: 'S', html_content: '<p>x</p>', status: 'draft', postmark_stream: 'broadcast', brand_template: null }] })
    expect((await update(db, { fields: { price: '€49' } })).ok).toBe(false)
  })
  it('a last call takes no resend and no subject test, and may have them switched off', async () => {
    const db = await draft('last-call')
    expect((await update(db, { resend: {} })).ok).toBe(false)
    expect((await update(db, { ab_test: { subject_b: 'B' } })).ok).toBe(false)
    expect((await update(db, { resend: null, ab_test: null })).ok).toBe(true)
    expect((await update(await draft('need-to-know'), { resend: {} })).ok).toBe(false)
  })
  it('a story’s words change only with the member’s agreement', async () => {
    const db = await draft('member-story')
    expect((await update(db, { fields: { quote: '“New.”' } })).message).toMatch(/Ask/)
    expect((await update(db, { fields: { quote: '“New.”' }, member_agreed: true })).ok).toBe(true)
  })
})

describe('copying and reading', () => {
  it('a copy keeps the mark while the email is as it was made', async () => {
    const db = await draft('last-call', { resend_enabled: false })
    const r = await call(db, 'duplicate_email_campaign', { campaign_id: only(db).id })
    expect(r.ok, JSON.stringify(r)).toBe(true)
    expect(db.tables.campaigns[1].brand_template.id).toBe('last-call')
    expect(db.tables.campaigns[1].resend_enabled).toBe(false)
    expect(r.data.body_editable_from_claude).toBe(true)
  })
  it('a copy of one a person edited is not an approved email', async () => {
    const db = await draft('big-offer', { html_content: '<p>Mine</p>' })
    await call(db, 'duplicate_email_campaign', { campaign_id: only(db).id })
    expect(db.tables.campaigns[1].brand_template).toBeNull()
  })
  it('get_email_campaign shows the blanks and whether they can be changed', async () => {
    const db = await draft()
    const read = async () => (await call(db, 'get_email_campaign', { campaign_id: only(db).id })).data
    expect((await read()).brand_template).toMatchObject({ template: 'big-offer', fields: { price: '€39' }, fields_editable: true })
    only(db).html_content = '<p>Mine</p>'
    expect(await read()).toMatchObject({ body_edited_in_crm: true, brand_template: { fields_editable: false } })
  })
})
