// PAIDTRIAL.1 — the fulfilment decision tree, with Glofox, the account
// helper, the email and Meta mocked. What it pins: a paid trial is granted
// to an existing member and to a new account alike, never buys the free
// trial, never buys twice (write-ahead marker), and never fails silently
// after the money is taken.
import { describe, it, expect, vi, beforeEach } from 'vitest'

const mocks = vi.hoisted(() => ({
  creds: vi.fn(), missing: vi.fn(), purchase: vi.fn(), member: vi.fn(),
  capi: vi.fn(), ops: vi.fn(), email: vi.fn(), push: vi.fn(),
}))
vi.mock('@/lib/glofox', () => ({
  glofoxCredentialsForLocation: mocks.creds,
  missingGlofoxCredentialsForLocation: mocks.missing,
  purchaseGlofoxMembership: mocks.purchase,
}))
vi.mock('@/lib/glofox-push', () => ({ findOrCreateGlofoxMember: mocks.member }))
vi.mock('@/lib/meta-capi', () => ({ sendWebsiteConversion: mocks.capi }))
vi.mock('@/lib/ops-alerts', () => ({ sendOpsAlert: mocks.ops }))
vi.mock('@/lib/push', () => ({ sendPushToRolesAtLocation: mocks.push }))
vi.mock('@/lib/trial-purchase-emails', () => ({ sendTrialPurchaseEmail: mocks.email }))
vi.mock('@/lib/log', () => ({ logError: vi.fn(), logWarn: vi.fn() }))
// PIPE3.7 — the board placement after a grant.
vi.mock('@/lib/pipeline-place-now', () => ({ placeContactNow: vi.fn(async () => ({ ok: true })) }))
// CLASSFIRST.1 — the funded booking after the grant (its own tests beside it).
vi.mock('@/lib/class-first-booking', async (importOriginal) => ({ ...(await importOriginal()), queueFundedClassBooking: vi.fn(async () => ({ queued: true, id: 'cbr-1' })) }))

import { processTrialPurchase, alertTrialPurchaseStaff, REVIEW_REASONS } from './trial-purchase-processor'
import { logError } from '@/lib/log'
import { placeContactNow } from '@/lib/pipeline-place-now'
import { queueFundedClassBooking } from '@/lib/class-first-booking'
import { BOUGHT_ONCE_ADVICE } from '@/lib/trial-purchase-review'

const ROW = {
  id: 'tp1', location_id: 'loc1', contact_id: 'c1', status: 'processing', payment_status: 'paid',
  customer_name: 'Ava Byrne', first_name: 'Ava', last_name: 'Byrne', customer_email: 'ava@example.com', customer_phone: '+353850000001',
  product_name: '2 Week Trial', membership_id: 'm1', plan_code: 'p1', duration_days: 14, amount_cents: 3900, currency: 'EUR',
  grant: null, attribution: { fbc: 'fb.1.x', event_source_url: 'https://www.un1tdublin.com/trial' },
}

// A db whose updates are recorded (with the status guard) and whose reads
// answer the contact and the location.
function makeDb({ contact = { id: 'c1', email: 'ava@example.com', first_name: 'Ava', last_name: 'Byrne', glofox_member_id: null }, updateFails = false, location = { data: { organization_id: 'org1', name: 'Stillorgan' }, error: null } } = {}) {
  const updates = []
  const inserts = []
  const db = {
    from: (table) => ({
      insert: async (fields) => { inserts.push({ table, fields }); return { data: null, error: null } },
      select: () => ({
        eq: () => ({
          maybeSingle: async () => {
            if (table === 'contacts') return { data: contact, error: null }
            if (table === 'locations') return location
            return { data: null, error: null }
          },
        }),
      }),
      update: (fields) => {
        const chain = {
          eq: () => chain,
          select: async () => {
            updates.push({ table, fields })
            return updateFails ? { data: null, error: new Error('db down') } : { data: [{ id: 'tp1' }], error: null }
          },
        }
        return chain
      },
    }),
  }
  return { db, updates, inserts }
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.ops.mockResolvedValue({ channel: 'email', recipients: 1 })
  mocks.push.mockResolvedValue({ sent: 1, skipped: 0, invalidated: 0, failed: 0 })
  mocks.creds.mockResolvedValue({ branchId: 'b1', token: 't' })
  mocks.missing.mockReturnValue([]) // the real helper returns the list of missing fields
  mocks.purchase.mockResolvedValue({ ok: true, invoice_id: 'inv1', purchase_status: 'SUCCESS' })
  mocks.member.mockResolvedValue({ status: 'created', glofox_member_id: 'g-new' })
  mocks.capi.mockResolvedValue({ sent: true })
  mocks.email.mockResolvedValue({ status: 'sent' })
  mocks.ops.mockResolvedValue({ channel: 'email' })
})

