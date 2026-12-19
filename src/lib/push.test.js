import { describe, it, expect, vi, beforeEach } from 'vitest'

// We mock @/lib/supabase so the unit test never touches a real DB. The
// goal is to verify the *filtering* logic in sendPush — that the master
// push_notifications switch and per-category notify_<x> flags correctly
// gate users out before any push is sent. Post mig 058 those flags live on
// profile_locations.permissions (NOT the stale profiles.permissions). The
// Expo HTTP call is also mocked so we can assert what would have been sent.

vi.mock('./supabase.js', () => {
  return {
    createServerClient: () => makeFakeDb(),
  }
})

// PUSH-HISTORY.1 — the history write logs its own failure; mocked so the
// tests can say it was logged once and what the log line carried.
vi.mock('./log.js', () => ({ logError: vi.fn(), logWarn: vi.fn(), logInfo: vi.fn() }))

let fakeProfiles = []
let fakeLinks = []
let fakeTemplates = []
let fakeTokens = []
let deletedTokenIds = []
let lastDbPath = []
// PUSH-HISTORY.1 — push_notification_log (mig 915). Every insert is recorded
// as the list of rows it carried; `historyInsert` decides how it answers.
let historyInserts = []
let historyInsert = () => Promise.resolve({ data: null, error: null })
let tokenSelects = []

function makeFakeDb() {
  function from(table) {
    if (table === 'profiles') {
      return {
        select: () => ({
          in: (_col, ids) => Promise.resolve({
            data: fakeProfiles.filter(p => ids.includes(p.id)),
            error: null,
          }),
        }),
      }
    }
    if (table === 'profile_locations') {
      return {
        select: () => ({
          in: (_col, ids) => Promise.resolve({
            data: fakeLinks.filter(l => ids.includes(l.profile_id)),
            error: null,
          }),
        }),
      }
    }
    // PERM-AUDIT.3 — role templates (mig 364) consulted at tier 2.5.
    if (table === 'location_role_permissions') {
      return {
        select: () => ({
          in: (_col, ids) => Promise.resolve({
            data: fakeTemplates.filter(t => ids.includes(t.location_id)),
            error: null,
          }),
        }),
      }
    }
    if (table === 'device_tokens') {
      return {
        // ANDROID-VIS.1 (mig 565) — expo_push_token is nullable now, so
        // the mock models `.not('expo_push_token','is',null)` faithfully
        // rather than accepting and ignoring it: a filter the fake honours
        // by accident is a filter the suite cannot prove.
        // PUSH-HISTORY.1 — the columns asked for are the columns returned, as
        // PostgREST does it: sendPush learns whose device a ticket was for
        // from `user_id`, and a select without it must be seen to lose it.
        select: (cols) => {
          tokenSelects.push(cols)
          const named = String(cols).split(',').map(c => c.trim())
          const project = (t) => Object.fromEntries(named.map(c => [c, t[c]]))
          let rows = () => fakeTokens
          const builder = {
            not: (col, op, val) => {
              if (col !== 'expo_push_token' || op !== 'is' || val !== null) {
                throw new Error(`unmodelled .not(${col}, ${op}, ${val})`)
              }
              const prev = rows
              rows = () => prev().filter(t => t.expo_push_token != null)
              return builder
            },
            in: (_col, ids) => Promise.resolve({
              data: rows().filter(t => ids.includes(t.user_id)).map(project),
              error: null,
            }),
          }
          return builder
        },
        delete: () => ({
          in: (_col, ids) => {
            deletedTokenIds.push(...ids)
            return Promise.resolve({ data: null, error: null })
          },
        }),
      }
    }
    if (table === 'push_notification_log') {
      return {
        insert: (rows) => {
          historyInserts.push(rows)
          return historyInsert(rows)
        },
      }
    }
    lastDbPath.push(table)
    return {}
  }
  return { from }
}

beforeEach(() => {
  fakeProfiles = []
  fakeLinks = []
  fakeTemplates = []
  fakeTokens = []
  deletedTokenIds = []
  lastDbPath = []
  historyInserts = []
  historyInsert = () => Promise.resolve({ data: null, error: null })
  tokenSelects = []
  vi.mocked(logError).mockClear()
  global.fetch = vi.fn().mockResolvedValue({
    ok: true,
    json: async () => ({ data: [{ status: 'ok' }] }),
  })
})

import { sendPush, resolvePushAllowedIds, readRoleRecipientIds, resolvePushSound, PUSH_CUSTOM_SOUNDS } from './push.js'
import { logError } from './log.js'

describe('sendPush — ANDROID-VIS.1 token-less device rows (mig 565)', () => {
  it('never sends to a device row whose expo_push_token is NULL', async () => {
    // Since mig 565 a row can exist purely so the fleet report can see the
    // device (every Android device, until FCM credentials exist). Sending
    // `to: null` would come back as a per-ticket error and be counted as
    // `failed` — a lie about a send that was never possible.
    fakeProfiles = [{ id: 'a', active: true }]
    fakeLinks = [{ profile_id: 'a', permissions: { mobile: { push_notifications: true } } }]
    fakeTokens = [{ id: 't1', user_id: 'a', expo_push_token: null }]

    const result = await sendPush(['a'], { title: 't', body: 'b' })
    expect(result).toEqual({ sent: 0, skipped: 0, invalidated: 0, failed: 0 })
    expect(global.fetch).not.toHaveBeenCalled()
  })

  it('still reaches the SAME user\'s other device that does have a token', async () => {
    fakeProfiles = [{ id: 'a', active: true }]
    fakeLinks = [{ profile_id: 'a', permissions: { mobile: { push_notifications: true } } }]
    fakeTokens = [
      { id: 't1', user_id: 'a', expo_push_token: null },
      { id: 't2', user_id: 'a', expo_push_token: 'ExponentPushToken[x]' },
    ]

    const result = await sendPush(['a'], { title: 't', body: 'b' })
    expect(result.sent).toBe(1)
    const body = JSON.parse(global.fetch.mock.calls[0][1].body)
    expect(body).toHaveLength(1)
    expect(body[0].to).toBe('ExponentPushToken[x]')
  })
})

