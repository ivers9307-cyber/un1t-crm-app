// @vitest-environment jsdom
//
// LOOK.7.7: the staff page for one event host. Written against the page as it
// was before it was split: what each load, save, invite, link, removal and
// delete sends, how often, and who is shown which button.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, cleanup, act, within } from '@testing-library/react'

import HostDetail from './HostDetail'

const ID = '00000000-0000-4000-8000-0000000000c1'
const API = `/api/hosts/${ID}`
const HOST = {
  id: ID, name: 'Harbour Runs', email: 'events@example.test', payment_provider: 'stripe_connect',
  stripe_connected_account_id: 'acct_madeup', charges_enabled: true, payouts_enabled: true, details_submitted: true,
  platform_fee_cents: 150, venue_hire_fee_cents: 25000, organization_id: 'org-1',
  sender_email: 'hello@example.test', sender_name: 'Harbour', reply_to_email: null, postmark_stream_id: 'harbour',
  postmark_domain_id: null, hire_card_last4: null,
}
const NOT_READY = { charges_enabled: false, payouts_enabled: false, details_submitted: false }
const REVENUE = {
  currency: 'EUR',
  totals: { paidCount: 3, gross_cents: 9000, fee_cents: 450, net_to_host_cents: 8550, refunded_cents: 1000, disputed_cents: 0, net_collected_cents: 8000 },
  perEvent: [{ event_id: 'e1', name: 'Pier 5k', paidCount: 3, gross_cents: 9000, fee_cents: 450, net_to_host_cents: 8550 }],
}
const MEMBERS = [
  { auth_user_id: 'u1', full_name: 'Robin Example', email: 'robin@example.test' },
  { auth_user_id: 'u2', full_name: null, email: 'sam@example.test' },
]

const json = (body, status = 200) => ({ ok: status < 400, status, json: async () => body })
const ok = (data) => json({ success: true, data })
const no = (error, status = 400) => json({ success: false, error }, status)

let calls   // every write, as [method, url, body]
let reads   // every read, as url
let answers // 'METHOD url' → a reply, or a function of the body
beforeEach(() => {
  calls = []
  reads = []
  answers = {
    [`GET ${API}`]: () => ok(HOST),
    [`GET ${API}/revenue`]: () => ok(REVENUE),
    [`GET ${API}/link-staff`]: () => ok(MEMBERS),
    [`GET ${API}/hire-fees`]: () => ok({ fees: [] }),
  }
  vi.stubGlobal('fetch', vi.fn(async (url, init = {}) => {
    const method = init.method || 'GET'
    const body = init.body ? JSON.parse(init.body) : null
    if (method === 'GET') reads.push(String(url))
    else calls.push([method, String(url), body])
    const reply = answers[`${method} ${url}`]
    if (!reply) throw new Error(`unexpected ${method} ${url}`)
    return reply(body)
  }))
  vi.stubGlobal('location', { search: '', pathname: `/settings/hosts/${ID}`, href: 'here' })
  vi.stubGlobal('confirm', () => { throw new Error('the browser pop-up was used') })
})
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

const press = async (el) => { await act(async () => { fireEvent.click(el) }) }
const button = (name) => screen.getByRole('button', { name })
const type = (el, value) => fireEvent.change(el, { target: { value } })
const submit = async (el) => { await act(async () => { fireEvent.submit(el.closest('form')) }) }
const text = () => document.body.textContent.replace(/\s+/g, ' ')
/** Presses, then answers the question that press asks; returns the question. */
async function pressAndAnswer(el, yes) {
  let asked = null
  vi.stubGlobal('confirm', (q) => { asked = q; return yes })
  await press(el)
  const dialog = screen.queryByRole('dialog')
  if (!dialog) return asked
  asked = dialog.textContent
  const buttons = within(dialog).getAllByRole('button')
  await press(yes ? buttons.at(-1) : buttons.at(-2))
  return asked
}
async function open(host = {}, props = {}) {
  answers[`GET ${API}`] = () => ok({ ...HOST, ...host })
  let view
  await act(async () => { view = render(<HostDetail hostId={ID} brand="Riverside" {...props} />) })
  return view
}
const never = () => new Promise(() => {})

