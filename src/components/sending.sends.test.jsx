// @vitest-environment jsdom
//
// LOOK.6: the exact request behind every press on the sending screens, pinned
// before their layout changed. These message real customers: one yes is one
// send, No sends nothing, and an answer that never came is "not known".
// Made-up values only.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, cleanup, fireEvent, screen, act, within } from '@testing-library/react'

const nav = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }))
vi.mock('next/navigation', () => ({ useRouter: () => nav }))
vi.mock('@/components/AudienceBuilder', () => ({ default: () => null }))

import CampaignEditor from './CampaignEditor.jsx'
import WABroadcastEditor from './WABroadcastEditor.jsx'
import CampaignDetail from './CampaignDetail.jsx'
import CampaignApproveForm from './CampaignApproveForm.jsx'
import UnifiedSendComposer from './communications/UnifiedSendComposer.jsx'
import NewEmailPicker from './communications/NewEmailPicker.jsx'
import EmailImageUploader from '@/app/communications/email-images/upload/EmailImageUploader.jsx'

const NOT_KNOWN = /not known/i
const CHECK_SENT = /check Sent before trying again/i
const NOW = new Date('2026-06-10T09:00:00.000Z')

let calls, answers, asked, yes, lastBody
const json = (status, body) => ({ ok: status < 400, status, headers: new Headers({ 'content-type': 'application/json' }), json: async () => body })
const LOST = new TypeError('Failed to fetch')
// What a gateway gives when the server never answered it.
const GATEWAY = { ok: false, status: 504, headers: new Headers({ 'content-type': 'text/plain' }), json: async () => { throw new SyntaxError('not JSON') }, text: async () => 'An error occurred' }
const writes = () => calls.filter((c) => c.method !== 'GET' && !/preview|audience-count|contacts\/search/.test(c.url))
const sent = () => writes().map((c) => `${c.method} ${c.url}`)

beforeEach(() => {
  calls = []; answers = {}; asked = []; yes = true; lastBody = null
  vi.clearAllMocks()
  vi.useFakeTimers({ now: NOW, shouldAdvanceTime: true })
  vi.stubGlobal('fetch', vi.fn(async (url, init = {}) => {
    const method = init.method || 'GET'
    lastBody = init.body
    calls.push({ method, url: String(url), body: typeof init.body === 'string' ? JSON.parse(init.body) : init.body === undefined ? undefined : '(form)' })
    let a = answers[`${method} ${url}`]
    if (Array.isArray(a)) a = a.length > 1 ? a.shift() : a[0]
    if (a instanceof Error) throw a
    if (a) return a
    if (/campaigns\/[^/]+\/preview/.test(url)) return json(200, { success: true, audience_count: 312 })
    if (/audience-count/.test(url)) return json(200, { success: true, count: 40, reachable: 31, excluded: { no_number: 9 } })
    if (/send-quiet-hours/.test(url)) return json(200, { success: true, data: { enabled: false } })
    if (/contacts\/segments/.test(url)) return json(200, { success: true, segments: [] })
    return json(200, { success: true, data: { id: 'new-1', status: 'draft' }, broadcast: { id: 'wb-new', send_window_tz: 'Europe/Dublin' } })
  }))
  vi.spyOn(window, 'confirm').mockImplementation((q) => { asked.push(q); return yes })
})
afterEach(async () => { await settle(); cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

const settle = async (ms = 0) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms) }) }
const show = async (ui, ms = 0) => { const out = render(ui); await settle(ms); return out }
// Presses a button; answers the question that follows with `yes`, whichever
// way it is asked. The confirm button is always the dialog's last.
const press = async (name, times = 1) => {
  const b = typeof name === 'string' || name instanceof RegExp ? screen.getAllByRole('button', { name }).at(-1) : name
  for (let i = 0; i < times; i++) fireEvent.click(b)
  await settle()
  const dialog = screen.queryByRole('dialog')
  if (dialog) {
    asked.push(dialog.textContent)
    const buttons = within(dialog).getAllByRole('button')
    const pick = yes ? buttons.at(-1) : buttons[0]
    for (let i = 0; i < times; i++) fireEvent.click(pick)
    await settle()
  }
}
const type = (el, value) => fireEvent.change(el, { target: { value } })

