// UN1TWRITE.5 — the un1t.online write transport (createUn1tWriter).
// The primitives (book, cancel, moveBooking, createClient, forgotPassword,
// createCheckoutLink; grantTrial in Task 10) live in un1t-online-write-ops.js
// and call ONLY this transport, the ledger and the mirror.
//
// What the transport guarantees (spec 6.1, global constraints):
// - It sends the allowlisted calls (ENDPOINTS) and nothing else, with the snapshot
//   body keys and never bypassCredit / forceRefund / promoCode (POST
//   /credits/grant is grantTrial's credit re-grant, TRIALREGRANT.1, Richard's
//   decision 20 Oct 2026, the /corp promo grant, grantPromoCredits,
//   CORPPROMO.1, and staff's complimentary credits, grantCompCredits,
//   UN1TCOMP.1, both Richard's decisions of 28 Oct 2026; POST /bookings/{id}/move is
//   moveBooking's, UN1TMOVE.1). Anything else
//   is a TypeError before any request: a programming error, nothing sent.
// - Every write first passes ensureOp: writes switched on, the token's
//   studio is this location's external_account_id, the op's permissions are
//   on the token (GET /api-token, cached 5 minutes per token fingerprint,
//   dropped on any 401/403). It fails closed.
// - One HTTP request per attempt. 429 = throttled BEFORE processing, so it is
//   waited out and retried (reset, else Retry-After, else 1s * 2^n, three
//   times) for every policy. 401/403 is final (UN1T_AUTH). The judge never
//   sees 401, 403 or 429.
// - A 5xx, no reply, or an answer the judge calls unknown is handled by the
//   call's policy: 'verify' runs its dedupe read once and re-sends once only
//   on 'absent'; 'never' never re-sends (an optional check read can only
//   report a landing); 'idempotent' re-sends once with the SAME
//   idempotency-key. A words-only "already booked" hint is settled by the
//   dedupe read and NEVER re-sent on.
// - Every HTTP request (writes, permission and dedupe reads) takes one slot of
//   checkRateLimit('un1t-write:<loc>', 30 / 60 s), shared across instances.
//   Spent before the write: nothing sent, UN1T_RATE_BUDGET, retryable. Spent
//   after a write went out (its check read, its re-send): wait for the window.
// - One error_events row per failed write (5xx, 429 after retries, no reply,
//   unclear, auth, an unmapped refusal), never when the check read found it
//   landed and never for a known business refusal; at most 5 a minute per
//   instance, plus one summary warn.
// - Logs carry only { locationId, op, origin, ledgerId, status, verdict,
//   code, recovered, attempt, waitMs }. Never the token, an email, a name, a
//   phone, a password or a checkout URL. A checkout's result `id` IS its URL,
//   so no log line ever carries `id`. Every message un1t.online words is
//   scrubbed of the token and the person's email, password and phone (and
//   the phone's normalised forms).
// - The policy belongs to the op (UN1T_OP_POLICY), never to the caller: a
//   purchase or a reset email can never be opened or sent as re-sendable.
//
// A primitive calls, in this order:
//   writer.ensureOp(op) → writer.assertAllowed(op, method, path, body)
//   → writer.openAttempt(attempt, { verify }) → writer.send(...)
//   → finishAttempt(db, ledgerId, ...)
// so nothing reaches the ledger that the transport would refuse to send.

import { createUn1tClient, Un1tAuthError, Un1tApiError, resetWaitMs, headerNumber, MAX_WAIT_MS, DEFAULT_BASE_URL } from './un1t-online.js'
import { readConnection } from './connection-registry.js'
import { tokenFingerprint } from './un1t-online-token.js'
import { checkRateLimit } from './rate-limit.js'
import { recordErrorEvent } from './error-events.js'
import { logInfo, logWarn } from './log'
import {
  judgeUn1tWrite,
  UN1T_WRITE_OPS,
  missingPermissions,
  permissionMissingMessage,
  classifyRefusal,
  isKnownBusinessRefusal,
  scrubMessage,
  un1tWriteFailureEvent,
} from './un1t-online-write-judge.js'
import { readUn1tWriteSettings, Un1tSettingsReadError } from './un1t-online-settings.js'
import { beginAttempt, finishAttempt } from './un1t-online-write-ledger.js'

const LOG_MODULE = 'un1t-online-write'
const PLATFORM = 'un1t_online'

/** The write side's share of un1t.online's 60 / min (the sync keeps the rest). */
export const UN1T_WRITE_BUDGET = Object.freeze({ max: 30, windowMs: 60_000 })
export const UN1T_PERMISSION_TTL_MS = 5 * 60_000
export const UN1T_WRITE_FAILURE_ROWS_PER_MIN = 5
const MAX_429_RETRIES = 3
/**
 * UN1TWRITE.22 — one write request waits at most this long. A timed-out write
 * may still have landed, so it is `unknown` (the check read decides) and is
 * NEVER re-sent, even when the check read says absent: un1t.online may still
 * be processing it.
 */
export const UN1T_WRITE_TIMEOUT_MS = 20_000
// A check read waits out at most this many spent windows, then reads anyway
// (never skipped). A re-send that still finds the budget spent is refused.
const MAX_BUDGET_WAITS = 2