describe('sendPush — permission filtering (reads profile_locations, mig 058)', () => {
  it('returns zero counts when no userIds are passed', async () => {
    const result = await sendPush([], { title: 't', body: 'b' })
    expect(result).toEqual({ sent: 0, skipped: 0, invalidated: 0, failed: 0 })
    expect(global.fetch).not.toHaveBeenCalled()
  })

  it('skips inactive profiles', async () => {
    fakeProfiles = [{ id: 'a', active: false }]
    fakeLinks = [{ profile_id: 'a', permissions: { mobile: { push_notifications: true } } }]
    fakeTokens = [{ id: 't1', user_id: 'a', expo_push_token: 'ExponentPushToken[x]' }]

    const result = await sendPush(['a'], { title: 't', body: 'b' })
    expect(result.sent).toBe(0)
    expect(result.skipped).toBe(1)
    expect(global.fetch).not.toHaveBeenCalled()
  })

  it('skips users with profile_locations push_notifications === false', async () => {
    fakeProfiles = [{ id: 'a', active: true }]
    fakeLinks = [{ profile_id: 'a', permissions: { mobile: { push_notifications: false } } }]
    fakeTokens = [{ id: 't1', user_id: 'a', expo_push_token: 'ExponentPushToken[x]' }]

    const result = await sendPush(['a'], { title: 't', body: 'b' })
    expect(result.sent).toBe(0)
    expect(result.skipped).toBe(1)
    expect(global.fetch).not.toHaveBeenCalled()
  })

  it('skips users when category flag is off (notify_swap=false)', async () => {
    fakeProfiles = [{ id: 'a', active: true }]
    fakeLinks = [{ profile_id: 'a', permissions: { mobile: { push_notifications: true, notify_swap: false } } }]
    fakeTokens = [{ id: 't1', user_id: 'a', expo_push_token: 'ExponentPushToken[x]' }]

    const result = await sendPush(['a'], { title: 't', body: 'b', category: 'swap' })
    expect(result.sent).toBe(0)
    expect(result.skipped).toBe(1)
  })

  it('sends when master + category flags both allow', async () => {
    fakeProfiles = [{ id: 'a', active: true }]
    fakeLinks = [{ profile_id: 'a', permissions: { mobile: { push_notifications: true, notify_swap: true } } }]
    fakeTokens = [{ id: 't1', user_id: 'a', expo_push_token: 'ExponentPushToken[x]' }]

    const result = await sendPush(['a'], { title: 't', body: 'b', category: 'swap' })
    expect(result.sent).toBe(1)
    expect(result.skipped).toBe(0)
    expect(global.fetch).toHaveBeenCalledOnce()
  })

  // HANDOFFALERT.1 — the live miss (Stillorgan, 22 Nov 2026): the head coach
  // role template had WhatsApp pings off, and the handoff alert rode the same
  // switch, so "a customer needs a person" reached the two owners only.
  it('a role with WhatsApp pings off still gets the handoff alert (its own category)', async () => {
    fakeProfiles = [{ id: 'a', active: true }]
    fakeLinks = [{ profile_id: 'a', location_id: 'loc1', role: 'head_coach', permissions: {} }]
    fakeTemplates = [{ location_id: 'loc1', role: 'head_coach', employment_type: 'all', permissions: { mobile: { notify_whatsapp: false } } }]
    fakeTokens = [{ id: 't1', user_id: 'a', expo_push_token: 'ExponentPushToken[x]' }]

    const chat = await sendPush(['a'], { title: 't', body: 'b', category: 'whatsapp' }, { locationId: 'loc1' })
    expect(chat.sent).toBe(0)
    const handoff = await sendPush(['a'], { title: 't', body: 'b', category: 'agent_handoff' }, { locationId: 'loc1' })
    expect(handoff.sent).toBe(1)
  })

  it('the handoff alert has its own opt-out', async () => {
    fakeProfiles = [{ id: 'a', active: true }]
    fakeLinks = [{ profile_id: 'a', location_id: 'loc1', role: 'owner', permissions: { mobile: { notify_agent_handoff: false } } }]
    fakeTokens = [{ id: 't1', user_id: 'a', expo_push_token: 'ExponentPushToken[x]' }]

    const handoff = await sendPush(['a'], { title: 't', body: 'b', category: 'agent_handoff' }, { locationId: 'loc1' })
    expect(handoff.sent).toBe(0)
    expect(handoff.skipped).toBe(1)
  })

  it('requireMobileKey gates on an extra capability (AGENT-ACTIVITY.1 inbox access) beyond the category', async () => {
    // Category flag on, but no WhatsApp inbox access → no "chatting with Mia" ping.
    fakeProfiles = [{ id: 'a', active: true }]
    fakeLinks = [{ profile_id: 'a', location_id: 'loc1', role: 'owner', permissions: { mobile: { push_notifications: true, notify_agent_activity: true, whatsapp: false } } }]
    fakeTokens = [{ id: 't1', user_id: 'a', expo_push_token: 'ExponentPushToken[x]' }]

    const result = await sendPush(['a'], { title: 't', body: 'b', category: 'agent_activity' }, { requireMobileKey: 'whatsapp' })
    expect(result.sent).toBe(0)
    expect(result.skipped).toBe(1)
  })

  it('requireMobileKey allows a user who holds the capability', async () => {
    fakeProfiles = [{ id: 'a', active: true }]
    fakeLinks = [{ profile_id: 'a', location_id: 'loc1', role: 'owner', permissions: { mobile: { push_notifications: true, notify_agent_activity: true, whatsapp: true } } }]
    fakeTokens = [{ id: 't1', user_id: 'a', expo_push_token: 'ExponentPushToken[x]' }]

    const result = await sendPush(['a'], { title: 't', body: 'b', category: 'agent_activity' }, { requireMobileKey: 'whatsapp' })
    expect(result.sent).toBe(1)
  })

  it('missing keys resolve to the ROLE default (owner: notify_lead defaults on → send)', async () => {
    // PERM-AUDIT.3 — a SPARSE blob (no explicit keys) falls through
    // to the role code default instead of the old "missing = send".
    fakeProfiles = [{ id: 'a', active: true }]
    fakeLinks = [{ profile_id: 'a', location_id: 'loc1', role: 'owner', permissions: {} }]
    fakeTokens = [{ id: 't1', user_id: 'a', expo_push_token: 'ExponentPushToken[x]' }]

    const result = await sendPush(['a'], { title: 't', body: 'b', category: 'lead' })
    expect(result.sent).toBe(1)
  })

  it('missing keys resolve to the ROLE default (staff: notify_lead defaults off → suppressed)', async () => {
    fakeProfiles = [{ id: 'a', active: true }]
    fakeLinks = [{ profile_id: 'a', location_id: 'loc1', role: 'staff', permissions: {} }]
    fakeTokens = [{ id: 't1', user_id: 'a', expo_push_token: 'ExponentPushToken[x]' }]

    const result = await sendPush(['a'], { title: 't', body: 'b', category: 'lead' })
    expect(result.sent).toBe(0)
    expect(result.skipped).toBe(1)
  })

  it('IGNORES stale profiles.permissions — only profile_locations gates (the mig-058 regression)', async () => {
    // The opt-out lives ONLY on the stale profiles.permissions; the live
    // profile_locations row is clean. Pre-fix this user was wrongly skipped.
    fakeProfiles = [{ id: 'a', active: true, permissions: { mobile: { notify_lead: false } } }]
    fakeLinks = [{ profile_id: 'a', location_id: 'loc1', role: 'manager', permissions: { mobile: { push_notifications: true } } }]
    fakeTokens = [{ id: 't1', user_id: 'a', expo_push_token: 'ExponentPushToken[x]' }]

    const result = await sendPush(['a'], { title: 't', body: 'b', category: 'lead' })
    expect(result.sent).toBe(1)
    expect(result.skipped).toBe(0)
  })

  it('role template (mig 364) flips a role default; per-user override still wins', async () => {
    fakeProfiles = [{ id: 'a', active: true }, { id: 'b', active: true }]
    // Both staff at loc1 (notify_lead default OFF). Template turns it ON.
    // User b additionally carries an explicit per-user opt-OUT.
    fakeTemplates = [{ location_id: 'loc1', role: 'staff', employment_type: 'all', permissions: { mobile: { notify_lead: true } } }]
    fakeLinks = [
      { profile_id: 'a', location_id: 'loc1', role: 'staff', permissions: {} },
      { profile_id: 'b', location_id: 'loc1', role: 'staff', permissions: { mobile: { notify_lead: false } } },
    ]
    fakeTokens = [
      { id: 't1', user_id: 'a', expo_push_token: 'ExponentPushToken[x]' },
      { id: 't2', user_id: 'b', expo_push_token: 'ExponentPushToken[y]' },
    ]

    const result = await sendPush(['a', 'b'], { title: 't', body: 'b', category: 'lead' })
    expect(result.sent).toBe(1)    // a — template on
    expect(result.skipped).toBe(1) // b — explicit user opt-out beats template
  })

  it('employment-type variant (mig 367) only applies to matching users', async () => {
    // Contractor variant turns notify_lead ON for staff at loc1. The
    // contractor gets it; the FTE stays at the staff default (off).
    fakeProfiles = [
      { id: 'a', active: true, employment_type: 'contractor' },
      { id: 'b', active: true, employment_type: 'fte' },
    ]
    fakeTemplates = [
      { location_id: 'loc1', role: 'staff', employment_type: 'contractor', permissions: { mobile: { notify_lead: true } } },
    ]
    fakeLinks = [
      { profile_id: 'a', location_id: 'loc1', role: 'staff', permissions: {} },
      { profile_id: 'b', location_id: 'loc1', role: 'staff', permissions: {} },
    ]
    fakeTokens = [
      { id: 't1', user_id: 'a', expo_push_token: 'ExponentPushToken[x]' },
      { id: 't2', user_id: 'b', expo_push_token: 'ExponentPushToken[y]' },
    ]

    const result = await sendPush(['a', 'b'], { title: 't', body: 'b', category: 'lead' })
    expect(result.sent).toBe(1)    // a — contractor variant on
    expect(result.skipped).toBe(1) // b — fte, staff default off
  })

  it('honours an opt-out set on ANY assignment (conservative, multi-location)', async () => {
    fakeProfiles = [{ id: 'a', active: true }]
    fakeLinks = [
      { profile_id: 'a', location_id: 'loc1', role: 'owner', permissions: { mobile: { notify_lead: false } } },
      { profile_id: 'a', location_id: 'loc2', role: 'owner', permissions: { mobile: {} } },
    ]
    fakeTokens = [{ id: 't1', user_id: 'a', expo_push_token: 'ExponentPushToken[x]' }]

    const result = await sendPush(['a'], { title: 't', body: 'b', category: 'lead' })
    expect(result.sent).toBe(0)
    expect(result.skipped).toBe(1)
  })

  it('prunes Expo tokens reported as DeviceNotRegistered', async () => {
    fakeProfiles = [{ id: 'a', active: true }]
    fakeLinks = [{ profile_id: 'a', permissions: { mobile: { push_notifications: true } } }]
    fakeTokens = [{ id: 't-bad', user_id: 'a', expo_push_token: 'ExponentPushToken[gone]' }]

    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        data: [{ status: 'error', details: { error: 'DeviceNotRegistered' } }],
      }),
    })

    const result = await sendPush(['a'], { title: 't', body: 'b' })
    expect(result.sent).toBe(0)
    expect(result.invalidated).toBe(1)
    expect(result.failed).toBe(0) // DeviceNotRegistered is handled, not a pipeline failure
    expect(deletedTokenIds).toContain('t-bad')
  })
})

