// @vitest-environment jsdom
//
// COMMS-DETAIL-FIX.1 / .3 — the WhatsApp send-detail body.
//
//  .1  The four stat cards read broadcast.total_*, while the failed-sends box
//      immediately below them counted recipient rows live. On the 30 Jun
//      broadcast that rendered "FAILED 0" directly above "Failed sends (22)".
//      Both now read the SAME display object, so the two can no longer
//      disagree by construction.
//
//  .3  The body kept an inner max-w-2xl (drip) / max-w-3xl (terminal) inside
//      CommsShell's content column, so the shared header rule did not line up
//      with the panels under it AND the page changed width the moment a drip
//      finished. Email and SMS both fill the column; WhatsApp now does too.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, cleanup, act, fireEvent, within } from '@testing-library/react'

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn(), back: vi.fn() }),
}))

import WABroadcastEditor from './WABroadcastEditor.jsx'

beforeEach(() => {
  cleanup()
  vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})))
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const SENT = {
  id: 'b1',
  name: 'WhatsApp — 30 Jun',
  status: 'sent',
  delivery_mode: 'bulk',
  // Deliberately stale, exactly as measured live.
  total_recipients: 12, total_sent: 12, total_delivered: 12, total_read: 12, total_failed: 0,
  whatsapp_broadcast_recipients: [],
}

// What the page now hands down: counted from whatsapp_broadcast_recipients.
const LIVE = {
  source: 'recipients',
  audience: 12, queued: 12, neverQueued: 0, stoppedShort: false,
  sent: 12, delivered: 2, read: 0, failed: 22,
}

// The headline number on the results card with this label.
function statCard(label) {
  return screen.getByText(label, { selector: 'div' }).previousElementSibling.textContent
}

describe('WABroadcastEditor — the cards cannot contradict the failure list', () => {
  it('shows the LIVE failed count on the Failed card, not the stored zero', () => {
    render(
      <WABroadcastEditor
        broadcast={SENT} templates={[]} locationId="loc-1" userId="u1"
        stats={LIVE}
        failedRecipients={[{ id: 'r1', error_message: 'Bad number', contacts: { name: 'Ann', phone: '+353871111111' } }]}
      />
    )
    expect(statCard('Failed')).toBe('22')
    expect(screen.getByText(/Failed sends \(22\)/)).toBeTruthy()
  })

  it('shows the LIVE delivered count, not the stored counter', () => {
    render(<WABroadcastEditor broadcast={SENT} templates={[]} locationId="loc-1" userId="u1" stats={LIVE} failedRecipients={[]} />)
    expect(statCard('Delivered')).toBe('2')
  })

  it('says out loud when the figures came from the stale counters instead', () => {
    render(
      <WABroadcastEditor
        broadcast={SENT} templates={[]} locationId="loc-1" userId="u1"
        stats={{ ...LIVE, source: 'counters' }} failedRecipients={[]}
      />
    )
    expect(screen.getByText(/stored counters/i)).toBeTruthy()
  })
})

describe('WABroadcastEditor — a cancelled broadcast states both figures', () => {
  const CANCELLED = { ...SENT, id: 'b2', status: 'cancelled', name: 'Consultation jun 28th', total_recipients: 3108 }
  const CANCELLED_STATS = {
    source: 'recipients',
    audience: 3108, queued: 1146, neverQueued: 1962, stoppedShort: true,
    sent: 976, delivered: 969, read: 400, failed: 170,
  }

  it('names the audience and the queued count separately, neither correcting the other', () => {
    render(<WABroadcastEditor broadcast={CANCELLED} templates={[]} locationId="loc-1" userId="u1" stats={CANCELLED_STATS} failedRecipients={[]} />)
    const note = screen.getByTestId('wa-cancelled-note').textContent
    expect(note).toMatch(/1,146/)
    expect(note).toMatch(/3,108/)
    expect(note).toMatch(/1,962/)
  })

  it('does not show the stopped-short note on a completed send', () => {
    render(<WABroadcastEditor broadcast={SENT} templates={[]} locationId="loc-1" userId="u1" stats={LIVE} failedRecipients={[]} />)
    expect(screen.queryByTestId('wa-cancelled-note')).toBeNull()
  })
})