export const UN1T_WRITE_CODES = Object.freeze({
  WRITES_OFF: 'UN1T_WRITES_OFF',
  NOT_CONNECTED: 'UN1T_NOT_CONNECTED',
  STUDIO_MISMATCH: 'UN1T_STUDIO_MISMATCH',
  PERMISSION_MISSING: 'UN1T_PERMISSION_MISSING',
  // The permission read itself failed (5xx, no reply): fail closed, retry later.
  PERMISSIONS_UNREADABLE: 'UN1T_PERMISSIONS_UNREADABLE',
  RATE_BUDGET: 'UN1T_RATE_BUDGET',
  RATE_LIMITED: 'UN1T_RATE_LIMITED',
  ATTEMPT_IN_FLIGHT: 'UN1T_ATTEMPT_IN_FLIGHT',
  AUTH: 'UN1T_AUTH',
  // A cancel whose check read found the class attended or a no-show.
  ALREADY_HAPPENED: 'UN1T_ALREADY_HAPPENED',
  // An unknown book whose refusal said "already booked" in words only, and
  // the check read could not confirm it. Never a done, never a green light.
  ALREADY_BOOKED_UNVERIFIED: 'already_booked_unverified',
  // A cancel of a booking that belongs to another un1t.online client
  // (refused before sending; unknown when only the answer reveals it).
  BOOKING_NOT_THIS_CLIENT: 'UN1T_BOOKING_NOT_THIS_CLIENT',
})

/** The policy each op runs under (spec 6.1). The caller never chooses it. */
export const UN1T_OP_POLICY = Object.freeze({
  book: 'verify',
  cancel: 'verify',
  create_client: 'verify',
  forgot_password: 'never',
  trial: 'never',
  checkout: 'idempotent',
  trial_regrant: 'never',
  // FEES.1 — charge-custom carries an idempotency-key that un1t.online honours
  // (a replay of the same key returned the same transaction, 28 Oct 2026), so
  // an unclear answer is re-sent once with the SAME key.
  fee_charge: 'idempotent',
  // UN1TMOVE.1 — the check read (GET /bookings/{id}) tells a move that landed
  // (the target event, booked) from one that did not (still the original
  // event, booked); only the second is sent again.
  move: 'verify',
  // CORPPROMO.1 — POST /credits/grant for a /corp promo: never re-sent; the
  // credits read decides an unclear answer.
  promo_grant: 'never',
  // UN1TCOMP.1 — staff's complimentary credits. un1t.online's spec has no
  // idempotency-key on POST /credits/grant, so it is never re-sent: after a
  // 5xx or no reply the credits ledger read can only report a landing.
  comp_credits: 'never',
  // CLASSCOACH.2 — the check read (GET /events/{id}) shows who is on the class;
  // setting the same coaches twice changes nothing.
  set_coaches: 'verify',
  // RENEWPRICE.1 — the check read (GET /subscriptions/{id}) shows the renewal
  // price; setting the same price twice changes nothing and charges nobody.
  renewal_price: 'verify',
})

// The policy for `op`; a caller-given one must match. TypeError otherwise.
function policyFor(op, given) {
  const policy = Object.hasOwn(UN1T_OP_POLICY, op) ? UN1T_OP_POLICY[op] : null
  if (!policy) throw new TypeError(`un1t.online write: unknown op '${op}'`)
  if (given !== undefined && given !== policy) {
    throw new TypeError(`un1t.online write: op '${op}' runs under policy '${policy}', not '${given}'`)
  }
  return policy
}
const C = UN1T_WRITE_CODES
const RETRYABLE = new Set([C.RATE_BUDGET, C.RATE_LIMITED, C.ATTEMPT_IN_FLIGHT, C.PERMISSIONS_UNREADABLE])

/** A refusal before or instead of a send. `result` is the Un1tWriteResult to return. */
export class Un1tWriteRefused extends Error {
  constructor(code, message, result = null) {
    super(message)
    this.name = 'Un1tWriteRefused'
    this.code = code
    this.result = result
  }
}

/** createCheckoutLink's rejection when un1t.online's answer is unclear. */
export class Un1tWriteUnknown extends Error {
  constructor(code, message) {
    super(message)
    this.name = 'Un1tWriteUnknown'
    this.code = code
  }
}

// ── The allowlist ──────────────────────────────────────────────────────────
// Method, exact path, the ops that may use it, the body keys it may carry,
// the policies it may run under and whether it needs an idempotency-key.
const ENDPOINTS = Object.freeze([
  { method: 'POST', path: /^\/bookings$/, ops: ['book'], keys: ['eventId', 'userId'] },
  { method: 'PATCH', path: /^\/bookings\/[A-Za-z0-9][A-Za-z0-9_-]*\/cancel$/, ops: ['cancel'], keys: [] },
  // UN1TMOVE.1: one booking to another class in one call (MoveBookingDto:
  // eventId only), so no window loses the credit or the spot.
  { method: 'POST', path: /^\/bookings\/[A-Za-z0-9][A-Za-z0-9_-]*\/move$/, ops: ['move'], keys: ['eventId'] },
  {
    method: 'POST', path: /^\/users\/clients$/, ops: ['create_client'],
    keys: ['email', 'password', 'studioId', 'name', 'first_name', 'last_name', 'phone', 'accepted_terms', 'accepted_liability_waiver'],
  },
  { method: 'POST', path: /^\/auth\/forgot-password$/, ops: ['forgot_password'], keys: ['email'] },
  // Inside grantTrial only: a purchase is never re-sent.
  { method: 'POST', path: /^\/purchases\/charge$/, ops: ['trial'], keys: ['userId', 'productId'], needsKey: true },
  {
    method: 'POST', path: /^\/purchases\/checkout$/, ops: ['checkout', 'trial'],
    keys: ['productId', 'successUrl', 'cancelUrl', 'userId'], needsKey: true,
  },
  // Inside grantTrial's regrantTrialCredits (TRIALREGRANT.1), grantPromoCredits
  // (CORPPROMO.1) and staff's grantCompCredits (UN1TCOMP.1) only: never
  // re-sent. The key header is sent (each attempt's ledger key) but
  // un1t.online's spec does not promise it.
  { method: 'POST', path: /^\/credits\/grant$/, ops: ['trial_regrant', 'promo_grant', 'comp_credits'], keys: ['userId', 'amount', 'expiresInDays'], needsKey: true },
  // Inside chargeClassFee only (FEES.1, Richard's decision 28 Oct 2026): a
  // staff-reviewed late-cancel or no-show fee on the member's default card.
  // Never paymentMethodId: the default card is the only card it charges.
  { method: 'POST', path: /^\/purchases\/charge-custom$/, ops: ['fee_charge'], keys: ['userId', 'amount', 'currency', 'description'], needsKey: true },
  // Inside setClassCoaches only (CLASSCOACH.2): the coach slot of one class.
  // coachIds is the only key: a class's time, size, title and access are never
  // the CRM's to change.
  { method: 'PATCH', path: /^\/events\/[A-Za-z0-9][A-Za-z0-9_-]*$/, ops: ['set_coaches'], keys: ['coachIds'], idLists: ['coachIds'] },
  // Inside setRenewalPrice only (RENEWPRICE.1): what one membership pays from
  // its next renewal. It takes no money itself.
  { method: 'POST', path: /^\/subscriptions\/[A-Za-z0-9][A-Za-z0-9_-]*\/price$/, ops: ['renewal_price'], keys: ['priceAmount', 'clientAgreed'] },
])
const BANNED_BODY_KEYS = Object.freeze(['bypassCredit', 'forceRefund', 'promoCode'])
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)
const isIdList = (v) => Array.isArray(v) && v.length <= 10 && v.every((id) => typeof id === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(id))
const isScalar = (v) => v === null || ['string', 'number', 'boolean'].includes(typeof v)