describe('sendPush — Expo failure handling (retry + failed count)', () => {
  // All the retry tests run on fake timers so the 500ms/2s backoff
  // doesn't slow the suite down.
  const allowUser = () => {
    fakeProfiles = [{ id: 'a', active: true }]
    fakeLinks = [{ profile_id: 'a', permissions: { mobile: { push_notifications: true } } }]
    fakeTokens = [{ id: 't1', user_id: 'a', expo_push_token: 'ExponentPushToken[x]' }]
  }
  const okResponse = { ok: true, json: async () => ({ data: [{ status: 'ok' }] }) }

  async function runWithFakeTimers(fn) {
    vi.useFakeTimers()
    try {
      const p = fn()
      await vi.runAllTimersAsync()
      return await p
    } finally {
      vi.useRealTimers()
    }
  }

  it('retries a 429 and succeeds on the second attempt', async () => {
    allowUser()
    global.fetch = vi.fn()
      .mockResolvedValueOnce({ ok: false, status: 429, text: async () => 'rate limited' })
      .mockResolvedValueOnce(okResponse)

    const result = await runWithFakeTimers(() => sendPush(['a'], { title: 't', body: 'b' }))
    expect(result.sent).toBe(1)
    expect(result.failed).toBe(0)
    expect(global.fetch).toHaveBeenCalledTimes(2)
  })

  it('retries a fetch exception and a 500, then succeeds on the third attempt', async () => {
    allowUser()
    global.fetch = vi.fn()
      .mockRejectedValueOnce(new Error('ECONNRESET'))
      .mockResolvedValueOnce({ ok: false, status: 503, text: async () => 'unavailable' })
      .mockResolvedValueOnce(okResponse)

    const result = await runWithFakeTimers(() => sendPush(['a'], { title: 't', body: 'b' }))
    expect(result.sent).toBe(1)
    expect(result.failed).toBe(0)
    expect(global.fetch).toHaveBeenCalledTimes(3)
  })

  it('gives up after 3 attempts and counts the batch as failed', async () => {
    allowUser()
    global.fetch = vi.fn().mockRejectedValue(new Error('network down'))

    const result = await runWithFakeTimers(() => sendPush(['a'], { title: 't', body: 'b' }))
    expect(result.sent).toBe(0)
    expect(result.failed).toBe(1)
    expect(global.fetch).toHaveBeenCalledTimes(3)
  })

  it('does NOT retry a non-429 4xx (bad request will not get better)', async () => {
    allowUser()
    global.fetch = vi.fn().mockResolvedValue({ ok: false, status: 400, text: async () => 'bad request' })

    const result = await sendPush(['a'], { title: 't', body: 'b' })
    expect(result.sent).toBe(0)
    expect(result.failed).toBe(1)
    expect(global.fetch).toHaveBeenCalledTimes(1)
  })

  it('counts an unparseable 2xx response as failed (was a silent no-op)', async () => {
    allowUser()
    global.fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => { throw new Error('not json') } })

    const result = await runWithFakeTimers(() => sendPush(['a'], { title: 't', body: 'b' }))
    expect(result.sent).toBe(0)
    expect(result.failed).toBe(1)
    expect(global.fetch).toHaveBeenCalledTimes(3) // unparseable is retried — could be a proxy blip
  })

  it('counts non-DeviceNotRegistered ticket errors as failed without pruning', async () => {
    allowUser()
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ data: [{ status: 'error', details: { error: 'MessageTooBig' } }] }),
    })

    const result = await sendPush(['a'], { title: 't', body: 'b' })
    expect(result.sent).toBe(0)
    expect(result.failed).toBe(1)
    expect(result.invalidated).toBe(0)
    expect(deletedTokenIds).toHaveLength(0)
  })
})

