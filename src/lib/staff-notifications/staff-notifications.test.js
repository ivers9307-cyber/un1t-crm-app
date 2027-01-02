// NOTIFCENTRE.1 — who may read a notification and who may send one, through the
// routes themselves, on the fake database. Sending never reaches Expo: the push
// is a mock. Made-up people.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createFakeDb } from '../../../tests/helpers/fake-db.js'

const h = vi.hoisted(() => ({ user: null, db: null }))
vi.mock('@/lib/auth', async (original) => ({ ...(await original()), getCurrentUser: vi.fn(async () => h.user) }))
vi.mock('@/lib/supabase', () => ({ createServerClient: () => h.db, createBrowserClient: () => null }))

const push = await import('@/lib/push')
const list = await import('@/app/api/me/notifications/route')
const count = await import('@/app/api/me/notifications/count/route')
const read = await import('@/app/api/me/notifications/read/route')
const messages = await import('@/app/api/staff-messages/route')
const options = await import('@/app/api/staff-messages/options/route')
const one = await import('@/app/api/staff-messages/[id]/route')
const { ringMessage, runStaffMessageRing, ringOutcome } = await import('./ring')
const { ringTime } = await import('./messages')
const { purgeStaffNotifications } = await import('./purge')
const { recordNotifications } = await import('./record')

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const [NORTH, SOUTH, FAR] = [1, 2, 3].map(id)
const [NORA, TOM, JESS, PRIYA, SAM, LEE, GONE, AGENT] = [11, 12, 13, 14, 15, 16, 17, 18].map(id)
const NOON = Date.parse('2026-12-30T12:00:00Z')

const STUDIOS = { [NORTH]: 'Northside', [SOUTH]: 'Southside' }
function person(profileId, roles, over = {}) {
  const locations = Object.keys(roles).map((l) => ({ id: l, name: STUDIOS[l], active: true, timezone: 'Europe/Dublin' }))
  return {
    id: profileId, role: Object.values(roles)[0], profileRole: over.profileRole || 'staff', active: true,
    locations, activeLocation: locations[0], rolesByLocation: roles, assignmentsByLocation: {}, roleTemplatesByLocation: {}, acDeviceTemplatesByLocation: {}, organizationsById: {},
    ...over,
  }
}
const profile = (pid, full_name, over = {}) => ({ id: pid, full_name, active: true, deleted_at: null, is_service_account: false, employment_type: 'fte', ...over })
const link = (profile_id, location_id, role = 'staff', permissions = {}) => ({ id: id(Number(profile_id.slice(-2)) * 100 + Number(location_id.slice(-1))), profile_id, location_id, role, permissions })
const row = (n, profile_id, over = {}) => ({
  id: id(1000 + n), profile_id, location_id: NORTH, message_id: null, type: 'shift_reminder', title: `Row ${n}`, body: '', data: {}, dedupe_key: `k${n}-0000000`,
  created_at: new Date(NOON - n * 60_000).toISOString(), read_at: null, ring_at: null, push_state: null, ...over,
})

function createMessage(args, db) {
  const { p_sender_id: sender_id, p_client_key: client_key } = args
  const had = db.tables.staff_messages.find((m) => m.sender_id === sender_id && m.client_key === client_key)
  if (had) return { id: had.id, created: false }
  if (args.p_day_limit <= db.tables.staff_messages.filter((m) => m.audience === args.p_audience).length) return { refused: `${args.p_audience}_limit` }
  const messageId = id(5000 + db.tables.staff_messages.length)
  db.tables.staff_messages.push({ id: messageId, location_id: args.p_location_id, sender_id, sender_role: args.p_sender_role, audience: args.p_audience, title: args.p_title, body: args.p_body, client_key, created_at: new Date().toISOString() })
  args.p_profile_ids.forEach((pid, i) => db.tables.staff_notifications.push(row(500 + i, pid, { id: id(6000 + db.tables.staff_messages.length * 100 + i), message_id: messageId, type: 'team_message', title: args.p_title, body: args.p_body, dedupe_key: `message:${messageId}`, ring_at: args.p_ring_at, push_state: 'waiting' })))
  return { id: messageId, created: true }
}

