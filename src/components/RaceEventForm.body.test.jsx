// @vitest-environment jsdom
//
// LOOK.4: the event form's whole request body, for a new event and for an
// event opened and saved without a change. Every field is spelled out, so a
// field that stops being sent, or is sent differently, fails here.
import { describe, it, expect, afterEach, vi } from 'vitest'
import { render, cleanup, fireEvent, screen, waitFor, act } from '@testing-library/react'
import RaceEventForm from './RaceEventForm.jsx'

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), back: vi.fn(), refresh: vi.fn() }) }))

const HOST = { id: 'host-1', name: 'Riverside Runners', payment_provider: 'stripe_connect', charges_enabled: true, platform_fee_cents: 150, venue_hire_fee_cents: 20000 }

function stubFetch({ hosts = [], locations = [] } = {}) {
  const calls = []
  vi.stubGlobal('fetch', vi.fn((url, opts) => {
    const u = String(url)
    calls.push({ url: u, method: opts?.method || 'GET', body: opts?.body })
    const answer = u === '/api/hosts' ? { success: true, data: hosts }
      : u.startsWith('/api/locations/sendable') ? { success: true, data: locations }
        : u.startsWith('/api/templates') ? { success: true, templates: [] }
          : { success: true, data: {} }
    return Promise.resolve({ ok: true, status: 200, json: async () => answer })
  }))
  return calls
}

async function draw(props, options) {
  const calls = stubFetch(options)
  let view
  await act(async () => { view = render(<RaceEventForm {...props} />) })
  const save = async () => {
    fireEvent.submit(view.container.querySelector('form'))
    await waitFor(() => expect(calls.some((c) => c.method !== 'GET')).toBe(true))
    const writes = calls.filter((c) => c.method !== 'GET')
    expect(writes).toHaveLength(1)
    return { url: writes[0].url, method: writes[0].method, body: JSON.parse(writes[0].body) }
  }
  return { ...view, save }
}

const change = (el, value) => fireEvent.change(el, { target: { value } })

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

const TIERS = [
  { id: 'tier-a', name: 'Early bird', price_cents: 3000, capacity: 20, starts_at: '2026-10-01T08:00:00.000Z', ends_at: '2026-10-31T23:00:00.000Z', min_people: null },
  { id: 'tier-b', name: 'Group', price_cents: 3500, capacity: null, starts_at: null, ends_at: null, min_people: 4 },
]
const QUESTIONS = [
  { id: 'q-a', label: 'Dietary needs', type: 'text', required: false, per: 'person' },
  { id: 'q-b', label: 'Shirt size', type: 'choice', required: true, per: 'person', options: ['S', 'M', 'L'] },
]
const VIDEO_FILE = 'https://example.test/storage/v1/object/public/branding/race-video/ev-1/v.mp4'
const CHARITY = {
  name: 'Example Charity', heading: 'Give a rep', blurb: 'For {{charity}}', match_label: 'Doubled', consent_label: 'Contact me',
  thank_you_title: 'Thanks', thank_you_body: 'Matched {{matched}}', thank_you_body_unmatched: 'Got {{amount}}',
  receipt_subject: 'Your receipt', receipt_intro: 'Thank you', video_url: 'https://youtu.be/abcdefghijk', video_file_url: VIDEO_FILE,
  presets_cents: [1000, 550, 5000], min_cents: 200, max_cents: 100000, goal_cents: 500000, match_multiplier: 2,
  custom_allowed: false, entry_choose_amount: true, entry_min_cents: 750, show_total: false, signup_off: false, include_entries: false,
}
const FIND_TEAM = {
  enabled: true, label: 'Pair me', blurb: 'We will find you a team', confirmation_paragraph: 'You are on the list',
  placed_subject: 'You have a team', placed_intro: 'Hello', closed_note: 'Closed', closed_wave_ids: ['w2'],
}
const POLICY = {
  self_cancel_enabled: false, self_reschedule_enabled: true, cutoff_hours: 24, unpaid_hold_hours: 12,
  cutoff_message: 'Too late', disabled_message: 'Ask the desk', lapsed_message: 'It lapsed',
}
const EMAILS = {
  confirmation_email_subject: 'You are in', confirmation_email_intro: 'See you there', confirmation_email_template_id: 'tpl-1',
  reminder_email_subject: 'Tomorrow', reminder_email_intro: 'Bring water', reminder_email_template_id: 'tpl-2',
  moved_email_subject: 'Moved', moved_email_intro: 'New day', gap_email_subject: 'The difference', gap_email_intro: 'Pay here',
  waitlist_email_subject: 'A spot', waitlist_email_intro: 'Be quick',
}