// ── Email: the full editor ─────────────────────────────────────────
const FILTER = { logic: 'and', filters: [{ field: 'gender', op: 'eq', value: 'female' }] }
const CAMPAIGN = {
  id: 'c1', name: 'June open day', subject: 'Come and see', preview_text: 'Free', status: 'draft', location_id: 'loc-1',
  from_name: 'Riverside', from_email: 'hello@example.test', reply_to: 'desk@example.test', html_content: '<p>Hi {{first_name}}</p>', design_json: null,
  audience_filter: FILTER, postmark_stream: 'broadcast', resend_enabled: true, resend_wait_hours: 48, resend_subject: 'Still time',
}
const CAMPAIGN_BODY = {
  name: 'June open day', subject: 'Come and see', preview_text: 'Free', from_name: 'Riverside', from_email: 'hello@example.test', reply_to: 'desk@example.test',
  design_json: null, html_content: '<p>Hi {{first_name}}</p>', audience_filter: FILTER, postmark_stream: 'broadcast',
  ab_subject_b: null, ab_test_pct: 10, ab_wait_hours: 4, resend_enabled: true, resend_wait_hours: 48, resend_subject: 'Still time',
}
const SAVE = { method: 'PUT', url: '/api/communications/campaigns/c1', body: CAMPAIGN_BODY }
const editor = (over = {}, ms = 500) => show(<CampaignEditor campaign={{ ...CAMPAIGN, ...over }} locationId="loc-1" locationTimeZone="Europe/Dublin" userId="u1" />, ms)

