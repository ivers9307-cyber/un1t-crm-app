// @vitest-environment jsdom
//
// MCPEMAIL.1 — /communications/campaigns/approve/[token]: the signed-in page an
// approval email links to. It is NOT public: a signed-out visitor goes through
// /login and comes back to this exact path. For a token that is not theirs it
// shows nothing about any campaign.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, cleanup } from '@testing-library/react'

vi.mock('@/lib/auth', () => ({ getCurrentUser: vi.fn() }))
vi.mock('@/lib/supabase', () => ({ createServerClient: vi.fn(() => ({})) }))
vi.mock('next/navigation', () => ({
  redirect: vi.fn((url) => { throw new Error(`NEXT_REDIRECT:${url}`) }),
}))
vi.mock('@/lib/campaign-approval-view', async (importOriginal) => ({
  ...(await importOriginal()),
  loadApprovalView: vi.fn(),
}))
vi.mock('@/lib/campaign-approval-preview', () => ({ loadApprovalPreview: vi.fn() }))
vi.mock('@/lib/log', async (importOriginal) => ({ ...(await importOriginal()), logError: vi.fn() }))
vi.mock('@/components/CampaignApproveForm', () => ({
  default: (props) => <div data-testid="form-props">{JSON.stringify(props)}</div>,
}))

import ApprovePage from './page.js'
import { getCurrentUser } from '@/lib/auth'
import { redirect } from 'next/navigation'
import { loadApprovalView } from '@/lib/campaign-approval-view'
import { loadApprovalPreview } from '@/lib/campaign-approval-preview'

const TOKEN = 'tok_abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG'
const CAMPAIGN_ID = 'c0000000-0000-4000-8000-000000000001'

afterEach(cleanup)
beforeEach(() => {
  vi.clearAllMocks()
  getCurrentUser.mockResolvedValue({ id: 'u1' })
  loadApprovalPreview.mockResolvedValue({ subject: 'News', html: '<p>the finished email</p>' })
})

const view = (over = {}) => ({
  ok: true,
  approval: { id: 'ap1', send_at: null, audience_eligible: 100, ...over.approval },
  campaign: { id: CAMPAIGN_ID, name: 'November newsletter', subject: 'News from the studio', status: 'draft', html_content: '<p>secret body</p>',
    resend_enabled: false, resend_wait_hours: null, resend_subject: null, ...over.campaign },
  studio: { id: 'loc-1', name: 'Test Studio', timezone: 'Europe/Dublin' },
  counts: { eligible: 104, matched: 120 },
  sendsAs: 'hello@studio.test',
})

const renderPage = async (token = TOKEN) => render(await ApprovePage({ params: Promise.resolve({ token }) }))