const request = (path, body) => new Request(`https://crm.example.test${path}`, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {})
const call = async (handler, path, body, params) => {
  const res = await handler(request(path, body), { params: Promise.resolve(params || {}) })
  return { status: res.status, ...(await res.json()) }
}
const write = (over = {}) => call(messages.POST, '/api/staff-messages', { location_id: NORTH, audience: 'everyone', title: 'Car park', body: 'Closed on Saturday', client_key: id(900), ...over })

const nora = () => person(NORA, { [NORTH]: 'owner' })
const tom = () => person(TOM, { [NORTH]: 'manager', [SOUTH]: 'staff' })
const jess = () => person(JESS, { [NORTH]: 'staff' })

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOON)
  h.user = jess()
  h.db = createFakeDb({
    tables: {
      locations: [NORTH, SOUTH, FAR].map((l) => ({ id: l, name: STUDIOS[l] || 'Elsewhere', timezone: 'Europe/Dublin' })),
      profiles: [
        profile(NORA, 'Nora Quill'), profile(TOM, 'Tom Ashby'), profile(JESS, 'Jess Marlow'), profile(PRIYA, 'Priya Lane'),
        profile(SAM, 'Sam Dorn'), profile(LEE, 'Lee Hart'), profile(GONE, 'Old Coach', { active: false }), profile(AGENT, 'Agent', { is_service_account: true }),
      ],
      profile_locations: [
        link(NORA, NORTH, 'owner'), link(TOM, NORTH, 'manager'), link(TOM, SOUTH), link(JESS, NORTH), link(PRIYA, NORTH),
        link(LEE, NORTH, 'staff', { mobile: { push_notifications: false } }), link(GONE, NORTH), link(AGENT, NORTH), link(SAM, SOUTH),
      ],
      location_role_permissions: [],
      device_tokens: [JESS, LEE, NORA].map((user_id, i) => ({ id: id(700 + i), user_id, expo_push_token: `ExponentPushToken[${i}]` })),
      staff_messages: [],
      staff_notifications: [],
    },
    rpc: { create_staff_message: createMessage },
  })
  vi.spyOn(push, 'sendPush').mockImplementation(async () => ({ sent: 1, skipped: 0, invalidated: 0, failed: 0 }))
  global.fetch = vi.fn(async () => { throw new Error('no network in tests') })
})
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })

describe('reading', () => {
  beforeEach(() => { h.db.tables.staff_notifications.push(row(1, JESS), row(2, PRIYA), row(3, JESS, { read_at: '2026-12-30T11:00:00Z' })) })

  it('a person sees their own list and count, never another person’s', async () => {
    const mine = await call(list.GET, '/api/me/notifications')
    expect(mine.data.items.map((i) => i.title)).toEqual(['Row 1', 'Row 3'])
    expect(mine.data).toMatchObject({ unread: 1, can_write: false, viewing_as: false })
    expect((await call(count.GET, '/x')).data.count).toBe(1)
  })
  it('signed out: 401 and nothing read', async () => {
    h.user = null
    expect((await call(list.GET, '/api/me/notifications')).status).toBe(401)
    expect((await call(messages.POST, '/x', {})).status).toBe(401)
    expect(h.db.calls).toEqual([])
  })
  it('viewing as somebody shows nothing, counts nothing and marks nothing', async () => {
    for (const viewing of [{ impersonatingFrom: { id: NORA } }, { supportSession: { id: 's' } }]) {
      h.user = { ...jess(), ...viewing }
      expect((await call(list.GET, '/api/me/notifications')).data).toMatchObject({ items: [], unread: 0, viewing_as: true, can_write: false })
      expect((await call(count.GET, '/x')).data.count).toBe(0)
      await call(read.POST, '/x', { up_to: '2027-01-01T00:00:00Z' })
    }
    expect(h.db.tables.staff_notifications[0].read_at).toBeNull()
  })
  it('marks one as read by its id or by the key its push carried, only their own', async () => {
    await call(read.POST, '/x', { id: id(1002) }) // Priya's
    await call(read.POST, '/x', { key: 'k2-0000000' })
    expect(h.db.tables.staff_notifications[1].read_at).toBeNull()
    await call(read.POST, '/x', { key: 'k1-0000000' })
    expect(h.db.tables.staff_notifications[0].read_at).not.toBeNull()
  })
  it('"all" stops at the newest one on screen, so one that just came in stays unread', async () => {
    h.db.tables.staff_notifications.push(row(-1, JESS))
    await call(read.POST, '/x', { up_to: row(1, JESS).created_at })
    expect((await call(count.GET, '/x')).data.count).toBe(1)
    expect((await call(read.POST, '/x', {})).status).toBe(400)
  })
  it('pages, and refuses a page that is not a time', async () => {
    for (let n = 10; n < 45; n += 1) h.db.tables.staff_notifications.push(row(n, JESS))
    const first = (await call(list.GET, '/api/me/notifications')).data
    expect(first.items).toHaveLength(30)
    const second = (await call(list.GET, `/api/me/notifications?before=${encodeURIComponent(first.next)}`)).data
    expect(new Set([...first.items, ...second.items].map((i) => i.id)).size).toBe(37)
    expect(second.next).toBeNull()
    expect((await call(list.GET, '/api/me/notifications?before=yesterday')).status).toBe(400)
  })
})