// WAREPLIES.1 — what people did after the broadcast reached them.
describe('WABroadcastEditor — replies and opt-outs', () => {
  const COUNTS = { measured: 12, replied: 3, optedOut: 1, windowHours: 72, stillCounting: false }
  const show = (replies, broadcast = SENT) => render(
    <WABroadcastEditor broadcast={broadcast} templates={[]} locationId="loc-1" userId="u1" stats={LIVE} failedRecipients={[]} replies={replies} />
  )

  it('shows the two counts under the four cards', () => {
    show({ ok: true, tooLarge: false, counts: COUNTS })
    expect(statCard('Replied')).toBe('3')
    expect(statCard('Opted out')).toBe('1')
    const panel = screen.getByTestId('wa-reply-counts').textContent
    expect(panel).toMatch(/wrote back within 3 days/)
    expect(panel).toMatch(/stopped WhatsApp marketing within 3 days/)
    expect(panel).not.toMatch(/so far/)
  })

  it('says "so far" while people can still reply', () => {
    show({ ok: true, tooLarge: false, counts: { ...COUNTS, stillCounting: true } })
    expect(screen.getByTestId('wa-reply-counts').textContent).toMatch(/within 3 days, so far/)
  })

  it('shows a true zero as a zero', () => {
    show({ ok: true, tooLarge: false, counts: { ...COUNTS, replied: 0, optedOut: 0 } })
    expect(statCard('Replied')).toBe('0')
    expect(statCard('Opted out')).toBe('0')
  })

  it('shows them on a cancelled broadcast too', () => {
    show({ ok: true, tooLarge: false, counts: COUNTS }, { ...SENT, status: 'cancelled' })
    expect(statCard('Replied')).toBe('3')
  })

  it('says the counts are missing, and shows no number, when they could not be read', () => {
    show({ ok: false, tooLarge: false, counts: null })
    expect(screen.queryByTestId('wa-reply-counts')).toBeNull()
    expect(screen.getByTestId('wa-reply-counts-missing').textContent).toMatch(/could not be counted/)
  })

  it('says so when the broadcast is too large to count', () => {
    show({ ok: false, tooLarge: true, counts: null })
    expect(screen.getByTestId('wa-reply-counts-missing').textContent).toMatch(/not counted for a broadcast this large/)
  })

  it('shows nothing at all when nothing was measured or nothing was handed down', () => {
    show({ ok: true, tooLarge: false, counts: { ...COUNTS, measured: 0, replied: 0, optedOut: 0 } })
    expect(screen.queryByTestId('wa-reply-counts')).toBeNull()
    expect(screen.queryByTestId('wa-reply-counts-missing')).toBeNull()
    cleanup()
    show(null)
    expect(screen.queryByTestId('wa-reply-counts')).toBeNull()
    expect(screen.queryByTestId('wa-reply-counts-missing')).toBeNull()
  })
})

describe('WABroadcastEditor — body width matches the other two channels (.3)', () => {
  it('does not cap the terminal results body inside the shell column', () => {
    const { container } = render(
      <WABroadcastEditor broadcast={SENT} templates={[]} locationId="loc-1" userId="u1" stats={LIVE} failedRecipients={[]} />
    )
    expect(container.querySelector('.max-w-3xl, .max-w-2xl')).toBeNull()
  })

  it('does not cap the in-flight drip body either, so finishing a drip cannot change the page width', () => {
    const { container } = render(
      <WABroadcastEditor
        broadcast={{ ...SENT, status: 'sending', delivery_mode: 'drip', send_window_start: '09:00:00', send_window_end: '20:00:00', send_window_tz: 'Europe/Dublin' }}
        templates={[]} locationId="loc-1" userId="u1"
        stats={LIVE}
        dripProgress={{ sentToday: 4, window: { state: 'sending' } }}
        failedRecipients={[]}
      />
    )
    expect(container.querySelector('.max-w-3xl, .max-w-2xl')).toBeNull()
  })
})