describe('processTrialPurchase — CLASSFIRST.1, the class they picked', () => {
  const withClass = { ...ROW, class_event_id: 'ev-1', class_name: 'S&C', class_starts_at: '2099-01-05T11:00:00.000Z', page_id: 'p-1' }
  it('a granted row with a class queues one funded booking for the buyer, after the grant', async () => {
    const { db } = makeDb()
    expect(await processTrialPurchase(db, withClass, { now: () => 'T' })).toEqual({ outcome: 'granted' })
    expect(queueFundedClassBooking).toHaveBeenCalledTimes(1)
    expect(queueFundedClassBooking).toHaveBeenCalledWith(db, expect.objectContaining({
      fundedBy: 'trial_purchase', fundedById: 'tp1', locationId: 'loc1', contactId: 'c1', pageId: 'p-1',
      eventId: 'ev-1', className: 'S&C', startsAt: '2099-01-05T11:00:00.000Z',
      customer: { name: 'Ava Byrne', email: 'ava@example.com', phone: '+353850000001' },
    }))
  })
  it('no class on the row queues nothing; a refused grant queues nothing', async () => {
    await processTrialPurchase(makeDb().db, ROW, { now: () => 'T' })
    expect(queueFundedClassBooking).not.toHaveBeenCalled()
    mocks.purchase.mockResolvedValueOnce({ ok: false, message_code: 'NO', http_status: 400 })
    await processTrialPurchase(makeDb().db, withClass, { now: () => 'T' })
    expect(queueFundedClassBooking).not.toHaveBeenCalled()
  })
  it('a queue helper that throws never undoes the grant', async () => {
    queueFundedClassBooking.mockRejectedValueOnce(new Error('queue down'))
    const { db, updates } = makeDb()
    expect(await processTrialPurchase(db, withClass, { now: () => 'T' })).toEqual({ outcome: 'granted' })
    expect(updates.at(-1).fields).toMatchObject({ status: 'granted' })
    expect(mocks.email).toHaveBeenCalledTimes(1)
  })
})