describe('opening the page', () => {
  it('reads the host, its money, its people and its fees, once each, and writes nothing', async () => {
    await open()
    expect([...reads].sort()).toEqual([API, `${API}/hire-fees`, `${API}/link-staff`, `${API}/revenue`])
    expect(calls).toEqual([])
    expect(screen.getByRole('heading', { name: 'Harbour Runs' })).toBeTruthy()
  })

  it('fills the form from the host: whole cents become euros, no fee is blank', async () => {
    await open()
    expect(screen.getByLabelText(/^Name/).value).toBe('Harbour Runs')
    expect(screen.getByLabelText('Email').value).toBe('events@example.test')
    expect(screen.getByLabelText(/Booking fee per ticket/).value).toBe('1.50')
    expect(screen.getByLabelText(/Venue hire fee per event/).value).toBe('250.00')
    cleanup()
    await open({ platform_fee_cents: 0, venue_hire_fee_cents: null })
    expect(screen.getByLabelText(/Booking fee per ticket/).value).toBe('')
    expect(screen.getByLabelText(/Venue hire fee per event/).value).toBe('')
  })

  it('a failed read says why, shows nothing to change, and Retry asks again', async () => {
    answers[`GET ${API}`] = () => no('Could not load the host.', 500)
    await act(async () => { render(<HostDetail hostId={ID} />) })
    expect(text()).toContain('Could not load the host.')
    expect(screen.queryByRole('button', { name: /Save|Delete|Connect/ })).toBeNull()
    answers[`GET ${API}`] = () => ok(HOST)
    await press(button(/Retry|Try again/))
    expect(screen.getByRole('heading', { name: 'Harbour Runs' })).toBeTruthy()
  })

  it('back from Stripe: asks Stripe once, does not read as well, and cleans the address', async () => {
    window.location.search = '?stripe=return'
    const replace = vi.spyOn(window.history, 'replaceState').mockImplementation(() => {})
    answers[`POST ${API}/stripe/sync`] = () => ok(HOST)
    await act(async () => { render(<HostDetail hostId={ID} />) })
    expect(calls).toEqual([['POST', `${API}/stripe/sync`, null]])
    expect(reads).not.toContain(API)
    expect(replace).toHaveBeenCalledWith(null, '', `/settings/hosts/${ID}`)
    expect(screen.getByRole('heading', { name: 'Harbour Runs' })).toBeTruthy()
  })
})

describe('nothing is sent twice', () => {
  const NEW = { ...NOT_READY, stripe_connected_account_id: null, postmark_domain_id: null }
  it.each([
    ['Refresh status', {}, 'POST', '/stripe/sync'],
    [/Connect with Stripe/, NEW, 'POST', '/stripe/connect'],
    ['Get onboarding link for the host', NEW, 'POST', '/onboarding-link'],
    ['Email link to host', NEW, 'POST', '/onboarding-link/send'],
    ['Provision sending domain', NEW, 'POST', '/email-domain'],
    ['Invite to portal', {}, 'POST', '/invite'],
    ['Open host portal', {}, 'POST', '/impersonate'],
    ['Backfill Postmark events (preview)', {}, 'POST', '/backfill-campaign-events?dry=1'],
    ['Preview fee backfill', {}, 'POST', '/backfill-stripe-fees?dry=1'],
  ])('%s, pressed again while it waits', async (name, host, method, path) => {
    await open(host, { canBackfill: true })
    answers[`${method} ${API}${path}`] = never
    const el = button(name)
    await press(el)
    await press(el)
    expect(calls).toHaveLength(1)
  })
})