describe('resolvePushAllowedIds', () => {
  it('reads profile_locations and ignores stale profiles.permissions', async () => {
    fakeProfiles = [{ id: 'a', active: true, permissions: { mobile: { notify_lead: false } } }]
    fakeLinks = [{ profile_id: 'a', location_id: 'loc1', role: 'owner', permissions: { mobile: {} } }]
    const allowed = await resolvePushAllowedIds(makeFakeDb(), ['a'], 'lead')
    expect(allowed.has('a')).toBe(true)
  })

  it('suppresses an inactive user regardless of permissions', async () => {
    fakeProfiles = [{ id: 'a', active: false }]
    fakeLinks = [{ profile_id: 'a', location_id: 'loc1', role: 'owner', permissions: { mobile: {} } }]
    const allowed = await resolvePushAllowedIds(makeFakeDb(), ['a'], 'lead')
    expect(allowed.has('a')).toBe(false)
  })

  it('allows a user with NO assignments (master has no profile_locations rows)', async () => {
    fakeProfiles = [{ id: 'a', active: true }]
    fakeLinks = []
    const allowed = await resolvePushAllowedIds(makeFakeDb(), ['a'], 'lead')
    expect(allowed.has('a')).toBe(true)
  })

  it('returns an empty set for no ids', async () => {
    const allowed = await resolvePushAllowedIds(makeFakeDb(), [], 'lead')
    expect(allowed.size).toBe(0)
  })
})