describe('processTrialPurchase', () => {
  it('an existing Glofox member gets the plan on their account; the free trial is never bought', async () => {
    const { db, updates } = makeDb({ contact: { id: 'c1', email: 'ava@example.com', first_name: 'Ava', last_name: 'Byrne', glofox_member_id: 'g-existing' } })
    const r = await processTrialPurchase(db, ROW, { now: () => 'T' })
    expect(r).toEqual({ outcome: 'granted' })
    expect(mocks.member).not.toHaveBeenCalled()
    // PAIDTRIAL.4 — always complimentary: the CRM already holds the money.
    expect(mocks.purchase).toHaveBeenCalledWith({ branchId: 'b1', token: 't' }, 'g-existing', 'm1', 'p1', { body: { payment_method: 'complimentary' } })
    // write-ahead: the marker lands BEFORE the purchase, the outcome after
    expect(updates[0].fields.grant).toMatchObject({ stage: 'purchasing', glofox_member_id: 'g-existing' })
    expect(updates[1].fields).toMatchObject({ status: 'granted', granted_at: 'T', grant: { ok: true, invoice_id: 'inv1' } })
    expect(mocks.email).toHaveBeenCalledTimes(1)
    expect(mocks.capi).toHaveBeenCalledWith(db, expect.objectContaining({ eventName: 'Purchase', eventId: 'trialpurchase-tp1', locationId: 'loc1', fbc: 'fb.1.x' }))
  })

  it('HATCHTRACK.1: the Purchase carries the IP address, user agent and click ids the checkout request kept (the worker has no request)', async () => {
    const { db, updates } = makeDb({ contact: { id: 'c1', email: 'ava@example.com', first_name: 'Ava', last_name: 'Byrne', glofox_member_id: 'g-existing' } })
    const row = { ...ROW, attribution: { ...ROW.attribution, fbp: 'fb.1.2.3', client_ip: '203.0.113.9', client_user_agent: 'Mozilla/5.0 Test' } }
    expect(await processTrialPurchase(db, row, { now: () => 'T' })).toEqual({ outcome: 'granted' })
    expect(mocks.capi).toHaveBeenCalledTimes(1)
    expect(mocks.capi).toHaveBeenCalledWith(db, {
      locationId: 'loc1', eventName: 'Purchase',
      email: 'ava@example.com', phone: '+353850000001', firstName: 'Ava', lastName: 'Byrne',
      externalId: 'c1', eventSourceUrl: 'https://www.un1tdublin.com/trial',
      eventId: 'trialpurchase-tp1', contentName: '2 Week Trial',
      value: 39, currency: 'EUR', orderId: 'tp1', contentType: 'product',
      fbc: 'fb.1.x', fbp: 'fb.1.2.3', clientIp: '203.0.113.9', userAgent: 'Mozilla/5.0 Test',
    })
    // They leave the row in the grant stamp itself, and in no other write.
    const withAttribution = updates.filter((u) => 'attribution' in u.fields)
    expect(withAttribution).toHaveLength(1)
    expect(withAttribution[0].fields).toMatchObject({ status: 'granted', attribution: { fbc: 'fb.1.x', event_source_url: 'https://www.un1tdublin.com/trial', fbp: 'fb.1.2.3' } })
    expect(withAttribution[0].fields.attribution).not.toHaveProperty('client_ip')
    expect(withAttribution[0].fields.attribution).not.toHaveProperty('client_user_agent')
  })

  it('HATCHTRACK.1: a row that holds no browser details gets no attribution write (a follow-up stamp is never overwritten)', async () => {
    const { db, updates } = makeDb({ contact: { id: 'c1', email: 'ava@example.com', first_name: 'Ava', last_name: 'Byrne', glofox_member_id: 'g-existing' } })
    await processTrialPurchase(db, ROW, { now: () => 'T' })
    expect(updates.filter((u) => 'attribution' in u.fields)).toHaveLength(0)
  })

  it('a new person gets an account (attachTrial false) and then the plan', async () => {
    const { db } = makeDb()
    const r = await processTrialPurchase(db, ROW)
    expect(r.outcome).toBe('granted')
    expect(mocks.member).toHaveBeenCalledWith(expect.objectContaining({ createIfMissing: true, attachTrial: false, source: 'paid_trial' }))
    expect(mocks.purchase).toHaveBeenCalledWith(expect.anything(), 'g-new', 'm1', 'p1', { body: { payment_method: 'complimentary' } })
  })

  it('a clear Glofox refusal after the money is taken → needs_review + ops alert, nothing silent', async () => {
    mocks.purchase.mockResolvedValue({ ok: false, error: 'PLAN_NOT_FOUND', message_code: 'PLAN_NOT_FOUND', http_status: 400 })
    const { db, updates } = makeDb()
    const r = await processTrialPurchase(db, ROW)
    expect(r).toEqual({ outcome: 'needs_review', reason: 'grant_refused' })
    expect(updates.at(-1).fields).toMatchObject({ status: 'needs_review', grant: { ok: false, glofox_message_code: 'PLAN_NOT_FOUND' } })
    expect(mocks.ops).toHaveBeenCalledTimes(1)
    expect(mocks.email).not.toHaveBeenCalled()
  })

  it('no clear answer from Glofox (5xx / no reply) is never bought again: review, marker kept', async () => {
    mocks.purchase.mockResolvedValue({ ok: false, outcome_unknown: true, error: 'Glofox HTTP 502', http_status: 502 })
    const { db, updates } = makeDb()
    const r = await processTrialPurchase(db, ROW)
    expect(r).toEqual({ outcome: 'needs_review', reason: 'grant_unverified' })
    expect(updates.at(-1).fields.grant).toMatchObject({ stage: 'purchasing', outcome_unknown: true })
    // a re-run with that marker does NOT call Glofox again
    mocks.purchase.mockClear()
    const r2 = await processTrialPurchase(db, { ...ROW, grant: updates.at(-1).fields.grant })
    expect(r2.reason).toBe('grant_unverified')
    expect(mocks.purchase).not.toHaveBeenCalled()
  })

  it('a recorded ok grant on a re-run finishes the side effects without buying again', async () => {
    const { db, updates } = makeDb()
    const r = await processTrialPurchase(db, { ...ROW, grant: { ok: true, at: 'T0', glofox_member_id: 'g-existing' }, glofox_member_id: 'g-existing' })
    expect(r.outcome).toBe('granted')
    expect(mocks.purchase).not.toHaveBeenCalled()
    expect(updates[0].fields).toMatchObject({ status: 'granted', granted_at: 'T0' })
    expect(mocks.email).toHaveBeenCalledTimes(1)
  })

  it('an unwritable marker buys nothing', async () => {
    const { db } = makeDb({ updateFails: true })
    const r = await processTrialPurchase(db, ROW)
    expect(r.reason).toBe('grant_unrecorded')
    expect(mocks.purchase).not.toHaveBeenCalled()
  })

  it('an unpaid row is a review item, never a grant', async () => {
    const { db } = makeDb()
    const r = await processTrialPurchase(db, { ...ROW, payment_status: 'pending' })
    expect(r.reason).toBe('unpaid_row')
    expect(mocks.purchase).not.toHaveBeenCalled()
  })

  it('the account helper asking for review stops with the reason; a failed search throws for retry', async () => {
    mocks.member.mockResolvedValueOnce({ status: 'needs_review', error: 'phone_match_no_link' })
    const { db } = makeDb()
    expect((await processTrialPurchase(db, ROW)).reason).toBe('account_needs_review')
    mocks.member.mockResolvedValueOnce({ status: 'failed', error: 'Search failed: network' })
    await expect(processTrialPurchase(db, ROW)).rejects.toThrow(/search failed/i)
    expect(mocks.purchase).not.toHaveBeenCalled()
  })

  // PAIDTRIAL.3 — the buyer has paid: a Glofox account that already holds
  // their mobile under another email must not hold up the grant.
  it('asks the resolver to CREATE on a phone-only match, grants, and notes the match on the contact', async () => {
    mocks.member.mockResolvedValueOnce({ status: 'created', glofox_member_id: 'g-new', phone_match: { matches: 1, glofox_member_ids: ['g-old'] } })
    const { db, updates, inserts } = makeDb()
    const r = await processTrialPurchase(db, ROW)
    expect(r.outcome).toBe('granted')
    expect(mocks.member).toHaveBeenCalledWith(expect.objectContaining({ phoneMatchPolicy: 'create', attachTrial: false, createIfMissing: true }))
    expect(mocks.purchase).toHaveBeenCalledWith(expect.anything(), 'g-new', 'm1', 'p1', { body: { payment_method: 'complimentary' } })
    expect(updates.at(-1).fields).toMatchObject({ status: 'granted', glofox_member_id: 'g-new' })
    const note = inserts.find((i) => i.table === 'notes')
    expect(note.fields.contact_id).toBe('c1')
    expect(note.fields.content).toContain('g-old')
    expect(note.fields.content).toContain('already holds this mobile number')
  })

  // NOTEAUTHOR.1 — code wrote this note, and the row says so: it is never
  // shown as a note a person left.
  it('the phone-match note records that code wrote it', async () => {
    mocks.member.mockResolvedValueOnce({ status: 'created', glofox_member_id: 'g-new', phone_match: { matches: 1, glofox_member_ids: ['g-old'] } })
    const { db, inserts } = makeDb()
    await processTrialPurchase(db, ROW)
    expect(inserts.find((i) => i.table === 'notes').fields.author).toBe('system')
  })

  // PURCHASEVALUE.1 — the server Purchase says how much was taken.
  it('the Purchase event to Meta carries the amount, currency and our purchase id as the order', async () => {
    const { db } = makeDb()
    expect((await processTrialPurchase(db, ROW)).outcome).toBe('granted')
    expect(mocks.capi).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      eventName: 'Purchase', value: 39, currency: 'EUR', orderId: 'tp1', contentType: 'product', contentName: '2 Week Trial',
    }))
  })

  it('a created account with no phone match leaves no note', async () => {
    mocks.member.mockResolvedValueOnce({ status: 'created', glofox_member_id: 'g-new' })
    const { db, inserts } = makeDb()
    expect((await processTrialPurchase(db, ROW)).outcome).toBe('granted')
    expect(inserts.filter((i) => i.table === 'notes')).toHaveLength(0)
  })

  it('unreadable Glofox settings throw (the queue retries); none configured is a review item', async () => {
    const { db } = makeDb()
    mocks.creds.mockResolvedValueOnce({ readError: new Error('x') })
    await expect(processTrialPurchase(db, ROW)).rejects.toThrow(/unreadable/)
    mocks.missing.mockReturnValueOnce(['API Key'])
    expect((await processTrialPurchase(db, ROW)).reason).toBe('glofox_not_configured')
  })

  it('a failed email or Meta send never undoes a grant', async () => {
    mocks.email.mockRejectedValue(new Error('postmark down'))
    mocks.capi.mockRejectedValue(new Error('meta down'))
    const { db } = makeDb()
    expect((await processTrialPurchase(db, ROW)).outcome).toBe('granted')
  })
})

