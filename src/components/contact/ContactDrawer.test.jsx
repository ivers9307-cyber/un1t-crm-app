// @vitest-environment jsdom
//
// WAITLIST.6 — the same Cold defect as ContactHeaderBand, in the pipeline
// slide-over. Cold writes contacts.pipeline_dismissed_at and only the derived
// classifier reads it; mig 594's `pipelines.mode` keeps that classifier off a
// manual board entirely, so on Hatch Street's waitlist board the item said
// nothing that column 4 ("Not interested") does not already say by hand.
//
// jsdom (not renderToStaticMarkup, the model the sibling component tests use):
// the drawer paints nothing but a skeleton until its command-centre fetch
// resolves in an effect, and effects do not run during server rendering — a
// static render would assert on a loading state and pass for the wrong reason.
// Nothing here measures layout; jsdom cannot see layout and must never be
// asked to.
//
// Asserted on the `actions` PersonActionBar receives: the kebab menu is closed
// until it is clicked, so no menu item is in the DOM either way.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, cleanup, screen, waitFor, fireEvent } from '@testing-library/react'

// COLDMOVE.1 — the stand-in also offers the one thing the real bar tells its
// host: that a Cold press was saved.
vi.mock('@/components/PersonActionBar', () => ({
  default: ({ actions, onColdToggled }) => (
    <div data-testid="actions" data-actions={(actions || []).join(',')}>
      <button type="button" onClick={() => onColdToggled?.(true)}>cold press saved</button>
    </div>
  ),
}))
// Not under test — the drawer's composer and timeline pull their own weight
// (templates, filters) and would make this a test about them.
vi.mock('@/components/ContactComposer', () => ({ default: () => null }))
vi.mock('@/components/contact/ContactTimeline', () => ({ default: () => null }))

const { default: ContactDrawer } = await import('./ContactDrawer.jsx')

const BUNDLE = {
  success: true,
  contact: {
    id: 'c-1',
    name: 'Ada Lovelace',
    location_id: 'l-1',
    pipeline_stage_slug: 'new_lead',
  },
  activities: [],
  notes: [],
  sequences: [],
  permissions: {},
}

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => BUNDLE })))
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

async function actionsFor(props) {
  render(
    <ContactDrawer contactId="c-1" locationId="l-1" onNavigate={() => {}} onClose={() => {}} {...props} />,
  )
  const el = await waitFor(() => screen.getByTestId('actions'))
  return (el.getAttribute('data-actions') || '').split(',')
}

describe('ContactDrawer — Cold on a derived board', () => {
  it('offers Cold when manual is false', async () => {
    expect(await actionsFor({ manual: false })).toContain('cold')
  })

  it('offers Cold when manual is not passed at all', async () => {
    // Stillorgan's acquisition board — and any caller that cannot resolve a
    // board — renders through this default. Nothing about it changes.
    expect(await actionsFor({})).toEqual(['log_contact', 'task', 'sequence', 'cancel_form', 'cold'])
  })
})

describe('ContactDrawer — Cold is hidden on a manual board', () => {
  it('drops Cold when manual is true', async () => {
    expect(await actionsFor({ manual: true })).toEqual(['log_contact', 'task', 'sequence', 'cancel_form'])
  })

  it('keeps every other action', async () => {
    const actions = await actionsFor({ manual: true })
    expect(actions).toContain('task')
    expect(actions).toContain('sequence')
    expect(actions).toContain('cancel_form')
  })
})

describe('ContactDrawer — Task follows Contacts at the board\'s studio (C146 TASKSNEEDCONTACTS.1)', () => {
  it('drops Task when canTask is false', async () => {
    expect(await actionsFor({ canTask: false })).toEqual(['sequence', 'cancel_form', 'cold'])
  })

  it('keeps Task when canTask is true', async () => {
    expect(await actionsFor({ canTask: true })).toContain('task')
  })
})

// COLDMOVE.1 — a Cold press made from the panel closes it. The card has just
// left the board the panel was opened from, and the panel's own copy of the
// contact (read once, when it opened) would go on offering "Mark as Cold" for
// someone who already is: the press looked like it had done nothing.
describe('ContactDrawer — a Cold press made from the panel', () => {
  it('closes the panel once the press is saved', async () => {
    const onClose = vi.fn()
    render(<ContactDrawer contactId="c-1" locationId="l-1" onNavigate={() => {}} onClose={onClose} />)
    fireEvent.click(await waitFor(() => screen.getByRole('button', { name: 'cold press saved' })))
    expect(onClose).toHaveBeenCalledTimes(1)
  })
})