// ── WACAPPED.1 — the capped park has to be visible somewhere ────────────────
//
// Sent / Delivered / Read / Failed are counted from a status column that also
// holds 'capped' (Meta's cross-business frequency cap, 131049 — a retryable
// park, not an outcome). Mid-cap the cards are short of the queued total with
// nothing on screen to explain the difference. Fix the explanation, not the
// arithmetic.
const DRIP_LIVE = {
  source: 'recipients',
  audience: 100, queued: 100, neverQueued: 0, stoppedShort: false,
  sent: 60, delivered: 55, read: 10, failed: 5, capped: 12, unaccounted: 23,
}

const SENDING = {
  ...SENT,
  id: 'b9',
  status: 'sent',
  total_recipients: 100,
}

describe('WABroadcastEditor — the capped park is stated, never reclassified', () => {
  it('accounts for the queued total once the capped park is named', () => {
    render(
      <WABroadcastEditor
        broadcast={SENDING} templates={[]} locationId="loc-1" userId="u1"
        stats={DRIP_LIVE}
      />,
    )
    const note = screen.getByTestId('wa-capped-note')
    // Every figure the reader needs to add it up themselves.
    expect(note.textContent).toContain('12')   // parked by the cap
    expect(note.textContent).toContain('23')   // not attempted yet
    expect(note.textContent).toContain('100')  // the queued total
    // Low-key and factual: no em-dashes anywhere in operator copy.
    expect(note.textContent).not.toContain('—')
  })

  it('leaves the cards alone — a capped row is not folded into Sent or Failed', () => {
    render(
      <WABroadcastEditor
        broadcast={SENDING} templates={[]} locationId="loc-1" userId="u1"
        stats={DRIP_LIVE}
      />,
    )
    expect(statCard('Sent')).toBe('60')
    expect(statCard('Failed')).toBe('5')
  })

  it('says nothing when nothing is parked', () => {
    render(
      <WABroadcastEditor
        broadcast={SENDING} templates={[]} locationId="loc-1" userId="u1"
        stats={{ ...DRIP_LIVE, sent: 95, failed: 5, capped: 0, unaccounted: 0 }}
      />,
    )
    expect(screen.queryByTestId('wa-capped-note')).toBeNull()
  })

  it('says nothing on the counters fallback, which cannot count a park', () => {
    render(
      <WABroadcastEditor
        broadcast={SENDING} templates={[]} locationId="loc-1" userId="u1"
        stats={{ ...DRIP_LIVE, source: 'counters', capped: 0, unaccounted: 0 }}
      />,
    )
    expect(screen.queryByTestId('wa-capped-note')).toBeNull()
  })
})

describe('WABroadcastEditor — the drip panel names the parked share of Remaining', () => {
  const DRIP = {
    id: 'b10', name: 'Drip', status: 'sending', delivery_mode: 'drip',
    daily_cap: 500, send_window_start: '09:00:00', send_window_end: '20:00:00',
    send_window_tz: 'Europe/Dublin',
    total_recipients: 100,
    whatsapp_broadcast_recipients: [],
  }

  it('states the capped count beside the pacing line', () => {
    render(
      <WABroadcastEditor
        broadcast={DRIP} templates={[]} locationId="loc-1" userId="u1"
        stats={DRIP_LIVE}
      />,
    )
    const note = screen.getByTestId('wa-drip-capped')
    expect(note.textContent).toContain('12')
    expect(note.textContent).not.toContain('—')
  })

  it('stays silent when nothing is parked', () => {
    render(
      <WABroadcastEditor
        broadcast={DRIP} templates={[]} locationId="loc-1" userId="u1"
        stats={{ ...DRIP_LIVE, capped: 0 }}
      />,
    )
    expect(screen.queryByTestId('wa-drip-capped')).toBeNull()
  })
})

