import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createHmac } from 'node:crypto'
import { verifyGlofoxSignature, parseGlofoxEvent, tagsForGlofoxEvent, generateGlofoxPasscode, purchaseGlofoxMembership, createGlofoxInteraction, interpretBookingResult, interpretPurchaseResult } from './glofox.js'

function sign(secret, body) {
  return createHmac('sha256', secret).update(body).digest('hex')
}

describe('verifyGlofoxSignature', () => {
  const secret = 'test-secret-123'
  const body = JSON.stringify({ event_type: 'booking.created', data: { id: 'b1' } })

  it('returns true for a valid signature', () => {
    const sig = sign(secret, body)
    expect(verifyGlofoxSignature({ rawBody: body, signatureHeader: sig, secret })).toBe(true)
  })

  it('returns false for a tampered body', () => {
    const sig = sign(secret, body)
    const tampered = body.replace('b1', 'b2')
    expect(verifyGlofoxSignature({ rawBody: tampered, signatureHeader: sig, secret })).toBe(false)
  })

  it('returns false for a wrong secret', () => {
    const sig = sign('different-secret', body)
    expect(verifyGlofoxSignature({ rawBody: body, signatureHeader: sig, secret })).toBe(false)
  })

  it('returns false for missing arguments', () => {
    expect(verifyGlofoxSignature({ rawBody: body, signatureHeader: '', secret })).toBe(false)
    expect(verifyGlofoxSignature({ rawBody: '', signatureHeader: 'x', secret })).toBe(false)
    expect(verifyGlofoxSignature({ rawBody: body, signatureHeader: 'x', secret: '' })).toBe(false)
  })

  it('returns false for length-mismatch signature (no timingSafeEqual throw)', () => {
    expect(verifyGlofoxSignature({ rawBody: body, signatureHeader: 'short', secret })).toBe(false)
  })

  it('rejects non-string inputs', () => {
    expect(verifyGlofoxSignature({ rawBody: { not: 'a string' }, signatureHeader: 'x', secret })).toBe(false)
    expect(verifyGlofoxSignature({ rawBody: body, signatureHeader: 123, secret })).toBe(false)
  })
})