describe('payments', () => {
  it('a host that is ready has no connect buttons, only Refresh status', async () => {
    await open()
    expect(text()).toContain('This host can take payments')
    expect(screen.queryByRole('button', { name: /Connect with Stripe|Continue Stripe|onboarding link|Email link/ })).toBeNull()
    answers[`POST ${API}/stripe/sync`] = () => ok({ ...HOST, ...NOT_READY })
    await press(button('Refresh status'))
    expect(calls).toEqual([['POST', `${API}/stripe/sync`, null]])
    expect(text()).toContain('Finish Stripe onboarding')
  })

  it('links to the host\'s own Stripe account', async () => {
    await open()
    const link = screen.getByRole('link', { name: /View in Stripe/ })
    expect(link.getAttribute('href')).toBe('https://dashboard.stripe.com/connect/accounts/acct_madeup')
    expect(link.getAttribute('rel')).toBe('noopener noreferrer')
  })

  it('Connect with Stripe asks once and goes to the address Stripe gave', async () => {
    await open({ ...NOT_READY, stripe_connected_account_id: null })
    expect(screen.queryByRole('button', { name: 'Refresh status' })).toBeNull()
    answers[`POST ${API}/stripe/connect`] = () => ok({ url: 'https://connect.example.test/start' })
    await press(button(/Connect with Stripe/))
    await press(button(/Connect with Stripe/)) // still leaving
    expect(calls).toEqual([['POST', `${API}/stripe/connect`, null]])
    expect(window.location.href).toBe('https://connect.example.test/start')
  })

  it('a refused connect says why and goes nowhere', async () => {
    await open(NOT_READY)
    answers[`POST ${API}/stripe/connect`] = () => no('Stripe is not set up.')
    await press(button(/Continue Stripe onboarding/))
    expect(text()).toContain('Stripe is not set up.')
    expect(window.location.href).toBe('here')
  })

  it('makes a link for the host and copies it', async () => {
    await open(NOT_READY)
    const writeText = vi.fn(async () => {})
    vi.stubGlobal('navigator', { clipboard: { writeText } })
    answers[`POST ${API}/onboarding-link`] = () => ok({ url: 'https://crm.example.test/host-connect/t' })
    await press(button('Get onboarding link for the host'))
    expect(calls).toEqual([['POST', `${API}/onboarding-link`, null]])
    expect(screen.getByLabelText('Host onboarding link').value).toBe('https://crm.example.test/host-connect/t')
    await press(button('Copy'))
    expect(writeText).toHaveBeenCalledWith('https://crm.example.test/host-connect/t')
    expect(calls).toHaveLength(1)
  })

  it('emails the link once, only when the host has an address', async () => {
    await open(NOT_READY)
    answers[`POST ${API}/onboarding-link/send`] = () => ok({ sentTo: 'events@example.test' })
    await press(button('Email link to host'))
    expect(calls).toEqual([['POST', `${API}/onboarding-link/send`, null]])
    expect(text()).toContain('Onboarding link emailed to events@example.test.')
    cleanup()
    await open({ ...NOT_READY, email: null })
    expect(screen.queryByRole('button', { name: 'Email link to host' })).toBeNull()
  })

  it('a host paid by Revolut has no Stripe buttons at all', async () => {
    await open({ payment_provider: 'revolut', stripe_connected_account_id: null })
    expect(text()).toContain('This host settles via Revolut')
    expect(screen.queryByRole('button', { name: /Stripe|Refresh status|onboarding/ })).toBeNull()
  })
})

describe('revenue', () => {
  it('shows the figures as the server gave them', async () => {
    await open()
    for (const t of ['€90.00', '€4.50', '€85.50', '€10.00', '€80.00', 'Pier 5k', '3 paid tickets']) expect(text()).toContain(t)
    expect(screen.queryByText('Disputed')).toBeNull()
  })

  it('shows disputed money only when there is some', async () => {
    answers[`GET ${API}/revenue`] = () => ok({ ...REVENUE, totals: { ...REVENUE.totals, disputed_cents: 500 } })
    await open()
    expect(screen.getByText('Disputed')).toBeTruthy()
    expect(text()).toContain('€5.00')
    expect(text()).toContain('net collected after refunds and disputes €80.00')
  })

  it('no sales says so', async () => {
    answers[`GET ${API}/revenue`] = () => ok({ ...REVENUE, totals: { ...REVENUE.totals, paidCount: 0 }, perEvent: [] })
    await open()
    expect(text()).toContain('No ticket sales yet.')
  })
})

