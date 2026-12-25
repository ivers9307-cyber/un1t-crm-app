// @vitest-environment jsdom
//
// COMMSFIX.D.1 — CampaignDetail is the page the composer's result screen
// steers operators to ("You can cancel it from the details page any time
// before then"), yet it hardcoded a green "Sent" chip for every status and
// carried no cancel control at all. Audit 2026-08-09, composer-ux dimension,
// CONFIRMED high: "No way to cancel a scheduled/queued/sending campaign from
// the page operators are steered to".

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, cleanup, screen, fireEvent, waitFor, within } from '@testing-library/react'

const refresh = vi.fn()
const replace = vi.fn()
const push = vi.fn()
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh, replace, push }),
}))

// MEMBERWRITESWEEP.1e — Stop / Unschedule used to be a browser-direct
// `db.from('campaigns').update(...)`; they now POST to
// /api/communications/campaigns/[id]/stop, which picks the branch from the
// CURRENT status on the server. `stopAnswer` is what that route answers.
let stopAnswer = { status: 200, body: { success: true, data: { status: 'draft', cancel_requested_at: null } } }
const stopCalls = () => fetch.mock.calls.filter(([url]) => url === '/api/communications/campaigns/camp-1/stop')

import CampaignDetail from './CampaignDetail.jsx'

// The question on the page, answered by its confirm button (the last one) or,
// with false, by the first one.
const reply = async (yes = true) => {
  const buttons = within(await screen.findByRole('dialog')).getAllByRole('button')
  fireEvent.click(yes ? buttons.at(-1) : buttons[0])
}

const BASE = {
  id: 'camp-1',
  name: 'Weekend offer',
  subject: 'Last chance',
  status: 'sent',
  location_id: 'loc-1',
  total_recipients: 3053,
  total_sent: 3053,
  sent_at: '2026-08-08T09:00:00.000Z',
}