describe('parseGlofoxEvent', () => {
  it('returns all-nulls for a non-object payload', () => {
    expect(parseGlofoxEvent(null)).toEqual({
      eventId: null, eventType: null, branchId: null, entityId: null, contactEmail: null, userId: null,
    })
    expect(parseGlofoxEvent('string')).toEqual({
      eventId: null, eventType: null, branchId: null, entityId: null, contactEmail: null, userId: null,
    })
  })

  it('extracts top-level fields', () => {
    const payload = {
      event_id: 'evt_123',
      event_type: 'booking.created',
      branch_id: 'br1',
      data: { id: 'b1', email: 'me@example.com' },
    }
    expect(parseGlofoxEvent(payload)).toEqual({
      eventId: 'evt_123',
      eventType: 'booking.created',
      branchId: 'br1',
      entityId: 'b1',
      contactEmail: 'me@example.com',
      // entityId is 'b1' (data.id), and the userId fallback path
      // ['data', 'id'] sits last so it ALSO resolves to 'b1' for
      // member-shaped payloads. That's fine — for booking payloads
      // a separate ['data', 'user_id'] path takes precedence (see
      // the BOOKING_CREATED test below).
      userId: 'b1',
    })
  })

  it('handles camelCase variations', () => {
    const payload = {
      eventId: 'evt_123',
      eventType: 'membership.created',
      branchId: 'br1',
      data: { id: 'm1', email: 'A@B.COM' },
    }
    const out = parseGlofoxEvent(payload)
    expect(out.eventId).toBe('evt_123')
    expect(out.eventType).toBe('membership.created')
    expect(out.branchId).toBe('br1')
    expect(out.entityId).toBe('m1')
    // Email is normalised to lowercase + trimmed
    expect(out.contactEmail).toBe('a@b.com')
  })

  it('falls back through multiple email paths', () => {
    expect(parseGlofoxEvent({ data: { member_email: 'm@x.com' } }).contactEmail).toBe('m@x.com')
    expect(parseGlofoxEvent({ data: { member: { email: 'n@x.com' } } }).contactEmail).toBe('n@x.com')
    expect(parseGlofoxEvent({ data: { user: { email: 'u@x.com' } } }).contactEmail).toBe('u@x.com')
    expect(parseGlofoxEvent({ data: { customer: { email: 'c@x.com' } } }).contactEmail).toBe('c@x.com')
  })

  it('returns null fields when nothing matches', () => {
    const out = parseGlofoxEvent({ random: 'object' })
    expect(out.eventType).toBeNull()
    expect(out.contactEmail).toBeNull()
  })

  it('coerces non-string ids to strings', () => {
    const out = parseGlofoxEvent({ id: 12345, type: 'x' })
    expect(out.eventId).toBe('12345')
  })

  it('treats empty string as missing', () => {
    expect(parseGlofoxEvent({ event_id: '', event_type: 'x' }).eventId).toBeNull()
  })

  // GLOFOX5.1 — real Glofox webhook payloads. The envelope is
  // { Type, Payload, Metadata, Timestamp } with capitalised keys.
  // Captured from the production webhook audit on 2026-05-12.
  describe('real Glofox payload shapes', () => {
    it('parses a BOOKING_CREATED payload — uses Payload.user_id for userId, no email', () => {
      const payload = {
        Type: 'BOOKING_CREATED',
        Payload: {
          id: 'feedface0000000000000009',
          status: 'BOOKED',
          user_id: 'feedface0000000000000008',
          model_id: '69f0fe43362701c4260529a8',
          time_start: '2026-05-12T18:00:00Z',
        },
        Metadata: { location_id: '6155764859810329ec3826b3', trace_id: 'abc' },
      }
      const out = parseGlofoxEvent(payload)
      expect(out.eventType).toBe('BOOKING_CREATED')
      expect(out.branchId).toBe('6155764859810329ec3826b3')
      expect(out.entityId).toBe('feedface0000000000000009')
      // Critical: BOOKING_* payloads carry NO email — must surface
      // the user_id so the receiver can fall back to a contacts
      // lookup by glofox_member_id.
      expect(out.contactEmail).toBeNull()
      expect(out.userId).toBe('feedface0000000000000008')
    })

    it('parses a MEMBER_UPDATED payload — both email AND Payload.id as userId', () => {
      const payload = {
        Type: 'MEMBER_UPDATED',
        Payload: {
          id: 'feedface000000000000000a',
          email: 'alex.example@example.test',
          first_name: 'Alex',
          last_name: 'Example',
        },
        Metadata: { location_id: '6155764859810329ec3826b3' },
      }
      const out = parseGlofoxEvent(payload)
      expect(out.contactEmail).toBe('alex.example@example.test')
      // For MEMBER_* events the member IS the entity — entity_id
      // and user_id are the same. Receiver uses email first, falls
      // back to user_id if not found.
      expect(out.userId).toBe('feedface000000000000000a')
      expect(out.entityId).toBe('feedface000000000000000a')
    })

    it('parses an INVOICE_UPDATED payload — Payload.user.email + Payload.user.id', () => {
      const payload = {
        Type: 'INVOICE_UPDATED',
        Payload: {
          id: '00000000-0000-4000-8000-0000000000a1',
          status: 'PAID',
          user: {
            id: 'feedface000000000000000b',
            email: 'jordan.sample@example.test',
            first_name: 'Jordan',
            last_name: 'Sample',
          },
        },
        Metadata: { location_id: '6155764859810329ec3826b3' },
      }
      const out = parseGlofoxEvent(payload)
      expect(out.contactEmail).toBe('jordan.sample@example.test')
      expect(out.userId).toBe('feedface000000000000000b')
    })

    it('parses a MEMBERSHIP_UPDATED payload — only Payload.user_id (no email)', () => {
      const payload = {
        Type: 'MEMBERSHIP_UPDATED',
        Payload: {
          id: 'feedface000000000000000c',
          status: 'ACTIVE',
          user_id: 'feedface000000000000000b',
          membership_definition: { id: '659442d20e66eb19f0074532', type: 'TIME' },
        },
        Metadata: { location_id: '6155764859810329ec3826b3' },
      }
      const out = parseGlofoxEvent(payload)
      expect(out.contactEmail).toBeNull()
      // Critical: lookup-by-glofox_member_id is the only way to
      // find the contact for MEMBERSHIP_* events.
      expect(out.userId).toBe('feedface000000000000000b')
    })

    it('parses a SERVICE_UPDATED payload — lowercase metadata/payload, member_ids[0] as userId', () => {
      // GLOFOX-REACTIVE: SERVICE_* events use lowercase keys and link
      // to the member via a member_ids ARRAY (no email). The parser
      // must resolve member_ids[0] via array-index path so the
      // receiver's glofox_member_id fallback finds the contact, and
      // must use metadata.trace_id (NOT the stable service id) as the
      // dedup key so a pause→resume update isn't dropped.
      const payload = {
        type: 'SERVICE_UPDATED',
        metadata: { trace_id: 'svc-trace-9', location_id: '6155764859810329ec3826b3', version: '1' },
        timestamp: '2026-07-20T10:00:00Z',
        payload: {
          id: 'svc_abc',
          membership_id: 'mem_1',
          member_ids: ['feedface000000000000000b'],
          status: 'active',
          pause: { start_date: '2026-07-15T00:00:00Z', duration_unit: 'week', duration_amount: 4, resume_date: '2026-08-15T00:00:00Z' },
        },
      }
      const out = parseGlofoxEvent(payload)
      expect(out.eventType).toBe('SERVICE_UPDATED')
      expect(out.branchId).toBe('6155764859810329ec3826b3')
      expect(out.eventId).toBe('svc-trace-9') // trace_id, not the service id
      expect(out.entityId).toBe('svc_abc')
      expect(out.contactEmail).toBeNull()
      expect(out.userId).toBe('feedface000000000000000b') // member_ids[0]
    })

    it('parses Payload.contact_email as a fallback for MEMBER payloads', () => {
      // Some Glofox MEMBER payloads carry contact_email separately
      // from email — capture both. The email path resolves first;
      // contact_email is the last-resort fallback.
      const payload = {
        Type: 'MEMBER_UPDATED',
        Payload: { id: 'm1', contact_email: 'fallback@x.com' },
      }
      expect(parseGlofoxEvent(payload).contactEmail).toBe('fallback@x.com')
    })
  })
})