describe('host details', () => {
  it('saves the four fields once, trimmed, with the fees in whole cents', async () => {
    await open()
    answers[`PATCH ${API}`] = (body) => ok({ ...HOST, ...body })
    type(screen.getByLabelText(/^Name/), '  Harbour Runs Ltd ')
    type(screen.getByLabelText('Email'), ' ')
    type(screen.getByLabelText(/Booking fee per ticket/), '2.35')
    type(screen.getByLabelText(/Venue hire fee per event/), '')
    await submit(screen.getByLabelText(/^Name/))
    expect(calls).toEqual([['PATCH', API, { name: 'Harbour Runs Ltd', email: null, platform_fee_cents: 235, venue_hire_fee_cents: 0 }]])
    expect(text()).toContain('Saved.')
    expect(screen.getByRole('heading', { name: 'Harbour Runs Ltd' })).toBeTruthy()
  })

  it.each([['19.99', 1999], ['0.29', 29], ['1.005', 100], ['250', 25000]])('rounds %s to %i cents', async (typed, cents) => {
    await open()
    answers[`PATCH ${API}`] = (body) => ok({ ...HOST, ...body })
    type(screen.getByLabelText(/Booking fee per ticket/), typed)
    await submit(screen.getByLabelText(/^Name/))
    expect(calls[0][2].platform_fee_cents).toBe(cents)
  })

  it('sends nothing without a name, and nothing twice', async () => {
    await open()
    type(screen.getByLabelText(/^Name/), '  ')
    await submit(screen.getByLabelText(/^Name/))
    expect(calls).toEqual([])
    type(screen.getByLabelText(/^Name/), 'New name')
    answers[`PATCH ${API}`] = never
    await submit(screen.getByLabelText(/^Name/))
    await submit(screen.getByLabelText(/^Name/))
    expect(calls).toHaveLength(1)
  })

  it('a refused save says why and keeps what was typed', async () => {
    await open()
    answers[`PATCH ${API}`] = () => no('That name is taken.', 409)
    type(screen.getByLabelText(/^Name/), 'Taken')
    type(screen.getByLabelText(/Venue hire fee per event/), '99.50')
    await submit(screen.getByLabelText(/^Name/))
    expect(text()).toContain('That name is taken.')
    expect(screen.getByLabelText(/^Name/).value).toBe('Taken')
    expect(screen.getByLabelText(/Venue hire fee per event/).value).toBe('99.50')
  })

  it('removing the saved card reads the host again but leaves half-typed details alone', async () => {
    await open({ hire_card_last4: '4242', hire_card_brand: 'visa' })
    type(screen.getByLabelText(/^Name/), 'Half typed')
    answers[`DELETE ${API}/hire-card`] = () => ok({})
    answers[`GET ${API}`] = () => ok(HOST)
    await pressAndAnswer(button('Remove card'), true)
    expect(calls).toEqual([['DELETE', `${API}/hire-card`, null]])
    expect(reads.filter((u) => u === API)).toHaveLength(2)
    expect(text()).toContain('No card on file')
    expect(screen.getByLabelText(/^Name/).value).toBe('Half typed')
  })
})

describe('sender defaults', () => {
  it('saves its four fields once; a blank one is cleared', async () => {
    await open()
    answers[`PATCH ${API}`] = (body) => ok({ ...HOST, ...body })
    type(screen.getAllByPlaceholderText('Harbour Runs').at(-1), ' Harbour team ')
    await submit(button('Save sender defaults'))
    expect(calls).toEqual([['PATCH', API, {
      sender_email: 'hello@example.test', sender_name: 'Harbour team', reply_to_email: null, postmark_stream_id: 'harbour',
    }]])
  })

  it('a refused save names the reason and keeps what was typed', async () => {
    await open()
    answers[`PATCH ${API}`] = () => json({ success: false, error: 'Invalid', issues: [{ message: 'That stream is shared.' }] }, 400)
    type(screen.getByPlaceholderText('colm-events'), 'broadcast')
    await submit(button('Save sender defaults'))
    expect(calls).toHaveLength(1)
    expect(text()).toContain('That stream is shared.')
    expect(screen.getByPlaceholderText('colm-events').value).toBe('broadcast')
  })
})