beforeEach(() => {
  stopAnswer = { status: 200, body: { success: true, data: { status: 'draft', cancel_requested_at: null } } }
  vi.clearAllMocks()
  vi.stubGlobal('fetch', vi.fn(async (url) => {
    if (url === '/api/communications/campaigns/camp-1/stop') {
      return { ok: stopAnswer.status < 400, status: stopAnswer.status, json: async () => stopAnswer.body }
    }
    return { ok: true, json: async () => ({ success: true }) }
  }))
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

function renderDetail(overrides = {}) {
  return render(<CampaignDetail campaign={{ ...BASE, ...overrides }} recipients={[]} />)
}

describe('CampaignDetail — status chip is driven by the campaign status', () => {
  it('shows Sent for a sent campaign', () => {
    renderDetail({ status: 'sent' })
    const chip = screen.getByTestId('campaign-status-chip')
    expect(chip.textContent).toMatch(/sent/i)
  })

  it.each([
    ['scheduled', /scheduled/i],
    ['queued', /queued/i],
    ['sending', /sending/i],
    ['cancelled', /cancelled/i],
    ['failed', /failed/i],
  ])('does not claim "Sent" for a %s campaign', (status, label) => {
    renderDetail({ status })
    const chip = screen.getByTestId('campaign-status-chip')
    expect(chip.textContent).toMatch(label)
    expect(chip.textContent).not.toMatch(/^\s*Sent\s*$/)
  })

  it('gives each status its tag colour', () => {
    const tones = { scheduled: 'plum', queued: 'apricot', sending: 'apricot', sent: 'mint', cancelled: 'rose', failed: 'rose' }
    for (const [status, tone] of Object.entries(tones)) {
      cleanup()
      renderDetail({ status })
      const cls = screen.getByTestId('campaign-status-chip').className
      expect(cls, status).toContain(`bg-tone-${tone} `)
      expect(cls, status).toContain(`text-tone-${tone}-ink`)
    }
  })

  it('surfaces last_error on a failed campaign when the column is present', () => {
    renderDetail({ status: 'failed', last_error: 'audience filter rejected: unknown field' })
    expect(screen.getByTestId('campaign-status-chip').getAttribute('title')).toContain('unknown field')
  })

  it('renders a failed chip fine when last_error is absent (pre-migration)', () => {
    renderDetail({ status: 'failed' })
    expect(screen.getByTestId('campaign-status-chip').textContent).toMatch(/failed/i)
  })
})

describe('CampaignDetail — cancel / unschedule', () => {
  it('offers no cancel control on a sent campaign', () => {
    renderDetail({ status: 'sent' })
    expect(screen.queryByTestId('campaign-cancel')).toBeNull()
  })

  it('offers no cancel control on a cancelled campaign', () => {
    renderDetail({ status: 'cancelled' })
    expect(screen.queryByTestId('campaign-cancel')).toBeNull()
  })

  it('unschedules a scheduled campaign back to draft through the stop route', async () => {
    renderDetail({ status: 'scheduled', scheduled_at: '2026-08-20T09:00:00.000Z' })
    fireEvent.click(screen.getByTestId('campaign-cancel'))
    await reply()
    await waitFor(() => expect(stopCalls()).toHaveLength(1))
    expect(stopCalls()[0][1]).toEqual({ method: 'POST' })
    await waitFor(() => expect(refresh).toHaveBeenCalled())
  })

  it.each(['queued', 'sending'])('requests a cancel of a %s campaign through the stop route', async (status) => {
    stopAnswer = { status: 200, body: { success: true, data: { status, cancel_requested_at: '2026-08-20T09:00:00.000Z' } } }
    renderDetail({ status })
    fireEvent.click(screen.getByTestId('campaign-cancel'))
    await reply()
    await waitFor(() => expect(stopCalls()).toHaveLength(1))
    await waitFor(() => expect(refresh).toHaveBeenCalled())
  })

  it('shows the route\'s refusal and does not refresh', async () => {
    stopAnswer = { status: 409, body: { success: false, error: "The campaign's status changed; reload.", data: { status: 'sent' } } }
    renderDetail({ status: 'queued' })
    fireEvent.click(screen.getByTestId('campaign-cancel'))
    await reply()
    await screen.findByText("The campaign's status changed; reload.")
    expect(refresh).not.toHaveBeenCalled()
  })

  it('names the recipient count in the confirm dialog and sends nothing when declined', async () => {
    renderDetail({ status: 'queued', total_recipients: 3053 })
    fireEvent.click(screen.getByTestId('campaign-cancel'))
    expect((await screen.findByRole('dialog')).textContent).toContain('3,053')
    await reply(false)
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(stopCalls()).toHaveLength(0)
  })

  it('imports no browser Supabase client', async () => {
    const { readFileSync } = await import('node:fs')
    const src = readFileSync(`${process.cwd()}/src/components/CampaignDetail.jsx`, 'utf8')
    expect(src).not.toMatch(/createBrowserClient|from '@\/lib\/supabase'/)
  })
})

describe('CampaignDetail — a failed campaign can be re-sent', () => {
  it('offers a re-send control that posts to the send route', async () => {
    renderDetail({ status: 'failed', last_error: 'populate failed' })
    const btn = screen.getByTestId('campaign-resend-failed')
    fireEvent.click(btn)
    await reply()
    await waitFor(() => expect(global.fetch).toHaveBeenCalledWith('/api/campaigns/camp-1/send', { method: 'POST' }))
  })

  it('offers no re-send control on a sent campaign', () => {
    renderDetail({ status: 'sent' })
    expect(screen.queryByTestId('campaign-resend-failed')).toBeNull()
  })
})

describe('CampaignDetail — recipient rows label their real status', () => {
  const recipients = [
    { id: 'r1', contact_id: 'c1', status: 'queued', contacts: { name: 'Ann', email: 'ann@x.ie' } },
    { id: 'r2', contact_id: 'c2', status: 'sending', contacts: { name: 'Ben', email: 'ben@x.ie' } },
    { id: 'r3', contact_id: 'c3', status: 'cancelled', contacts: { name: 'Cara', email: 'cara@x.ie' } },
    { id: 'r4', contact_id: 'c4', status: 'skipped_frequency_cap', contacts: { name: 'Dan', email: 'dan@x.ie' } },
    { id: 'r5', contact_id: 'c5', status: 'sent', contacts: { name: 'Eve', email: 'eve@x.ie' } },
  ]

  function renderRecipients() {
    render(<CampaignDetail campaign={{ ...BASE, status: 'sending' }} recipients={recipients} />)
    fireEvent.click(screen.getByRole('button', { name: /^Recipients \(/ }))
  }

  it.each([
    ['r1', /queued/i],
    ['r2', /sending/i],
    ['r3', /cancelled/i],
    ['r4', /frequency cap|capped/i],
    ['r5', /^sent$/i],
  ])('labels %s correctly', (id, label) => {
    renderRecipients()
    expect(screen.getByTestId(`recipient-status-${id}`).textContent).toMatch(label)
  })

  it('no longer renders every unknown status as "Sent"', () => {
    renderRecipients()
    const labels = ['r1', 'r2', 'r3', 'r4'].map(id => screen.getByTestId(`recipient-status-${id}`).textContent.trim())
    expect(labels).not.toContain('Sent')
  })
})

// ABHONEST.1 — the A/B panel used to print "Winner: Subject A" whenever
// ab_winner was stamped, and the sender stamped 'a' for a tie, for a slice
// nobody opened, and for an empty stats set. Zero A/B tests have ever run, so
// nothing live was wrong yet; the first operator to try one would have been
// handed a fabricated result. campaigns.ab_winner records what was SENT (mig
// 398's CHECK allows only 'a'|'b'|NULL), so the panel re-reads the stats.
describe('CampaignDetail — A/B panel refuses to invent a winner', () => {
  const AB = {
    ab_subject_b: 'Or maybe this one',
    ab_winner: 'a',
    ab_test_started_at: '2026-08-08T09:00:00.000Z',
    ab_decided_at: '2026-08-08T13:00:00.000Z',
  }
  const stats = (a, b) => ([
    { ab_variant: 'a', sent_count: a.sent, opened_count: a.opened },
    { ab_variant: 'b', sent_count: b.sent, opened_count: b.opened },
  ])
  const renderAb = (abStats, overrides = {}) => render(
    <CampaignDetail campaign={{ ...BASE, ...AB, ...overrides }} recipients={[]} abStats={abStats} />
  )

  it('says nobody opened either subject instead of crowning A', () => {
    renderAb(stats({ sent: 20, opened: 0 }, { sent: 20, opened: 0 }))
    expect(screen.getByText(/no clear winner/i)).toBeTruthy()
    expect(screen.queryByText(/^Winner: Subject/i)).toBeNull()
    expect(screen.queryByText('Winner')).toBeNull()
    expect(screen.getByText(/nobody opened either subject/i)).toBeTruthy()
  })

  it('says nothing was learned on a tie', () => {
    renderAb(stats({ sent: 20, opened: 4 }, { sent: 20, opened: 4 }))
    expect(screen.getByText(/no clear winner/i)).toBeTruthy()
    expect(screen.queryByText('Winner')).toBeNull()
  })

  it('says nothing was learned when the stats never arrived', () => {
    renderAb(null)
    expect(screen.getByText(/no clear winner/i)).toBeTruthy()
  })

  it('still tells the operator which subject the remainder went out with', () => {
    renderAb(stats({ sent: 20, opened: 0 }, { sent: 20, opened: 0 }))
    expect(screen.getByText(/sent with subject a/i)).toBeTruthy()
  })

  it('does call a genuine, large difference a winner', () => {
    renderAb(stats({ sent: 50, opened: 5 }, { sent: 50, opened: 20 }), { ab_winner: 'b' })
    expect(screen.getByText(/winner: subject b/i)).toBeTruthy()
    expect(screen.getByText('Winner')).toBeTruthy()
    expect(screen.queryByText(/no clear winner/i)).toBeNull()
  })

  it('shows both readings when opens moved past the decision', () => {
    // Stamped A at decide time; B has since pulled clearly ahead.
    renderAb(stats({ sent: 50, opened: 5 }, { sent: 50, opened: 20 }), { ab_winner: 'a' })
    const chip = screen.getByText(/numbers now favour subject b/i)
    expect(chip).toBeTruthy()
    expect(chip.textContent).toMatch(/sent with subject a/i)
  })
})

// CAMPHIST.1 — the reuse control that replaces hand-typing ?edit=1.
describe('CampaignDetail — Duplicate', () => {
  it('offers Duplicate on a sent campaign', () => {
    renderDetail({ status: 'sent' })
    expect(screen.getByTestId('campaign-duplicate')).toBeTruthy()
  })

  it('POSTs to the duplicate route and opens the new draft in the editor', async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true, json: async () => ({ success: true, data: { id: 'new-id' } }),
    }))
    vi.stubGlobal('fetch', fetchMock)
    renderDetail({ status: 'sent' })

    fireEvent.click(screen.getByTestId('campaign-duplicate'))

    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    expect(fetchMock.mock.calls[0][0]).toBe('/api/campaigns/camp-1/duplicate')
    expect(fetchMock.mock.calls[0][1]).toMatchObject({ method: 'POST' })
    // ?edit=1 is legitimate here: the clone is a draft.
    await waitFor(() => expect(push).toHaveBeenCalledWith('/communications/sent/email/new-id?edit=1'))
  })

  it('surfaces a failure instead of navigating', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: false, json: async () => ({ success: false, error: 'No email permission at this location' }),
    })))
    renderDetail({ status: 'sent' })

    fireEvent.click(screen.getByTestId('campaign-duplicate'))

    await waitFor(() => expect(screen.getByText(/No email permission/i)).toBeTruthy())
    expect(push).not.toHaveBeenCalled()
  })
})