describe('tagsForGlofoxEvent', () => {
  // GLOFOX2.1.12 — canonical Glofox event_type strings are
  // UPPERCASE_SNAKE_CASE per openapi.yaml (MEMBER_CREATED,
  // BOOKING_DELETED, etc.). The dotted-lowercase form is kept
  // as backward-compatible aliases.

  it('maps canonical UPPERCASE_SNAKE_CASE event types', () => {
    expect(tagsForGlofoxEvent('BOOKING_CREATED')).toEqual(['glofox_booking_created'])
    expect(tagsForGlofoxEvent('BOOKING_DELETED')).toEqual(['glofox_booking_cancelled'])
    expect(tagsForGlofoxEvent('BOOKING_UPDATED')).toEqual(['glofox_booking_updated'])
    expect(tagsForGlofoxEvent('MEMBER_CREATED')).toEqual(['glofox_member_created'])
    expect(tagsForGlofoxEvent('MEMBER_UPDATED')).toEqual(['glofox_member_updated'])
    expect(tagsForGlofoxEvent('MEMBERSHIP_CREATED')).toEqual(['glofox_membership_created'])
    expect(tagsForGlofoxEvent('MEMBERSHIP_UPDATED')).toEqual(['glofox_membership_updated'])
    expect(tagsForGlofoxEvent('MEMBERSHIP_DELETED')).toEqual(['glofox_membership_deleted'])
  })

  it('handles new event families added in GLOFOX2.1.12', () => {
    expect(tagsForGlofoxEvent('COURSE_BOOKING_CREATED')).toEqual(['glofox_course_booking_created'])
    expect(tagsForGlofoxEvent('COURSE_BOOKING_DELETED')).toEqual(['glofox_course_booking_cancelled'])
    expect(tagsForGlofoxEvent('INVOICE_UPDATED')).toEqual(['glofox_invoice_updated'])
  })

  it('handles access (barcode) events with the spec-named MEMBER_ACCESS_INFO_* keys', () => {
    expect(tagsForGlofoxEvent('MEMBER_ACCESS_INFO_CREATED')).toEqual(['glofox_access_created'])
    expect(tagsForGlofoxEvent('MEMBER_ACCESS_INFO_UPDATED')).toEqual(['glofox_access_updated'])
  })

  it('legacy dotted-lowercase aliases still map to canonical tags', () => {
    expect(tagsForGlofoxEvent('booking.created')).toEqual(['glofox_booking_created'])
    expect(tagsForGlofoxEvent('member.created')).toEqual(['glofox_member_created'])
    expect(tagsForGlofoxEvent('membership.cancelled')).toEqual(['glofox_membership_deleted'])
  })

  it('legacy US-spelling cancellations still alias correctly', () => {
    expect(tagsForGlofoxEvent('booking.canceled')).toEqual(['glofox_booking_cancelled'])
    expect(tagsForGlofoxEvent('membership.canceled')).toEqual(['glofox_membership_deleted'])
  })

  it('returns empty array for unknown event types', () => {
    expect(tagsForGlofoxEvent('something.weird')).toEqual([])
    expect(tagsForGlofoxEvent('SOMETHING_WEIRD')).toEqual([])
    expect(tagsForGlofoxEvent('')).toEqual([])
    expect(tagsForGlofoxEvent(null)).toEqual([])
    expect(tagsForGlofoxEvent(undefined)).toEqual([])
  })

  it('normalises lowercase / dashes / mixed-case to canonical form', () => {
    expect(tagsForGlofoxEvent('booking_created')).toEqual(['glofox_booking_created'])
    expect(tagsForGlofoxEvent('booking-created')).toEqual(['glofox_booking_created'])
    expect(tagsForGlofoxEvent('Booking_Created')).toEqual(['glofox_booking_created'])
  })

  it('returns a fresh array per call (caller can mutate without poisoning)', () => {
    const a = tagsForGlofoxEvent('BOOKING_CREATED')
    const b = tagsForGlofoxEvent('BOOKING_CREATED')
    expect(a).not.toBe(b)
    a.push('extra')
    expect(b).toEqual(['glofox_booking_created'])
  })
})

describe('computeGlofoxBackoffMs', () => {
  it('honours a numeric Retry-After (seconds -> ms, capped 30s)', async () => {
    const { computeGlofoxBackoffMs } = await import('./glofox.js')
    expect(computeGlofoxBackoffMs(0, 2)).toBe(2000)
    expect(computeGlofoxBackoffMs(0, 120)).toBe(30_000) // capped
  })

  it('falls back to exponential backoff with jitter when no Retry-After', async () => {
    const { computeGlofoxBackoffMs } = await import('./glofox.js')
    const a0 = computeGlofoxBackoffMs(0, null)
    const a2 = computeGlofoxBackoffMs(2, null)
    expect(a0).toBeGreaterThanOrEqual(500)
    expect(a0).toBeLessThan(750)
    expect(a2).toBeGreaterThanOrEqual(2000) // 500 * 2^2
    expect(a2).toBeLessThan(2250)
  })
})

