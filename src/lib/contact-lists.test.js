// AUDLISTS.1 — saved lists of people: the one module that reads and writes them.
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/lib/audience-filter', () => ({
  resolveVirtualIdSets: vi.fn(async () => ({ include: null, exclude: new Set(), present: false })),
}))
vi.mock('@/lib/audience-eligibility', () => ({ buildEligibleAudienceQuery: vi.fn() }))

import {
  listContactLists, loadContactList, audienceContactIds, contactIdsAtStudio, createContactList,
  contactListMemberIds, contactListUses, deleteContactList, ContactListError, LIST_MAX_PEOPLE, LISTS_MAX_PER_STUDIO,
} from './contact-lists'
import { buildEligibleAudienceQuery } from '@/lib/audience-eligibility'
import { resolveVirtualIdSets } from '@/lib/audience-filter'

const LOC = 'loc-1'
const LIST = '11111111-1111-4111-8111-111111111111'

// A recording fake. `answer(table, call)` returns { data, error, count } for
// the awaited chain; every chained method is recorded on `call.ops`.
function fakeDb(answer) {
  const calls = []
  const db = {
    calls,
    from(table) {
      const call = { table, ops: [] }
      calls.push(call)
      const done = () => Promise.resolve(answer(table, call) ?? { data: [], error: null })
      const b = {
        range: (from, to) => { call.ops.push(['range', from, to]); return done().then((r) => (from === 0 ? r : { ...r, data: [] })) },
        maybeSingle: () => { call.ops.push(['maybeSingle']); return done().then((r) => ({ ...r, data: Array.isArray(r.data) ? (r.data[0] ?? null) : r.data })) },
        single: () => { call.ops.push(['single']); return done().then((r) => ({ ...r, data: Array.isArray(r.data) ? (r.data[0] ?? null) : r.data })) },
        then: (ok, fail) => done().then(ok, fail),
      }
      for (const m of ['select', 'insert', 'delete', 'eq', 'in', 'order', 'limit']) b[m] = (...a) => { call.ops.push([m, ...a]); return b }
      return b
    },
  }
  return db
}
const op = (call, name) => call.ops.filter((o) => o[0] === name)
const did = (call, name) => op(call, name).length > 0

describe('reading lists', () => {
  it('lists a studio\'s lists by name, each with its counted size', async () => {
    const db = fakeDb((table, call) => {
      if (table === 'contact_lists') return { data: [{ id: 'a', name: 'Alpha' }, { id: 'b', name: 'Beta' }], error: null }
      const listId = op(call, 'eq').find((o) => o[1] === 'list_id')[2]
      return { count: listId === 'a' ? 12 : 0, error: null }
    })
    expect(await listContactLists(db, LOC)).toEqual([{ id: 'a', name: 'Alpha', people: 12 }, { id: 'b', name: 'Beta', people: 0 }])
    expect(op(db.calls[0], 'eq')).toContainEqual(['eq', 'location_id', LOC])
  })

  it('a failed size read throws: a size is never shown as zero by mistake', async () => {
    const db = fakeDb((table) => (table === 'contact_lists' ? { data: [{ id: 'a', name: 'Alpha' }], error: null } : { count: null, error: { message: 'down' } }))
    await expect(listContactLists(db, LOC)).rejects.toThrow(/down/)
  })

  it('loads a list only at its own studio', async () => {
    const db = fakeDb(() => ({ data: [], error: null }))
    expect(await loadContactList(db, 'other-studio', LIST)).toBe(null)
    expect(op(db.calls[0], 'eq')).toEqual([['eq', 'id', LIST], ['eq', 'location_id', 'other-studio']])
  })

  it('reads every member, paged', async () => {
    const db = fakeDb(() => ({ data: [{ contact_id: 'c1' }, { contact_id: 'c2' }, { contact_id: 'c1' }], error: null }))
    expect(await contactListMemberIds(db, LIST)).toEqual(['c1', 'c2'])
  })
})