describe('alertTrialPurchaseStaff', () => {
  it('the staff alert escapes the buyer name', async () => {
    const { db } = makeDb()
    mocks.purchase.mockResolvedValue({ ok: false, error: 'NO' })
    await processTrialPurchase(db, { ...ROW, customer_name: '<img src=x onerror=alert(1)>' })
    const html = mocks.ops.mock.calls[0][0].htmlBody
    expect(html).not.toContain('<img')
    expect(html).toContain('&lt;img')
  })

  it('escapes every buyer-typed or Glofox-supplied field, and leaves the push body plain text', async () => {
    const { db } = makeDb()
    const evil = '<script>x</script>'
    await alertTrialPurchaseStaff(db, {
      ...ROW, customer_name: 'A & B', customer_email: `a${evil}@x.com`, customer_phone: evil,
      product_name: evil, membership_id: evil, plan_code: evil,
    }, 'unknown_reason<i>', `<b>glofox</b>`)
    const call = mocks.ops.mock.calls[0][0]
    expect(call.htmlBody).not.toContain('<script>')
    expect(call.htmlBody).not.toContain('<i>')
    expect(call.htmlBody).not.toContain('<b>glofox')
    expect(call.htmlBody).toContain('A &amp; B')
    expect(call.htmlBody).toContain('&lt;b&gt;glofox&lt;/b&gt;')
    // PUSHTEXT.1 — the push is plain text, and takes one word of the name: 'A & B' is the email's
    expect(call.pushBody).toMatch(/^Ava paid but has no plan yet\./)
    expect(call.pushBody).not.toContain('&')
  })

  it('a help_requested row gets the help-request subject; any other row keeps the paid-trial subject', async () => {
    const { db } = makeDb()
    await alertTrialPurchaseStaff(db, { ...ROW, status: 'help_requested' }, 'trial_used')
    expect(mocks.ops.mock.calls[0][0].subject).toBe('Trial help request: Ava Byrne (Stillorgan)')
    await alertTrialPurchaseStaff(db, ROW, 'grant_refused')
    expect(mocks.ops.mock.calls[1][0].subject).toBe('Paid trial needs a hand: Ava Byrne (Stillorgan)')
  })

  it('a help_requested body says nobody was charged and asks staff to contact the customer', async () => {
    const { db } = makeDb()
    await alertTrialPurchaseStaff(db, { ...ROW, status: 'help_requested' }, 'trial_used', 'glofox_trial_claim')
    const html = mocks.ops.mock.calls[0][0].htmlBody
    expect(html).toContain('A customer asked for help on the /trial page and was not charged.')
    expect(html).toContain('glofox_trial_claim')
    expect(html).toContain('Ava Byrne')
    expect(html).toContain('contact the customer, then mark the card handled.')
    expect(html).not.toContain('was taken')
    expect(html).not.toContain('retry the grant')
    expect(html).not.toContain('Paid:')
    expect(mocks.ops.mock.calls[0][0].pushBody).toBeUndefined()
  })

  it('a Hatch un1t.online refusal says un1t.online could not serve the buyer, not that they asked for help', async () => {
    const { db } = makeDb()
    await alertTrialPurchaseStaff(db, { ...ROW, status: 'help_requested' }, 'un1t_checkout_refused', 'purchase_limit_reached')
    const html = mocks.ops.mock.calls[0][0].htmlBody
    expect(html).toContain('A customer tried to buy the trial on the /trial page but un1t.online could not give them an account or a checkout; they were not charged.')
    expect(html).not.toContain('A customer asked for help')
    expect(html).toContain('purchase_limit_reached')
    expect(html).toContain('contact the customer, then mark the card handled.')
    // a buyer-asked help request keeps its wording
    await alertTrialPurchaseStaff(db, { ...ROW, status: 'help_requested' }, 'active_member')
    expect(mocks.ops.mock.calls[1][0].htmlBody).toContain('A customer asked for help on the /trial page and was not charged.')
  })

  it('a un1t.online row names its un1t.online product, never the empty Glofox ids', async () => {
    const { db } = makeDb()
    const un1tRow = { ...ROW, status: 'help_requested', product_name: 'The UN1T Trial', membership_id: null, plan_code: null, un1t_product_id: '674d62bf-<x>' }
    await alertTrialPurchaseStaff(db, un1tRow, 'un1t_account_refused', 'account_ambiguous')
    const html = mocks.ops.mock.calls[0][0].htmlBody
    expect(html).toContain('<strong>Product:</strong> (The UN1T Trial, un1t.online product 674d62bf-&lt;x&gt;)<br/>')
    expect(html).not.toContain('( / )')
    // a Glofox row keeps its ids
    await alertTrialPurchaseStaff(db, ROW, 'grant_refused')
    expect(mocks.ops.mock.calls[1][0].htmlBody).toContain(`${ROW.product_name} (${ROW.membership_id} / ${ROW.plan_code})`)
  })

  it('a grant-failure body is unchanged', async () => {
    const { db } = makeDb()
    await alertTrialPurchaseStaff(db, ROW, 'grant_refused')
    const html = mocks.ops.mock.calls[0][0].htmlBody
    expect(html).toContain('A paid trial purchase was taken but the plan was not put on the account automatically.')
    expect(html).toContain('<strong>Paid:</strong>')
    expect(html).toContain('retry the grant')
  })

  // TRIALHAND.1 — the alert email for Glofox's once-per-person refusal says what
  // to do. The push is STUCKTRIAL.1's: one push, with its own words, for every stop.
  it('a once-per-person refusal tells staff a retry will be refused and gives the two ways out, in the email; one push goes, as for any stop', async () => {
    const { db } = makeDb()
    mocks.purchase.mockResolvedValue({ ok: false, error: 'THIS_MEMBERSHIP_CAN_ONLY_BE_PURCHASES_ONCE', message_code: null, http_status: 200 })
    await processTrialPurchase(db, ROW)
    const alert = mocks.ops.mock.calls[0][0]
    expect(alert.htmlBody).toContain(`<p><strong>What to do:</strong> ${BOUGHT_ONCE_ADVICE}</p>`)
    expect(alert.htmlBody).toContain('mark it granted or mark it refunded')
    expect(alert.htmlBody).not.toContain('to retry the grant')
    expect(alert.htmlBody).toContain('<strong>Paid:</strong> 39.00 EUR')
    expect(alert.subject).toBe('Paid trial needs a hand: Ava Byrne (Stillorgan)')
    expect(alert.pushFallback).toBe(false)
    expect(mocks.push).toHaveBeenCalledTimes(1)
    expect(mocks.push.mock.calls[0][2].body).toBe(alert.pushBody)
    expect(alert.pushBody).toContain('paid but has no plan yet')
  })

  it('any other stop keeps its own closing line and gains no advice', async () => {
    const { db } = makeDb()
    await alertTrialPurchaseStaff(db, ROW, 'grant_refused', 'NO_CREDITS')
    const alert = mocks.ops.mock.calls[0][0]
    expect(alert.htmlBody).not.toContain('What to do:')
    expect(alert.htmlBody).toContain('to retry the grant or mark it done once you have put the plan on the account in Glofox')
  })

  it('a help request is never given the refund advice, whatever its reason says', async () => {
    const { db } = makeDb()
    await alertTrialPurchaseStaff(db, { ...ROW, status: 'help_requested' }, 'grant_refused', 'THIS_MEMBERSHIP_CAN_ONLY_BE_PURCHASES_ONCE')
    expect(mocks.ops.mock.calls[0][0].htmlBody).not.toContain('What to do:')
  })

  it('has the five new review reasons', () => {
    for (const k of ['trial_used', 'active_member', 'un1t_account_refused', 'un1t_checkout_refused', 'un1t_outcome_unknown']) {
      expect(REVIEW_REASONS[k]).toBeTruthy()
    }
    expect(REVIEW_REASONS.trial_used).toBe('The buyer already had a trial here and asked for help.')
  })
})