// PUSHCAT.1 — the resolver prepends `notify_` ITSELF, so `category` is the
// bare name. Three equipment senders passed the permission key instead and
// gated on notify_notify_<x>: unregistered, so it fails closed for every
// role holding an assignment. Source-scan twin: tests/push-category-literals.
describe('resolvePushAllowedIds — the category is bare', () => {
  const ownerAtLoc = () => {
    fakeProfiles = [{ id: 'o', active: true }]
    fakeLinks = [{ profile_id: 'o', location_id: 'loc1', role: 'owner', permissions: null }]
  }

  it.each(['inspection_due', 'inspection_overdue', 'issue_submitted'])(
    'an owner receives the bare equipment category %s',
    async (category) => {
      ownerAtLoc()
      const allowed = await resolvePushAllowedIds(makeFakeDb(), ['o'], category, { locationId: 'loc1' })
      expect(allowed.has('o')).toBe(true)
    }
  )

  it('a category that already carries the prefix reaches no assigned user', async () => {
    ownerAtLoc()
    const allowed = await resolvePushAllowedIds(makeFakeDb(), ['o'], 'notify_inspection_due', { locationId: 'loc1' })
    expect(allowed.has('o')).toBe(false)
  })

  it('staff keep their role default: inspection-day reminder on, overdue sweep off', async () => {
    fakeProfiles = [{ id: 's', active: true }]
    fakeLinks = [{ profile_id: 's', location_id: 'loc1', role: 'staff', permissions: null }]
    const due = await resolvePushAllowedIds(makeFakeDb(), ['s'], 'inspection_due', { locationId: 'loc1' })
    const overdue = await resolvePushAllowedIds(makeFakeDb(), ['s'], 'inspection_overdue', { locationId: 'loc1' })
    expect(due.has('s')).toBe(true)
    expect(overdue.has('s')).toBe(false)
  })
})

// SHELLYALERTS.2 — smart plug alerts reach owners and managers by default,
// nobody else (the category is registered, so it does not fail closed).
describe('resolvePushAllowedIds — shelly_alert role defaults', () => {
  it.each([['owner', true], ['manager', true], ['head_coach', false], ['staff', false], ['reception', false]])(
    '%s → %s',
    async (role, expected) => {
      fakeProfiles = [{ id: 'u', active: true }]
      fakeLinks = [{ profile_id: 'u', location_id: 'loc1', role, permissions: null }]
      const allowed = await resolvePushAllowedIds(makeFakeDb(), ['u'], 'shelly_alert', { locationId: 'loc1' })
      expect(allowed.has('u')).toBe(expected)
    }
  )
})

// SHELLYALERTS.5 — owner at L1 and plain staff at L2 (Richard's SourceIt row):
// a Shelly alert AT L1 is judged on the L1 role, so the owner is told.
describe('resolvePushAllowedIds — shelly_alert is judged at the alert’s studio', () => {
  it('owner at loc1 + staff at loc2 → told for an alert at loc1', async () => {
    fakeProfiles = [{ id: 'u', active: true }]
    fakeLinks = [
      { profile_id: 'u', location_id: 'loc1', role: 'owner', permissions: null },
      { profile_id: 'u', location_id: 'loc2', role: 'staff', permissions: null },
    ]
    const allowed = await resolvePushAllowedIds(makeFakeDb(), ['u'], 'shelly_alert', { locationId: 'loc1' })
    expect(allowed.has('u')).toBe(true)
    // Unscoped, the staff row's default (false) wins — why the alerts scope it.
    const unscoped = await resolvePushAllowedIds(makeFakeDb(), ['u'], 'shelly_alert')
    expect(unscoped.has('u')).toBe(false)
  })
})