describe('sending', () => {
  it('a manager reaches everyone who works there but themselves; not leavers, agents or other studios', async () => {
    h.user = tom()
    const res = await write()
    expect(res.status).toBe(200)
    expect(res.data.people).toEqual([
      { name: 'Jess Marlow', state: 'sent' }, { name: 'Lee Hart', state: 'sent' }, { name: 'Nora Quill', state: 'sent' }, { name: 'Priya Lane', state: 'sent' },
    ])
    for (const [ids, payload, opts] of push.sendPush.mock.calls) {
      expect(ids).toHaveLength(1)
      expect(payload).toMatchObject({ title: 'Car park', body: 'Closed on Saturday', data: { type: 'team_message', message_id: res.data.id } })
      expect(payload.category).toBeUndefined()
      expect(opts).toEqual({ locationId: NORTH, record: false })
    }
    h.user = jess()
    const mine = (await call(list.GET, '/api/me/notifications')).data
    expect(mine.items[0]).toMatchObject({ title: 'Car park', read: false, from: { name: 'Tom Ashby', role: 'manager' } })
  })

  it.each([
    ['a coach', () => jess(), NORTH, 403],
    ['a head coach', () => person(JESS, { [NORTH]: 'head_coach' }), NORTH, 403],
    ['a manager, at the studio where they are only staff', () => tom(), SOUTH, 403],
    ['a manager, at a studio that is not theirs', () => tom(), FAR, 404],
    ['an owner somebody is viewing as', () => ({ ...nora(), impersonatingFrom: { id: TOM } }), NORTH, 403],
  ])('%s is refused: nothing written, no phone rings', async (_who, user, location_id, status) => {
    h.user = user()
    expect((await write({ location_id })).status).toBe(status)
    expect((await call(options.GET, `/x?location_id=${location_id}`)).status).toBe(status)
    expect((await call(messages.GET, `/x?location_id=${location_id}`)).status).toBe(status)
    expect(h.db.tables.staff_messages).toEqual([])
    expect(push.sendPush).not.toHaveBeenCalled()
  })

  it('one person: only them, and only somebody who works there', async () => {
    h.user = tom()
    const res = await write({ audience: 'one', profile_id: JESS })
    expect(res.data.people.map((p) => p.name)).toEqual(['Jess Marlow'])
    for (const profile_id of [SAM, GONE, AGENT, TOM]) expect((await write({ audience: 'one', profile_id, client_key: id(901) })).status).toBe(404)
    expect((await write({ audience: 'one', client_key: id(902) })).status).toBe(400)
    expect(h.db.tables.staff_messages).toHaveLength(1)
  })

  it('a second press with the same key rings nobody again', async () => {
    h.user = tom()
    const first = await write()
    const rings = push.sendPush.mock.calls.length
    expect((await write()).data.id).toBe(first.data.id)
    expect(push.sendPush).toHaveBeenCalledTimes(rings)
  })

  it('stops at five a day to everyone', async () => {
    h.user = tom()
    for (let n = 0; n < 5; n += 1) expect((await write({ client_key: id(910 + n) })).status).toBe(200)
    expect(await write({ client_key: id(920) })).toMatchObject({ status: 429, success: false })
  })

  it('refuses an empty or over-long message and strips characters that hide text', async () => {
    h.user = tom()
    expect((await write({ title: '   ' })).status).toBe(400)
    expect((await write({ title: 'x'.repeat(61) })).status).toBe(400)
    expect((await write({ body: 'x'.repeat(301) })).status).toBe(400)
    expect((await write({ title: 'Car\u202E \n park', body: 'One\r\nTwo' })).data).toMatchObject({ title: 'Car park', body: 'One\nTwo' })
  })

  it('says beforehand whose phone would ring, and says afterwards what happened', async () => {
    h.user = tom()
    const before = (await call(options.GET, '/x')).data
    expect(before).toMatchObject({ location_id: NORTH, studios: [{ id: NORTH, name: 'Northside' }], rings_now: true })
    expect(before.recipients.map((r) => [r.name, r.phone])).toEqual([['Jess Marlow', 'yes'], ['Lee Hart', 'off'], ['Nora Quill', 'yes'], ['Priya Lane', 'no_phone']])
    expect(ringOutcome({ sent: 1, skipped: 0, failed: 0 })).toBe('sent')
    expect(ringOutcome({ sent: 0, skipped: 1, failed: 0 })).toBe('off')
    expect(ringOutcome({ sent: 0, skipped: 0, failed: 0 })).toBe('no_phone')
    expect(ringOutcome({ sent: 0, skipped: 0, failed: 1, read_failed: 1 })).toBe('failed')
  })

  it('a manager sees what they sent; an owner sees everything there; a coach nothing', async () => {
    h.user = tom()
    const sent = (await write()).data.id
    h.user = nora()
    await write({ client_key: id(903), title: 'From Nora' })
    expect((await call(messages.GET, '/x')).data.items.map((m) => m.from).sort()).toEqual(['Tom Ashby', 'You'])
    const noras = h.db.tables.staff_messages.find((m) => m.sender_id === NORA).id
    expect((await call(one.GET, '/x', null, { id: sent })).status).toBe(200)
    h.user = tom()
    expect((await call(messages.GET, '/x')).data.items.map((m) => m.title)).toEqual(['Car park'])
    expect((await call(one.GET, '/x', null, { id: noras })).status).toBe(404)
    h.user = jess()
    expect((await call(one.GET, '/x', null, { id: sent })).status).toBe(404)
    expect((await call(one.GET, '/x', null, { id: 'nonsense' })).status).toBe(404)
  })
})