// WAORGNUMBER.4 (R7) — blast sign-off on the Send button. `signoff` is set
// by the page only while the studio's window is open. Fictional ids only.
describe('WABroadcastEditor — blast sign-off', () => {
  const DRAFT = { id: 'b2', name: 'Launch', status: 'draft', delivery_mode: 'blast', template_id: 't1', whatsapp_broadcast_recipients: [] }
  const TEMPLATES = [{ id: 't1', name: 'launch', status: 'APPROVED', components: [] }]
  const COPY = 'Blasts at UN1T Hatch Street need sign-off from an organisation admin until 16 Nov 2026.'
  const renderWith = (signoff) => render(
    <WABroadcastEditor broadcast={DRAFT} signoff={signoff} templates={TEMPLATES} locationId="loc-1" userId="u1" />
  )

  it('blocked: shows the copy and a Request sign-off note in place of the button', () => {
    renderWith({ message: COPY, canSignOff: false, signedOff: false })
    expect(screen.getByText(COPY)).toBeTruthy()
    expect(screen.getByText(/Request sign-off/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Send Broadcast/ })).toBeNull()
  })
  it('signed off: a manager sees the Send button', () => {
    renderWith({ message: COPY, canSignOff: false, signedOff: true })
    expect(screen.getByRole('button', { name: /Send Broadcast/ })).toBeTruthy()
    expect(screen.queryByText(COPY)).toBeNull()
  })
  it('an org admin sees Sign off beside Send', () => {
    renderWith({ message: COPY, canSignOff: true, signedOff: false })
    expect(screen.getByRole('button', { name: /Sign off/ })).toBeTruthy()
    expect(screen.getByRole('button', { name: /Send Broadcast/ })).toBeTruthy()
  })
  it('no window: no notice', () => {
    renderWith(null)
    expect(screen.getByRole('button', { name: /Send Broadcast/ })).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Sign off/ })).toBeNull()
  })
})

// Review of #2108, Minor 1 — a SCHEDULED unsigned broadcast inside the window
// is refused by the cron when its time comes, and the sign-off route accepts
// 'scheduled': the row says so, and an org admin can sign it off from it.
describe('WABroadcastEditor — sign-off on a scheduled broadcast', () => {
  const SCHEDULED = { id: 'b3', name: 'Launch', status: 'scheduled', scheduled_at: '2999-01-01T09:00:00.000Z', delivery_mode: 'blast', template_id: 't1', whatsapp_broadcast_recipients: [] }
  const TEMPLATES = [{ id: 't1', name: 'launch', status: 'APPROVED', components: [] }]
  const COPY = 'Blasts at UN1T Hatch Street need sign-off from an organisation admin until 16 Nov 2026.'
  const renderWith = (signoff) => render(
    <WABroadcastEditor broadcast={SCHEDULED} signoff={signoff} templates={TEMPLATES} locationId="loc-1" userId="u1" />
  )

  it('unsigned, manager: the notice says it will not go out until an org admin signs it off; no Sign off button', () => {
    renderWith({ message: COPY, canSignOff: false, signedOff: false, contentKey: 'k1' })
    const notice = screen.getByTestId('wa-signoff-scheduled')
    expect(notice.textContent).toContain(COPY)
    expect(notice.textContent).toContain('organisation admin opens this broadcast and presses Sign off')
    expect(screen.queryByRole('button', { name: /Sign off/ })).toBeNull()
    expect(screen.getByRole('button', { name: /Cancel schedule/ })).toBeTruthy()
  })
  it('unsigned, org admin: Sign off beside Cancel schedule, and it posts the page’s content key', async () => {
    const fetchMock = vi.fn(async () => ({ json: async () => ({ success: true }) }))
    vi.stubGlobal('fetch', fetchMock)
    renderWith({ message: COPY, canSignOff: true, signedOff: false, contentKey: 'k1' })
    expect(screen.getByTestId('wa-signoff-scheduled').textContent).toContain('until you sign it off')
    expect(screen.getByRole('button', { name: /Cancel schedule/ })).toBeTruthy()
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Sign off/ })) })
    expect(fetchMock).toHaveBeenCalledWith('/api/whatsapp/broadcasts/b3/sign-off', expect.objectContaining({
      method: 'POST', body: JSON.stringify({ content_key: 'k1' }),
    }))
    expect(screen.queryByTestId('wa-signoff-scheduled')).toBeNull()
    expect(screen.queryByRole('button', { name: /Sign off/ })).toBeNull()
  })
  it('signed off: no notice, no Sign off', () => {
    renderWith({ message: COPY, canSignOff: true, signedOff: true, contentKey: 'k1' })
    expect(screen.queryByTestId('wa-signoff-scheduled')).toBeNull()
    expect(screen.queryByRole('button', { name: /Sign off/ })).toBeNull()
  })
  it('no window: no notice', () => {
    renderWith(null)
    expect(screen.queryByTestId('wa-signoff-scheduled')).toBeNull()
  })
  it('a Save the PUT answers signoff_cleared on says the sign-off was cleared', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ json: async () => ({ success: true, broadcast: SCHEDULED, signoff_cleared: true }) })))
    renderWith({ message: COPY, canSignOff: false, signedOff: true, contentKey: 'k1' })
    expect(screen.queryByTestId('wa-signoff-cleared')).toBeNull()
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Save/ })) })
    expect(screen.getByTestId('wa-signoff-cleared').textContent).toContain("cleared this broadcast's sign-off")
    // One notice, not two.
    expect(screen.queryByTestId('wa-signoff-scheduled')).toBeNull()
  })
  it('a plain Save shows nothing about sign-off', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ json: async () => ({ success: true, broadcast: SCHEDULED }) })))
    renderWith({ message: COPY, canSignOff: false, signedOff: true, contentKey: 'k1' })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Save/ })) })
    expect(screen.queryByTestId('wa-signoff-cleared')).toBeNull()
  })
})