/**
 * The endpoint, op and body check, without the policy. Pure; throws
 * TypeError. Exported on the writer so a primitive checks BEFORE it opens a
 * ledger row.
 */
function assertEndpoint(op, method, path, body) {
  const m = String(method || '').toUpperCase()
  const where = `${m} ${String(path)}`
  const ep = ENDPOINTS.find((e) => e.method === m && typeof path === 'string' && e.path.test(path))
  if (!ep) throw new TypeError(`un1t.online write: ${where} is not an allowed endpoint`)
  if (body !== undefined && !isObj(body)) throw new TypeError(`un1t.online write: ${where} body must be an object`)
  const entries = Object.entries(body ?? {})
  const banned = entries.find(([k]) => BANNED_BODY_KEYS.includes(k))
  if (banned) throw new TypeError(`un1t.online write: '${banned[0]}' is never sent`)
  const extra = entries.find(([k]) => !ep.keys.includes(k))
  if (extra) throw new TypeError(`un1t.online write: '${extra[0]}' is not in the ${where} body`)
  // Scalars only, but for a key the endpoint declares as a list of ids.
  const badList = entries.find(([k, v]) => ep.idLists?.includes(k) && !isIdList(v))
  if (badList) throw new TypeError(`un1t.online write: '${badList[0]}' must be a list of ids`)
  const nested = entries.find(([k, v]) => !ep.idLists?.includes(k) && !isScalar(v))
  if (nested) throw new TypeError(`un1t.online write: '${nested[0]}' must be a plain value`)
  if (!ep.ops.includes(op)) throw new TypeError(`un1t.online write: op '${op}' may not call ${where}`)
  return ep
}

function assertAllowed(method, path, { body, policy, idempotencyKey, verify, op }) {
  const where = `${method} ${String(path)}`
  const ep = assertEndpoint(op, method, path, body)
  policyFor(op, policy)
  policy = UN1T_OP_POLICY[op]
  if (policy === 'verify' && typeof verify !== 'function') throw new TypeError(`un1t.online write: policy verify needs a verify()`)
  if (verify !== undefined && typeof verify !== 'function') throw new TypeError('un1t.online write: verify must be a function')
  if ((ep.needsKey || policy === 'idempotent') && !(typeof idempotencyKey === 'string' && idempotencyKey)) {
    throw new TypeError(`un1t.online write: ${where} needs an idempotency-key`)
  }
}

// ── Results ────────────────────────────────────────────────────────────────
function result(verdict, { sent = false, id = null, code = null, message = null, alreadyBooked = false, recovered = null, retryable = false, data = null } = {}) {
  // alreadyBooked is a done-only fact; nothing else may carry it.
  return { verdict, sent, id, code, message, alreadyBooked: verdict === 'done' && alreadyBooked === true, recovered, retryable, data }
}
function refusalResult(code, message, extra = {}) {
  return result('refused', { code, message, retryable: RETRYABLE.has(code), ...extra })
}
const withLedger = (r, ledgerId = null) => ({ ...r, ledgerId })
function withoutLedger(r) {
  const { ledgerId: _ledgerId, ...rest } = r
  return rest
}

// What a done answer may hand back. create_client: only the id (the body
// carries reset_password_token, email and phone). forgot_password: nothing; a
// done reset request does NOT prove an email went out (un1t.online answers the
// same whether or not the address has an account), so no field may promise it.
// checkout: whether it was free, never the URL a second time.
function dataFor(op, body) {
  const data = isObj(body) && isObj(body.data) ? body.data : null
  if (op === 'book' || op === 'cancel' || op === 'move') return data ? pickBooking(data) : null
  if (op === 'checkout' || op === 'trial') return data ? { free: data.free === true } : null
  if (op === 'fee_charge') return null
  // CORPPROMO.1 — the granted batch's expiry and balance, nothing else.
  if (op === 'promo_grant') {
    return data ? {
      expiresAt: typeof data.expires_at === 'string' && data.expires_at ? data.expires_at : null,
      remaining: Number.isSafeInteger(data.remaining) ? data.remaining : null,
    } : null
  }
  // UN1TCOMP.1: the batch un1t.online made (its expiry is what staff are shown).
  if (op === 'comp_credits') return data ? pickCompBatch(data) : null
  return null
}