describe('glofoxFetch 429/5xx backoff (via fetchMemberResult)', () => {
  beforeEach(() => vi.stubGlobal('fetch', vi.fn()))
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })

  const res = (status, body) => ({
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => null },
    json: async () => body,
  })
  const creds = { branchId: 'b', apiKey: 'k', apiToken: 't' }

  it('retries a 429 then succeeds within the same call', async () => {
    const { fetchMemberResult } = await import('./glofox.js')
    global.fetch
      .mockResolvedValueOnce(res(429, {}))
      .mockResolvedValueOnce(res(200, { data: { _id: 'g1' } }))
    const out = await fetchMemberResult(creds, 'g1')
    expect(out).toMatchObject({ ok: true, member: { _id: 'g1' } })
    expect(global.fetch).toHaveBeenCalledTimes(2)
  })

  it('retries 5xx up to the budget then gives up (ok:false)', async () => {
    const { fetchMemberResult } = await import('./glofox.js')
    global.fetch.mockResolvedValue(res(500, {}))
    const out = await fetchMemberResult(creds, 'g1')
    expect(out).toMatchObject({ ok: false, member: null })
    // initial attempt + GLOFOX_MAX_RETRIES (3) = 4 calls
    expect(global.fetch).toHaveBeenCalledTimes(4)
  })

  it('does not retry a 404 — returns immediately', async () => {
    const { fetchMemberResult } = await import('./glofox.js')
    global.fetch.mockResolvedValueOnce(res(404, {}))
    const out = await fetchMemberResult(creds, 'gX')
    expect(out).toMatchObject({ ok: false, member: null })
    expect(global.fetch).toHaveBeenCalledTimes(1)
  })
})

// MEMBERRESULT.1 — GET /2.0/members/{id} answers 200 success:false for an id
// it will not serve ("Resource not available", seen live every 10 minutes since
// 30 Aug 2026). fetchMemberResult used to return that error body as the member,
// and the attendance refresh wrote NULL over 16 stored columns from it.
describe('MEMBERRESULT.1 — a 2xx that carries no member is no data', () => {
  beforeEach(() => vi.stubGlobal('fetch', vi.fn()))
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })

  const res = (status, body) => ({
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => null },
    json: async () => body,
  })
  const creds = { branchId: 'b', apiKey: 'k', apiToken: 't' }
  const CODE = 'Resource not available, empty result cant be processed'
  const REFUSAL = { success: false, message: CODE, message_code: CODE }

  describe('interpretMemberBody (pure)', () => {
    it('takes the first non-blank id, like mapGlofoxMember (an empty _id falls through to id)', async () => {
      const { interpretMemberBody } = await import('./glofox.js')
      const member = { _id: '', id: 'm-synthetic-1', first_name: 'Test' }
      expect(interpretMemberBody(member)).toEqual({ member, refused: false, messageCode: null })
      expect(interpretMemberBody({ _id: '  ', id: null, member_id: '' })).toEqual({ member: null, refused: true, messageCode: 'NO_MEMBER_IN_BODY' })
    })
    it('a wrapped member is the member', async () => {
      const { interpretMemberBody } = await import('./glofox.js')
      const member = { _id: 'g1', first_name: 'A', membership: { status: 'ACTIVE' } }
      expect(interpretMemberBody({ data: member })).toEqual({ member, refused: false, messageCode: null })
      expect(interpretMemberBody({ success: true, data: member })).toEqual({ member, refused: false, messageCode: null })
    })

    it('an unwrapped member is the member, keyed by _id, id or member_id', async () => {
      const { interpretMemberBody } = await import('./glofox.js')
      for (const member of [{ _id: 'g1' }, { id: 'g1' }, { member_id: 'g1' }, { _id: 42 }]) {
        expect(interpretMemberBody(member)).toEqual({ member, refused: false, messageCode: null })
      }
    })

    it('success:false is a refusal, whatever else the body holds, and keeps Glofox\'s code', async () => {
      const { interpretMemberBody } = await import('./glofox.js')
      expect(interpretMemberBody(REFUSAL)).toEqual({ member: null, refused: true, messageCode: CODE })
      expect(interpretMemberBody({ success: false, message: 'Only a message' })).toEqual({ member: null, refused: true, messageCode: 'Only a message' })
      expect(interpretMemberBody({ success: false })).toEqual({ member: null, refused: true, messageCode: 'GLOFOX_SUCCESS_FALSE' })
      // even a refusal that happens to carry something id-shaped is a refusal
      expect(interpretMemberBody({ success: false, data: { _id: 'g1' } })).toEqual({ member: null, refused: true, messageCode: 'GLOFOX_SUCCESS_FALSE' })
    })

    it('a body with no member, or a member with no id, is no data', async () => {
      const { interpretMemberBody } = await import('./glofox.js')
      const none = { member: null, refused: true, messageCode: 'NO_MEMBER_IN_BODY' }
      for (const body of [null, undefined, 'text', 42, [], {}, { data: [] }, { data: null }, { data: { name: 'no id' } }, { _id: '' }, { _id: '   ' }]) {
        expect(interpretMemberBody(body)).toEqual(none)
      }
    })
  })

  describe('fetchMemberResult', () => {
    it('reads Glofox\'s 200 success:false as a refusal: not ok, no member, the code kept, not retried', async () => {
      const { fetchMemberResult } = await import('./glofox.js')
      global.fetch.mockResolvedValueOnce(res(200, REFUSAL))
      const out = await fetchMemberResult(creds, 'g1')
      expect(out).toEqual({ ok: false, member: null, refused: true, messageCode: CODE })
      expect(global.fetch).toHaveBeenCalledTimes(1)
    })

    it('a 2xx body with no member id is no data', async () => {
      const { fetchMemberResult } = await import('./glofox.js')
      global.fetch.mockResolvedValueOnce(res(200, { data: [] }))
      expect(await fetchMemberResult(creds, 'g1')).toEqual({ ok: false, member: null, refused: true, messageCode: 'NO_MEMBER_IN_BODY' })
    })

    it('a real member is ok, with the same stable shape', async () => {
      const { fetchMemberResult } = await import('./glofox.js')
      global.fetch.mockResolvedValueOnce(res(200, { data: { _id: 'g1', active: true } }))
      expect(await fetchMemberResult(creds, 'g1')).toEqual({ ok: true, member: { _id: 'g1', active: true }, refused: false, messageCode: null })
    })

    it('a transient failure is not a refusal', async () => {
      const { fetchMemberResult } = await import('./glofox.js')
      global.fetch.mockResolvedValueOnce(res(404, { message: 'not found' }))
      expect(await fetchMemberResult(creds, 'g1')).toEqual({ ok: false, member: null, refused: false, messageCode: null })
      global.fetch.mockRejectedValueOnce(new Error('socket hang up'))
      expect(await fetchMemberResult(creds, 'g1')).toEqual({ ok: false, member: null, refused: false, messageCode: null })
      expect(await fetchMemberResult(null, 'g1')).toEqual({ ok: false, member: null, refused: false, messageCode: null })
    })

    it('resolveUserMembershipId answers null on a refusal (the cancel card says NO_USER_MEMBERSHIP), and reads a real one', async () => {
      const { resolveUserMembershipId } = await import('./glofox.js')
      global.fetch.mockResolvedValueOnce(res(200, REFUSAL))
      expect(await resolveUserMembershipId(creds, 'g1')).toBeNull()
      global.fetch.mockResolvedValueOnce(res(200, { data: { _id: 'g1', membership: { user_membership_id: 'um-1' } } }))
      expect(await resolveUserMembershipId(creds, 'g1')).toBe('um-1')
    })
  })
})

