// @vitest-environment jsdom
//
// EVENTCONFIRM.1 — the confirmed state fits the event: a workshop is booked
// by the spot (no team, no wave, no start line), one person is never a team,
// and a confirmed entry gets a map link, a share row and a line pointing at
// the confirmation email. The manage link itself is never on this page.

import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, cleanup, fireEvent, waitFor, act } from '@testing-library/react'
import RaceConfirmedPage, { CONFIRMED_EXTRAS_COPY } from './RaceConfirmedPage'

const SHARE = {
  url: 'https://gym.example.test/event/mob',
  title: 'Mobility · Saturday 18 July 2026',
  text: 'Mobility · Saturday 18 July 2026\nhttps://gym.example.test/event/mob',
  whatsapp_url: 'https://wa.me/?text=Mobility',
}
const WORKSHOP = {
  id: 'reg-1', status: 'confirmed',
  race: { id: 'ev-1', name: 'Mobility', slug: 'mob', kind: 'workshop', race_date: '2026-07-18', location_id: 'loc-a',
    where: '1 Example St', map_url: 'https://www.google.com/maps/search/?api=1&query=1%20Example%20St', locations: { name: 'Example Studio', address: '1 Example St' } },
  wave: { id: 'w1', start_time: '10:00:00', label: null },
  team: { id: 't1', name: 'Ann Example', size: 1, team_members: [{ id: 'm1', name: 'Ann Example', role: 'captain', is_member: false }] },
  calendar: null, share: SHARE, email: { sent: true, manage_link: true },
}
const RACE = {
  ...WORKSHOP,
  race: { ...WORKSHOP.race, name: 'City Relay', kind: 'race' },
  team: { id: 't1', name: 'Fast Four', size: 4, team_members: [{ id: 'm1', name: 'Pat Example', role: 'captain', is_member: false }] },
}

function mockFetch(data) {
  global.fetch = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ success: true, data }) }))
}
const show = (data) => { mockFetch(data); render(<RaceConfirmedPage slug="mob" registrationId="reg-1" />) }
afterEach(() => { cleanup(); delete global.fetch; vi.restoreAllMocks(); vi.unstubAllGlobals() })