const scalarOr = (v) => (isScalar(v) && v !== '' ? v : null)
// A credit batch's own scalars (GrantCreditsResponseDto, or one batch of the
// credits ledger), and nothing else.
function pickCompBatch(d) {
  return {
    id: scalarOr(d.id),
    source: scalarOr(d.source),
    original_amount: typeof d.original_amount === 'number' ? d.original_amount : null,
    remaining: typeof d.remaining === 'number' ? d.remaining : null,
    expires_at: typeof d.expires_at === 'string' && d.expires_at ? d.expires_at : null,
    created_at: typeof d.created_at === 'string' && d.created_at ? d.created_at : null,
  }
}
// What the judge, mapBooking and C's class_bookings mapper read from a
// booking, flat or nested, and nothing else: the answer can embed the user
// (email, phone, name) and guest details.
function pickBooking(d) {
  const nestedId = (o) => (isObj(o) ? o.id : undefined)
  const out = {
    id: scalarOr(d.id),
    event_id: scalarOr(d.event_id ?? nestedId(d.event)),
    user_id: scalarOr(d.user_id ?? nestedId(d.user)),
    studio_id: scalarOr(d.studio_id ?? nestedId(d.studio)),
    status: scalarOr(d.status),
    created_at: scalarOr(d.created_at),
    updated_at: scalarOr(d.updated_at),
  }
  // The guest FLAG (never the guest's details): the DTO's own flag, flat or
  // camelCase, else whether any guest field is filled (as mapBooking derives
  // it). Dropping it would let a CRM mirror write reset has_guest to false.
  const flag = d.has_guest ?? d.hasGuest
  out.has_guest = typeof flag === 'boolean'
    ? flag
    : ['guest_name', 'guest_email', 'guest_phone'].some((k) => typeof d[k] === 'string' && d[k].trim() !== '')
  // Non-personal scalars mapBooking also stores; only when present.
  for (const k of ['source', 'credit_charged', 'external_member_ref', 'external_booking_ref']) {
    if (d[k] !== undefined && isScalar(d[k])) out[k] = d[k]
  }
  return out
}

// The person's details a refusal can echo. Names are left out on purpose: a
// short first name would redact ordinary words ("Al" in "already").
function piiOf(body) {
  const out = ['email', 'password', 'phone'].map((k) => body?.[k]).filter((v) => typeof v === 'string' && v.length > 0)
  return [...out, ...phoneForms(body?.phone)]
}

// A phone as un1t.online may echo it: digits only, with a +, the last nine
// digits, and the Irish +353 / 0 swap.
export function phoneForms(phone) {
  if (typeof phone !== 'string') return []
  const digits = phone.replace(/\D/g, '')
  if (digits.length < 7) return []
  const forms = new Set([digits, `+${digits}`])
  if (digits.length >= 9) forms.add(digits.slice(-9))
  if (digits.startsWith('353')) {
    forms.add(`0${digits.slice(3)}`)
    forms.add(digits.slice(3))
  } else if (digits.startsWith('0')) {
    forms.add(`353${digits.slice(1)}`)
    forms.add(`+353${digits.slice(1)}`)
  }
  return [...forms].filter((f) => f.replace(/\D/g, '').length >= 7)
}

// ── Module state: the permission cache and the error_events cap ────────────
const permissionCache = new Map() // token fingerprint → { atMs, studioId, permissions }
let failWindowStart = 0
let failWindowCount = 0
let failWindowWarned = false

/** Test seam only: the permission cache and the error_events cap are module state. */
export function _resetUn1tWriteStateForTests() {
  permissionCache.clear()
  failWindowStart = 0
  failWindowCount = 0
  failWindowWarned = false
}

function mayRecordFailure(locationId) {
  const t = Date.now()
  if (t - failWindowStart > 60_000) {
    failWindowStart = t
    failWindowCount = 0
    failWindowWarned = false
  }
  if (failWindowCount < UN1T_WRITE_FAILURE_ROWS_PER_MIN) {
    failWindowCount++
    return true
  }
  if (!failWindowWarned) {
    failWindowWarned = true
    logWarn(LOG_MODULE, 'un1t.online write-failure rows capped this minute; further failures are only logged', {
      locationId, code: 'error_events_capped',
    })
  }
  return false
}

async function recordFailure(locationId, args) {
  try {
    if (!mayRecordFailure(locationId)) return
    await recordErrorEvent(un1tWriteFailureEvent(args))
  } catch { /* observability never changes the write's answer */ }
}

// The contract fields only, so a new field cannot leak into a log by accident.
const LOG_FIELDS = ['locationId', 'op', 'origin', 'ledgerId', 'status', 'verdict', 'code', 'recovered', 'attempt', 'waitMs']
function fields(meta) {
  const out = {}
  for (const k of LOG_FIELDS) if (meta[k] !== undefined) out[k] = meta[k]
  return out
}

// 429 wait: the window reset, else Retry-After, else 1s * 2^n.
function throttleWaitMs(headers, n) {
  const reset = resetWaitMs(headers)
  if (reset != null) return reset
  const retryAfter = headerNumber(headers, 'retry-after')
  if (retryAfter != null) return Math.max(0, retryAfter) * 1000
  return 1000 * 2 ** n
}