describe('the phones ring from 07:00', () => {
  const locations = [{ id: NORTH, timezone: 'Europe/Dublin' }]
  it('a message at 23:10 is in the list at once, and rings at 07:00, once', async () => {
    vi.setSystemTime(Date.parse('2026-12-30T23:10:00Z'))
    h.user = tom()
    expect((await write()).data.people.every((p) => p.state === 'waiting')).toBe(true)
    expect(push.sendPush).not.toHaveBeenCalled()
    expect(h.db.tables.staff_notifications[0].ring_at).toBe('2026-12-31T07:00:00.000Z')
    await runStaffMessageRing(h.db, { nowMs: Date.parse('2026-12-31T06:55:00Z'), locations })
    expect(push.sendPush).not.toHaveBeenCalled()
    const at = { nowMs: Date.parse('2026-12-31T07:00:00Z'), locations }
    expect(await runStaffMessageRing(h.db, at)).toEqual({ ok: true, outcome: { due: 4, rang: 4, gave_up: 0 } })
    expect((await runStaffMessageRing(h.db, at)).outcome.due).toBe(0)
    expect(push.sendPush).toHaveBeenCalledTimes(4)
  })
  it('ringTime is the studio’s next 07:00, summer and winter', () => {
    const iso = (now, zone) => new Date(ringTime(Date.parse(now), zone)).toISOString()
    expect(iso('2026-07-01T04:00:00Z', 'Europe/Dublin')).toBe('2026-07-01T06:00:00.000Z')
    expect(iso('2026-07-01T21:30:00Z', 'Europe/Dublin')).toBe('2026-07-02T06:00:00.000Z')
    expect(iso('2026-12-30T12:00:00Z', 'Europe/Dublin')).toBe('2026-12-30T12:00:00.000Z')
  })
  it('a ring somebody else claimed is left alone; one never finished is given up, not rung again', async () => {
    h.db.tables.staff_notifications.push(row(1, JESS, { message_id: id(5000), push_state: 'sending', ring_at: '2026-12-30T11:00:00.000Z' }))
    await ringMessage(h.db, id(5000))
    expect((await runStaffMessageRing(h.db, { nowMs: NOON, locations })).outcome.gave_up).toBe(1)
    expect(h.db.tables.staff_notifications[0].push_state).toBe('failed')
    expect(push.sendPush).not.toHaveBeenCalled()
  })
  it('a push that throws is recorded as failed', async () => {
    push.sendPush.mockRejectedValue(new Error('down'))
    h.user = tom()
    expect((await write({ audience: 'one', profile_id: JESS })).data.people).toEqual([{ name: 'Jess Marlow', state: 'failed' }])
  })
})