describe('RaceConfirmedPage by kind (EVENTCONFIRM.1)', () => {
  it('a solo workshop booking is a booked spot: no team, wave or start line', async () => {
    show(WORKSHOP)
    expect(await screen.findByRole('heading', { name: "You're booked" })).toBeTruthy()
    expect(screen.getByText(/Your spot is booked for/)).toBeTruthy()
    expect(screen.getByText('1 place')).toBeTruthy()
    const text = document.body.textContent
    expect(text).not.toMatch(/Team |start line|your wave|1-person/)
  })

  it('a group booking says how many places', async () => {
    show({ ...WORKSHOP, team: { ...WORKSHOP.team, size: 3 } })
    expect(await screen.findByText(/3 spots are booked for/)).toBeTruthy()
    expect(screen.getByText('3 places')).toBeTruthy()
  })

  it('a race team keeps its team sentence and race-day words', async () => {
    show(RACE)
    expect(await screen.findByRole('heading', { name: "You're in" })).toBeTruthy()
    expect(document.body.textContent).toContain('Team Fast Four is registered for City Relay.')
    expect(screen.getByText('4-person')).toBeTruthy()
    expect(document.body.textContent).toMatch(/start line/)
  })

  it('a solo race entry is not called a team', async () => {
    show({ ...RACE, team: { ...RACE.team, name: 'Pat Example', size: 1 } })
    await screen.findByRole('heading', { name: "You're in" })
    expect(document.body.textContent).toContain("You're registered for City Relay.")
    expect(document.body.textContent).not.toContain('Team Pat Example')
    expect(screen.getByText('Solo')).toBeTruthy()
  })

  it('links the venue to a map only when the read gives a map link', async () => {
    show(WORKSHOP)
    const map = await screen.findByRole('link', { name: CONFIRMED_EXTRAS_COPY.map })
    expect(map.getAttribute('href')).toBe(WORKSHOP.race.map_url)
    cleanup()
    show({ ...WORKSHOP, race: { ...WORKSHOP.race, map_url: null } })
    await screen.findByRole('heading', { name: "You're booked" })
    expect(screen.queryByRole('link', { name: CONFIRMED_EXTRAS_COPY.map })).toBeNull()
  })

  it('offers the WhatsApp share link the read built', async () => {
    show(WORKSHOP)
    const wa = await screen.findByRole('link', { name: CONFIRMED_EXTRAS_COPY.whatsapp })
    expect(wa.getAttribute('href')).toBe(SHARE.whatsapp_url)
  })

  it('Share opens the share sheet where there is one', async () => {
    const share = vi.fn(async () => {})
    vi.stubGlobal('navigator', { share, clipboard: { writeText: vi.fn() } })
    show(WORKSHOP)
    fireEvent.click(await screen.findByRole('button', { name: CONFIRMED_EXTRAS_COPY.share }))
    await waitFor(() => expect(share).toHaveBeenCalledWith({ title: SHARE.title, text: SHARE.title, url: SHARE.url }))
  })

  it('Share copies the link where there is no share sheet', async () => {
    const writeText = vi.fn(async () => {})
    vi.stubGlobal('navigator', { clipboard: { writeText } })
    show(WORKSHOP)
    fireEvent.click(await screen.findByRole('button', { name: CONFIRMED_EXTRAS_COPY.share }))
    expect(await screen.findByText(CONFIRMED_EXTRAS_COPY.copied)).toBeTruthy()
    expect(writeText).toHaveBeenCalledWith(SHARE.url)
  })

  it('points at the confirmation email for managing the booking, and holds no manage link itself', async () => {
    show(WORKSHOP)
    expect(await screen.findByText(CONFIRMED_EXTRAS_COPY.email_with_manage)).toBeTruthy()
    expect(document.body.innerHTML).not.toContain('/event/entry/')
  })

  it('promises no manage link when the event\'s email does not carry one', async () => {
    show({ ...WORKSHOP, email: { sent: true, manage_link: false } })
    expect(await screen.findByText(CONFIRMED_EXTRAS_COPY.email_plain)).toBeTruthy()
    expect(screen.queryByText(CONFIRMED_EXTRAS_COPY.email_with_manage)).toBeNull()
  })

  it.each([
    ['no email was sent (confirmed by hand, or held by the consent gate)', { email: { sent: false, manage_link: false } }],
    ['the read says nothing about an email', { email: undefined }],
    ['a lead-gen sign-up, whatever the read says', { race: { ...WORKSHOP.race, kind: 'lead_gen' }, email: { sent: true, manage_link: true } }],
  ])('says nothing about an email when %s', async (_label, patch) => {
    show({ ...WORKSHOP, ...patch })
    await screen.findByRole('link', { name: CONFIRMED_EXTRAS_COPY.whatsapp })
    expect(screen.queryByText(CONFIRMED_EXTRAS_COPY.email_with_manage)).toBeNull()
    expect(screen.queryByText(CONFIRMED_EXTRAS_COPY.email_plain)).toBeNull()
  })

  it('"Link copied" goes back to "Share" after a moment', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    vi.stubGlobal('navigator', { clipboard: { writeText: vi.fn(async () => {}) } })
    show(WORKSHOP)
    fireEvent.click(await screen.findByRole('button', { name: CONFIRMED_EXTRAS_COPY.share }))
    await screen.findByText(CONFIRMED_EXTRAS_COPY.copied)
    await act(async () => { vi.advanceTimersByTime(2500) })
    // The reset timer can be set a tick after the label shows, so on a slow
    // runner one advance may land before it exists: wait for the label to go.
    await waitFor(() => expect(screen.queryByText(CONFIRMED_EXTRAS_COPY.copied)).toBeNull(), { timeout: 4000 })
    vi.useRealTimers()
  })

  it('an entry that is not confirmed gets no share row and no email line', async () => {
    show({ ...WORKSHOP, status: 'cancelled' })
    await screen.findByRole('heading', { name: 'Entry cancelled' })
    expect(screen.queryByRole('link', { name: CONFIRMED_EXTRAS_COPY.whatsapp })).toBeNull()
    expect(screen.queryByText(CONFIRMED_EXTRAS_COPY.email_with_manage)).toBeNull()
    expect(screen.queryByText(CONFIRMED_EXTRAS_COPY.email_plain)).toBeNull()
  })
})