describe('registerGlofoxMember content-type', () => {
  beforeEach(() => vi.stubGlobal('fetch', vi.fn()))
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })
  const res = (status, body) => ({ ok: status >= 200 && status < 300, status, headers: { get: () => null }, json: async () => body })
  const creds = { branchId: 'b', apiKey: 'k', apiToken: 't' }

  // Regression: without Content-Type: application/json the body went as
  // text/plain, Glofox never parsed it, and every field came back "required" —
  // so no member was created and the booking dead-ended in staff review.
  it('POSTs /register as application/json with the fields in the body', async () => {
    const { registerGlofoxMember } = await import('./glofox.js')
    global.fetch.mockResolvedValueOnce(res(200, { user: { _id: 'gm1' } }))
    const out = await registerGlofoxMember(creds, { first_name: 'Sam', last_name: 'Lee', email: 'Sam@X.com', password: 'Abcd-1234' })
    expect(out.ok).toBe(true)
    const [url, init] = global.fetch.mock.calls[0]
    expect(url).toContain('/2.0/register')
    expect(init.headers['Content-Type']).toBe('application/json')
    expect(JSON.parse(init.body)).toMatchObject({ first_name: 'Sam', last_name: 'Lee', email: 'sam@x.com' })
  })

  it('POSTs the membership purchase as application/json', async () => {
    global.fetch.mockResolvedValueOnce(res(200, { ok: true }))
    const out = await purchaseGlofoxMembership(creds, 'u1', 'm1', 'p1')
    expect(out.ok).toBe(true)
    const [url, init] = global.fetch.mock.calls[0]
    expect(url).toContain('/purchase')
    expect(init.headers['Content-Type']).toBe('application/json')
  })
})

describe('generateGlofoxPasscode (Glofox password policy)', () => {
  // Regression for the live PASSWORD_RULE_LOWER_CASE failure: the old
  // uppercase+digits-only alphabet could never produce a lowercase letter, so
  // Glofox rejected every new-member registration. Every output must now carry
  // one of each class Glofox checks.
  it('guarantees lowercase + uppercase + digit + hyphen on every output (500 runs)', () => {
    for (let i = 0; i < 500; i++) {
      const p = generateGlofoxPasscode()
      expect(p, `lowercase missing in "${p}"`).toMatch(/[a-z]/)
      expect(p, `uppercase missing in "${p}"`).toMatch(/[A-Z]/)
      expect(p, `digit missing in "${p}"`).toMatch(/[0-9]/)
      expect(p, `hyphen missing in "${p}"`).toContain('-')
      expect(p).toMatch(/^[A-Za-z2-9]{4}-[A-Za-z2-9]{4}$/)
      // readability: no visually-ambiguous chars
      expect(p, `ambiguous char in "${p}"`).not.toMatch(/[0O1Il]/)
    }
  })

  it('is high-entropy (mostly distinct across 500 runs)', () => {
    const seen = new Set()
    for (let i = 0; i < 500; i++) seen.add(generateGlofoxPasscode())
    expect(seen.size).toBeGreaterThan(490)
  })
})