// PUSH-LOC.1 — the notification's location decides the per-category gate.
describe('resolvePushAllowedIds — per-location gating', () => {
  // Richard's live case: owner at Stillorgan (role default notify_whatsapp
  // ON) + staff at SourceIt (role default OFF). The staff row must not eat
  // Stillorgan's WhatsApp pushes.
  const richardLinks = () => {
    fakeProfiles = [{ id: 'r', active: true }]
    fakeLinks = [
      { profile_id: 'r', location_id: 'stillorgan', role: 'owner', permissions: null },
      { profile_id: 'r', location_id: 'sourceit', role: 'staff', permissions: null },
    ]
  }

  it('allows a Stillorgan WhatsApp push despite a staff role elsewhere', async () => {
    richardLinks()
    const allowed = await resolvePushAllowedIds(makeFakeDb(), ['r'], 'whatsapp', { locationId: 'stillorgan' })
    expect(allowed.has('r')).toBe(true)
  })

  it('still suppresses a push AT the location whose role default is off', async () => {
    richardLinks()
    const allowed = await resolvePushAllowedIds(makeFakeDb(), ['r'], 'whatsapp', { locationId: 'sourceit' })
    expect(allowed.has('r')).toBe(false)
  })

  it('without a locationId the conservative any-assignment rule still applies', async () => {
    richardLinks()
    const allowed = await resolvePushAllowedIds(makeFakeDb(), ['r'], 'whatsapp')
    expect(allowed.has('r')).toBe(false)
  })

  it('a user with NO assignment at the given location falls back to all assignments', async () => {
    fakeProfiles = [{ id: 'r', active: true }]
    fakeLinks = [{ profile_id: 'r', location_id: 'sourceit', role: 'staff', permissions: null }]
    const allowed = await resolvePushAllowedIds(makeFakeDb(), ['r'], 'whatsapp', { locationId: 'stillorgan' })
    expect(allowed.has('r')).toBe(false)
  })

  it('an explicit per-user override at the location wins over its role default', async () => {
    fakeProfiles = [{ id: 'r', active: true }]
    fakeLinks = [
      { profile_id: 'r', location_id: 'sourceit', role: 'staff', permissions: { mobile: { notify_whatsapp: true } } },
    ]
    const allowed = await resolvePushAllowedIds(makeFakeDb(), ['r'], 'whatsapp', { locationId: 'sourceit' })
    expect(allowed.has('r')).toBe(true)
  })
})

describe('readRoleRecipientIds — per-location role + master inclusion (PUSH-ROLES.1)', () => {
  const db = {
    from: () => ({
      select: () => ({
        eq: async () => ({
          data: [
            { profile_id: 'richard', role: 'owner', profiles: { id: 'richard', role: 'master', active: true } },
            { profile_id: 'garrett', role: 'owner', profiles: { id: 'garrett', role: 'owner', active: true } },
            { profile_id: 'james', role: 'staff', profiles: { id: 'james', role: 'staff', active: true } },
            { profile_id: 'gone', role: 'owner', profiles: { id: 'gone', role: 'owner', active: false } },
            { profile_id: 'demoted', role: 'staff', profiles: { id: 'demoted', role: 'owner', active: true } },
          ],
          error: null,
        }),
      }),
    }),
  }

  it('judges the PER-LOCATION role, not the stale global profiles.role', async () => {
    const { ids } = await readRoleRecipientIds(db, 'loc1', ['owner', 'manager'])
    expect(ids).toContain('garrett')
    expect(ids).not.toContain('demoted')
    expect(ids).not.toContain('james')
    expect(ids).not.toContain('gone')
  })

  it('always includes active masters assigned to the location (they hold every decision right)', async () => {
    const { ids } = await readRoleRecipientIds(db, 'loc1', ['owner', 'manager'])
    expect(ids).toContain('richard')
  })
})

// REPLACE.1b review 1 — a failed managers read must be tellable from "no
// managers": the "taken" notice stamped itself done on an empty list.
describe('readRoleRecipientIds — the same answer, with the read error', () => {
  const failing = { from: () => ({ select: () => ({ eq: async () => ({ data: null, error: { message: 'down' } }) }) }) }
  const working = { from: () => ({ select: () => ({ eq: async () => ({ data: [
    { profile_id: 'm1', role: 'manager', profiles: { id: 'm1', role: 'manager', active: true } },
    { profile_id: 's1', role: 'staff', profiles: { id: 's1', role: 'staff', active: true } },
  ], error: null }) }) }) }

  it('returns the ids and no error on a good read', async () => {
    expect(await readRoleRecipientIds(working, 'loc1', ['manager'])).toEqual({ ids: ['m1'], error: null })
  })
  it('returns the error on a failed read (never an empty list that reads as "nobody")', async () => {
    expect(await readRoleRecipientIds(failing, 'loc1', ['manager'])).toEqual({ ids: [], error: { message: 'down' } })
  })
  it('no studio or no roles is an empty answer, not an error', async () => {
    expect(await readRoleRecipientIds(working, null, ['manager'])).toEqual({ ids: [], error: null })
    expect(await readRoleRecipientIds(working, 'loc1', [])).toEqual({ ids: [], error: null })
  })
})

describe('resolvePushSound — SALEALERT.2 custom sounds', () => {
  it('passes a listed sound file through', () => {
    expect(PUSH_CUSTOM_SOUNDS).toContain('cha_ching.wav')
    expect(resolvePushSound('cha_ching.wav')).toBe('cha_ching.wav')
  })
  it('keeps null silent', () => {
    expect(resolvePushSound(null)).toBeNull()
  })
  it.each([undefined, 'default', 'other.wav', '', 42])('falls back to the default chime for %p', (v) => {
    expect(resolvePushSound(v)).toBe('default')
  })
})