describe('/communications/campaigns/approve/[token]', () => {
  it('redirects a signed-out visitor to login with the approve path preserved', async () => {
    getCurrentUser.mockResolvedValue(null)
    await expect(renderPage()).rejects.toThrow(/^NEXT_REDIRECT:\/login\?redirect=/)
    const url = redirect.mock.calls[0][0]
    const parsed = new URL(url, 'http://test.local')
    expect(parsed.pathname).toBe('/login')
    expect(parsed.searchParams.get('redirect')).toBe(`/communications/campaigns/approve/${TOKEN}`)
    expect(loadApprovalView).not.toHaveBeenCalled()
  })

  it('shows no campaign details for not_found', async () => {
    loadApprovalView.mockResolvedValue({ ok: false, reason: 'not_found' })
    const { container } = await renderPage()
    expect(screen.queryByTestId('form-props')).toBeNull()
    const text = container.textContent
    expect(text).toMatch(/not valid/i)
    expect(text).not.toMatch(/November newsletter|News from the studio|Test Studio/)
    expect(container.querySelector(`a[href*="${CAMPAIGN_ID}"]`)).toBeNull()
  })

  it('shows the facts and a send-now button for a live approval; the client gets only plain props', async () => {
    loadApprovalView.mockResolvedValue(view())
    const { container } = await renderPage()
    const text = container.textContent
    for (const fact of ['November newsletter', 'News from the studio', 'Test Studio', 'hello@studio.test', '100', '104']) {
      expect(text).toContain(fact)
    }
    expect(text).toMatch(/as soon as you approve/i)
    const props = JSON.parse(screen.getByTestId('form-props').textContent)
    expect(props).toEqual({
      token: TOKEN, label: 'Send to 104 people now', whenLabel: null,
      notice: 'Nothing has been sent yet. Press the button below to send it.',
    })
    expect(text).not.toContain('secret body')
    expect(container.querySelector(`a[href="/communications/sent/email/${CAMPAIGN_ID}"]`)).not.toBeNull()
  })

  it('APPROVESEE.1: shows the finished email, in a frame that can run nothing', async () => {
    loadApprovalView.mockResolvedValue(view())
    const { container } = await renderPage()
    const frame = container.querySelector('iframe')
    expect(frame.getAttribute('srcdoc')).toBe('<p>the finished email</p>')
    expect(frame.getAttribute('sandbox')).toBe('')
  })

  it('APPROVESEE.1: an email that cannot be shown cannot be approved', async () => {
    loadApprovalView.mockResolvedValue(view())
    loadApprovalPreview.mockRejectedValue(new Error('down'))
    const { container } = await renderPage()
    expect(screen.queryByTestId('form-props')).toBeNull()
    expect(container.textContent).toMatch(/could not be shown, so it cannot be approved/)
  })

  it('the approve page shows a Resend fact and labels the button "Send to N people now, then resend"', async () => {
    loadApprovalView.mockResolvedValue(view({ campaign: { resend_enabled: true, resend_wait_hours: 24, resend_subject: null } }))
    const { container } = await renderPage()
    expect(container.textContent).toContain('Resend')
    expect(container.textContent)
      .toContain('Then resends to people who did not open it, 24 hours after it sends, with the subject "News from the studio".')
    const props = JSON.parse(screen.getByTestId('form-props').textContent)
    expect(props.label).toBe('Send to 104 people now, then resend')
    expect(props.notice).toBe('Nothing has been sent yet. Press the button below to send it.')
  })

  it('a scheduled approval with a resend appends ", then resend" to the schedule label', async () => {
    loadApprovalView.mockResolvedValue(view({
      approval: { send_at: '2026-11-13T09:00:00.000Z' },
      campaign: { resend_enabled: true, resend_wait_hours: 1, resend_subject: 'Again' },
    }))
    await renderPage()
    expect(JSON.parse(screen.getByTestId('form-props').textContent).label).toMatch(/^Schedule for .*09:00, then resend$/)
  })

  it('explains a merge tag in the resend subject the way it does for the subject', async () => {
    loadApprovalView.mockResolvedValue(view({ campaign: { resend_enabled: true, resend_wait_hours: 24, resend_subject: 'Missed it, {{first_name}}?' } }))
    const { container } = await renderPage()
    expect(container.textContent).toContain('with the subject "Missed it, {{first_name}}?"')
    expect(container.textContent.match(/filled in for each person when it sends/gi)).toHaveLength(1)
  })

  it('MCPWRITES.2: shows the subject test and names it on the button', async () => {
    loadApprovalView.mockResolvedValue(view({ campaign: { ab_subject_b: 'Other news', ab_test_pct: 20, ab_wait_hours: 2 } }))
    const { container } = await renderPage()
    expect(container.textContent).toContain('Subject test')
    expect(container.textContent).toContain('Tests two subjects on 20% of the audience')
    expect(container.textContent).toContain('B "Other news"')
    expect(JSON.parse(screen.getByTestId('form-props').textContent).label).toBe('Send to 104 people now, with the subject test')
  })

  it('MCPWRITES.2: shows no subject test when there is none', async () => {
    loadApprovalView.mockResolvedValue(view({ campaign: { ab_subject_b: null } }))
    const { container } = await renderPage()
    expect(container.textContent).not.toContain('Subject test')
  })

  it('shows no Resend fact when the resend is off', async () => {
    loadApprovalView.mockResolvedValue(view({ campaign: { resend_enabled: false, resend_wait_hours: null, resend_subject: null } }))
    const { container } = await renderPage()
    expect(container.textContent).not.toMatch(/resend/i)
  })

  // APPROVECOPY.1 — three wording faults seen on the live page (13 Nov 2026).
  it('says "1 person", not "1 people"', async () => {
    loadApprovalView.mockResolvedValue({ ...view(), counts: { eligible: 1, matched: 1 } })
    await renderPage()
    expect(JSON.parse(screen.getByTestId('form-props').textContent).label).toBe('Send to 1 person now')
  })

  it('explains a merge tag in the subject instead of leaving it looking broken', async () => {
    loadApprovalView.mockResolvedValue(view({ campaign: { subject: 'Hello {{first_name}}' } }))
    const { container } = await renderPage()
    expect(container.textContent).toContain('Hello {{first_name}}')
    expect(container.textContent).toMatch(/filled in for each person when it sends/i)
  })

  it('adds no merge-tag note to a subject without one', async () => {
    loadApprovalView.mockResolvedValue(view())
    const { container } = await renderPage()
    expect(container.textContent).not.toMatch(/filled in for each person/i)
  })

  it('a scheduled approval says nothing has been scheduled yet', async () => {
    loadApprovalView.mockResolvedValue(view({ approval: { send_at: '2026-11-13T09:00:00.000Z' } }))
    await renderPage()
    expect(JSON.parse(screen.getByTestId('form-props').textContent).notice)
      .toBe('Nothing has been scheduled yet. Press the button below to schedule it.')
  })

  it('names the studio zone and labels the button with the scheduled time', async () => {
    loadApprovalView.mockResolvedValue(view({ approval: { send_at: '2026-11-13T09:00:00.000Z' } }))
    const { container } = await renderPage()
    const props = JSON.parse(screen.getByTestId('form-props').textContent)
    expect(props.label).toMatch(/^Schedule for .*09:00/)
    expect(props.whenLabel).toMatch(/09:00.*Europe\/Dublin/)
    expect(container.textContent).toContain('Europe/Dublin')
  })

  it('a refusal with a known campaign says why and links to it, with no button', async () => {
    loadApprovalView.mockResolvedValue({ ok: false, reason: 'audience_grew', campaign: { id: CAMPAIGN_ID }, tested: 100, now: 130 })
    const { container } = await renderPage()
    expect(screen.queryByTestId('form-props')).toBeNull()
    expect(container.textContent).toMatch(/grown from 100 to 130/)
    expect(container.querySelector(`a[href="/communications/sent/email/${CAMPAIGN_ID}"]`)).not.toBeNull()
  })

  it('a blocked campaign shows the plain sentence and no button', async () => {
    loadApprovalView.mockResolvedValue({ ok: false, reason: 'blocked', campaign: { id: CAMPAIGN_ID }, message: 'This campaign is a resend. Open it in the CRM.' })
    const { container } = await renderPage()
    expect(screen.queryByTestId('form-props')).toBeNull()
    expect(container.textContent).toContain('This campaign is a resend. Open it in the CRM.')
  })

  it('an impersonated or support session is told to approve from their own session, with no campaign details', async () => {
    for (const over of [{ impersonatingFrom: { masterId: 'm1' } }, { supportSession: { mode: 'act_on_behalf', organizationId: 'o1' } }]) {
      getCurrentUser.mockResolvedValue({ id: 'u1', ...over })
      loadApprovalView.mockResolvedValue(view())
      const { container } = await renderPage()
      expect(container.textContent).toMatch(/your own session/)
      expect(container.textContent).not.toMatch(/November newsletter|News from the studio|Test Studio/)
      expect(screen.queryByTestId('form-props')).toBeNull()
      expect(container.querySelector(`a[href*="${CAMPAIGN_ID}"]`)).toBeNull()
      cleanup()
    }
    expect(loadApprovalView).not.toHaveBeenCalled()
  })

  it('TPLLOCK.1: asks about the member only for a member story', async () => {
    loadApprovalView.mockResolvedValue(view({ campaign: { brand_template: { id: 'member-story' } } }))
    await renderPage()
    expect(JSON.parse(screen.getByTestId('form-props').textContent).memberStory).toBe(true)
  })
})
