// @vitest-environment jsdom
//
// TIMELINEZONE.1 — the pipeline drawer's Timeline. The drawer fetches its rows
// in the browser, so the zones its times are written in come with them: the
// bundle's `studio_zones` (GET /api/contacts/[id]/command-centre?scope=drawer).
// Each row is on the clock of the studio it was filed at; a row with no studio
// is on the contact's home studio clock, which is not always the board's.
//
// The real Timeline is rendered here on purpose: the drawer's own test stubs
// it out, and this is about the text the two produce together. The machine's
// zone stands for the viewer's browser (process.env.TZ, as the other zone
// tests move it).
process.env.TZ = 'America/Los_Angeles' // neither studio's zone, nor the board's

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, cleanup, screen } from '@testing-library/react'

// Not under test: the action bar and the composer fetch for themselves.
vi.mock('@/components/PersonActionBar', () => ({ default: () => null }))
vi.mock('@/components/ContactComposer', () => ({ default: () => null }))

const { default: ContactDrawer } = await import('./ContactDrawer.jsx')

const DUBLIN = 'a0000000-0000-4000-8000-00000000000d'
const NEW_YORK = 'a0000000-0000-4000-8000-00000000000e'
const SUMMER = '2026-07-14T16:34:00.000Z'
const WINTER = '2026-12-01T16:34:00.000Z'

// A New York contact who also has a row filed at the Dublin studio.
const BUNDLE = {
  success: true,
  contact: { id: 'c-1', name: 'Alex Example', location_id: NEW_YORK, pipeline_stage_slug: 'new_lead' },
  activities: [
    { id: 'a-ny', type: 'call', subject: 'Call', note: 'New York studio, summer', location_id: NEW_YORK, created_at: SUMMER },
  ],
  notes: [
    { id: 'n-dub', content: 'Dublin studio, summer', location_id: DUBLIN, author: 'staff', created_at: SUMMER },
    { id: 'n-none', content: 'No studio on the row', location_id: null, author: 'mia', created_at: WINTER },
  ],
  sequences: [],
  permissions: {},
  studio_zones: { [DUBLIN]: 'Europe/Dublin', [NEW_YORK]: 'America/New_York' },
}

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => BUNDLE })))
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  process.env.TZ = 'America/Los_Angeles'
})

const timeOf = async (text) => (await screen.findByText(text))
  .closest('.p-4.flex.gap-3').querySelector('.justify-between > span').textContent

describe('ContactDrawer — the Timeline\'s times', () => {
  it('each row is on its own studio\'s clock, whatever the viewer\'s machine or the board says', async () => {
    process.env.TZ = 'Europe/Dublin' // the viewer's browser
    render(<ContactDrawer contactId="c-1" locationId={DUBLIN} timezone="Asia/Tokyo" onNavigate={() => {}} onClose={() => {}} />)
    expect(await timeOf('Dublin studio, summer')).toBe('14 Jul, 17:34')
    expect(await timeOf('New York studio, summer')).toBe('14 Jul, 12:34 EDT')
  })

  it('a row with no studio is on the contact\'s home studio clock, not the board\'s', async () => {
    process.env.TZ = 'Europe/Dublin'
    render(<ContactDrawer contactId="c-1" locationId={DUBLIN} timezone="Asia/Tokyo" onNavigate={() => {}} onClose={() => {}} />)
    expect(await timeOf('No studio on the row')).toBe('1 Dec, 11:34 EST')
  })
})
