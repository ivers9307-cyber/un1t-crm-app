// AUDLISTS.1 — the `list_contact_lists` and `create_contact_list` tools.
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/lib/log', () => ({ logError: vi.fn(), logWarn: vi.fn(), logInfo: vi.fn() }))
vi.mock('@/lib/contact-lists', async (importOriginal) => ({
  ...(await importOriginal()),
  listContactLists: vi.fn(),
  createContactList: vi.fn(),
  audienceContactIds: vi.fn(),
}))

import { runTool } from './registry.js'
import { TOOLS } from './index.js'
import listContactListsTool from './list-contact-lists.js'
import createContactListTool from './create-contact-list.js'
import { listContactLists, createContactList, audienceContactIds, ContactListError } from '@/lib/contact-lists'

const DUB = '0b6d5d8e-6f0c-4a49-9a8e-2b8f0c6d1a01'
const NOEMAIL = '0b6d5d8e-6f0c-4a49-9a8e-2b8f0c6d1a02'
const READONLY = '0b6d5d8e-6f0c-4a49-9a8e-2b8f0c6d1a03'
const ME = '0b6d5d8e-6f0c-4a49-9a8e-2b8f0c6d1b01'
const FILTER = { logic: 'and', filters: [{ field: 'current_member', op: 'neq', value: 'anywhere' }] }

function auth() {
  const loc = (id, name) => ({ id, name, timezone: 'Europe/Dublin', organization_id: 'org-1' })
  const locations = [loc(DUB, 'Dublin Studio'), loc(NOEMAIL, 'No Email'), loc(READONLY, 'Email only')]
  const mk = (perms) => ({ role: 'staff', permissions: { mcp_access: true, ...perms } })
  return {
    token: 't', clientId: 'client-1', scopes: [],
    extra: {
      user: {
        id: ME, full_name: 'Pat', role: 'staff', isMaster: false, locations, activeLocation: locations[0],
        rolesByLocation: { [DUB]: 'staff', [NOEMAIL]: 'staff', [READONLY]: 'staff' },
        assignmentsByLocation: {
          [DUB]: mk({ email: true, contacts: true }),
          [NOEMAIL]: mk({ email: false, contacts: true }),
          [READONLY]: mk({ email: true, contacts: false }),
        },
      },
      enabledOrgIds: ['org-1'],
      mcpAccessAnywhere: true,
    },
  }
}
const db = { from: () => { throw new Error('the tools read through contact-lists.js only') } }
const run = (tool, input) => runTool(tool, input, auth(), { db })

describe('list_contact_lists', () => {
  beforeEach(() => vi.clearAllMocks())

  it('is registered, read-only, gated on email, and lists this studio\'s lists', async () => {
    expect(TOOLS).toContain(listContactListsTool)
    expect(listContactListsTool.writes).toBeFalsy()
    expect(await run(listContactListsTool, { studio_id: NOEMAIL })).toMatchObject({ ok: false, code: 'forbidden' })
    listContactLists.mockResolvedValue([{ id: 'l1', name: 'Sale buyers', description: null, source: 'audience', created_via: 'mcp', created_by: 'someone', people: 12 }])
    const out = await run(listContactListsTool, {})
    expect(out).toMatchObject({ ok: true })
    expect(listContactLists).toHaveBeenCalledWith(db, DUB)
    const text = JSON.stringify(out)
    expect(text).toContain('Sale buyers')
    expect(text).toContain('made_by_claude')
    expect(text).not.toContain('someone') // who made it is not handed to the agent
  })
})

describe('create_contact_list', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    audienceContactIds.mockResolvedValue(['c1', 'c2'])
    createContactList.mockResolvedValue({ id: 'l1', name: 'Not members', people: 2 })
  })

  it('is registered as a write, and needs Email and Contacts at the studio', async () => {
    expect(TOOLS).toContain(createContactListTool)
    expect(createContactListTool.writes).toBe(true)
    expect(await run(createContactListTool, { name: 'x', filter: FILTER, studio_id: NOEMAIL })).toMatchObject({ ok: false, code: 'forbidden' })
    expect(await run(createContactListTool, { name: 'x', filter: FILTER, studio_id: READONLY })).toMatchObject({ ok: false, code: 'forbidden' })
    expect(createContactList).not.toHaveBeenCalled()
  })

  it('saves the people the filter matches, marked as made by Claude for this person', async () => {
    const out = await run(createContactListTool, { name: 'Not members', description: 'for the sale', filter: FILTER })
    expect(out).toMatchObject({ ok: true })
    expect(audienceContactIds).toHaveBeenCalledWith(db, { filter: FILTER, locationId: DUB })
    expect(createContactList).toHaveBeenCalledWith(db, {
      locationId: DUB, name: 'Not members', description: 'for the sale', source: 'audience', createdVia: 'mcp', createdBy: ME, contactIds: ['c1', 'c2'],
    })
  })

  it('never saves "everyone": a filter with no rows is refused before anything is read', async () => {
    expect(await run(createContactListTool, { name: 'All', filter: { logic: 'and', filters: [] } })).toMatchObject({ ok: false, code: 'invalid_input' })
    expect(await run(createContactListTool, { name: 'None' })).toMatchObject({ ok: false, code: 'invalid_input' })
    expect(audienceContactIds).not.toHaveBeenCalled()
  })

  it('turns a taken name into a conflict and an empty audience into invalid_input', async () => {
    createContactList.mockRejectedValueOnce(new ContactListError('conflict', 'A list with this name already exists at this studio.'))
    expect(await run(createContactListTool, { name: 'Taken', filter: FILTER })).toMatchObject({ ok: false, code: 'conflict' })
    createContactList.mockRejectedValueOnce(new ContactListError('empty', 'Nobody matches, so there is no list to save.'))
    expect(await run(createContactListTool, { name: 'Empty', filter: FILTER })).toMatchObject({ ok: false, code: 'invalid_input' })
  })
})