describe('createGlofoxInteraction', () => {
  beforeEach(() => vi.stubGlobal('fetch', vi.fn()))
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })

  const creds = { branchId: 'b'.repeat(24), apiKey: 'k', apiToken: 't' }
  const res = (status, body) => ({ ok: status >= 200 && status < 300, status, headers: { get: () => null }, json: async () => body })

  it('POSTs to the interactions endpoint with user_id, type, description', async () => {
    global.fetch.mockResolvedValueOnce(res(200, {}))
    const uid = 'a'.repeat(24)
    const r = await createGlofoxInteraction(creds, uid, { type: 'NOTE', description: 'hi' })
    expect(r.ok).toBe(true)
    const [url, opts] = global.fetch.mock.calls[0]
    expect(url).toContain(`/2.1/branches/${creds.branchId}/leads/${uid}/interactions`)
    expect(opts.method).toBe('POST')
    // Content-Type is required or Glofox rejects the body as text/plain.
    expect(opts.headers['Content-Type']).toBe('application/json')
    const sent = JSON.parse(opts.body)
    expect(sent).toMatchObject({ user_id: uid, type: 'NOTE', description: 'hi' })
  })

  it('returns { ok:false } on missing creds/userId (no throw)', async () => {
    expect((await createGlofoxInteraction(null, 'x', { type: 'NOTE', description: 'y' })).ok).toBe(false)
    expect((await createGlofoxInteraction(creds, '', { type: 'NOTE', description: 'y' })).ok).toBe(false)
  })
})

// MIA-BOOKCHECK — Glofox can return HTTP 200 with a failure body
// (message_code YOU_HAVE_NO_CREDITS_LEFT, live 2026-07-27), so booking
// success is "HTTP ok AND a created-booking id", never HTTP ok alone.
describe('interpretBookingResult', () => {
  it('GLOFOXWRITEJUDGE.1: a 200 success:false with no code and no id is NOT booked (Glofox: 200 + success:false = bad request)', () => {
    expect(interpretBookingResult({ ok: true, status: 200, body: { success: false } }))
      .toEqual({ booked: false, bookingId: null, messageCode: null, alreadyBooked: false })
    // the live success shape and a bare clean 2xx are unchanged
    expect(interpretBookingResult({ ok: true, status: 200, body: { success: true, Booking: { _id: 'bk9' } } }).booked).toBe(true)
    expect(interpretBookingResult({ ok: true, status: 200, body: {} }).booked).toBe(true)
  })

  it('HTTP 200 + a booking id → booked, id harvested', () => {
    expect(interpretBookingResult({ ok: true, status: 200, body: { _id: 'bk1' } }))
      .toEqual({ booked: true, bookingId: 'bk1', messageCode: null, alreadyBooked: false })
  })

  it('harvests the id across every live response shape', () => {
    for (const body of [
      { id: 'bk1' }, { _id: 'bk1' }, { booking_id: 'bk1' },
      { data: { id: 'bk1' } }, { data: { _id: 'bk1' } },
    ]) {
      expect(interpretBookingResult({ ok: true, status: 200, body })).toMatchObject({ booked: true, bookingId: 'bk1' })
    }
  })

  it('HTTP 200 with a failure message_code and no id → NOT booked (the no-credits case)', () => {
    const r = interpretBookingResult({ ok: true, status: 200, body: { message_code: 'YOU_HAVE_NO_CREDITS_LEFT' } })
    expect(r).toEqual({ booked: false, bookingId: null, messageCode: 'YOU_HAVE_NO_CREDITS_LEFT', alreadyBooked: false })
  })

  // MIA-BOOK.2 — Glofox's live success body has never matched the harvest
  // shapes (0/9 historical funnel bookings captured an id; one member on
  // 2026-07-28 booked fine on an idless 200). A CLEAN 2xx is booked.
  it('HTTP 200 with an empty/idless body and NO message code → booked (id is a bonus, not the gate)', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(interpretBookingResult({ ok: true, status: 200, body: {} }).booked).toBe(true)
    expect(interpretBookingResult({ ok: true, status: 200, body: null }).booked).toBe(true)
    expect(warn).toHaveBeenCalled()
    warn.mockRestore()
  })

  // MIA-BOOK.3 — the real live success shape, finally captured. Prod logged
  // `body keys: success,Booking` on every clean-2xx booking (2026-09-08, three
  // occurrences), so the id was never missing — it was one level down under a
  // PascalCase wrapper the harvest list didn't know about. Glofox spells the
  // booking id `_id` on the /2.0/bookings GET item and `id` on the webhook
  // payload, so the wrapper is read with both.
  it('harvests the id from the live { success, Booking } wrapper, both id spellings', () => {
    for (const Booking of [{ _id: 'bk7' }, { id: 'bk7' }]) {
      expect(interpretBookingResult({ ok: true, status: 200, body: { success: true, Booking } }))
        .toMatchObject({ booked: true, bookingId: 'bk7' })
    }
  })

  it('stops warning once the id is harvestable', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    interpretBookingResult({ ok: true, status: 200, body: { success: true, Booking: { _id: 'bk7' } } })
    expect(warn).not.toHaveBeenCalled()
    warn.mockRestore()
  })

  // The diagnostic that found this one only printed TOP-LEVEL keys, so proving
  // where the id lived took a second production incident. A still-unharvestable
  // body now prints one level down too, so the next unknown shape is readable
  // from the log line alone.
  it('a still-unharvestable 2xx logs the nested keys, not just the top level', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    interpretBookingResult({ ok: true, status: 200, body: { success: true, Reservation: { ref: 'x', slot: 1 } } })
    const msg = warn.mock.calls.at(-1)[0]
    expect(msg).toContain('body keys: success,Reservation')
    expect(msg).toContain('Reservation keys: ref,slot')
    warn.mockRestore()
  })

  it('non-2xx → not booked, message_code surfaced (message as fallback)', () => {
    expect(interpretBookingResult({ ok: false, status: 400, body: { message_code: 'EVENT_FULL' } }))
      .toMatchObject({ booked: false, messageCode: 'EVENT_FULL' })
    expect(interpretBookingResult({ ok: false, status: 400, body: { message: 'The selected model is invalid' } }))
      .toMatchObject({ booked: false, messageCode: 'The selected model is invalid' })
  })

  it('an id on a non-2xx response is still not booked', () => {
    expect(interpretBookingResult({ ok: false, status: 500, body: { _id: 'bk1' } }).booked).toBe(false)
  })

  it('tolerates a missing result entirely', () => {
    expect(interpretBookingResult(null)).toEqual({ booked: false, bookingId: null, messageCode: null, alreadyBooked: false })
  })

  // MIA-BOOK.1 — alreadyBooked flags Glofox's member+event dedupe: booked
  // stays false (no new id), but callers treat it as success — the member
  // IS in the class (re-run, or staff booked manually before approving).
  it('flags YOU_HAVE_BOOKED_FOR_THIS_EVENT as alreadyBooked on any status', () => {
    const on200 = interpretBookingResult({ ok: true, status: 200, body: { message_code: 'YOU_HAVE_BOOKED_FOR_THIS_EVENT' } })
    expect(on200).toMatchObject({ booked: false, alreadyBooked: true })
    const on422 = interpretBookingResult({ ok: false, status: 422, body: { message_code: 'YOU_HAVE_BOOKED_FOR_THIS_EVENT' } })
    expect(on422).toMatchObject({ booked: false, alreadyBooked: true })
    expect(interpretBookingResult({ ok: true, status: 200, body: { _id: 'bk1' } }).alreadyBooked).toBe(false)
  })
})

