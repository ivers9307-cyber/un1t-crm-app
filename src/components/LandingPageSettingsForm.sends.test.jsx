// @vitest-environment jsdom
//
// LOOK: what the page editor sends for a page saved long ago, and that opening
// it sends nothing. Written against the editor before it was restyled.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, cleanup, act, within } from '@testing-library/react'

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }))
vi.mock('@/lib/supabase', () => ({ createBrowserClient: () => ({}) }))

import LandingPageSettingsForm from './LandingPageSettingsForm'
import { newBlockOfType, BLOCK_TYPES } from '@/lib/landing-page-blocks'

const PLAIN = BLOCK_TYPES.filter((t) => !t.offer).map((t) => t.type)
// Each section as the factory makes it, plus fields this editor does not show.
const oldBlock = (type) => ({ ...newBlockOfType(type, { brand: 'Sample' }), id: `b-${type}`, legacy_note: 'kept', legacy_nested: { a: [1, null, ''] } })
const page = (blocks, over = {}) => ({
  id: 'p-1', organization_id: 'org-1', slug: 'summer', title: 'Summer', kind: 'campaign', scope: 'one',
  primary_location_id: 'loc-1', offer_type: 'none', blocks, chrome: { tone: 'dark' }, publish_state: 'draft', redirect_to: null, ...over,
})

let writes
beforeEach(() => {
  writes = []
  globalThis.fetch = vi.fn(async (url, init) => {
    if (init?.method && init.method !== 'GET') writes.push({ method: init.method, url, body: JSON.parse(init.body) })
    return { ok: true, status: 200, json: async () => ({ success: true, data: init?.method === 'PUT' ? page([]) : [] }) }
  })
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

const open = async (blocks, over, props = {}) => {
  let view
  await act(async () => {
    view = render(<LandingPageSettingsForm page={page(blocks, over)} studios={[]} canEdit availableBookingTypes={[]} availableEvents={[]} brand={{ companyName: 'Sample', shortName: 'Sample' }} {...props} />)
  })
  return view
}
const save = () => act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save changes' })) })
const say = (data) => act(async () => { window.dispatchEvent(new MessageEvent('message', { origin: window.location.origin, data: { namespace: 'lp-editor', ...data } })) })
const ids = () => writes.at(-1).body.blocks.map((b) => b.id)

describe('LandingPageSettingsForm: what it sends', () => {
  it('opening a page, folding and unfolding it sends nothing and leaves nothing unsaved', async () => {
    await open(PLAIN.map(oldBlock))
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Collapse all' })) })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Expand all' })) })
    expect(writes).toEqual([])
    expect(screen.queryByText('Save your changes first.')).toBeNull()
  })

  it.each(PLAIN)('an old %s section goes back with every field it had', async (type) => {
    const block = oldBlock(type)
    await open([block])
    await save()
    expect(writes).toHaveLength(1)
    expect(writes[0].body.blocks).toEqual([block])
  })

  it('an old offer section goes back with every field it had', async () => {
    for (const [offer_type, type] of [['paid_trial', 'paid_trial'], ['corp_promo', 'corp_promo'], ['campaign_funnel', 'campaign_funnel']]) {
      const block = oldBlock(type)
      await open([block], { offer_type })
      await save()
      expect(writes.at(-1).body.blocks, type).toEqual([block])
      cleanup()
    }
  })

  it('moving, copying, deleting and adding from the preview are sent by Save alone', async () => {
    await open([oldBlock('hero'), oldBlock('stats'), oldBlock('pillars')])
    await say({ type: 'move-block', blockId: 'b-stats', direction: 'up' })
    await say({ type: 'duplicate-block', blockId: 'b-pillars' })
    await say({ type: 'delete-block', blockId: 'b-hero' })
    await say({ type: 'add-block', blockType: 'testimonial', atIndex: 0 })
    await say({ type: 'edit-field', blockId: 'b-pillars', path: ['legacy_note'], value: 'typed' })
    expect(writes).toEqual([])
    await save()
    expect(writes[0].body.blocks.map((b) => b.type)).toEqual(['testimonial', 'stats', 'pillars', 'pillars'])
    expect(writes[0].body.blocks[2].legacy_note).toBe('typed')
  })

  it('Delete section asks first: keeping it changes nothing, deleting it goes out with Save', async () => {
    await open([oldBlock('hero'), oldBlock('stats')])
    const bin = () => screen.getAllByRole('button', { name: 'Delete section' })[1]
    const press = (name) => act(async () => { fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name })) })
    await act(async () => { fireEvent.click(bin()) })
    expect(screen.getByRole('dialog').textContent).toContain(`Remove this ${BLOCK_TYPES.find((t) => t.type === 'stats').label} section?`)
    await press('Keep it')
    expect(screen.queryByRole('dialog')).toBeNull()
    await save()
    expect(ids()).toEqual(['b-hero', 'b-stats'])
    await act(async () => { fireEvent.click(bin()) })
    await press('Remove section')
    expect(writes).toHaveLength(1)
    await save()
    expect(ids()).toEqual(['b-hero'])
  })

  it('Add section appends the chosen type; Cancel adds nothing', async () => {
    await open([oldBlock('hero')])
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Add section' })) })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Cancel' })) })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Add section' })) })
    const label = BLOCK_TYPES.find((t) => t.type === 'stats').label
    await act(async () => { fireEvent.click(screen.getAllByRole('button').find((b) => within(b).queryByText(label) && !b.getAttribute('aria-label'))) })
    await save()
    expect(writes[0].body.blocks.map((b) => b.type)).toEqual(['hero', 'stats'])
  })

  it('a half-typed video address keeps the editor open and is sent as typed', async () => {
    await open([{ id: 'b-embed', type: 'embed', title: '', url: 'https://youtu.be/abc123', caption: '' }])
    await act(async () => { fireEvent.change(screen.getByDisplayValue('https://youtu.be/abc123'), { target: { value: 'youtu.be/' } }) })
    expect(screen.getByDisplayValue('youtu.be/')).toBeTruthy()
    await save()
    expect(writes[0].body.blocks[0].url).toBe('youtu.be/')
  })

  it('a list that could not be read is said, never shown as empty', async () => {
    const blocks = [oldBlock('booking'), oldBlock('event')]
    await open(blocks)
    expect(screen.getByText(/^No active booking types found/)).toBeTruthy()
    expect(screen.getByText(/^No active events at this studio/)).toBeTruthy()
    cleanup()
    await open(blocks, {}, { unreadable: { bookingTypes: true, events: true } })
    expect(screen.queryByText(/^No active/)).toBeNull()
    expect(screen.getByText(/couldn.t load the booking types/)).toBeTruthy()
    expect(screen.getByText(/couldn.t load the events/)).toBeTruthy()
    await save()
    expect(writes[0].body.blocks).toEqual(blocks)
  })
})