describe('who goes on a list', () => {
  beforeEach(() => vi.clearAllMocks())

  it('an audience list is everyone the filter MATCHES at the studio: no channel, so no consent gate', async () => {
    const pages = [Array.from({ length: 1000 }, (_, i) => ({ id: `p${i}` })), [{ id: 'last' }]]
    let i = 0
    buildEligibleAudienceQuery.mockImplementation(async () => {
      const page = pages[i++] ?? []
      const q = { order: () => q, range: () => Promise.resolve({ data: page, error: null }) }
      return { query: q }
    })
    const filter = { logic: 'and', filters: [{ field: 'campaign_sent', op: 'eq', value: 'x' }] }
    const ids = await audienceContactIds('db', { filter, locationId: LOC })
    expect(ids.length).toBe(1001)
    expect(resolveVirtualIdSets).toHaveBeenCalledTimes(1)
    for (const call of buildEligibleAudienceQuery.mock.calls) expect(call[0]).toMatchObject({ channel: null, filter, locationId: LOC, columns: 'id' })
  })

  it('chosen people are kept only if they are people at this studio', async () => {
    const db = fakeDb(() => ({ data: [{ id: 'c1' }, { id: 'c3' }], error: null }))
    expect(await contactIdsAtStudio(db, LOC, ['c1', 'c2', 'c3', 'c1', null])).toEqual(['c1', 'c3'])
    expect(db.calls[0].table).toBe('studio_contacts')
    expect(op(db.calls[0], 'eq')).toContainEqual(['eq', 'studio_location_id', LOC])
  })
})

describe('createContactList', () => {
  const args = { locationId: LOC, name: '  Sale buyers  ', source: 'audience', createdVia: 'mcp', createdBy: 'user-1' }

  it('saves the list, then its people in chunks, with who made it and how', async () => {
    const db = fakeDb((table, call) => {
      if (table === 'contact_lists' && did(call, 'insert')) return { data: [{ id: LIST, name: 'Sale buyers' }], error: null }
      if (table === 'contact_lists') return { count: 3, error: null }
      return { data: null, error: null }
    })
    const ids = Array.from({ length: 1200 }, (_, i) => `c${i}`)
    expect(await createContactList(db, { ...args, contactIds: [...ids, 'c0'] })).toEqual({ id: LIST, name: 'Sale buyers', people: 1200 })
    const insert = op(db.calls.find((c) => c.table === 'contact_lists' && did(c, 'insert')), 'insert')[0][1]
    expect(insert).toEqual({ location_id: LOC, name: 'Sale buyers', description: null, source: 'audience', created_via: 'mcp', created_by: 'user-1' })
    const memberWrites = db.calls.filter((c) => c.table === 'contact_list_members')
    expect(memberWrites.map((c) => op(c, 'insert')[0][1].length)).toEqual([500, 500, 200])
    expect(op(memberWrites[0], 'insert')[0][1][0]).toEqual({ list_id: LIST, contact_id: 'c0' })
  })

  it('refuses an empty list, an oversized one, a full studio and a taken name', async () => {
    const quiet = fakeDb(() => ({ count: 0, data: [], error: null }))
    await expect(createContactList(quiet, { ...args, contactIds: [] })).rejects.toMatchObject({ code: 'empty' })
    await expect(createContactList(quiet, { ...args, contactIds: Array.from({ length: LIST_MAX_PEOPLE + 1 }, (_, i) => `c${i}`) })).rejects.toMatchObject({ code: 'too_large' })
    expect(quiet.calls).toEqual([])
    const full = fakeDb(() => ({ count: LISTS_MAX_PER_STUDIO, error: null }))
    await expect(createContactList(full, { ...args, contactIds: ['c1'] })).rejects.toMatchObject({ code: 'too_many_lists' })
    const taken = fakeDb((table, call) => (did(call, 'insert') ? { data: null, error: { code: '23505', message: 'duplicate key' } } : { count: 0, error: null }))
    await expect(createContactList(taken, { ...args, contactIds: ['c1'] })).rejects.toBeInstanceOf(ContactListError)
  })

  it('a failed member write removes the list again: no half-written list is left looking complete', async () => {
    const db = fakeDb((table, call) => {
      if (table === 'contact_list_members') return { data: null, error: { message: 'insert blew up' } }
      if (did(call, 'insert')) return { data: [{ id: LIST, name: 'Sale buyers' }], error: null }
      return { count: 0, data: null, error: null }
    })
    await expect(createContactList(db, { ...args, contactIds: ['c1'] })).rejects.toThrow(/insert blew up/)
    const undo = db.calls.find((c) => c.table === 'contact_lists' && did(c, 'delete'))
    expect(op(undo, 'eq')).toEqual([['eq', 'id', LIST], ['eq', 'location_id', LOC]])
  })
})