const FULL_RACE = {
  id: 'ev-1', location_id: 'loc-1', kind: 'race', name: 'Winter Relay', slug: 'riverside-12-dec', description: 'Four legs',
  staff_required: 6, capacity_mode: 'people', race_date: '2026-12-12',
  registration_opens_at: '2026-10-01T08:00:00.000Z', registration_closes_at: '2026-12-11T18:30:00.000Z',
  allowed_team_sizes: [2, 4], active: false, member_pricing_enabled: true, members_only: true, phone_required: true, shared: true,
  host_id: 'host-1', sending_location_id: 'loc-2', venue_hire_fee_cents: 12550, venue_location_id: 'loc-3', held_offsite: false,
  member_fee_cents: 2550, non_member_fee_cents: 4000, pricing_tiers: TIERS, registration_questions: QUESTIONS,
  duration_minutes: 95, wave_window_minutes: 180, tv_logos: ['https://example.test/1.png', 'https://example.test/2.png'],
  hero_image_url: 'https://example.test/hero.jpg', accent_hex: '#1A2B3C', create_in_glofox: true,
  ...EMAILS, charity_enabled: true, charity: CHARITY, find_team: FIND_TEAM, entry_policy: POLICY,
  waves: [
    { id: 'w2', start_time: '10:30:00', capacity: null, label: null, display_order: 1 },
    { id: 'w1', start_time: '09:00:00', capacity: 12, label: 'Morning', display_order: 0 },
  ],
}