describe('email sending', () => {
  const STATE = {
    domain: 'harbour-runs.mail.example.test', sender_email: 'hello@harbour-runs.mail.example.test', slug: 'harbour-runs', verified: true,
    records: [{ purpose: 'DKIM', type: 'TXT', name: 'pm._domainkey', value: 'k=rsa' }],
  }

  it('provisions with the label and the name, once', async () => {
    await open()
    expect(calls).toEqual([])
    answers[`POST ${API}/email-domain`] = () => ok({ ...STATE, verified: false })
    await press(button('Provision sending domain'))
    expect(calls).toEqual([['POST', `${API}/email-domain`, { label: 'harbour-runs', sender_name: 'Harbour' }]])
    expect(text()).toContain('k=rsa')
    expect(screen.queryByRole('button', { name: 'Disable sending' })).toBeNull()
  })

  it('a refused provision says why and keeps the label', async () => {
    await open()
    answers[`POST ${API}/email-domain`] = () => no('That label is taken.')
    type(screen.getByLabelText('Subdomain label'), 'harbour-two')
    await press(button('Provision sending domain'))
    expect(text()).toContain('That label is taken.')
    expect(screen.getByLabelText('Subdomain label').value).toBe('harbour-two')
  })

  it('a provisioned host reads its state once; Verify sends an empty body', async () => {
    answers[`POST ${API}/email-domain`] = () => ok(STATE)
    await open({ postmark_domain_id: 7 })
    expect(calls).toEqual([['POST', `${API}/email-domain`, null]])
    answers[`POST ${API}/email-domain/verify`] = () => ok({ ...STATE, verified: false })
    await press(button('Verify'))
    expect(calls[1]).toEqual(['POST', `${API}/email-domain/verify`, {}])
    expect(text()).toMatch(/Not verified/)
  })

  it('Disable sending asks first; no sends nothing, yes sends the switch once and keeps the records', async () => {
    answers[`POST ${API}/email-domain`] = () => ok(STATE)
    answers[`POST ${API}/email-domain/verify`] = () => ok({ verified: false, records: [] })
    await open({ postmark_domain_id: 7 })
    const asked = await pressAndAnswer(button('Disable sending'), false)
    expect(asked).toMatch(/Disable sending for this host/)
    expect(asked).toMatch(/campaigns will be blocked until you verify the domain again/)
    expect(calls).toHaveLength(1)
    await pressAndAnswer(button('Disable sending'), true)
    expect(calls.slice(1)).toEqual([['POST', `${API}/email-domain/verify`, { verified: false }]])
    expect(text()).toContain('k=rsa')
  })
})