// PIPE3.7 — a granted €39 trial puts the buyer on the €39 board at once.
describe('processTrialPurchase — board placement (PIPE3.7)', () => {
  it('places the contact at the purchase\'s studio after a successful grant', async () => {
    const { db } = makeDb({ contact: { id: 'c1', email: 'ava@example.com', first_name: 'Ava', last_name: 'Byrne', glofox_member_id: 'g-existing' } })
    const r = await processTrialPurchase(db, ROW, { now: () => 'T' })
    expect(r).toEqual({ outcome: 'granted' })
    expect(placeContactNow).toHaveBeenCalledTimes(1)
    expect(placeContactNow.mock.calls[0][1]).toEqual({ locationId: ROW.location_id, contactId: 'c1' })
  })
  it('a throwing placement never changes the outcome', async () => {
    vi.mocked(placeContactNow).mockRejectedValueOnce(new Error('boom'))
    const { db } = makeDb({ contact: { id: 'c1', email: 'ava@example.com', first_name: 'Ava', last_name: 'Byrne', glofox_member_id: 'g-existing' } })
    expect(await processTrialPurchase(db, ROW, { now: () => 'T' })).toEqual({ outcome: 'granted' })
  })
  it('a refused grant places nobody', async () => {
    mocks.purchase.mockResolvedValueOnce({ ok: false, message_code: 'NOPE' })
    const { db } = makeDb({ contact: { id: 'c1', email: 'ava@example.com', first_name: 'Ava', last_name: 'Byrne', glofox_member_id: 'g-existing' } })
    await processTrialPurchase(db, ROW, { now: () => 'T' })
    expect(placeContactNow).not.toHaveBeenCalled()
  })
})