// STUDIO-KPI.4 — trainer-name resolution for class_occurrences.instructor.

describe('glofoxDisplayName', () => {
  it('prefers a trimmed name field', async () => {
    const { glofoxDisplayName } = await import('./glofox.js')
    expect(glofoxDisplayName({ name: '  Jess Murphy ' })).toBe('Jess Murphy')
  })

  it('falls back to first_name + last_name (either alone works)', async () => {
    const { glofoxDisplayName } = await import('./glofox.js')
    expect(glofoxDisplayName({ first_name: 'Jess', last_name: 'Murphy' })).toBe('Jess Murphy')
    expect(glofoxDisplayName({ first_name: ' Jess ' })).toBe('Jess')
    expect(glofoxDisplayName({ last_name: 'Murphy' })).toBe('Murphy')
  })

  it('returns null when nothing name-like exists', async () => {
    const { glofoxDisplayName } = await import('./glofox.js')
    expect(glofoxDisplayName({})).toBeNull()
    expect(glofoxDisplayName({ name: '   ' })).toBeNull()
    expect(glofoxDisplayName(null)).toBeNull()
    expect(glofoxDisplayName('Jess')).toBeNull()
  })
})

describe('fetchGlofoxTrainers', () => {
  beforeEach(() => vi.stubGlobal('fetch', vi.fn()))
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })

  const res = (status, body) => ({
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => null },
    json: async () => body,
  })
  const creds = { branchId: 'b', apiKey: 'k', apiToken: 't' }

  it('returns the data array from /2.0/trainers', async () => {
    const { fetchGlofoxTrainers } = await import('./glofox.js')
    global.fetch.mockResolvedValueOnce(res(200, { data: [{ _id: 't1', name: 'Jess' }] }))
    const out = await fetchGlofoxTrainers(creds)
    expect(out).toEqual([{ _id: 't1', name: 'Jess' }])
    expect(global.fetch.mock.calls[0][0]).toContain('/2.0/trainers')
  })

  it('tolerates a bare-array body', async () => {
    const { fetchGlofoxTrainers } = await import('./glofox.js')
    global.fetch.mockResolvedValueOnce(res(200, [{ _id: 't1' }]))
    expect(await fetchGlofoxTrainers(creds)).toEqual([{ _id: 't1' }])
  })

  it('returns [] on non-ok, network error, or missing creds (best-effort)', async () => {
    const { fetchGlofoxTrainers } = await import('./glofox.js')
    global.fetch.mockResolvedValueOnce(res(404, {}))
    expect(await fetchGlofoxTrainers(creds)).toEqual([])
    global.fetch.mockRejectedValueOnce(new Error('boom'))
    expect(await fetchGlofoxTrainers(creds)).toEqual([])
    expect(await fetchGlofoxTrainers(null)).toEqual([])
    expect(await fetchGlofoxTrainers({ branchId: null })).toEqual([])
  })
})