// MCPWABROADCAST.2 — a draft prepared with Claude: typed variable values are
// visible in the editor, the made-by note and the asked-for send time show,
// and the time is confirmed by a signed-in press (the ordinary schedule PUT).
describe('WABroadcastEditor — a draft prepared with Claude', () => {
  const TEMPLATE = {
    id: 't1', name: 'offer_nov', status: 'APPROVED', category: 'MARKETING',
    components: [{ type: 'BODY', text: 'Hi {{1}}, see you {{2}}' }],
  }
  const FUTURE = new Date(Date.now() + 2 * 24 * 3600_000).toISOString()
  const draft = (over = {}) => ({
    id: 'b9', name: 'Nov offer', status: 'draft', delivery_mode: 'blast', template_id: 't1', created_via: 'mcp',
    variable_mapping: { 1: 'first_name', 2: { text: 'Saturday 7 December' } },
    audience_filter: { logic: 'and', filters: [] }, whatsapp_broadcast_recipients: [], requested_send_at: null,
    ...over,
  })
  const mount = (broadcast) => render(
    <WABroadcastEditor broadcast={broadcast} templates={[TEMPLATE]} locationId="loc-1" locationTimeZone="Europe/Dublin" userId="u1" />,
  )
  const okFetch = () => {
    const calls = []
    vi.stubGlobal('fetch', vi.fn(async (url, init) => {
      calls.push({ url, method: init?.method || 'GET', body: init?.body ? JSON.parse(init.body) : null })
      return { json: async () => ({ success: true, broadcast: { id: 'b9' } }) }
    }))
    return calls
  }

  it('shows a typed value in the variable\'s own box, and says it is sent as written', () => {
    mount(draft())
    expect(screen.getByTestId('wa-variable-1').value).toBe('first_name')
    expect(screen.getByTestId('wa-variable-kind-1').textContent).toMatch(/Filled in for each person from First Name/)
    expect(screen.getByTestId('wa-variable-2').value).toBe('Saturday 7 December')
    expect(screen.getByTestId('wa-variable-kind-2').textContent).toBe('Sent as written to everyone.')
  })

  it('no longer offers Pipeline Stage, which sent the words "pipeline_stage"', () => {
    const { container } = mount(draft())
    const offered = [...container.querySelectorAll('#wa-body-variable-fields option')].map((o) => o.value)
    expect(offered).toEqual(['first_name', 'name', 'email', 'phone', 'location_name', 'company_name'])
  })

  it('saves what is typed: a field name as a field, anything else as typed text', async () => {
    const calls = okFetch()
    mount(draft())
    fireEvent.change(screen.getByTestId('wa-variable-1'), { target: { value: 'there' } })
    fireEvent.change(screen.getByTestId('wa-variable-2'), { target: { value: 'name' } })
    await act(async () => { fireEvent.click(screen.getByText('Save')) })
    const put = calls.find((c) => c.method === 'PUT')
    expect(put.url).toBe('/api/whatsapp/broadcasts/b9')
    expect(put.body.variable_mapping).toEqual({ 1: { text: 'there' }, 2: 'name' })
    expect(put.body).not.toHaveProperty('status')
  })

  it('flags typed text WhatsApp would refuse', () => {
    mount(draft({ variable_mapping: { 1: 'first_name', 2: { text: 'a    b' } } }))
    expect(screen.getByTestId('wa-variable-kind-2').textContent).toMatch(/four or more spaces/)
  })

  it('says it was prepared with Claude, and not for a draft made in the CRM', () => {
    mount(draft())
    expect(screen.getByTestId('wa-made-by-claude').textContent).toMatch(/Prepared with Claude/)
    cleanup()
    mount(draft({ created_via: 'web' }))
    expect(screen.queryByTestId('wa-prepared-note')).toBeNull()
  })

  it('shows the pace of a paced draft before Send', () => {
    mount(draft({ delivery_mode: 'drip', daily_cap: 150, send_window_start: '09:00:00', send_window_end: '20:00:00' }))
    expect(screen.getByTestId('wa-draft-pace').textContent).toMatch(/up to 150 a day, between 09:00 and 20:00/)
  })

  it('schedules for the asked-for time only on a press: saves, then PUTs scheduled with that time', async () => {
    const calls = okFetch()
    mount(draft({ requested_send_at: FUTURE }))
    expect(screen.getByTestId('wa-asked-time').textContent).toMatch(/Send time asked for/)
    // Nothing is sent or scheduled by opening the page.
    expect(calls.filter((c) => c.method !== 'GET' && !String(c.url).includes('quiet'))).toEqual([])
    await act(async () => { fireEvent.click(screen.getByTestId('wa-schedule-asked-time')) })
    await act(async () => { fireEvent.click(within(screen.getByRole('dialog')).getAllByRole('button').at(-1)) })
    const puts = calls.filter((c) => c.method === 'PUT')
    expect(puts).toHaveLength(2)
    expect(puts[0].body).not.toHaveProperty('status')
    expect(puts[1].body).toEqual({ status: 'scheduled', scheduled_at: FUTURE })
    expect(calls.some((c) => String(c.url).endsWith('/send'))).toBe(false)
  })

  it('does nothing when the person does not confirm', async () => {
    const calls = okFetch()
    mount(draft({ requested_send_at: FUTURE }))
    await act(async () => { fireEvent.click(screen.getByTestId('wa-schedule-asked-time')) })
    await act(async () => { fireEvent.click(within(screen.getByRole('dialog')).getAllByRole('button').at(0)) })
    expect(calls.filter((c) => c.method === 'PUT')).toEqual([])
  })

  it('offers no schedule button once the asked-for time has passed', () => {
    mount(draft({ requested_send_at: '2020-01-01T10:00:00.000Z' }))
    expect(screen.getByTestId('wa-asked-time-passed').textContent).toMatch(/has passed/)
    expect(screen.queryByTestId('wa-schedule-asked-time')).toBeNull()
  })
})
