// A booking type's confirmation email template must be one of the booking
// type's OWN studio's templates. Both writers of event_types (POST and PUT)
// refuse a pointer to a template held anywhere else, for a session and for an
// organisation API key alike, and write nothing.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createFakeDb } from '../../../../../tests/helpers/fake-db.js'
import { person, LOC_A, LOC_OTHER, ORG } from '../../../../../tests/helpers/role-sweep-callers.js'

vi.mock('@/lib/auth', async (importOriginal) => ({ ...(await importOriginal()), getCurrentUser: vi.fn() }))
vi.mock('@/lib/supabase', () => ({ createServerClient: vi.fn() }))
vi.mock('@/lib/log', async (importOriginal) => ({ ...(await importOriginal()), logError: vi.fn() }))

const { getCurrentUser } = await import('@/lib/auth')
const { createServerClient } = await import('@/lib/supabase')
const { hashApiKey } = await import('@/lib/api-keys')
const { POST } = await import('./route.js')
const { PUT } = await import('./[id]/route.js')

const OTHER_ORG = 'e0000000-0000-4000-8000-0000000000e0'
const T_OWN = 'aaaaaaaa-0000-4000-8000-000000000001'
const T_FOREIGN = 'aaaaaaaa-0000-4000-8000-000000000002'
const E1 = 'eeeeeeee-0000-4000-8000-000000000001'
const API_KEY = 'unitk_template_scope_test_key'

const manager = person({ [LOC_A]: { role: 'manager' } }, LOC_A)

let db
const seed = () => createFakeDb({
  tables: {
    locations: [
      { id: LOC_A, organization_id: ORG, name: 'Studio A' },
      { id: LOC_OTHER, organization_id: OTHER_ORG, name: 'Studio Other' },
    ],
    email_templates: [
      { id: T_OWN, location_id: LOC_A, name: 'Ours', html_content: '<p>ours</p>' },
      { id: T_FOREIGN, location_id: LOC_OTHER, name: 'Theirs', html_content: '<p>theirs</p>' },
    ],
    event_types: [{ id: E1, name: 'Consultation', slug: 'consultation', location_id: LOC_A, confirmation_enabled: false, confirmation_email_template_id: null }],
    api_keys: [{ id: 'a0000000-0000-4000-8000-000000000001', organization_id: ORG, name: 'Ours', key_prefix: 'unitk_te', key_hash: hashApiKey(API_KEY) }],
  },
})

const json = (method, url, body, headers = {}) => new Request(url, {
  method, headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body),
})
const put = (body, headers) => PUT(json('PUT', `http://localhost/api/bookings/event-types/${E1}`, body, headers), { params: Promise.resolve({ id: E1 }) })
const post = (body, headers) => POST(json('POST', 'http://localhost/api/bookings/event-types', body, headers))
const confirmWith = (templateId) => ({ confirmation_enabled: true, confirmation_channels: ['email'], confirmation_email_template_id: templateId })
const bearer = { authorization: `Bearer ${API_KEY}` }

beforeEach(() => {
  vi.clearAllMocks()
  db = seed()
  createServerClient.mockImplementation(() => db)
  getCurrentUser.mockResolvedValue(manager)
})

describe('booking type confirmation email template — bound to the booking type\'s studio', () => {
  it('PUT refuses another studio\'s template and writes nothing', async () => {
    const res = await put(confirmWith(T_FOREIGN))
    expect(res.status).toBe(400)
    expect((await res.json()).success).toBe(false)
    expect(db.tables.event_types[0]).toMatchObject({ confirmation_enabled: false, confirmation_email_template_id: null })
  })

  it('PUT refuses a template that does not exist', async () => {
    const res = await put(confirmWith('aaaaaaaa-0000-4000-8000-00000000dead'))
    expect(res.status).toBe(400)
    expect(db.tables.event_types[0].confirmation_email_template_id).toBeNull()
  })

  it('PUT saves the studio\'s own template, and still clears the pointer', async () => {
    const res = await put(confirmWith(T_OWN))
    expect(res.status).toBe(200)
    expect(db.tables.event_types[0]).toMatchObject({ confirmation_enabled: true, confirmation_email_template_id: T_OWN })
    expect((await put({ confirmation_enabled: false, confirmation_channels: null, confirmation_email_template_id: null })).status).toBe(200)
    expect(db.tables.event_types[0].confirmation_email_template_id).toBeNull()
  })

  it('PUT without the template field is untouched', async () => {
    const res = await put({ description: 'Updated' })
    expect(res.status).toBe(200)
    expect(db.tables.event_types[0].description).toBe('Updated')
  })

  it('PUT with an organisation API key is held to the same rule', async () => {
    getCurrentUser.mockResolvedValue(null)
    expect((await put(confirmWith(T_FOREIGN), bearer)).status).toBe(400)
    expect(db.tables.event_types[0].confirmation_email_template_id).toBeNull()
    expect((await put(confirmWith(T_OWN), bearer)).status).toBe(200)
    expect(db.tables.event_types[0].confirmation_email_template_id).toBe(T_OWN)
  })

  it('POST refuses another studio\'s template and creates nothing', async () => {
    const res = await post({ name: 'New type', location_id: LOC_A, ...confirmWith(T_FOREIGN) })
    expect(res.status).toBe(400)
    expect(db.tables.event_types).toHaveLength(1)
  })

  it('POST creates with the studio\'s own template', async () => {
    const res = await post({ name: 'New type', location_id: LOC_A, ...confirmWith(T_OWN) })
    expect(res.status).toBe(200)
    expect(db.tables.event_types.at(-1)).toMatchObject({ name: 'New type', location_id: LOC_A, confirmation_email_template_id: T_OWN })
  })

  it('POST with an organisation API key is held to the same rule', async () => {
    getCurrentUser.mockResolvedValue(null)
    expect((await post({ name: 'Key type', location_id: LOC_A, ...confirmWith(T_FOREIGN) }, bearer)).status).toBe(400)
    expect(db.tables.event_types).toHaveLength(1)
  })
})