// W1.S2 — the From address shows again beside the name: it applies when it is
// on the org's verified sending domain, otherwise the platform address sends
// with the From name, and the card says which.
describe('CampaignDetail — From line', () => {
  it('shows "name <address>" with the verified-domain note when an address is saved', () => {
    renderDetail({ from_name: 'Example Gym', from_email: 'news@example-gym.ie' })
    const from = screen.getByTestId('campaign-detail-from')
    expect(from.textContent).toBe('Example Gym <news@example-gym.ie>')
    expect(from.nextElementSibling.textContent).toMatch(/verified sending domain/i)
    expect(from.nextElementSibling.textContent).toMatch(/platform address/i)
  })

  it('shows the name alone, sent from the platform address, when no address is saved', () => {
    renderDetail({ from_name: 'Example Gym', from_email: null })
    const from = screen.getByTestId('campaign-detail-from')
    expect(from.textContent).toBe('Example Gym')
    expect(from.nextElementSibling.textContent).toMatch(/platform address/i)
    expect(document.body.textContent).not.toContain('UN1T')
  })
})

describe('CampaignDetail — an email with nothing in it', () => {
  it('says so on Preview', () => {
    renderDetail({ html_content: null })
    fireEvent.click(screen.getByRole('button', { name: 'Preview' }))
    expect(screen.getByText('No email content')).toBeTruthy()
  })
})