// TRIALGRANT.1 — POST /2.2/…/memberships/{id}/plans/{code}/purchase answers
// 200 with { success, message, message_code, status: SUCCESS | PENDING-INTENT
// | ERROR, invoice_id } (Glofox API Reference v2.3.0), and "older endpoints
// sometimes return 200 with success:false. That indicates a bad request."
// The shapes below are the spec's; the codes are illustrative, since no
// refusal body was ever captured (the approve path threw them away).
describe('TRIALGRANT.1 — a membership purchase is judged on its body', () => {
  beforeEach(() => vi.stubGlobal('fetch', vi.fn()))
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })
  const res = (status, body) => ({ ok: status >= 200 && status < 300, status, headers: { get: () => null }, json: async () => body })
  const creds = { branchId: 'b', apiKey: 'k', apiToken: 't' }
  const SUCCESS = { success: true, message: 'Purchase complete', message_code: 'CART_LEGACY_PURCHASE_SUCCESS', status: 'SUCCESS', invoice_id: '9b2f3c1e-0000-4000-8000-000000000001' }

  it('a SUCCESS body is granted, with the invoice id', () => {
    expect(interpretPurchaseResult({ httpOk: true, httpStatus: 200, body: SUCCESS })).toEqual({
      granted: true, messageCode: 'CART_LEGACY_PURCHASE_SUCCESS', purchaseStatus: 'SUCCESS', invoiceId: SUCCESS.invoice_id, message: 'Purchase complete',
    })
  })

  it('200 with success:false is NOT granted (Glofox: treat it as a 400)', () => {
    const out = interpretPurchaseResult({ httpOk: true, httpStatus: 200, body: { success: false, message: 'Membership cannot be purchased', message_code: 'PURCHASE_NOT_ALLOWED' } })
    expect(out.granted).toBe(false)
    expect(out.messageCode).toBe('PURCHASE_NOT_ALLOWED')
  })

  it('200 with status ERROR is NOT granted, even with success:true', () => {
    expect(interpretPurchaseResult({ httpOk: true, body: { success: true, status: 'ERROR' } }).granted).toBe(false)
  })

  it('PENDING-INTENT is NOT granted: the payment still needs action, so the credits are not usable yet', () => {
    const out = interpretPurchaseResult({ httpOk: true, body: { success: true, status: 'PENDING-INTENT', invoice_id: 'inv-2' } })
    expect(out.granted).toBe(false)
    expect(out.purchaseStatus).toBe('PENDING-INTENT')
  })

  // Glofox spells the pending state both ways (the spec's PENDING-INTENT, and
  // PENDING_INTENT on invoices); either is not granted, in any case.
  it('status is compared normalised: PENDING_INTENT, pending-intent and error are refusals too', () => {
    expect(interpretPurchaseResult({ httpOk: true, body: { success: true, status: 'PENDING_INTENT' } }).granted).toBe(false)
    expect(interpretPurchaseResult({ httpOk: true, body: { success: true, status: 'pending-intent' } }).granted).toBe(false)
    expect(interpretPurchaseResult({ httpOk: true, body: { success: true, status: 'error' } }).granted).toBe(false)
    expect(interpretPurchaseResult({ httpOk: true, body: { success: true, status: 'success' } }).granted).toBe(true)
  })

  it('a non-2xx is never granted', () => {
    expect(interpretPurchaseResult({ httpOk: false, httpStatus: 400, body: { message: 'Invalid plan', message_code: 'INVALID_PLAN' } }).granted).toBe(false)
    expect(interpretPurchaseResult({ httpOk: false, httpStatus: 500, body: null }).granted).toBe(false)
  })

  it('a clean 2xx with no success/status field is granted (the mint path has run on that for months)', () => {
    expect(interpretPurchaseResult({ httpOk: true, httpStatus: 200, body: {} }).granted).toBe(true)
    expect(interpretPurchaseResult({ httpOk: true, httpStatus: 200, body: null }).granted).toBe(true)
  })

  it('purchaseGlofoxMembership: 200 + success:false → ok:false, with the code and the reason', async () => {
    global.fetch.mockResolvedValueOnce(res(200, { success: false, message: 'Membership cannot be purchased', message_code: 'PURCHASE_NOT_ALLOWED', status: 'ERROR' }))
    const out = await purchaseGlofoxMembership(creds, 'u1', 'm1', 'p1')
    expect(out).toMatchObject({ ok: false, http_status: 200, message_code: 'PURCHASE_NOT_ALLOWED', purchase_status: 'ERROR', error: 'Membership cannot be purchased' })
  })

  it('purchaseGlofoxMembership: SUCCESS → ok:true with the invoice id, no error', async () => {
    global.fetch.mockResolvedValueOnce(res(200, SUCCESS))
    const out = await purchaseGlofoxMembership(creds, 'u1', 'm1', 'p1')
    expect(out).toMatchObject({ ok: true, http_status: 200, purchase_status: 'SUCCESS', invoice_id: SUCCESS.invoice_id })
    expect(out.error).toBeUndefined()
  })

  it('purchaseGlofoxMembership: a network throw → ok:false, http_status 0', async () => {
    global.fetch.mockRejectedValueOnce(new Error('socket hang up'))
    const out = await purchaseGlofoxMembership(creds, 'u1', 'm1', 'p1')
    expect(out).toMatchObject({ ok: false, http_status: 0, error: 'socket hang up' })
  })
})