describe('the two back-fills', () => {
  const RESULT = { scanned: 9, matched: 8, stamped: 7, updated: 6, skipped: 1, errors: [], dry: true }

  it('show only to an organisation admin', async () => {
    await open()
    expect(screen.queryByRole('button', { name: /backfill/i })).toBeNull()
    cleanup()
    await open({}, { canBackfill: true })
    expect(screen.getAllByRole('button', { name: /backfill/i })).toHaveLength(2)
    cleanup()
    await open({ stripe_connected_account_id: null }, { canBackfill: true })
    expect(screen.queryByRole('button', { name: 'Preview fee backfill' })).toBeNull()
  })

  it('campaign events: a preview always comes first, then a yes, then one run', async () => {
    await open({}, { canBackfill: true })
    expect(screen.queryByRole('button', { name: 'Run backfill' })).toBeNull()
    answers[`POST ${API}/backfill-campaign-events?dry=1`] = () => ok(RESULT)
    answers[`POST ${API}/backfill-campaign-events?dry=0`] = () => ok({ ...RESULT, dry: false })
    await press(button('Backfill Postmark events (preview)'))
    expect(text()).toMatch(/Scanned 9 · matched 8 · stamped 7 · updated 6 · skipped 1 · errors 0 \(preview\)/)
    await pressAndAnswer(button('Run backfill'), false)
    expect(calls).toHaveLength(1)
    await pressAndAnswer(button('Run backfill'), true)
    expect(calls).toEqual([
      ['POST', `${API}/backfill-campaign-events?dry=1`, null],
      ['POST', `${API}/backfill-campaign-events?dry=0`, null],
    ])
    expect(text()).toMatch(/errors 0(?! \(preview)/)
  })

  it('Stripe fees: store shows only after a preview that found some, asks, and runs once', async () => {
    const page = { outstanding: 2, scanned: 2, readable: 2, written: 0, unreadable: 0, amount_total_cents: 5000, fee_total_cents: 100, done: true }
    await open({}, { canBackfill: true })
    expect(screen.queryByRole('button', { name: 'Store fees' })).toBeNull()
    answers[`POST ${API}/backfill-stripe-fees?dry=1`] = () => ok({ ...page, readable: 0 })
    await press(button('Preview fee backfill'))
    expect(screen.queryByRole('button', { name: 'Store fees' })).toBeNull()
    answers[`POST ${API}/backfill-stripe-fees?dry=1`] = () => ok(page)
    await press(button('Preview fee backfill'))
    expect(text()).toContain('fees €1.00 on €50.00 taken')
    answers[`POST ${API}/backfill-stripe-fees?dry=0`] = () => ok({ ...page, written: 2 })
    await pressAndAnswer(button('Store fees'), false)
    expect(calls).toHaveLength(2)
    await pressAndAnswer(button('Store fees'), true)
    expect(calls).toHaveLength(3)
    expect(calls[2]).toEqual(['POST', `${API}/backfill-stripe-fees?dry=0`, null])
    expect(text()).toContain('stored 2')
    expect(screen.queryByRole('button', { name: 'Store fees' })).toBeNull()
  })
})

describe('host portal', () => {
  it('invites the host once, with no body, then reads the people again', async () => {
    await open()
    answers[`POST ${API}/invite`] = () => ok({ sentTo: 'events@example.test' })
    await press(button('Invite to portal'))
    expect(calls).toEqual([['POST', `${API}/invite`, null]])
    expect(text()).toContain('Invite sent to events@example.test.')
    expect(reads.filter((u) => u.endsWith('/link-staff'))).toHaveLength(2)
  })

  it('cannot invite a host with no address', async () => {
    await open({ email: null })
    expect(button('Invite to portal').disabled).toBe(true)
    expect(text()).toContain('Add an email above first.')
  })

  it('opens the portal as the person signed in, by a full page load', async () => {
    await open()
    answers[`POST ${API}/impersonate`] = () => ok({})
    await press(button('Open host portal'))
    expect(calls).toEqual([['POST', `${API}/impersonate`, null]])
    expect(window.location.href).toBe('/host')
  })

  it('invites a member by address and clears the box; a refused one keeps it', async () => {
    await open()
    const box = screen.getByLabelText('Email to invite as a portal member')
    await press(button('Invite member'))
    expect(calls).toEqual([])
    type(box, ' kim@example.test ')
    answers[`POST ${API}/invite`] = () => no('Already a member.')
    await press(button('Invite member'))
    expect(text()).toContain('Already a member.')
    expect(box.value).toBe('kim@example.test')
    answers[`POST ${API}/invite`] = () => ok({})
    await press(button('Invite member'))
    expect(calls).toEqual(Array(2).fill(['POST', `${API}/invite`, { email: 'kim@example.test' }]))
    expect(box.value).toBe('')
    expect(text()).toContain('Invite sent to kim@example.test.')
  })

  it('links a staff login the same way', async () => {
    await open()
    const box = screen.getByLabelText('Staff email to link')
    type(box, 'lee@example.test ')
    answers[`POST ${API}/link-staff`] = () => no('Not on the team.')
    await press(button('Link staff login'))
    expect(text()).toContain('Not on the team.')
    expect(box.value).toBe('lee@example.test')
    answers[`POST ${API}/link-staff`] = () => ok({})
    await press(button('Link staff login'))
    expect(calls).toEqual(Array(2).fill(['POST', `${API}/link-staff`, { email: 'lee@example.test' }]))
    expect(box.value).toBe('')
  })

  it('unlinks the person pressed, once, and reads the list again', async () => {
    await open()
    expect(text()).toContain('Robin Example')
    answers[`DELETE ${API}/link-staff`] = () => ok({})
    answers[`GET ${API}/link-staff`] = () => ok([MEMBERS[0]])
    await press(screen.getAllByRole('button', { name: /^Unlink/ })[1])
    expect(calls).toEqual([['DELETE', `${API}/link-staff`, { auth_user_id: 'u2' }]])
    expect(text()).not.toContain('sam@example.test')
  })
})

describe('deleting the host', () => {
  it('asks first, naming the host; no sends nothing', async () => {
    await open()
    const asked = await pressAndAnswer(button('Delete host'), false)
    expect(asked).toMatch(/Delete Harbour Runs\?/)
    expect(asked).toMatch(/events currently assigned to them will switch back/)
    expect(asked).toMatch(/Their Stripe account is not affected/)
    expect(calls).toEqual([])
  })

  it('yes sends one delete and goes to the list', async () => {
    await open()
    answers[`DELETE ${API}`] = () => ok({})
    await pressAndAnswer(button('Delete host'), true)
    expect(calls).toEqual([['DELETE', API, null]])
    expect(window.location.href).toBe('/settings/hosts')
  })

  it('a refused delete says why and stays', async () => {
    await open()
    answers[`DELETE ${API}`] = () => no('This host has fees outstanding.', 409)
    await pressAndAnswer(button('Delete host'), true)
    expect(text()).toContain('This host has fees outstanding.')
    expect(window.location.href).toBe('here')
  })
})

describe('what could not be read, and answers that never came', () => {
  it('sales and people that could not be read say so, never "none yet", and can be read again', async () => {
    answers[`GET ${API}/revenue`] = () => no('x', 500)
    answers[`GET ${API}/link-staff`] = () => no('x', 500)
    await open()
    expect(text()).toContain("This host's ticket sales could not be loaded")
    expect(text()).toContain('The portal members could not be loaded.')
    expect(text()).not.toMatch(/No ticket sales yet|No portal members yet/)
    answers[`GET ${API}/revenue`] = () => ok(REVENUE)
    answers[`GET ${API}/link-staff`] = () => ok(MEMBERS)
    for (const b of screen.getAllByRole('button', { name: 'Try again' })) await press(b)
    expect(text()).toContain('3 paid tickets')
    expect(text()).toContain('Robin Example')
  })

  it('a sending domain that could not be read is not called blocked', async () => {
    answers[`POST ${API}/email-domain`] = () => no('Postmark is down.', 502)
    await open({ postmark_domain_id: 7 })
    expect(text()).toContain('not known whether sending is on. Postmark is down.')
    expect(text()).not.toContain('sending blocked')
  })

  it.each(['drops', 'crashes'])('a save whose answer %s is "not known" and keeps what was typed', async (how) => {
    await open()
    type(screen.getByLabelText(/Booking fee per ticket/), '2.50')
    answers[`PATCH ${API}`] = () => {
      if (how === 'drops') throw new TypeError('Failed to fetch')
      return no('Something went wrong. Try again.', 500)
    }
    await submit(screen.getByLabelText(/Booking fee per ticket/))
    expect(text()).toContain('not known whether this went through')
    expect(screen.getByLabelText(/Booking fee per ticket/).value).toBe('2.50')
  })

  it('an invite whose answer never came asks to check before a second email', async () => {
    await open()
    type(screen.getByLabelText('Email to invite as a portal member'), 'kim@example.test')
    answers[`POST ${API}/invite`] = () => { throw new TypeError('Failed to fetch') }
    await press(button('Invite member'))
    expect(text()).toContain('Ask them whether the email came before inviting them again.')
    expect(screen.getByLabelText('Email to invite as a portal member').value).toBe('kim@example.test')
  })
})