describe('email editor', () => {
  it('opening it writes nothing', async () => {
    await editor()
    expect(writes()).toEqual([])
  })

  it('Save sends the whole draft, and a failed save keeps what was typed', async () => {
    await editor()
    await press('Save')
    expect(writes()).toEqual([SAVE])
    answers['PUT /api/communications/campaigns/c1'] = json(500, { success: false, error: 'The save did not work' })
    type(screen.getByDisplayValue('June open day'), 'Renamed')
    await press('Save')
    expect(writes()[1].body.name).toBe('Renamed')
    expect(screen.getByText('The save did not work')).toBeTruthy()
    expect(screen.getByDisplayValue('Renamed')).toBeTruthy()
  })

  it('Send asks with the counted number, saves, then sends once, with no body', async () => {
    await editor()
    await press('Send Campaign')
    expect(asked).toHaveLength(1)
    expect(asked[0]).toMatch(/Send this campaign to 312 contacts\?.*This cannot be undone\./)
    expect(writes()).toEqual([SAVE, { method: 'POST', url: '/api/campaigns/c1/send', body: undefined }])
  })

  it('No sends nothing and saves nothing', async () => {
    yes = false
    await editor()
    await press('Send Campaign')
    expect(asked).toHaveLength(1)
    expect(writes()).toEqual([])
  })

  it('a double press sends once', async () => {
    let release
    answers['POST /api/campaigns/c1/send'] = new Promise((r) => { release = () => r(json(200, { success: true })) })
    await editor()
    await press('Send Campaign')
    const again = screen.queryByRole('button', { name: /Send Campaign|Queueing/ })
    if (again) fireEvent.click(again)
    await settle()
    expect(sent().filter((s) => s.endsWith('/send'))).toHaveLength(1)
    release()
    answers['GET /api/communications/campaigns/c1'] = json(200, { success: true, data: { status: 'queued' } })
    await settle(10)
    expect(screen.queryByRole('button', { name: /Send Campaign|Queueing/ })).toBeNull()
  })

  it('a save that failed is never sent', async () => {
    answers['PUT /api/communications/campaigns/c1'] = json(409, { success: false, error: 'It has already gone out', data: { status: 'sent' } })
    await editor()
    await press('Send Campaign')
    expect(sent()).toEqual(['PUT /api/communications/campaigns/c1'])
  })

  it('Schedule posts the picked time as an instant, once, and No posts nothing', async () => {
    await editor()
    fireEvent.click(screen.getByRole('button', { name: 'Schedule' }))
    type(document.querySelector('input[type="datetime-local"]'), '2026-06-20T18:30')
    yes = false
    await press('Schedule')
    expect(writes()).toEqual([])
    yes = true
    await press('Schedule')
    const iso = new Date(2026, 5, 20, 18, 30).toISOString()
    expect(writes()).toEqual([SAVE, { method: 'POST', url: '/api/communications/campaigns/c1/schedule', body: { scheduled_at: iso } }])
    expect(asked[1]).toContain('June open day')
    expect(asked[1]).toContain(new Date(iso).toLocaleString('en-IE'))
  })

  it('a time that has passed is not scheduled or asked about', async () => {
    await editor()
    fireEvent.click(screen.getByRole('button', { name: 'Schedule' }))
    type(document.querySelector('input[type="datetime-local"]'), '2026-06-01T10:00')
    await press('Schedule')
    expect(asked).toEqual([])
    expect(writes()).toEqual([])
    expect(screen.getByText('Scheduled time must be in the future.')).toBeTruthy()
  })

  it('Send test saves first, then goes to the typed address or, left blank, to nobody named', async () => {
    await editor()
    fireEvent.click(screen.getByRole('button', { name: /Send test/ }))
    await press(/^Send$/)
    expect(writes()).toEqual([SAVE, { method: 'POST', url: '/api/campaigns/c1/send-test', body: {} }])
    type(document.querySelector('input[type="email"]'), 'me@example.test')
    await press(/^Send$/)
    expect(writes().at(-1).body).toEqual({ to: 'me@example.test' })
  })

  it.each([
    ['scheduled', 'Unschedule'], ['queued', 'Cancel'], ['sending', 'Cancel'],
  ])('stopping a %s campaign asks, then posts to stop', async (status, label) => {
    answers['GET /api/communications/campaigns/c1'] = json(200, { success: true, data: { status, total_sent: 4, total_recipients: 9 } })
    await editor({ status })
    yes = false
    await press(label)
    expect(writes()).toEqual([])
    yes = true
    await press(label)
    expect(asked[1]).toMatch(/Stop this campaign\?.*Already-sent emails cannot be unsent\./)
    expect(writes()).toEqual([{ method: 'POST', url: '/api/communications/campaigns/c1/stop', body: undefined }])
  })

  it('deleting asks by name, then deletes', async () => {
    await editor()
    yes = false
    await press(screen.getByTestId('campaign-delete'))
    expect(writes()).toEqual([])
    yes = true
    await press(screen.getByTestId('campaign-delete'))
    expect(asked[1]).toMatch(/Delete .June open day.\?.*can't be undone/)
    expect(writes()).toEqual([{ method: 'DELETE', url: '/api/communications/campaigns/c1', body: undefined }])
    expect(nav.push).toHaveBeenCalledWith('/communications/sent')
  })
})

// ── WhatsApp: the broadcast page ───────────────────────────────────
const TEMPLATES = [{ id: 't1', name: 'june_offer', language: 'en', category: 'MARKETING', components: [{ type: 'BODY', text: 'Hi {{1}}, come in.' }] }]
const BROADCAST = {
  id: 'b1', name: 'June offer', status: 'draft', template_id: 't1', variable_mapping: { 1: 'first_name' }, header_media_url: null,
  audience_filter: FILTER, delivery_mode: 'blast', whatsapp_broadcast_recipients: [],
}
const WA_SAVE = {
  method: 'PUT', url: '/api/whatsapp/broadcasts/b1',
  body: { name: 'June offer', template_id: 't1', variable_mapping: { 1: 'first_name' }, header_media_url: null, audience_filter: FILTER, location_id: 'loc-1', created_by: 'u1' },
}
const broadcast = (over = {}, props = {}) => show(<WABroadcastEditor broadcast={{ ...BROADCAST, ...over }} templates={TEMPLATES} locationId="loc-1" locationTimeZone="Europe/Dublin" userId="u1" {...props} />, 500)

// TPLLOCK.1 — an approved template's own date: a second question, never a block.
describe('a template email past its date', () => {
  const LATE = json(409, { success: false, code: 'template_date', error: 'This email says the offer ends at 18:00.' })
  const answerNext = async (i) => { const bs = within(screen.getByRole('dialog')).getAllByRole('button'); fireEvent.click(bs.at(i)); await settle() }
  const posts = (path) => writes().filter((c) => c.url.endsWith(path)).map((c) => c.body)

  it('Send shows the sentence, and sends again only on a yes', async () => {
    answers['POST /api/campaigns/c1/send'] = [LATE, json(200, { success: true })]
    await editor()
    await press('Send Campaign')
    expect(screen.getByRole('dialog').textContent).toContain('the offer ends at 18:00')
    expect(posts('/send')).toEqual([undefined])
    await answerNext(-1)
    expect(posts('/send')).toEqual([undefined, { confirm_template_date: true }])
  })
  it('No leaves it unsent, with the button ready', async () => {
    answers['POST /api/campaigns/c1/send'] = LATE
    await editor()
    await press('Send Campaign')
    await answerNext(0)
    expect(posts('/send')).toHaveLength(1)
    expect(screen.getByRole('button', { name: 'Send Campaign' }).disabled).toBe(false)
  })
  it('Schedule asks too', async () => {
    answers['POST /api/communications/campaigns/c1/schedule'] = [LATE, json(200, { success: true, data: {} })]
    await editor()
    await openSchedule()
    await press('Schedule')
    await answerNext(-1)
    expect(posts('/schedule').map((b) => b.confirm_template_date)).toEqual([undefined, true])
  })
  it('so does Try again on a failed one', async () => {
    answers['POST /api/campaigns/c1/send'] = [LATE, json(200, { success: true })]
    await detail({ status: 'failed' })
    await press('Try again')
    await answerNext(-1)
    expect(posts('/send')).toEqual([undefined, { confirm_template_date: true }])
  })
})

describe('WhatsApp broadcast page', () => {
  it('opening it writes nothing; Save sends the whole draft', async () => {
    await broadcast()
    expect(writes()).toEqual([])
    await press('Save')
    expect(writes()).toEqual([WA_SAVE])
  })

  it('Send asks, saves, then sends once with no body; No does neither', async () => {
    await broadcast()
    yes = false
    await press('Send Broadcast')
    expect(writes()).toEqual([])
    yes = true
    await press('Send Broadcast')
    expect(asked[1]).toMatch(/Send this broadcast\?.*This cannot be undone\./)
    expect(writes()).toEqual([WA_SAVE, { method: 'POST', url: '/api/whatsapp/broadcasts/b1/send', body: undefined }])
    fireEvent.click(screen.getByRole('button', { name: /Sending/ }))
    await settle()
    expect(writes()).toHaveLength(2)
  })

  it('scheduling for the time asked for saves, then schedules that instant', async () => {
    await broadcast({ requested_send_at: '2026-06-12T08:00:00.000Z', created_via: 'mcp' })
    yes = false
    await press(screen.getByTestId('wa-schedule-asked-time'))
    expect(writes()).toEqual([])
    yes = true
    await press(screen.getByTestId('wa-schedule-asked-time'))
    expect(asked[1]).toMatch(/Schedule this broadcast for Fri,? 12 Jun,? 09:00\?.*without another press/)
    expect(writes()).toEqual([WA_SAVE, { method: 'PUT', url: '/api/whatsapp/broadcasts/b1', body: { status: 'scheduled', scheduled_at: '2026-06-12T08:00:00.000Z' } }])
  })

  it('cancelling a schedule returns it to draft and clears the time', async () => {
    await broadcast({ status: 'scheduled', scheduled_at: '2026-06-12T08:00:00.000Z' })
    yes = false
    await press('Cancel schedule')
    expect(writes()).toEqual([])
    yes = true
    await press('Cancel schedule')
    expect(asked[1]).toMatch(/nothing will go out until you send or re-schedule it/)
    expect(writes()).toEqual([{ method: 'PUT', url: '/api/whatsapp/broadcasts/b1', body: { status: 'draft', scheduled_at: null } }])
  })

  const DRIP = { status: 'sending', delivery_mode: 'drip', daily_cap: 200, per_tick_max: 50, send_window_start: '09:00', send_window_end: '20:00', send_window_tz: 'Europe/Dublin' }
  it('a running drip: pause, resume, pacing, and cancel after a question', async () => {
    await broadcast(DRIP)
    await press('Pause')
    fireEvent.click(screen.getByRole('button', { name: 'Adjust pacing' }))
    const [cap, tick] = document.querySelectorAll('input[type="number"]')
    type(cap, '300'); type(tick, '')
    await press('Save')
    yes = false
    await press('Cancel')
    yes = true
    await press('Cancel')
    expect(asked[1]).toMatch(/Messages already sent stay sent, but no more will go out/)
    const url = '/api/whatsapp/broadcasts/b1'
    expect(writes()).toEqual([
      { method: 'POST', url: `${url}/pause`, body: { paused: true } },
      { method: 'PUT', url, body: { daily_cap: 300 } },
      { method: 'PUT', url, body: { status: 'cancelled' } },
    ])
    cleanup()
    await broadcast({ ...DRIP, paused_at: '2026-06-09T09:00:00Z' })
    await press('Resume')
    expect(writes().at(-1).body).toEqual({ paused: false })
  })

  it('Sign off posts the key of what is on the page', async () => {
    await broadcast({}, { signoff: { message: 'Needs a sign-off', canSignOff: true, signedOff: false, contentKey: 'key-1' } })
    await press('Sign off')
    expect(writes()).toEqual([{ method: 'POST', url: '/api/whatsapp/broadcasts/b1/sign-off', body: { content_key: 'key-1' } }])
  })
})

// ── WhatsApp: the send page ────────────────────────────────────────
const composer = async () => {
  await show(<UnifiedSendComposer locationId="loc-1" locationTimeZone="Europe/Dublin" canEmail templates={TEMPLATES} initialAudienceFilter={FILTER} />, 500)
  fireEvent.change(screen.getAllByRole('combobox').find((el) => el.querySelector('option[value="t1"]')), { target: { value: 't1' } })
  type(document.querySelector('input[list="wa-fields"]'), 'first_name')
  type(screen.getByPlaceholderText(/^WhatsApp — /), 'June note')
  await settle(500)
}
const mainButton = (name) => screen.getAllByRole('button', { name }).at(-1)
const CREATE = {
  method: 'POST', url: '/api/whatsapp/broadcasts',
  body: { name: 'June note', template_id: 't1', variable_mapping: { 1: 'first_name' }, audience_filter: FILTER, location_id: 'loc-1', delivery_mode: 'blast', handle_replies_manually: false },
}
const START = { method: 'POST', url: '/api/whatsapp/broadcasts/wb-new/send', body: {} }

describe('WhatsApp send page', () => {
  it('Send now creates one broadcast and starts it once, even pressed twice', async () => {
    await composer()
    expect(writes()).toEqual([])
    await press(mainButton('Send now'), 2)
    expect(writes()).toEqual([CREATE, START])
  })

  it('a drip carries its pace and hours', async () => {
    await composer()
    fireEvent.click(screen.getByRole('button', { name: 'Drip' }))
    await press(mainButton('Start drip'))
    expect(writes()).toEqual([{ ...CREATE, body: { ...CREATE.body, delivery_mode: 'drip', daily_cap: 500, send_window_start: '09:00', send_window_end: '20:00' } }, START])
  })

  it('a scheduled send is one request and never starts anything', async () => {
    await composer()
    fireEvent.click(screen.getAllByRole('button', { name: 'Schedule' })[0])
    type(document.querySelector('input[type="datetime-local"]'), '2026-06-20T18:30')
    await press(mainButton('Schedule'))
    expect(writes()).toEqual([{ ...CREATE, body: { ...CREATE.body, scheduled_at: new Date(2026, 5, 20, 18, 30).toISOString(), status: 'scheduled' } }])
  })

  it('with a count that could not be read, or of nobody, nothing can be sent', async () => {
    answers['POST /api/communications/audience-count'] = json(400, { success: false, error: 'That filter could not be read' })
    await composer()
    expect(screen.getByText('That filter could not be read')).toBeTruthy()
    expect(mainButton('Send now').disabled).toBe(true)
    cleanup()
    answers['POST /api/communications/audience-count'] = json(200, { success: true, count: 4, reachable: 0 })
    await composer()
    expect(mainButton('Send now').disabled).toBe(true)
    expect(writes()).toEqual([])
  })

  it('a refused send keeps the message and says why', async () => {
    answers['POST /api/whatsapp/broadcasts/wb-new/send'] = json(400, { success: false, error: 'The template was paused' })
    await composer()
    await press(mainButton('Send now'))
    expect(screen.getByText('The template was paused')).toBeTruthy()
    expect(screen.getByDisplayValue('June note')).toBeTruthy()
  })
})

// ── One sent email ─────────────────────────────────────────────────
const detail = (over = {}, props = {}) => show(<CampaignDetail campaign={{ ...CAMPAIGN, sent_at: '2026-06-09T09:00:00Z', resend_enabled: false, ...over }} locationId="loc-1" userId="u1" {...props} />)
const FIGURES = { source: 'recipients', recipients: 1250, sent: 1240, delivered: 1200, opened: 500, clicked: 40, bounced: 10, open_rate: 0.4, click_rate: 0.03, bounce_rate: 0.01 }

describe('one email', () => {
  it.each([
    ['scheduled', /Unschedule .June open day.\?.*go back to draft and will NOT send to 1,250 recipients\./],
    ['sending', /Stop .June open day.\?.*Sending to 1,250 recipients halts within a minute\. Already-sent emails cannot be unsent\./],
  ])('stopping while %s asks with the number, then posts once', async (status, question) => {
    await detail({ status }, { stats: FIGURES })
    yes = false
    await press(screen.getByTestId('campaign-cancel'))
    expect(writes()).toEqual([])
    yes = true
    await press(screen.getByTestId('campaign-cancel'))
    expect(asked[1]).toMatch(question)
    expect(writes()).toEqual([{ method: 'POST', url: '/api/communications/campaigns/c1/stop', body: undefined }])
  })

  it('trying a failed send again asks first, then sends once', async () => {
    await detail({ status: 'failed', last_error: 'The provider did not answer' })
    yes = false
    await press('Try again')
    expect(writes()).toEqual([])
    yes = true
    await press('Try again')
    expect(asked[1]).toMatch(/Try sending .June open day. again\?/)
    expect(writes()).toEqual([{ method: 'POST', url: '/api/campaigns/c1/send', body: undefined }])
  })

  it('cancelling the resend to people who did not open deletes it', async () => {
    await detail({ status: 'sent', resend_enabled: true })
    await press('Cancel resend')
    expect(writes()).toEqual([{ method: 'DELETE', url: '/api/campaigns/c1/resend', body: undefined }])
  })

  it('Duplicate posts once and opens the copy', async () => {
    await detail({ status: 'sent' })
    await press(/Duplicate/)
    expect(writes()).toEqual([{ method: 'POST', url: '/api/campaigns/c1/duplicate', body: undefined }])
    expect(nav.push).toHaveBeenCalledWith('/communications/sent/email/new-1?edit=1')
  })
})

// ── New email, approve, upload ─────────────────────────────────────
describe('new email, approving and pictures', () => {
  it('starting an email creates one draft, blank or from a template', async () => {
    await show(<NewEmailPicker locationId="loc-1" studioName="Riverside" templates={[{ id: 'e1', name: 'Welcome', subject: 'Hello' }]} audience={{ label: 'VIPs', filter: FILTER }} />)
    await press(/Welcome/)
    expect(writes()).toEqual([{ method: 'POST', url: '/api/communications/campaigns', body: { location_id: 'loc-1', name: 'Welcome', template_id: 'e1', audience_filter: FILTER } }])
    expect(nav.push).toHaveBeenCalledWith('/communications/sent/email/new-1?edit=1')
    cleanup()
    await show(<NewEmailPicker locationId="loc-1" />)
    await press(/^Blank/)
    expect(writes()[1].body).toEqual({ location_id: 'loc-1', name: 'Untitled email' })
  })

  it('approving posts once, saying the email was checked', async () => {
    await show(<CampaignApproveForm token="tok-1" label="Send to 12 people now" />)
    fireEvent.click(screen.getByRole('checkbox'))
    await press('Send to 12 people now', 2)
    expect(writes()).toEqual([{ method: 'POST', url: '/api/communications/campaigns/approve/tok-1', body: { email_seen: true } }])
  })

  it('a picture is posted to the studio as an image', async () => {
    vi.stubGlobal('createImageBitmap', async () => ({ width: 1, height: 1 }))
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
    answers['POST /api/landing-page-settings/media'] = json(200, { success: true, url: 'https://example.test/a.png' })
    await show(<EmailImageUploader locationId="loc-1" />)
    fireEvent.change(screen.getByTestId('email-image-input'), { target: { files: [new File(['x'], 'a.gif', { type: 'image/gif' }), new File(['x'], 'a.png', { type: 'image/png' })] } })
    await settle(100)
    expect(sent()).toEqual(['POST /api/landing-page-settings/media'])
    expect([...lastBody.keys()]).toEqual(['file', 'location_id', 'kind'])
    expect([lastBody.get('location_id'), lastBody.get('kind')]).toEqual(['loc-1', 'image'])
  })
})

// ── An answer that never came, and questions nobody can press by accident ──
const lostAt = (key) => Object.assign(answers, { [key]: LOST })
const alertText = () => screen.getAllByRole('alert').map((a) => a.textContent).join(' ')
const openSchedule = async () => {
  fireEvent.click(screen.getByRole('button', { name: 'Schedule' }))
  type(document.querySelector('input[type="datetime-local"]'), '2026-06-20T18:30')
}
const LOST_PRESSES = [
  ['email send', 'POST /api/campaigns/c1/send', async () => { await editor(); await press('Send Campaign') }],
  ['email schedule', 'POST /api/communications/campaigns/c1/schedule', async () => { await editor(); await openSchedule(); await press('Schedule') }],
  ['email stop', 'POST /api/communications/campaigns/c1/stop', async () => { await editor({ status: 'scheduled' }); await press('Unschedule') }],
  ['email delete', 'DELETE /api/communications/campaigns/c1', async () => { await editor(); await press(screen.getByTestId('campaign-delete')) }],
  ['broadcast send', 'POST /api/whatsapp/broadcasts/b1/send', async () => { await broadcast(); await press('Send Broadcast') }],
  ['broadcast unschedule', 'PUT /api/whatsapp/broadcasts/b1', async () => { await broadcast({ status: 'scheduled' }); await press('Cancel schedule') }],
  ['broadcast sign off', 'POST /api/whatsapp/broadcasts/b1/sign-off', async () => { await broadcast({}, { signoff: { message: 'm', canSignOff: true, contentKey: 'k' } }); await press('Sign off') }],
  ['drip pause', 'POST /api/whatsapp/broadcasts/b1/pause', async () => { await broadcast({ status: 'sending', delivery_mode: 'drip' }); await press('Pause') }],
  ['send page, creating', 'POST /api/whatsapp/broadcasts', async () => { await composer(); await press(mainButton('Send now')) }],
  ['send page, starting', 'POST /api/whatsapp/broadcasts/wb-new/send', async () => { await composer(); await press(mainButton('Send now')) }],
  ['stop from the report', 'POST /api/communications/campaigns/c1/stop', async () => { await detail({ status: 'sending' }); await press(screen.getByTestId('campaign-cancel')) }],
  ['try again', 'POST /api/campaigns/c1/send', async () => { await detail({ status: 'failed' }); await press('Try again') }],
  ['cancel resend', 'DELETE /api/campaigns/c1/resend', async () => { await detail({ status: 'sent', resend_enabled: true }); await press('Cancel resend') }],
  ['duplicate', 'POST /api/campaigns/c1/duplicate', async () => { await detail({ status: 'sent' }); await press(/Duplicate/) }],
  ['new email', 'POST /api/communications/campaigns', async () => { await show(<NewEmailPicker locationId="loc-1" />); await press(/^Blank/) }],
  ['approve', 'POST /api/communications/campaigns/approve/tok-1', async () => { await show(<CampaignApproveForm token="tok-1" label="Send to 12 people now" />); fireEvent.click(screen.getByRole('checkbox')); await press('Send to 12 people now') }],
]

describe('an answer that never came', () => {
  it.each(LOST_PRESSES)('%s: not known, check Sent, never failed or sent', async (_name, key, go) => {
    for (const lost of [LOST, GATEWAY]) {
      answers[key] = lost
      await go()
      expect(alertText()).toMatch(NOT_KNOWN)
      expect(alertText()).toMatch(CHECK_SENT)
      expect(alertText()).not.toMatch(/fail|could not/i)
      expect(screen.queryByRole('status', { name: /sent|scheduled/i })).toBeNull()
      expect(sent().filter((s) => s === key)).toHaveLength(1)
      cleanup()
      calls = []
    }
  })

  it('a lost test send points at the inbox, and a lost picture at the library', async () => {
    lostAt('POST /api/campaigns/c1/send-test')
    await editor()
    fireEvent.click(screen.getByRole('button', { name: /Send test/ }))
    await press(/^Send$/)
    expect(alertText()).toMatch(/not known whether the test was sent. Check the inbox before trying again/)
    cleanup()
    lostAt('POST /api/landing-page-settings/media')
    vi.stubGlobal('createImageBitmap', async () => ({ width: 1, height: 1 }))
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
    await show(<EmailImageUploader locationId="loc-1" />)
    fireEvent.change(screen.getByTestId('email-image-input'), { target: { files: [new File(['x'], 'a.png', { type: 'image/png' })] } })
    await settle(100)
    expect(screen.getByText(/not known whether it was added. Check the picture library/)).toBeTruthy()
  })

  it('a lost save keeps what was typed and never goes on to send', async () => {
    lostAt('PUT /api/communications/campaigns/c1')
    await editor()
    type(screen.getByDisplayValue('June open day'), 'Renamed')
    await press('Send Campaign')
    expect(alertText()).toMatch(NOT_KNOWN)
    expect(screen.getByDisplayValue('Renamed')).toBeTruthy()
    expect(sent()).toEqual(['PUT /api/communications/campaigns/c1'])
  })
})

describe('the question before a send', () => {
  it('never quotes a number that could not be counted, and quotes a real 0', async () => {
    yes = false
    answers['POST /api/campaigns/c1/preview'] = json(500, { success: false, error: 'It broke' })
    await editor()
    await press('Send Campaign')
    expect(asked[0]).toMatch(/could not be counted/)
    expect(asked[0]).not.toMatch(/\d/)
    cleanup()
    answers['POST /api/campaigns/c1/preview'] = json(200, { success: true, audience_count: 0 })
    await editor()
    await press('Send Campaign')
    expect(asked[1]).toMatch(/Send this campaign to 0 contacts\?/)
    expect(writes()).toEqual([])
  })

  it('Enter and Escape send nothing, and no button is ready to be pressed', async () => {
    await editor()
    fireEvent.click(screen.getByRole('button', { name: 'Send Campaign' }))
    await settle()
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getAllByRole('button')).not.toContain(document.activeElement)
    fireEvent.keyDown(document.activeElement, { key: 'Enter' })
    await settle()
    expect(writes()).toEqual([])
    fireEvent.keyDown(document.activeElement, { key: 'Escape' })
    await settle()
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(writes()).toEqual([])
  })

  it('a draft is not saved by itself while the question is open', async () => {
    await editor({}, 30_500)
    type(screen.getByDisplayValue('June open day'), 'Renamed')
    fireEvent.click(screen.getByRole('button', { name: 'Send Campaign' }))
    await settle(90_000)
    expect(writes()).toEqual([])
  })
})
