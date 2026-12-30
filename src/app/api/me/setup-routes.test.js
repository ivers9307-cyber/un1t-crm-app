// ONBOARD.5 — the three things a new person does for themselves.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createFakeDb } from '../../../../tests/helpers/fake-db.js'

const h = vi.hoisted(() => ({ user: null, db: null, setup: null }))
vi.mock('@/lib/auth', () => ({ getCurrentUser: async () => h.user, userAtLocation: () => null }))
vi.mock('@/lib/supabase', () => ({ createServerClient: () => h.db }))
vi.mock('@/lib/log', () => ({ logError: vi.fn(), logWarn: vi.fn(), logInfo: vi.fn() }))
vi.mock('@/lib/my-setup', async (real) => ({ ...(await real()), loadMySetup: async () => h.setup }))
vi.mock('@/lib/staff-photo', async (real) => ({ ...(await real()), PHOTO_MAX_BYTES: 10, saveStaffPhoto: vi.fn(async () => ({ ok: true, url: 'u' })) }))
import { GET as readSetup, POST as saveDetails } from './setup/route.js'
import { POST as signPhoto } from './photo/upload-sign/route.js'
import { POST as addPhoto } from './photo/route.js'
import { POST as agree } from '../policies/[slug]/agree/route.js'
import { saveStaffPhoto } from '@/lib/staff-photo'

const V = 'a0000000-0000-0000-0000-000000000001'
const V2 = 'a0000000-0000-0000-0000-000000000002'
const post = (body) => new Request('https://crm.example.test/x', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
const slug = (s) => ({ params: Promise.resolve({ slug: s }) })
const version = (id, policy_id) => ({ id, policy_id, version_number: 1, body_markdown: 'x', is_current: true })

beforeEach(() => {
  vi.clearAllMocks()
  h.user = { id: 'me', full_name: 'Robin Vale', role: 'staff', activeOrganization: { id: 'o1' }, organizations: [{ id: 'o1' }] }
  h.setup = { canRename: true }
  h.db = createFakeDb({ tables: {
    profiles: [{ id: 'me', full_name: 'Robin Vale' }],
    staff_setups: [{ profile_id: 'me', details_at: null, policies_agreed_at: null }],
    policies: [
      { id: 'p1', slug: 'handbook', title: 'Handbook', organization_id: 'o1', active: true },
      { id: 'p2', slug: 'staff-privacy-notice', title: 'Privacy', organization_id: 'o1', active: true },
    ],
    policy_versions: [version(V, 'p1'), version(V2, 'p2')], policy_views: [], policy_agreements: [],
  } })
})

describe('their details', () => {
  it('confirms them, with a corrected name', async () => {
    expect((await saveDetails(post({ full_name: ' Robin Vail ' }))).status).toBe(200)
    expect(h.db.tables.profiles[0].full_name).toBe('Robin Vail')
    expect(h.db.tables.staff_setups[0].details_at).toBeTruthy()
  })
  it('a name on a sent contract stays as it is', async () => {
    h.setup = { canRename: false }
    expect((await saveDetails(post({ full_name: 'Somebody Else' }))).status).toBe(409)
    expect(h.db.tables.profiles[0].full_name).toBe('Robin Vale')
    expect((await saveDetails(post({ full_name: 'Robin Vale' }))).status).toBe(200)
  })
  it('somebody not being set up gets a 404', async () => {
    h.setup = null
    expect((await saveDetails(post({ full_name: 'Robin Vail' }))).status).toBe(404)
  })
})

describe('a policy', () => {
  it('is stored once with the words shown, and the last one finishes the step', async () => {
    const first = await (await agree(post({ version_id: V }), slug('handbook'))).json()
    expect(first.data.left).toBe(1)
    expect(h.db.tables.staff_setups[0].policies_agreed_at).toBeNull()
    await agree(post({ version_id: V }), slug('handbook'))
    expect(h.db.tables.policy_agreements).toHaveLength(1)
    await agree(post({ version_id: V2 }), slug('staff-privacy-notice'))
    expect(h.db.tables.policy_agreements.map((a) => a.statement)).toEqual(['I have read this policy and agree to follow it.', 'I have read this notice.'])
    expect(h.db.tables.staff_setups[0].policies_agreed_at).toBeTruthy()
  })
  it('a version they have not read is refused', async () => {
    expect((await agree(post({ version_id: V2 }), slug('handbook'))).status).toBe(409)
    expect((await agree(post({ version_id: V }), slug('nothing'))).status).toBe(404)
    expect(h.db.tables.policy_agreements).toHaveLength(0)
  })
})

describe('nobody else can do it for them', () => {
  it('refuses every step while viewing as somebody', async () => {
    h.user = { ...h.user, impersonatingFrom: 'boss' }
    const form = new FormData(); form.append('photo', new File(['x'], 'p.jpg'))
    const answers = await Promise.all([
      signPhoto(post({ files: [{ size: 5, mime: 'image/jpeg' }] })), addPhoto(post({ path: 'staff-me/x.jpg' })),
      saveDetails(post({ full_name: 'X' })), agree(post({ version_id: V }), slug('handbook')),
      addPhoto(new Request('https://crm.example.test/x', { method: 'POST', body: form })),
    ])
    expect(answers.map((a) => a.status)).toEqual([403, 403, 403, 403, 403])
  })
})

describe('their photo', () => {
  const upload = (text) => { const f = new FormData(); if (text) f.append('photo', new File([text], 'p.jpg')); return addPhoto(new Request('https://crm.example.test/x', { method: 'POST', body: f })) }
  it('saves their own, and refuses none or one too large', async () => {
    expect((await upload('small')).status).toBe(200)
    expect(saveStaffPhoto.mock.calls[0][1]).toBe('me')
    expect((await upload('much too large')).status).toBe(400)
    expect((await upload(null)).status).toBe(400)
  })
})

// The staff app's way (ONBOARD.6): a private slot of their own, then the path.
describe('their photo, from the app', () => {
  const SLOT = 'staff-me/c0000000-0000-4000-8000-0000000000c1.jpg'
  const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, ...Array(20).fill(0)])
  let held
  beforeEach(() => {
    held = { [SLOT]: JPEG }
    h.db.storage = { from: (bucket) => {
      if (bucket !== 'event-photo-uploads') throw new Error(bucket)
      return {
        createSignedUploadUrl: async () => ({ data: { token: 't' }, error: null }),
        download: async (p) => (held[p] ? { data: new Blob([held[p]]), error: null } : { data: null, error: { message: 'missing' } }),
        list: async (dir) => ({ data: Object.keys(held).filter((p) => p.startsWith(`${dir}/`)).map((p) => ({ name: p.split('/').pop() })), error: null }),
        remove: async (paths) => { for (const p of paths) delete held[p]; return { error: null } },
      }
    } }
  })
  it('gets a slot in their own folder', async () => {
    const { slots } = await (await signPhoto(post({ files: [{ size: 5, mime: 'image/jpeg' }] }))).json()
    expect(slots[0].path).toMatch(/^staff-me\/[0-9a-f-]{36}\.jpg$/)
    expect((await signPhoto(post({ files: [{ size: 5, mime: 'text/html' }] }))).status).toBe(400)
  })
  it('is checked, saved as theirs, and the upload is swept', async () => {
    expect((await addPhoto(post({ path: SLOT }))).status).toBe(200)
    expect(saveStaffPhoto.mock.calls[0].slice(1)).toEqual(['me', JPEG])
    expect(held).toEqual({})
  })
  it('refuses somebody else\'s upload, and one that is not a picture', async () => {
    expect((await addPhoto(post({ path: SLOT.replace('staff-me', 'staff-you') }))).status).toBe(400)
    held[SLOT] = Buffer.from('<html>not a picture</html>')
    expect((await addPhoto(post({ path: SLOT }))).status).toBe(400)
    expect(saveStaffPhoto).not.toHaveBeenCalled()
  })
})

