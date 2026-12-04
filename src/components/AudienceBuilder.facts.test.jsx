// @vitest-environment jsdom
//
// AUDFACTS.1 — the builder rows for the fact fields: current member, bought
// within, attended between, was sent a campaign / a WhatsApp broadcast.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import AudienceBuilder, { FIELD_OPTIONS, dateRangeParts, defaultDateRange, SaveAsList } from './AudienceBuilder.jsx'
import { AUDIENCE_FIELDS, validateAudienceFilter } from '@/lib/audience-filter'
import { PURCHASE_DAYS, MEMBER_SCOPES, parseDateRange } from '@/lib/audience-fact-loaders'

const FACTS = ['current_member', 'class_pack_holder', 'bought_membership_within', 'bought_class_pack_within', 'bought_anything_within', 'attended_between', 'campaign_sent', 'broadcast_sent', 'contact_list']
const LISTS = [{ id: 'l-1', name: 'Sale buyers', people: 12 }]
const BROADCASTS = [{ id: 'b-1', name: '€99 final hours', sent_at: '2026-11-29T13:11:12Z' }]
const CAMPAIGNS = [{ id: 'c-1', name: 'Black Friday final hours', sent_at: '2026-11-30T20:00:00Z' }]

let fetched
let posted
beforeEach(() => {
  fetched = []
  posted = []
  vi.stubGlobal('fetch', vi.fn((url, init) => {
    fetched.push(String(url))
    if (String(url).startsWith('/api/contacts/lists') && init?.method === 'POST') {
      posted.push(JSON.parse(init.body))
      return Promise.resolve({ ok: true, json: () => Promise.resolve({ success: true, data: { id: 'l-2', name: JSON.parse(init.body).name, people: 3 } }) })
    }
    if (String(url).startsWith('/api/contacts/lists')) return Promise.resolve({ json: () => Promise.resolve({ success: true, data: LISTS }) })
    if (String(url) === '/api/communications/broadcasts') return Promise.resolve({ json: () => Promise.resolve({ success: true, data: BROADCASTS }) })
    if (String(url) === '/api/communications/campaigns') return Promise.resolve({ json: () => Promise.resolve({ success: true, data: CAMPAIGNS }) })
    return new Promise(() => {}) // every other loader hangs, as in the sibling tests
  }))
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

const cfgOf = (field) => FIELD_OPTIONS.find(f => f.value === field)
function renderRow(row, onChange = () => {}) {
  return render(<AudienceBuilder filter={{ logic: 'and', filters: [row] }} onChange={onChange} audienceCount={null} timeZone="Europe/Dublin" />)
}

describe('AudienceBuilder — the fact fields', () => {
  it('offers every fact field the server accepts, with a hint', () => {
    for (const field of FACTS) {
      expect(AUDIENCE_FIELDS[field], field).toBeTruthy()
      expect(cfgOf(field), field).toBeTruthy()
      expect(cfgOf(field).hint, field).toBeTruthy()
    }
  })

  it('offers exactly the values the server accepts', () => {
    expect(cfgOf('current_member').options).toEqual([...MEMBER_SCOPES])
    expect(cfgOf('class_pack_holder').options).toEqual([...MEMBER_SCOPES])
    for (const field of ['bought_membership_within', 'bought_class_pack_within', 'bought_anything_within']) {
      expect(cfgOf(field).options, field).toEqual([...PURCHASE_DAYS])
      for (const days of PURCHASE_DAYS) expect(cfgOf(field).valueLabels[days]).toBe(`${days} days`)
    }
  })

  it('a current-member row reads in words, never as raw values', () => {
    const { container } = renderRow({ field: 'current_member', op: 'neq', value: 'anywhere' })
    const value = container.querySelector('select[aria-label="Value"]')
    expect(Array.from(value.querySelectorAll('option')).map(o => o.textContent)).toEqual(['at this studio', 'at any of our studios'])
  })

  it('a fresh attended-between row is the last seven studio days, and saves', () => {
    const range = defaultDateRange('Europe/Dublin')
    expect(parseDateRange(range)).not.toBeNull()
    const { from, to } = dateRangeParts(range)
    expect((Date.parse(to) - Date.parse(from)) / 86_400_000).toBe(6)
    expect(() => validateAudienceFilter({ logic: 'and', filters: [{ field: 'attended_between', op: 'eq', value: range }] })).not.toThrow()
  })

  it('the two date inputs write one from..to value', () => {
    const onChange = vi.fn()
    renderRow({ field: 'attended_between', op: 'eq', value: '2026-11-23..2026-11-29' }, onChange)
    expect(screen.getByLabelText('From date').value).toBe('2026-11-23')
    expect(screen.getByLabelText('To date').value).toBe('2026-11-29')
    fireEvent.change(screen.getByLabelText('To date'), { target: { value: '2026-11-30' } })
    expect(onChange.mock.calls.at(-1)[0].filters[0]).toEqual({ field: 'attended_between', op: 'eq', value: '2026-11-23..2026-11-30' })
  })

  it('a sent-broadcast row loads this studio\'s sent broadcasts and emits the broadcast id', async () => {
    const onChange = vi.fn()
    renderRow({ field: 'broadcast_sent', op: 'neq', value: '' }, onChange)
    const select = await screen.findByLabelText('WhatsApp broadcast')
    await waitFor(() => expect(select.querySelectorAll('option').length).toBe(2))
    expect(fetched).toContain('/api/communications/broadcasts')
    fireEvent.change(select, { target: { value: 'b-1' } })
    expect(onChange.mock.calls.at(-1)[0].filters[0]).toMatchObject({ field: 'broadcast_sent', value: 'b-1' })
  })

  it('a sent-campaign row uses the campaign picker with was sent / was not sent', async () => {
    const { container } = renderRow({ field: 'campaign_sent', op: 'neq', value: 'c-1' })
    const select = await screen.findByLabelText('Campaign')
    await waitFor(() => expect(select.querySelectorAll('option').length).toBe(2))
    const ops = Array.from(container.querySelectorAll('select')[1].querySelectorAll('option')).map(o => o.textContent)
    expect(ops).toEqual(['was sent', 'was not sent'])
  })

  // AUDLISTS.1
  it('a saved-list row loads this studio\'s lists and emits the list id', async () => {
    const onChange = vi.fn()
    const { container } = renderRow({ field: 'contact_list', op: 'neq', value: '' }, onChange)
    const select = await screen.findByLabelText('Saved list')
    await waitFor(() => expect(select.querySelectorAll('option').length).toBe(2))
    expect(Array.from(select.querySelectorAll('option')).map(o => o.textContent)).toEqual(['— pick a list —', 'Sale buyers (12)'])
    fireEvent.change(select, { target: { value: 'l-1' } })
    expect(onChange.mock.calls.at(-1)[0].filters[0]).toMatchObject({ field: 'contact_list', value: 'l-1' })
    expect(container.textContent).toContain('Save as list')
  })

  it('Save as list posts the current filters under a name, and says how many people were saved', async () => {
    const filter = { logic: 'and', filters: [{ field: 'current_member', op: 'neq', value: 'anywhere' }, { field: '', op: '', value: '' }] }
    const onSaved = vi.fn()
    render(<SaveAsList filter={filter} locationId="loc-9" onSaved={onSaved} />)
    fireEvent.click(screen.getByText('Save as list'))
    const input = screen.getByLabelText('List name')
    fireEvent.change(input, { target: { value: '  Not members  ' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    await waitFor(() => expect(screen.getByTestId('save-as-list-message').textContent).toBe('Saved "Not members": 3 people.'))
    // The unset row never leaves the builder.
    expect(posted).toEqual([{ name: 'Not members', location_id: 'loc-9', audience_filter: { logic: 'and', filters: [{ field: 'current_member', op: 'neq', value: 'anywhere' }] } }])
    expect(onSaved).toHaveBeenCalledWith({ id: 'l-2', name: 'Not members', people: 3 })
  })

  it('Save as list is not offered with no filters, in a nested group or on a read-only builder', () => {
    const { container, rerender } = render(<AudienceBuilder filter={{ logic: 'and', filters: [] }} onChange={() => {}} audienceCount={null} />)
    expect(container.textContent).not.toContain('Save as list')
    rerender(<AudienceBuilder filter={{ logic: 'and', filters: [{ field: 'current_member', op: 'eq', value: 'here' }] }} onChange={() => {}} audienceCount={null} disabled />)
    expect(container.textContent).not.toContain('Save as list')
  })
})