// PUSH-HISTORY.1 — a sent push is kept for the phone's Notifications screen:
// one row per person Expo accepted a message for, written after the send, and
// never able to change what sendPush sends or reports.
describe('sendPush — the push history (push_notification_log, mig 915)', () => {
  const LOC = '0a000000-0000-4000-8000-000000000001'
  const PAYLOAD = {
    title: 'Time off approved',
    body: 'Your leave request has been approved.',
    category: 'time_off',
    data: { type: 'time_off_decision', request_id: 'req-1' },
  }
  const people = (...ids) => {
    fakeProfiles = ids.map(id => ({ id, active: true }))
    fakeLinks = ids.map(id => ({ profile_id: id, role: 'owner', permissions: { mobile: { push_notifications: true } } }))
  }
  const tickets = (...list) => {
    global.fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ data: list }) })
  }
  const OK = { status: 'ok' }
  const GONE = { status: 'error', details: { error: 'DeviceNotRegistered' } }
  const TOO_BIG = { status: 'error', details: { error: 'MessageTooBig' } }

  it('reads user_id with each device, so a ticket can be traced to its person', async () => {
    people('a')
    fakeTokens = [{ id: 't1', user_id: 'a', expo_push_token: 'ExponentPushToken[x]' }]
    await sendPush(['a'], PAYLOAD)
    expect(tokenSelects).toEqual(['id, user_id, expo_push_token'])
  })

  it('writes one row, in one insert, for each person with an ok ticket, and only for them', async () => {
    people('a', 'b', 'c', 'd')
    fakeTokens = [
      { id: 't1', user_id: 'a', expo_push_token: 'ExponentPushToken[a]' },
      { id: 't2', user_id: 'b', expo_push_token: 'ExponentPushToken[b]' }, // uninstalled
      { id: 't3', user_id: 'c', expo_push_token: 'ExponentPushToken[c]' }, // refused by Expo
      // d has no device at all
    ]
    tickets(OK, GONE, TOO_BIG)

    const result = await sendPush(['a', 'b', 'c', 'd'], PAYLOAD, { locationId: LOC })

    expect(result).toEqual({ sent: 1, skipped: 0, invalidated: 1, failed: 1 })
    expect(historyInserts).toEqual([[
      {
        profile_id: 'a',
        location_id: LOC,
        category: 'time_off',
        title: 'Time off approved',
        body: 'Your leave request has been approved.',
        data: { type: 'time_off_decision', request_id: 'req-1' },
      },
    ]])
  })

  it('one insert carries every recipient of a fan-out', async () => {
    people('a', 'b', 'c')
    fakeTokens = [
      { id: 't1', user_id: 'a', expo_push_token: 'ExponentPushToken[a]' },
      { id: 't2', user_id: 'b', expo_push_token: 'ExponentPushToken[b]' },
      { id: 't3', user_id: 'c', expo_push_token: 'ExponentPushToken[c]' },
    ]
    tickets(OK, OK, OK)

    await sendPush(['a', 'b', 'c'], PAYLOAD)

    expect(historyInserts).toHaveLength(1)
    expect(historyInserts[0].map(r => r.profile_id)).toEqual(['a', 'b', 'c'])
    // No studio was named, so none is stored.
    expect(historyInserts[0].every(r => r.location_id === null)).toBe(true)
  })

  it('a person with two phones gets one row, and one accepted phone is enough', async () => {
    people('a')
    fakeTokens = [
      { id: 't1', user_id: 'a', expo_push_token: 'ExponentPushToken[old]' },
      { id: 't2', user_id: 'a', expo_push_token: 'ExponentPushToken[new]' },
      { id: 't3', user_id: 'a', expo_push_token: 'ExponentPushToken[tablet]' },
    ]
    tickets(GONE, OK, OK)

    const result = await sendPush(['a'], PAYLOAD)

    expect(result.sent).toBe(2)
    expect(historyInserts).toHaveLength(1)
    expect(historyInserts[0]).toHaveLength(1)
    expect(historyInserts[0][0].profile_id).toBe('a')
  })

  it('a person who opted out of the category, or is inactive, gets no row', async () => {
    fakeProfiles = [{ id: 'a', active: true }, { id: 'b', active: true }, { id: 'c', active: false }]
    fakeLinks = [
      { profile_id: 'a', role: 'owner', permissions: { mobile: { push_notifications: true } } },
      { profile_id: 'b', role: 'owner', permissions: { mobile: { push_notifications: true, notify_time_off: false } } },
      { profile_id: 'c', role: 'owner', permissions: { mobile: { push_notifications: true } } },
    ]
    fakeTokens = [
      { id: 't1', user_id: 'a', expo_push_token: 'ExponentPushToken[a]' },
      { id: 't2', user_id: 'b', expo_push_token: 'ExponentPushToken[b]' },
      { id: 't3', user_id: 'c', expo_push_token: 'ExponentPushToken[c]' },
    ]

    await sendPush(['a', 'b', 'c'], PAYLOAD)

    expect(historyInserts).toHaveLength(1)
    expect(historyInserts[0].map(r => r.profile_id)).toEqual(['a'])
  })

  it('writes nothing when Expo accepted nobody', async () => {
    people('a', 'b')
    fakeTokens = [
      { id: 't1', user_id: 'a', expo_push_token: 'ExponentPushToken[a]' },
      { id: 't2', user_id: 'b', expo_push_token: 'ExponentPushToken[b]' },
    ]
    tickets(GONE, TOO_BIG)

    const result = await sendPush(['a', 'b'], PAYLOAD)

    expect(result).toEqual({ sent: 0, skipped: 0, invalidated: 1, failed: 1 })
    expect(historyInserts).toEqual([])
  })

  it('writes nothing when the whole batch failed at Expo', async () => {
    people('a')
    fakeTokens = [{ id: 't1', user_id: 'a', expo_push_token: 'ExponentPushToken[a]' }]
    global.fetch = vi.fn().mockResolvedValue({ ok: false, status: 400, text: async () => 'bad request' })

    const result = await sendPush(['a'], PAYLOAD)

    expect(result).toEqual({ sent: 0, skipped: 0, invalidated: 0, failed: 1 })
    expect(historyInserts).toEqual([])
  })

  it.each([
    ['no title', { body: 'b', data: { type: 'badge_refresh' } }],
    ['an empty title', { title: '', body: 'b' }],
    ['a blank title', { title: '   ', body: 'b' }],
    ['a title that is not text', { title: 42, body: 'b' }],
  ])('a push with %s is sent and not written', async (_what, payload) => {
    people('a')
    fakeTokens = [{ id: 't1', user_id: 'a', expo_push_token: 'ExponentPushToken[a]' }]

    const result = await sendPush(['a'], payload)

    expect(result).toEqual({ sent: 1, skipped: 0, invalidated: 0, failed: 0 })
    expect(global.fetch).toHaveBeenCalledTimes(1)
    expect(historyInserts).toEqual([])
    expect(logError).not.toHaveBeenCalled()
  })

  it('a push with no body, category or data stores null, null and an empty object', async () => {
    people('a')
    fakeTokens = [{ id: 't1', user_id: 'a', expo_push_token: 'ExponentPushToken[a]' }]

    await sendPush(['a'], { title: 'Roster published' })

    expect(historyInserts).toEqual([[
      { profile_id: 'a', location_id: null, category: null, title: 'Roster published', body: null, data: {} },
    ]])
  })

  describe('a history write that fails never changes the send', () => {
    const setUp = () => {
      people('a', 'b', 'c')
      fakeTokens = [
        { id: 't1', user_id: 'a', expo_push_token: 'ExponentPushToken[a]' },
        { id: 't2', user_id: 'b', expo_push_token: 'ExponentPushToken[b]' },
        { id: 't3', user_id: 'c', expo_push_token: 'ExponentPushToken[c]' },
      ]
      tickets(OK, GONE, TOO_BIG)
    }
    const EXPECTED = { sent: 1, skipped: 0, invalidated: 1, failed: 1 }

    it('the counts with a working write are the baseline', async () => {
      setUp()
      expect(await sendPush(['a', 'b', 'c'], PAYLOAD, { locationId: LOC })).toEqual(EXPECTED)
      expect(logError).not.toHaveBeenCalled()
    })

    it.each([
      ['answers { error }', () => Promise.resolve({ data: null, error: { code: '42P01', message: 'relation "push_notification_log" does not exist' } })],
      ['rejects', () => Promise.reject(new Error('socket hang up'))],
      ['throws before it is awaited', () => { throw new Error('boom') }],
      ['answers nothing at all', () => Promise.resolve(undefined)],
    ])('an insert that %s: same counts, the dead token is still pruned, one log line', async (_what, answer) => {
      setUp()
      historyInsert = answer

      const result = await sendPush(['a', 'b', 'c'], PAYLOAD, { locationId: LOC })

      expect(result).toEqual(EXPECTED)
      expect(deletedTokenIds).toEqual(['t2'])
      expect(historyInserts).toHaveLength(1) // tried once, never retried
      expect(logError).toHaveBeenCalledTimes(1)
      const [module, message, meta] = vi.mocked(logError).mock.calls[0]
      expect(module).toBe('push')
      expect(message).toBe('notification history write failed; the send is unaffected')
      expect(meta).toMatchObject({ recipients: 1, type: 'time_off_decision', category: 'time_off', locationId: LOC })
      // What the push said never reaches the log.
      const line = JSON.stringify({ message, ...meta, err: String(meta.err?.message ?? '') })
      expect(line).not.toContain(PAYLOAD.title)
      expect(line).not.toContain(PAYLOAD.body)
      expect(line).not.toContain('req-1')
    })
  })
  it('a recipient with a device but no profiles row is not sent to and never reaches the insert', async () => {
    // e.g. an id from the customer app: the history row references
    // profiles(id), and one such id would refuse the insert for everyone.
    people('a')
    fakeTokens = [
      { id: 't1', user_id: 'a', expo_push_token: 'ExponentPushToken[a]' },
      { id: 't2', user_id: 'member-1', expo_push_token: 'ExponentPushToken[m]' },
    ]
    tickets(OK)
    const result = await sendPush(['a', 'member-1'], PAYLOAD)
    expect(result).toEqual({ sent: 1, skipped: 1, invalidated: 0, failed: 0 })
    expect(historyInserts).toHaveLength(1)
    expect(historyInserts[0].map(r => r.profile_id)).toEqual(['a'])
  })
})