describe('reading it, for the app', () => {
  const FULL = {
    steps: [{ key: 'details', label: 'Check your details', state: 'todo', words: 'w', href: '/setup/details' }], locked: true, start: null, today: '2026-12-29',
    photoState: null, canRename: true, contractId: null, position: null, studio: 'North', employmentType: 'fte',
    policies: [{ id: 'p2', slug: 'staff-privacy-notice', title: 'Privacy', version_id: V2, agreed_at: null }],
  }
  const read = async () => (await (await readSetup(new Request('https://crm.example.test/x'))).json()).data
  it('gives their steps, and the words they would agree to', async () => {
    h.setup = FULL
    const data = await read()
    expect(data).toMatchObject({ locked: true, name: 'Robin Vale', facts: [['Studio', 'North'], ['Working as', 'Employee']] })
    expect(data.steps[0]).toEqual({ key: 'details', label: 'Check your details', state: 'todo', words: 'w' })
    expect(data.policies[0]).toMatchObject({ version_id: V2, statement: 'I have read this notice.' })
  })
  it('the app asking is what says they have it; the website asking is not', async () => {
    h.db.tables.staff_setups = [{ profile_id: 'me', here_before: true, asked_step: 'app', app_at: null }]
    const step = { key: 'app', label: 'Get the app', state: 'todo', words: 'w' }
    h.setup = { ...FULL, hereBefore: true, locked: false, steps: [step], next: step }
    expect((await read()).steps).toHaveLength(1)
    expect(h.db.tables.staff_setups[0].app_at).toBeNull()
    const fromApp = await readSetup(new Request('https://crm.example.test/x', { headers: { Authorization: 'Bearer x' } }))
    expect((await fromApp.json()).data).toBeNull()
    expect(h.db.tables.staff_setups[0].app_at).toBeTruthy()
  })
  it('is nothing for anybody else, anybody viewed as, and never holds a master', async () => {
    h.setup = null
    expect(await read()).toBeNull()
    h.setup = FULL
    h.user = { ...h.user, isMaster: true }
    expect((await read()).locked).toBe(false)
    h.user = { ...h.user, isMaster: false, impersonatingFrom: 'boss' }
    expect(await read()).toBeNull()
  })
})