// A body with nothing in it is null (never ''): the judge reads "no body" as
// a cancel's documented 200. Text that is not JSON is passed as text, which
// the judge never takes as done.
async function readBody(res) {
  const text = await res.text()
  if (text == null || text.trim() === '') return null
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

// A check read's answer: 'landed' | 'absent' | 'unknown' | 'already_happened',
// or { state, id }. Anything else is unknown.
const CHECK_STATES = new Set(['landed', 'absent', 'unknown', 'already_happened'])
function checkOf(v) {
  if (typeof v === 'string') return { state: CHECK_STATES.has(v) ? v : 'unknown', id: null }
  if (isObj(v) && CHECK_STATES.has(v.state)) {
    const id = typeof v.id === 'string' && v.id.trim() ? v.id.trim() : null
    return { state: v.state, id }
  }
  return { state: 'unknown', id: null }
}

const defaultSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * The write transport for one location.
 *
 * Rejects only with Un1tSettingsReadError (the switch or, with writes on, the
 * connection could not be read); nothing has been sent, so a retry is safe.
 */
export async function createUn1tWriter(
  db,
  locationId,
  { fetchImpl = fetch, sleep = defaultSleep, now = () => new Date(), clientFactory = createUn1tClient } = {},
) {
  if (!locationId) throw new TypeError('createUn1tWriter: locationId is required')
  const { studioName: rawName, settings } = await readUn1tWriteSettings(db, locationId)
  const studioName = rawName || 'this studio'

  let conn = null
  const { conn: c, error: connError } = await readConnection(db, locationId, PLATFORM)
  if (connError) {
    // With writes off the switch answers first; with them on an unreadable
    // connection must not read as "not connected".
    if (settings.writesEnabled) {
      throw new Un1tSettingsReadError(`un1t.online connection read failed (${connError?.code ?? 'no code'})`, { code: 'connection_read_failed' })
    }
  } else if (c && c.source === 'registry' && c.isActive && c.accessToken) {
    conn = c
  }
  const token = conn ? conn.accessToken : null
  const fingerprint = tokenFingerprint(token)
  const studioId = conn?.externalAccountId == null ? null : String(conn.externalAccountId)
  const budgetKey = `un1t-write:${locationId}`
  // > 0 while a write that went out waits on its check read.
  let checkDepth = 0

  const text = {
    [C.WRITES_OFF]: `un1t.online writes are switched off for ${studioName}, so nothing was sent. A master can switch them on in Settings, Integrations, un1t.online.`,
    [C.NOT_CONNECTED]: `${studioName} is not connected to un1t.online, so nothing was sent.`,
    [C.STUDIO_MISMATCH]: `The un1t.online token for ${studioName} belongs to a different studio, so nothing was sent. Paste this studio's token in Settings, Integrations, un1t.online.`,
    [C.PERMISSIONS_UNREADABLE]: `un1t.online did not answer the permission check for ${studioName}, so nothing was sent. Try again in a minute.`,
    [C.RATE_BUDGET]: `un1t.online is busy for ${studioName} right now, so nothing was sent. Try again in a minute.`,
    [C.RATE_LIMITED]: `un1t.online kept asking the CRM to slow down, so it was not done. Try again in a minute.`,
    [C.ATTEMPT_IN_FLIGHT]: 'Another attempt at this is still running, so nothing was sent. Try again in a few minutes.',
    [C.AUTH]: `un1t.online refused the token for ${studioName}, so nothing more was sent. Issue a new token and paste it in Settings, Integrations, un1t.online.`,
    [C.ALREADY_HAPPENED]: 'This class has already happened in un1t.online (attended or a no-show), so the booking was not cancelled.',
  }
  const refuse = (code, message = text[code], extra) => {
    const r = withLedger(refusalResult(code, message, extra))
    return new Un1tWriteRefused(code, message, r)
  }

  // One slot of the shared budget. wait=false: a spent slot is refused.
  // wait=true: wait for the window; after MAX_BUDGET_WAITS a read goes ahead
  // anyway (proceed) and a write is refused.
  async function takeSlot({ wait, proceed }) {
    for (let waits = 0; ; waits++) {
      const slot = await checkRateLimit(db, budgetKey, UN1T_WRITE_BUDGET)
      if (slot.allowed) return true
      if (!wait) return false
      if (waits >= MAX_BUDGET_WAITS) {
        logWarn(LOG_MODULE, 'write budget still spent after waiting', { locationId, code: C.RATE_BUDGET, verdict: proceed ? 'read_anyway' : 'refused' })
        return proceed
      }
      const waitMs = Math.min(UN1T_WRITE_BUDGET.windowMs, Math.max(1, slot.retryAfterSec) * 1000)
      logInfo(LOG_MODULE, 'write budget spent; waiting for the window', { locationId, code: C.RATE_BUDGET, waitMs })
      await sleep(waitMs)
    }
  }

  // Reads get the same per-request timeout as writes (a hung read would hold a
  // queue job past its function's duration).
  const timedReadFetch = (url, init = {}) => fetchImpl(url, { ...init, signal: init.signal ?? AbortSignal.timeout(UN1T_WRITE_TIMEOUT_MS) })
  const readClient = conn
    ? clientFactory({
      token,
      fetchImpl: timedReadFetch,
      sleep,
      beforeRequest: async () => {
        if (!(await takeSlot({ wait: checkDepth > 0, proceed: true }))) throw refuse(C.RATE_BUDGET)
      },
    })
    : null

  function requireConnected() {
    if (!conn) throw refuse(C.NOT_CONNECTED)
  }

  function dropPermissions() {
    if (fingerprint) permissionCache.delete(fingerprint)
  }

  // GET /api-token through the cache.
  async function tokenSelf() {
    const t = now().getTime()
    const hit = permissionCache.get(fingerprint)
    if (hit && t >= hit.atMs && t - hit.atMs < UN1T_PERMISSION_TTL_MS) return hit
    let self
    try {
      self = await readClient.getSelf()
    } catch (err) {
      if (err instanceof Un1tWriteRefused) throw err
      if (err instanceof Un1tAuthError) {
        dropPermissions()
        logWarn(LOG_MODULE, 'un1t.online refused the token at the permission check', { locationId, status: err.status ?? null, code: C.AUTH })
        throw refuse(C.AUTH)
      }
      logWarn(LOG_MODULE, 'un1t.online permission check failed', { locationId, status: err?.status ?? null, code: C.PERMISSIONS_UNREADABLE })
      throw refuse(C.PERMISSIONS_UNREADABLE)
    }
    const entry = {
      atMs: t,
      studioId: self?.studio?.id == null ? null : String(self.studio.id),
      permissions: Array.isArray(self?.permissions) ? self.permissions.filter((p) => typeof p === 'string') : [],
    }
    permissionCache.set(fingerprint, entry)
    return entry
  }

  /** Writes on, then the token's studio, then the op's permissions. Throws Un1tWriteRefused. */
  async function ensureOp(op) {
    missingPermissions(op, []) // TypeError on an op the judge does not know
    if (!settings.writesEnabled) throw refuse(C.WRITES_OFF)
    requireConnected()
    const self = await tokenSelf()
    if (!studioId || self.studioId !== studioId) {
      logWarn(LOG_MODULE, 'un1t.online token is for another studio', { locationId, op, code: C.STUDIO_MISMATCH })
      throw refuse(C.STUDIO_MISMATCH)
    }
    const missing = missingPermissions(op, self.permissions)
    if (missing.length > 0) {
      logWarn(LOG_MODULE, 'un1t.online token lacks a write permission', { locationId, op, code: C.PERMISSION_MISSING })
      throw refuse(C.PERMISSION_MISSING, permissionMissingMessage(studioName, missing[0]))
    }
  }

  /**
   * UN1TWRITE.12 — the settings tab's permissions line: every write
   * permission the token lacks, across all ops (the cached GET /api-token,
   * one budget slot at most every 5 minutes). Throws Un1tWriteRefused
   * (not connected, the token refused, the check unreadable).
   * @returns {Promise<{ missing: string[], studioMatches: boolean }>}
   */
  async function permissionReport() {
    requireConnected()
    const self = await tokenSelf()
    const missing = [...new Set(UN1T_WRITE_OPS.flatMap((op) => missingPermissions(op, self.permissions)))]
    return { missing, studioMatches: !!studioId && self.studioId === studioId }
  }

  // A check read: one call, with the budget waited for, never throwing.
  async function runCheck(fn, meta) {
    checkDepth++
    try {
      return checkOf(await fn())
    } catch (err) {
      logWarn(LOG_MODULE, 'write check read failed; treated as unknown', fields({ ...meta, code: err?.code ?? 'check_failed' }))
      return { state: 'unknown', id: null }
    } finally {
      checkDepth--
    }
  }

  /**
   * One write, judged under its policy. Resolves a Un1tWriteResult without
   * ledgerId; rejects only with a TypeError for a call off the allowlist.
   */
  async function send(method, path, opts = {}) {
    const { body, idempotencyKey, verify, op, expect, secrets = [], origin, ledgerId } = opts
    const m = String(method || '').toUpperCase()
    assertAllowed(m, path, { body, policy: opts.policy, idempotencyKey, verify, op })
    const policy = UN1T_OP_POLICY[op]
    try {
      await ensureOp(op)
    } catch (err) {
      if (err instanceof Un1tWriteRefused && err.result) return withoutLedger(err.result)
      throw err
    }

    const meta = { locationId, op, origin: origin ?? undefined, ledgerId: ledgerId ?? undefined }
    const scrubList = [token, ...piiOf(body), ...(Array.isArray(secrets) ? secrets : [])]
    const scrub = (s) => (s == null ? null : scrubMessage(s, scrubList) || null)
    const url = `${DEFAULT_BASE_URL}${path}`
    const headers = { Authorization: `Bearer ${token}`, Accept: 'application/json', 'Content-Type': 'application/json' }
    if (idempotencyKey) headers['idempotency-key'] = idempotencyKey
    const payload = JSON.stringify(body ?? {})

    // sent = a write in this call reached un1t.online past the throttle and
    // the token check, so it may have been acted on.
    let sent = false
    let attempt = 0
    let throttles = 0
    // A request that timed out: in doubt, and never sent again in this call.
    let timedOut = false

    const fail = (reason, status) => recordFailure(locationId, { method: m, path, status: status ?? null, reason, attempts: attempt })

    // One request, 429s waited out. → { final } | { status, body } | { noReply } | { unreadable, status }
    async function request() {
      for (;;) {
        if (!(await takeSlot({ wait: sent, proceed: false }))) {
          logWarn(LOG_MODULE, 'write budget spent; not sent', fields({ ...meta, code: C.RATE_BUDGET, attempt }))
          return { final: refusalResult(C.RATE_BUDGET, text[C.RATE_BUDGET], { sent }) }
        }
        attempt++
        let res
        try {
          res = await fetchImpl(url, { method: m, headers, body: payload, signal: AbortSignal.timeout(UN1T_WRITE_TIMEOUT_MS) })
        } catch (err) {
          sent = true
          const timeout = err?.name === 'TimeoutError' || err?.name === 'AbortError'
          if (timeout) timedOut = true
          logWarn(LOG_MODULE, 'no reply from un1t.online', fields({ ...meta, attempt, code: timeout ? 'timeout' : 'no_reply' }))
          return { noReply: true }
        }
        const status = res.status
        if (status === 429) {
          const waitMs = throttleWaitMs(res.headers, throttles)
          if (throttles < MAX_429_RETRIES && waitMs <= MAX_WAIT_MS) {
            throttles++
            logWarn(LOG_MODULE, 'un1t.online throttled the write; waiting', fields({ ...meta, status, attempt, waitMs }))
            await sleep(waitMs)
            continue
          }
          logWarn(LOG_MODULE, 'un1t.online still throttling after every retry', fields({ ...meta, status, attempt, code: C.RATE_LIMITED }))
          await fail('429', status)
          return { final: refusalResult(C.RATE_LIMITED, text[C.RATE_LIMITED], { sent }) }
        }
        if (status === 401 || status === 403) {
          dropPermissions()
          logWarn(LOG_MODULE, 'un1t.online refused the token', fields({ ...meta, status, attempt, code: C.AUTH }))
          await fail('auth', status)
          return { final: refusalResult(C.AUTH, text[C.AUTH], { sent }) }
        }
        sent = true
        try {
          return { status, body: await readBody(res) }
        } catch {
          return { unreadable: true, status }
        }
      }
    }

    // What one answer means. reason is set only on an unclear one.
    function judge(a) {
      if (a.noReply) return { verdict: 'unknown', reason: 'no_reply', status: null, code: null, message: null, alreadyBooked: false }
      if (a.unreadable) return { verdict: 'unknown', reason: 'unclear', status: a.status, code: null, message: null, alreadyBooked: false }
      const j = judgeUn1tWrite(op, { status: a.status, body: a.body, expect })
      return { ...j, status: a.status, body: a.body, reason: j.verdict === 'unknown' ? (a.status >= 500 ? '5xx' : 'unclear') : null }
    }

    function finish(r, extra = {}) {
      const line = fields({ ...meta, verdict: r.verdict, code: r.code, recovered: r.recovered, attempt, ...extra })
      if (r.verdict === 'done') {
        if (attempt > 1 || r.recovered) logInfo(LOG_MODULE, 'un1t.online write done', line)
      } else {
        logWarn(LOG_MODULE, `un1t.online write ${r.verdict}`, line)
      }
      return r
    }

    async function settled(j) {
      if (j.verdict === 'done') {
        return finish(result('done', {
          sent, id: j.id, code: j.code, message: scrub(j.message), alreadyBooked: j.alreadyBooked,
          data: j.alreadyBooked ? null : dataFor(op, j.body),
        }), { status: j.status })
      }
      // refused
      if (!isKnownBusinessRefusal(classifyRefusal({ code: j.code, message: j.message }))) await fail('refused', j.status)
      return finish(result('refused', { sent, code: j.code, message: scrub(j.message) }), { status: j.status })
    }

    // An unknown never says alreadyBooked: an unconfirmed hint is a code.
    async function unknown(j, { hint = false } = {}) {
      await fail(j.reason, j.status)
      const code = hint ? C.ALREADY_BOOKED_UNVERIFIED : j.code
      return finish(result('unknown', { sent, code, message: scrub(j.message) }), { status: j.status ?? undefined })
    }

    const first = await request()
    if (first.final) return finish(first.final)
    const j1 = judge(first)
    if (j1.verdict !== 'unknown') return settled(j1)

    // "already booked" from words alone: the check read settles it; the
    // hint is never a reason to send again.
    if (j1.alreadyBooked) {
      if (!verify) return unknown(j1, { hint: true })
      const chk = await runCheck(verify, meta)
      if (chk.state === 'landed') {
        return finish(result('done', { sent, id: chk.id, code: j1.code, message: scrub(j1.message), alreadyBooked: true }))
      }
      // absent disproves the hint (un1t.online's own code stands); unknown
      // leaves it unconfirmed.
      return unknown(j1, { hint: chk.state !== 'absent' })
    }

    let j = j1
    if (policy === 'idempotent' && !timedOut) {
      // The same idempotency-key makes the second request the same session.
      const second = await request()
      if (second.final) return finish(second.final)
      j = judge(second)
      return j.verdict === 'unknown' ? unknown(j) : settled(j)
    }

    if (!verify) return unknown(j)
    const chk = await runCheck(verify, meta)
    if (chk.state === 'landed') {
      const id = chk.id ?? (op === 'cancel' ? (expect?.bookingId ?? null) : null)
      return finish(result('done', { sent, id, recovered: 'landed_after_5xx' }))
    }
    if (chk.state === 'already_happened') {
      return finish(result('refused', { sent, code: C.ALREADY_HAPPENED, message: text[C.ALREADY_HAPPENED] }))
    }
    if (chk.state !== 'absent' || policy === 'never' || timedOut) return unknown(j)

    // Absent: send once more, judged once more, never checked again.
    const second = await request()
    if (second.final) return finish(second.final)
    j = judge(second)
    return j.verdict === 'unknown' ? unknown(j) : settled(j)
  }

  /** One GET through the read client (budget slot per request). */
  async function read(path) {
    requireConnected()
    try {
      return await readClient.getOne(path)
    } catch (err) {
      if (err instanceof Un1tAuthError) dropPermissions()
      throw err
    }
  }

  // A list walk with its own page cap (UN1TWRITE.20: the client email walk)
  // gets a read client built with that cap, so un1t-online.js stays as it is.
  const cappedClients = new Map()
  function clientFor(maxPages) {
    if (!(Number.isInteger(maxPages) && maxPages > 0)) return readClient
    if (!cappedClients.has(maxPages)) {
      cappedClients.set(maxPages, clientFactory({
        token, fetchImpl: timedReadFetch, sleep, maxPages,
        beforeRequest: async () => {
          if (!(await takeSlot({ wait: checkDepth > 0, proceed: true }))) throw refuse(C.RATE_BUDGET)
        },
      }))
    }
    return cappedClients.get(maxPages)
  }

  /**
   * Every page of a list (at most `maxPages`); a walk cut short throws.
   * `newerThan` (UN1TINCR.1) stops once every row created since it is read
   * (listAll's newest-first head; a list out of order is read whole).
   */
  async function readAll(path, { maxPages, newerThan } = {}) {
    requireConnected()
    let out
    try {
      out = await clientFor(maxPages).listAll(path, newerThan ? { newerThan } : undefined)
    } catch (err) {
      if (err instanceof Un1tAuthError) dropPermissions()
      throw err
    }
    if (out.truncated) throw new Un1tApiError('un1t.online list walk was cut short by the page cap', { code: 'truncated' })
    return out.rows
  }

  /**
   * The ledger seam every primitive opens an attempt through (Task 6).
   * → { row } (send now; `resumed` when an idempotent op adopts its open row)
   * | { result } (a Un1tWriteResult with ledgerId; nothing sent).
   * Rejects only with a ledger database error raised before anything was sent.
   *
   * - open_row_gone (the open row finished while we looked) is a retry:
   *   UN1T_ATTEMPT_IN_FLIGHT, retryable. The retry's own done-check sees it.
   * - an open row under UN1T_IN_FLIGHT_MS: UN1T_ATTEMPT_IN_FLIGHT.
   * - an older open row still holds the one-open index, so it is finished
   *   first, from the op's check read: landed → done (no send); absent → the
   *   old row is closed and a fresh one inserted; already happened →
   *   refused; unknown, or a never op → unknown.
   */
  async function openAttempt(attempt, { policy: given, verify } = {}) {
    // The op's policy, never the caller's: a trial opened as 'idempotent'
    // would adopt a stale purchase row and be told to send it again.
    const policy = policyFor(attempt?.op, given)
    const args = { ...attempt, locationId }
    const meta = { locationId, op: attempt?.op, origin: attempt?.origin }

    const begin = async () => {
      try {
        return await beginAttempt(db, args)
      } catch (err) {
        if (err?.code === 'open_row_gone') {
          logInfo(LOG_MODULE, 'the open attempt finished while it was read; retry', fields({ ...meta, code: 'open_row_gone' }))
          return { gone: true }
        }
        throw err
      }
    }
    const inFlight = (ledgerId) => ({ result: withLedger(refusalResult(C.ATTEMPT_IN_FLIGHT, text[C.ATTEMPT_IN_FLIGHT]), ledgerId) })

    const first = await begin()
    if (first.gone) return inFlight(null)
    if (first.row) return { row: first.row }
    const { open } = first
    if (first.inFlight) return inFlight(open.id)

    const stale = { ...meta, ledgerId: open.id }
    if (policy === 'idempotent') {
      logInfo(LOG_MODULE, 'resuming an open attempt with its own key', fields({ ...stale, code: 'resumed' }))
      return { row: open, resumed: true }
    }
    const inDoubt = async () => {
      if (open.stage === 'sent') await finishAttempt(db, open.id, { stage: 'unknown', code: 'stale_attempt' })
      logWarn(LOG_MODULE, 'an earlier attempt is still in doubt; not sent', fields({ ...stale, verdict: 'unknown' }))
      return { result: withLedger(result('unknown'), open.id) }
    }
    if (typeof verify !== 'function') return inDoubt()

    // A check read that cannot run (no connection, budget) is unknown, never a throw.
    const chk = await runCheck(verify, stale)
    if (chk.state === 'landed') {
      await finishAttempt(db, open.id, { stage: 'done', un1tRef: chk.id, recovered: 'landed_on_resume' })
      logInfo(LOG_MODULE, 'an earlier attempt had landed', fields({ ...stale, verdict: 'done', recovered: 'landed_on_resume' }))
      return { result: withLedger(result('done', { id: chk.id, recovered: 'landed_on_resume' }), open.id) }
    }
    if (chk.state === 'already_happened') {
      await finishAttempt(db, open.id, { stage: 'refused', code: C.ALREADY_HAPPENED, message: text[C.ALREADY_HAPPENED] })
      return { result: withLedger(result('refused', { code: C.ALREADY_HAPPENED, message: text[C.ALREADY_HAPPENED] }), open.id) }
    }
    if (chk.state !== 'absent' || policy === 'never') return inDoubt()

    await finishAttempt(db, open.id, { stage: 'refused', code: 'not_landed', message: 'The check read found the earlier attempt did not go through.' })
    logInfo(LOG_MODULE, 'an earlier attempt never landed; starting afresh', fields({ ...stale, code: 'not_landed' }))
    const again = await begin()
    if (again.gone) return inFlight(null)
    if (again.row) return { row: again.row }
    return inFlight(again.open.id)
  }

  return {
    locationId,
    studioId,
    studioName,
    ensureOp,
    permissionReport,
    assertAllowed: (op, method, path, body) => {
      assertEndpoint(op, method, path, body)
    },
    send,
    read,
    readAll,
    openAttempt,
  }
}

/**
 * The result builders and the log-field filter, for un1t-online-write-ops.js
 * only (the primitives build their results the same way the transport does).
 * Not an API: nothing else imports it.
 */
export const _un1tWriteInternals = Object.freeze({ result, refusalResult, withLedger, pickBooking, pickCompBatch, logFields: fields })