describe('RaceEventForm: the request body', () => {
  it('an event with every field set, saved without a change, sends what it holds', async () => {
    const { save } = await draw(
      { race: FULL_RACE, locationId: 'loc-1' },
      { hosts: [HOST], locations: [{ id: 'loc-1', name: 'Riverside', is_master: true }, { id: 'loc-2', name: 'Harbour' }, { id: 'loc-3', name: 'Hillside' }] },
    )
    const { url, method, body } = await save()
    expect([method, url]).toEqual(['PUT', '/api/events/ev-1'])
    expect(body).toEqual({
      name: 'Winter Relay', staff_required: 6, description: 'Four legs', race_date: '2026-12-12',
      registration_opens_at: '2026-10-01T08:00:00.000Z', registration_closes_at: '2026-12-11T18:30:00.000Z',
      allowed_team_sizes: [2, 4], capacity_mode: 'people', active: false, member_pricing_enabled: true, members_only: true,
      phone_required: true, shared: true, host_id: 'host-1', sending_location_id: 'loc-2', venue_hire_fee_cents: 12550,
      member_fee_cents: 2550, non_member_fee_cents: 4000, pricing_tiers: TIERS, registration_questions: QUESTIONS,
      duration_minutes: 95, venue_location_id: 'loc-3', held_offsite: false, wave_window_minutes: 180,
      tv_logos: ['https://example.test/1.png', 'https://example.test/2.png'], hero_image_url: 'https://example.test/hero.jpg',
      accent_hex: '#1A2B3C', create_in_glofox: true, ...EMAILS, charity_enabled: true, charity: CHARITY,
      find_team: FIND_TEAM, entry_policy: POLICY,
      waves: [
        { id: 'w1', start_time: '09:00', capacity: 12, label: 'Morning', display_order: 0 },
        { id: 'w2', start_time: '10:30', capacity: null, label: null, display_order: 1 },
      ],
    })
  })

  const EMPTY_EMAILS = Object.fromEntries(Object.keys(EMAILS).map((k) => [k, null]))
  const DEFAULT_CHARITY = { custom_allowed: true, entry_choose_amount: false, show_total: true, signup_off: false, include_entries: true }
  const DEFAULT_POLICY = { self_cancel_enabled: true, self_reschedule_enabled: true }

  it('an off-site workshop with nothing optional set sends nulls, never made-up values', async () => {
    const { save } = await draw({
      race: {
        id: 'ev-2', location_id: 'loc-1', kind: 'workshop', name: 'Mobility', slug: 'mobility', race_date: '2026-11-02',
        staff_required: 0, capacity_mode: 'teams', allowed_team_sizes: [1], active: true, phone_required: false, held_offsite: true,
        member_fee_cents: 900, member_pricing_enabled: false,
        waves: [{ id: 's2', start_time: '19:00:00', capacity: 10, label: null }, { id: 's1', start_time: '08:15:00', capacity: null, label: 'Early' }],
      },
      locationId: 'loc-1',
    })
    const { method, body } = await save()
    expect(method).toBe('PUT')
    expect(body).toEqual({
      name: 'Mobility', staff_required: 0, description: null, race_date: '2026-11-02', registration_opens_at: null, registration_closes_at: null,
      allowed_team_sizes: [1], capacity_mode: 'teams', active: true, member_pricing_enabled: false, members_only: false, phone_required: false,
      shared: false, host_id: null, sending_location_id: null, member_fee_cents: null, non_member_fee_cents: null, pricing_tiers: null,
      registration_questions: null, duration_minutes: null, venue_location_id: null, held_offsite: true, wave_window_minutes: null,
      tv_logos: [], hero_image_url: null, accent_hex: null, create_in_glofox: false, ...EMPTY_EMAILS, charity_enabled: false,
      charity: DEFAULT_CHARITY, entry_policy: DEFAULT_POLICY,
      waves: [
        { id: 's1', start_time: '08:15', capacity: null, label: 'Early', display_order: 0 },
        { id: 's2', start_time: '19:00', capacity: 10, label: null, display_order: 1 },
      ],
    })
  })

  const NEW_BASE = {
    location_id: 'loc-1', name: 'Spring Open', description: null, registration_opens_at: null, registration_closes_at: null,
    active: true, member_pricing_enabled: false, members_only: false, phone_required: false, shared: false, host_id: null,
    sending_location_id: null, member_fee_cents: null, non_member_fee_cents: null, pricing_tiers: null, registration_questions: null,
    duration_minutes: null, venue_location_id: null, held_offsite: false, wave_window_minutes: null, tv_logos: [],
    hero_image_url: null, accent_hex: null, create_in_glofox: false, ...EMPTY_EMAILS, charity_enabled: false, charity: DEFAULT_CHARITY,
  }
  const nameBox = (c) => c.querySelector('input[type="text"][required]')

  it('a new race with only a name and a date', async () => {
    const { container, save } = await draw({ locationId: 'loc-1' })
    change(nameBox(container), ' Spring Open ')
    change(container.querySelector('input[type="date"]'), '2027-03-06')
    const { url, method, body } = await save()
    expect([method, url]).toEqual(['POST', '/api/events'])
    expect(body).toEqual({
      ...NEW_BASE, kind: 'race', race_date: '2027-03-06', staff_required: 4, allowed_team_sizes: [1, 2, 4], capacity_mode: 'teams',
      find_team: { enabled: false }, entry_policy: DEFAULT_POLICY,
      waves: [{ start_time: '09:00', capacity: null, label: null, display_order: 0 }],
    })
  })

  it('a new open day takes that type\'s defaults, and the switches send what they show', async () => {
    const { container, save } = await draw({ locationId: 'loc-1' })
    fireEvent.click(screen.getByRole('button', { name: /^Open day/ }))
    change(nameBox(container), 'Spring Open')
    change(container.querySelector('input[type="date"]'), '2027-03-06')
    change(container.querySelector('input[title="Start time"]'), '11:00')
    change(container.querySelector('input[title="Spots at this time (empty = unlimited)"]'), '40')
    change(container.querySelector('input[placeholder="Free"]'), '12.5')
    fireEvent.click(screen.getByRole('button', { name: '4-spots' }))
    fireEvent.click(screen.getByRole('button', { name: 'Signups' }))
    fireEvent.click(screen.getByRole('switch', { name: 'Require a phone number' }))
    fireEvent.click(screen.getByRole('switch', { name: 'Active' }))
    const { body } = await save()
    expect(body).toEqual({
      ...NEW_BASE, kind: 'open_day', race_date: '2027-03-06', staff_required: 2, allowed_team_sizes: [1, 2], capacity_mode: 'teams',
      non_member_fee_cents: 1250, phone_required: true, active: false, entry_policy: DEFAULT_POLICY,
      waves: [{ start_time: '11:00', capacity: 40, label: null, display_order: 0 }],
    })
  })

  it('a new lead form sends no date, times or entry policy, and a typed link is sent', async () => {
    const { container, save } = await draw({ locationId: 'loc-1' })
    fireEvent.click(screen.getByRole('button', { name: /^Lead Gen/ }))
    change(nameBox(container), 'Spring Open')
    change(container.querySelector('input[pattern^="^[a-z0-9]"]'), 'Spring-Open')
    const { body } = await save()
    expect(body).toEqual({ ...NEW_BASE, kind: 'lead_gen', slug: 'spring-open', staff_required: 0, allowed_team_sizes: [1], capacity_mode: 'people' })
  })
})

describe('RaceEventForm: no answer to a save', () => {
  it('says so and lets the person save again', async () => {
    const { container } = await draw({ race: { id: 'ev-1', kind: 'race', name: 'Relay', race_date: '2027-01-06', location_id: 'loc-1' }, locationId: 'loc-1' })
    vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new TypeError('Failed to fetch'))))
    fireEvent.submit(container.querySelector('form'))
    expect(await screen.findByText(/No answer from the server/)).toBeTruthy()
    expect(container.querySelector('button[type="submit"]').disabled).toBe(false)
  })
})