describe('keeping automatic pushes', () => {
  const payload = { title: 'Casey Fictional', body: 'My knee hurts', data: { type: 'whatsapp_inbound', conversation_id: id(77) } }
  it('one row per person; a second message in the same chat that day makes it unread again', async () => {
    const key = await recordNotifications(h.db, [JESS, PRIYA, JESS], payload, { locationId: NORTH, nowMs: NOON })
    expect(h.db.tables.staff_notifications).toHaveLength(2)
    expect(JSON.stringify(h.db.tables.staff_notifications)).not.toMatch(/Casey|knee/)
    h.db.tables.staff_notifications[0].read_at = '2026-12-30T12:01:00Z'
    expect(await recordNotifications(h.db, [JESS, PRIYA], payload, { locationId: NORTH, nowMs: NOON + 60_000 })).toBe(key)
    expect(h.db.tables.staff_notifications).toHaveLength(2)
    expect(h.db.tables.staff_notifications[0].read_at).toBeNull()
  })
  it('a list that cannot be written never throws', async () => {
    h.db.errors.staff_notifications = { upsert: { message: 'boom' } }
    expect(await recordNotifications(h.db, [JESS], payload)).toBeNull()
  })
  it('master switch off: no ring, still in the list. The type switched off: neither. The push carries the key', async () => {
    push.sendPush.mockRestore()
    h.db.tables.profile_locations.find((l) => l.profile_id === PRIYA).permissions = { mobile: { notify_whatsapp: false } }
    h.db.tables.profile_locations.filter((l) => [JESS, LEE].includes(l.profile_id)).forEach((l) => { l.permissions = { mobile: { ...l.permissions.mobile, notify_whatsapp: true } } })
    global.fetch = vi.fn(async (_url, init) => ({ ok: true, status: 200, json: async () => ({ data: JSON.parse(init.body).map(() => ({ status: 'ok' })) }) }))
    const res = await push.sendPush([JESS, PRIYA, LEE], { ...payload, category: 'whatsapp' }, { locationId: NORTH })
    expect(res).toMatchObject({ sent: 1, failed: 0 })
    expect(h.db.tables.staff_notifications.map((r) => r.profile_id).sort()).toEqual([JESS, LEE])
    const [message] = JSON.parse(global.fetch.mock.calls[0][1].body)
    expect(message).toMatchObject({ title: 'Casey Fictional', data: { type: 'whatsapp_inbound', list_key: h.db.tables.staff_notifications[0].dedupe_key } })
  })
})

it('the purge deletes what is older than 90 days and nothing younger', async () => {
  const old = new Date(NOON - 91 * 86_400_000).toISOString()
  h.db.tables.staff_notifications.push(row(1, JESS), row(2, JESS, { created_at: old }))
  h.db.tables.staff_messages.push({ id: id(5001), location_id: NORTH, sender_id: TOM, sender_role: 'manager', audience: 'one', title: 'Old', body: 'Old', client_key: id(1), created_at: old })
  const handover = (n, created_at) => ({ id: id(7000 + n), location_id: NORTH, author_id: JESS, body: `Note ${n}`, created_at })
  h.db.tables.shift_handovers = [handover(1, new Date(NOON).toISOString()), handover(2, old)]
  expect(await purgeStaffNotifications(h.db, NOON)).toMatchObject({ ok: true, outcome: { notifications: 1, messages: 1, handovers: 1 } })
  expect(h.db.tables.shift_handovers.map((r) => r.body)).toEqual(['Note 1'])
  expect(h.db.tables.staff_notifications.map((r) => r.title)).toEqual(['Row 1'])
})