describe('deleting a list', () => {
  const tables = (uses) => (table, call) => {
    if (table === 'contact_lists' && did(call, 'maybeSingle')) return { data: [{ id: LIST, name: 'Old list', location_id: LOC }], error: null }
    if (table === 'contact_lists') return { data: null, error: null }
    return { data: uses[table] || [], error: null }
  }
  const naming = { logic: 'and', filters: [{ field: 'contact_list', op: 'neq', value: LIST }] }

  it('names what still uses the list: unsent emails and broadcasts, segments and sequences', async () => {
    const db = fakeDb(tables({
      campaigns: [{ id: 1, name: 'Sale', status: 'scheduled', audience_filter: naming }, { id: 2, name: 'Other', status: 'draft', audience_filter: { logic: 'and', filters: [] } }],
      whatsapp_broadcasts: [{ id: 3, name: 'Final hours', status: 'draft', audience_filter: naming }],
      contact_segments: [{ id: 4, name: 'Not buyers', filter: naming }],
      email_sequences: [{ id: 5, name: 'Welcome', status: 'active', audience_filter: null }],
    }))
    expect(await contactListUses(db, LOC, LIST)).toEqual([
      'the email "Sale" (scheduled)', 'the WhatsApp broadcast "Final hours" (draft)', 'the segment "Not buyers"',
    ])
    // Only unfinished sends are read, and only at this studio.
    const campaigns = db.calls.find((c) => c.table === 'campaigns')
    expect(op(campaigns, 'in')).toContainEqual(['in', 'status', ['draft', 'scheduled', 'queued', 'sending']])
    for (const c of db.calls) expect(op(c, 'eq')).toContainEqual(['eq', 'location_id', LOC])
  })

  it('refuses while something uses it, and deletes when nothing does', async () => {
    const used = fakeDb(tables({ contact_segments: [{ id: 4, name: 'Not buyers', filter: naming }] }))
    await expect(deleteContactList(used, LOC, LIST)).rejects.toMatchObject({ code: 'in_use' })
    expect(used.calls.some((c) => did(c, 'delete'))).toBe(false)

    const free = fakeDb(tables({}))
    expect(await deleteContactList(free, LOC, LIST)).toEqual({ id: LIST, name: 'Old list' })
    expect(op(free.calls.find((c) => did(c, 'delete')), 'eq')).toEqual([['eq', 'id', LIST], ['eq', 'location_id', LOC]])
  })

  it('another studio\'s list is not found; a check that cannot be read is never "unused"', async () => {
    const none = fakeDb(() => ({ data: [], error: null }))
    await expect(deleteContactList(none, 'other', LIST)).rejects.toMatchObject({ code: 'not_found' })
    const broken = fakeDb((table, call) => (table === 'contact_lists' && did(call, 'maybeSingle') ? { data: [{ id: LIST, name: 'Old list' }], error: null } : { data: null, error: { message: 'segments down' } }))
    await expect(deleteContactList(broken, LOC, LIST)).rejects.toThrow(/segments down/)
    expect(broken.calls.some((c) => did(c, 'delete'))).toBe(false)
  })
})