// STUCKTRIAL.1 — the alert email went to an address Postmark had blocked, and
// a set address switched the push off, so a paid buyer with no plan reached
// nobody (26 Dec 2026).
describe('the stuck-trial push', () => {
  it('a refused plan pushes to the studio admins even when the alert email has a recipient', async () => {
    mocks.purchase.mockResolvedValue({ ok: false, error: 'THIS_MEMBERSHIP_CAN_ONLY_BE_PURCHASES_ONCE' })
    const { db } = makeDb()
    expect((await processTrialPurchase(db, ROW)).outcome).toBe('needs_review')
    expect(mocks.push).toHaveBeenCalledTimes(1)
    const [locationId, roles, payload] = mocks.push.mock.calls[0]
    expect(locationId).toBe('loc1')
    expect(roles).toEqual(['master', 'owner', 'manager'])
    expect(payload.title).toBe('Paid trial needs a hand (Stillorgan)')
    expect(payload.body).toBe('Ava paid but has no plan yet. Glofox refused the plan purchase. Open Approvals, Paid trials, in the CRM on the web.')
    expect(payload.data).toEqual({ type: 'sale_new', contact_id: 'c1' })
    // uncategorised: no notify_* switch may silence it, only the push master switch
    expect(payload.category).toBeUndefined()
  })

  it('the ops alert never pushes as well, so nobody is told twice', async () => {
    const { db } = makeDb()
    await alertTrialPurchaseStaff(db, ROW, 'grant_refused')
    expect(mocks.ops.mock.calls[0][0].pushFallback).toBe(false)
  })

  it('still pushes when the ops alert throws', async () => {
    mocks.ops.mockRejectedValue(new Error('email down'))
    const { db } = makeDb()
    await alertTrialPurchaseStaff(db, ROW, 'grant_refused')
    expect(mocks.push).toHaveBeenCalledTimes(1)
  })

  // PUSHTEXT.1 — a push shows on a lock screen and nothing escapes it, and the
  // buyer's details are whatever was typed on the public page. A help request
  // costs nothing and anyone can send one: its push is the Approvals sweep's
  // (approvals/waiting-notice.js), in fixed words, inside staff push hours.
  it('a help request sends no push from here, and the email\'s own push stays off', async () => {
    const { db } = makeDb()
    await alertTrialPurchaseStaff(db, { ...ROW, status: 'help_requested' }, 'trial_used')
    expect(mocks.push).not.toHaveBeenCalled()
    const alert = mocks.ops.mock.calls[0][0]
    // the email still goes at once, to the alerts address, with the name
    expect(alert.subject).toBe('Trial help request: Ava Byrne (Stillorgan)')
    // sendOpsAlert's fallback push would carry that subject as its title
    expect(alert.pushFallback).toBe(false)
    expect(alert.pushBody).toBeUndefined()
  })

  // PUSHTEXT.1 — the push takes only a name and a class time from the studio's
  // row. A paid buyer is never left untold because that one read failed.
  it('a paid trial that stopped still pushes when the studio\'s own row cannot be read', async () => {
    const { db } = makeDb({ location: { data: null, error: { code: '57014', message: 'canceling statement' } } })
    await alertTrialPurchaseStaff(db, { ...ROW, status: 'needs_review', class_name: 'HIIT', class_starts_at: '2026-10-25T09:00:00Z' }, 'grant_refused')
    expect(mocks.push).toHaveBeenCalledTimes(1)
    const [locationId, roles, payload] = mocks.push.mock.calls[0]
    expect(locationId).toBe('loc1')
    expect(roles).toEqual(['master', 'owner', 'manager'])
    expect(payload.title).toBe('Paid trial needs a hand')
    // no class line: its time needs the studio's clock
    expect(payload.body).toBe('Ava paid but has no plan yet. Glofox refused the plan purchase. Open Approvals, Paid trials, in the CRM on the web.')
    // no organisation was read, so there is no alerts list to email
    expect(mocks.ops).not.toHaveBeenCalled()
    expect(logError).toHaveBeenCalledWith('trial-purchase', 'studio unreadable; alert email not sent', { purchaseId: 'tp1', locationId: 'loc1', pushed: true, code: '57014' })
  })

  it('an unpaid help request with an unreadable studio sends nothing from here: its card is still the sweep\'s to ring for', async () => {
    const { db } = makeDb({ location: { data: null, error: { code: '57014', message: 'canceling statement' } } })
    await alertTrialPurchaseStaff(db, { ...ROW, status: 'help_requested' }, 'customer_asked')
    expect(mocks.push).not.toHaveBeenCalled()
    expect(mocks.ops).not.toHaveBeenCalled()
    expect(logError).toHaveBeenCalledWith('trial-purchase', 'studio unreadable; alert email not sent', { purchaseId: 'tp1', locationId: 'loc1', pushed: false, code: '57014' })
  })

  it('a help request whose card could not be saved pushes at once, in fixed words: the sweep has no row to ring from', async () => {
    const { db } = makeDb()
    const typed = 'URGENT call 0850000001'
    await alertTrialPurchaseStaff(db, { ...ROW, status: 'help_requested', first_name: typed, customer_name: `${typed} Byrne` }, 'un1t_checkout_refused', 'UN1T_ALREADY_PURCHASED', { cardMissing: true })
    expect(mocks.push).toHaveBeenCalledTimes(1)
    const [locationId, roles, payload] = mocks.push.mock.calls[0]
    expect(locationId).toBe('loc1')
    expect(roles).toEqual(['master', 'owner', 'manager'])
    expect(payload).toEqual({
      title: 'Trial help request',
      body: 'Someone could not buy a trial on the website, and the request could not be saved to Approvals. Nobody was charged. Open their contact to follow up.',
      data: { type: 'sale_new', contact_id: 'c1' },
    })
    expect(mocks.ops.mock.calls[0][0].pushFallback).toBe(false)
    expect(mocks.ops.mock.calls[0][0].pushBody).toBeUndefined()
  })

  it('names a paying buyer by one word of the first name they typed: nothing else they typed reaches a phone', async () => {
    const { db } = makeDb()
    const typed = 'URGENT call 0850000001 now\nhttp://evil.example'
    await alertTrialPurchaseStaff(db, { ...ROW, first_name: typed, customer_name: `${typed} Byrne`, customer_email: 'attacker@example.test' }, 'grant_refused')
    const { title, body } = mocks.push.mock.calls[0][2]
    expect(title).toBe('Paid trial needs a hand (Stillorgan)')
    expect(body).toBe('URGENT paid but has no plan yet. Glofox refused the plan purchase. Open Approvals, Paid trials, in the CRM on the web.')
  })

  it('takes the first word of the full name when the row has no first name', async () => {
    const { db } = makeDb()
    await alertTrialPurchaseStaff(db, { ...ROW, first_name: null }, 'grant_refused')
    expect(mocks.push.mock.calls[0][2].body).toMatch(/^Ava paid but has no plan yet\./)
  })

  it('says "A buyer" when no name can be taken, never the email address', async () => {
    const { db } = makeDb()
    await alertTrialPurchaseStaff(db, { ...ROW, first_name: '0850000001', customer_name: '', customer_email: 'attacker@example.test' }, 'grant_refused')
    const { title, body } = mocks.push.mock.calls[0][2]
    expect(body).toMatch(/^A buyer paid but has no plan yet\./)
    expect(`${title} ${body}`).not.toContain('attacker')
    expect(`${title} ${body}`).not.toContain('085')
  })

  it('a granted trial sends no stuck push', async () => {
    const { db } = makeDb()
    expect((await processTrialPurchase(db, ROW)).outcome).toBe('granted')
    expect(mocks.push).not.toHaveBeenCalled()
  })

  it('logs an error when the push reached no phone', async () => {
    mocks.push.mockResolvedValue({ sent: 0, skipped: 0, invalidated: 0, failed: 2 })
    const { db } = makeDb()
    await alertTrialPurchaseStaff(db, ROW, 'grant_refused')
    expect(logError).toHaveBeenCalledWith('trial-purchase', 'stuck-trial push reached no phone', expect.objectContaining({ purchaseId: 'tp1', failed: 2 }))
  })

  it('a push that throws never throws out of the alert', async () => {
    mocks.push.mockRejectedValue(new Error('expo down'))
    const { db } = makeDb()
    await expect(alertTrialPurchaseStaff(db, ROW, 'grant_refused')).resolves.toBeUndefined()
  })

  it('names the class they picked in the push and the email, on the studio clock, to book by hand', async () => {
    const { db } = makeDb()
    const row = { ...ROW, class_name: 'TETRA <b>', class_starts_at: '2026-07-05T08:00:00Z' }
    await alertTrialPurchaseStaff(db, row, 'grant_refused')
    expect(mocks.push.mock.calls[0][2].body).toContain('Class to book: TETRA <b>, Sun 5 Jul, 09:00.')
    expect(mocks.ops.mock.calls[0][0].htmlBody).toContain('<strong>Class to book by hand:</strong> TETRA &lt;b&gt;, Sun 5 Jul, 09:00')
  })

  it('says nothing about a class when none was picked', async () => {
    const { db } = makeDb()
    await alertTrialPurchaseStaff(db, ROW, 'grant_refused')
    expect(mocks.push.mock.calls[0][2].body).not.toContain('Class to book')
    expect(mocks.ops.mock.calls[0][0].htmlBody).not.toContain('Class to book')
  })
})
