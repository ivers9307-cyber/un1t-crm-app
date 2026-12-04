// MCPWRITES.2 part B — create_email_template and update_email_template. The
// table access is in src/lib/email-templates-for-agents.js (its own test);
// here it is mocked and each tool is held to its refusals and what it writes.
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/lib/log', () => ({ logError: vi.fn(), logWarn: vi.fn(), logInfo: vi.fn() }))
vi.mock('@/lib/landing-media-library', () => ({ listLandingMediaForUser: vi.fn(async () => ({ items: [] })) }))
vi.mock('@/lib/location-branding', () => ({ getLocationBranding: vi.fn(async () => ({ companyName: 'UN1T', logoUrl: null })) }))
vi.mock('@/lib/email-logo', () => ({ getEmailLogoUrl: vi.fn(async () => null) }))
vi.mock('@/lib/from-address', () => ({ describeFromAddress: vi.fn() }))
vi.mock('@/lib/email-templates-for-agents', async (importActual) => ({
  ...(await importActual()),
  loadMarketingTemplate: vi.fn(), sequenceTemplateIds: vi.fn(), createAgentTemplate: vi.fn(), updateAgentTemplate: vi.fn(),
}))

import { runTool } from './registry.js'
import { TOOLS } from './index.js'
import createEmailTemplate from './create-email-template.js'
import updateEmailTemplate from './update-email-template.js'
import { loadMarketingTemplate, sequenceTemplateIds, createAgentTemplate, updateAgentTemplate } from '@/lib/email-templates-for-agents'

const DUB = '0b6d5d8e-6f0c-4a49-9a8e-2b8f0c6d1a01'
const ME = '0b6d5d8e-6f0c-4a49-9a8e-2b8f0c6d1b01'
const TPL = '0b6d5d8e-6f0c-4a49-9a8e-2b8f0c6d1e01'
const BLOCKS = [{ type: 'heading', text: 'Hello {{first_name}}', level: 1 }, { type: 'paragraph', text: 'News.' }]

function auth(perms = { email: true }) {
  const locations = [{ id: DUB, name: 'Dublin Studio', timezone: 'Europe/Dublin', organization_id: 'org-1' }]
  return {
    token: 't', clientId: 'c', scopes: [],
    extra: {
      user: {
        id: ME, full_name: 'Pat', role: 'manager', isMaster: false, locations, activeLocation: locations[0],
        rolesByLocation: { [DUB]: 'manager' },
        assignmentsByLocation: { [DUB]: { role: 'manager', permissions: { mcp_access: true, ...perms } } },
      },
      enabledOrgIds: ['org-1'], mcpAccessAnywhere: true,
    },
  }
}
const db = { rpc: vi.fn(async () => ({ data: [], error: null })), from: vi.fn(() => { throw new Error('a template tool must not query a table itself') }) }
const run = (tool, input, perms) => runTool(tool, input, auth(perms), { db, nowMs: Date.UTC(2031, 6, 15) })
// recordToolCall writes mcp_tool_calls through db.from: let that one through.
beforeEach(() => {
  vi.clearAllMocks()
  db.from.mockImplementation((table) => {
    if (table !== 'mcp_tool_calls') throw new Error(`a template tool must not query ${table} itself`)
    return { insert: async () => ({ error: null }) }
  })
  sequenceTemplateIds.mockResolvedValue(new Set())
  createAgentTemplate.mockImplementation(async (_db, row) => ({ id: TPL, name: row.name, subject: row.subject ?? null, category: row.category ?? 'general', description: null }))
  updateAgentTemplate.mockResolvedValue({ id: TPL, name: 'Promo', subject: null, category: 'general', description: null })
})

const stored = (over = {}) => ({ id: TPL, name: 'Promo', subject: 'Hi', html_content: '<p>x</p>', design_json: { v: 1 }, category: 'general', description: null, agent_blocks: null, ...over })

describe('the registry', () => {
  it('lists both template write tools once, as writes', () => {
    for (const name of ['create_email_template', 'update_email_template']) {
      const found = TOOLS.filter((t) => t.name === name)
      expect(found, name).toHaveLength(1)
      expect(found[0].writes).toBe(true)
    }
  })
})

describe('create_email_template', () => {
  it('renders the body from blocks on the server and stores the blocks beside it', async () => {
    const r = await run(createEmailTemplate, { name: 'Autumn', subject: 'Hi {{first_name}}', blocks: BLOCKS })
    expect(r.ok).toBe(true)
    const row = createAgentTemplate.mock.calls[0][1]
    expect(row).toMatchObject({ locationId: DUB, userId: ME, name: 'Autumn', subject: 'Hi {{first_name}}' })
    expect(row.html_content).toContain('Hello {{first_name}}')
    expect(row.agent_blocks.blocks).toEqual(BLOCKS)
    expect(row.agent_blocks.html_sha256).toMatch(/^[0-9a-f]{64}$/)
    expect(JSON.stringify(r.data)).not.toContain('<')
  })

  it('refuses a name the automatic emails use, an automatic category and an unknown merge tag, writing nothing', async () => {
    const cases = [
      { name: ' Trial-Purchase-Granted ', blocks: BLOCKS },
      { name: 'Fine', category: 'transactional', blocks: BLOCKS },
      { name: 'Fine', category: 'Reminder', blocks: BLOCKS },
      { name: 'Fine', subject: 'Hi {{nope}}', blocks: BLOCKS },
      { name: 'Fine', blocks: [{ type: 'paragraph', text: 'Hi {{nope}}' }] },
      { name: 'Fine', blocks: [{ type: 'image', url: 'https://elsewhere.test/a.png', alt: 'x' }] },
    ]
    for (const input of cases) {
      expect(await run(createEmailTemplate, input), JSON.stringify(input)).toMatchObject({ ok: false, code: 'invalid_input' })
    }
    expect(createAgentTemplate).not.toHaveBeenCalled()
  })

  it('needs the Email permission', async () => {
    expect(await run(createEmailTemplate, { name: 'A', blocks: BLOCKS }, { email: false })).toMatchObject({ ok: false, code: 'forbidden' })
  })
})

describe('update_email_template', () => {
  it('refuses a template a sequence uses, and a check that cannot be read, writing nothing', async () => {
    loadMarketingTemplate.mockResolvedValue(stored())
    sequenceTemplateIds.mockResolvedValue(new Set([TPL]))
    const r = await run(updateEmailTemplate, { template_id: TPL, name: 'New name' })
    expect(r).toMatchObject({ ok: false, code: 'conflict' })
    expect(r.message).toMatch(/sequence uses this template/)
    sequenceTemplateIds.mockRejectedValue(new Error('down'))
    expect(await run(updateEmailTemplate, { template_id: TPL, name: 'New name' })).toMatchObject({ ok: false, code: 'tool_failed' })
    expect(updateAgentTemplate).not.toHaveBeenCalled()
  })

  it('answers not_found for a template the list would not show', async () => {
    loadMarketingTemplate.mockResolvedValue(null)
    expect(await run(updateEmailTemplate, { template_id: TPL, name: 'X' })).toMatchObject({ ok: false, code: 'not_found' })
    expect(loadMarketingTemplate).toHaveBeenCalledWith(db, DUB, TPL)
    expect(sequenceTemplateIds).not.toHaveBeenCalled()
  })

  it('changes name and subject without touching the body', async () => {
    loadMarketingTemplate.mockResolvedValue(stored())
    expect((await run(updateEmailTemplate, { template_id: TPL, name: 'Renamed', subject: null })).ok).toBe(true)
    expect(updateAgentTemplate).toHaveBeenCalledWith(db, { locationId: DUB, templateId: TPL, patch: { name: 'Renamed', subject: null } })
  })

  it('refuses a rename to a reserved name and a move to an automatic category', async () => {
    loadMarketingTemplate.mockResolvedValue(stored())
    expect(await run(updateEmailTemplate, { template_id: TPL, name: 'trial-purchase-granted' })).toMatchObject({ ok: false, code: 'invalid_input' })
    expect(await run(updateEmailTemplate, { template_id: TPL, category: 'reminder' })).toMatchObject({ ok: false, code: 'invalid_input' })
    expect(updateAgentTemplate).not.toHaveBeenCalled()
  })

  it('edits a body it wrote as blocks, leaving design_json alone', async () => {
    loadMarketingTemplate.mockResolvedValue(stored({ design_json: null, agent_blocks: { v: 1, blocks: BLOCKS, html_sha256: 'x' } }))
    const r = await run(updateEmailTemplate, { template_id: TPL, blocks: BLOCKS })
    expect(r.ok).toBe(true)
    const { patch } = updateAgentTemplate.mock.calls[0][1]
    expect(Object.keys(patch).sort()).toEqual(['agent_blocks', 'html_content'])
    expect(r.data).not.toHaveProperty('layout_dropped')
  })

  it('replaces a CRM-built body only with replace_body, clearing the saved design in the same write', async () => {
    loadMarketingTemplate.mockResolvedValue(stored())
    const refused = await run(updateEmailTemplate, { template_id: TPL, blocks: BLOCKS })
    expect(refused).toMatchObject({ ok: false, code: 'conflict' })
    expect(refused.message).toContain('replace_body: true')
    expect(updateAgentTemplate).not.toHaveBeenCalled()

    const r = await run(updateEmailTemplate, { template_id: TPL, blocks: BLOCKS, replace_body: true })
    expect(r.ok).toBe(true)
    expect(updateAgentTemplate.mock.calls[0][1].patch.design_json).toBeNull()
    expect(r.data.layout_dropped).toMatch(/designed layout is gone/)
  })

  it('needs something to change, blocks for replace_body, and reports a vanished row as not_found', async () => {
    loadMarketingTemplate.mockResolvedValue(stored())
    expect(await run(updateEmailTemplate, { template_id: TPL })).toMatchObject({ ok: false, code: 'invalid_input' })
    expect(await run(updateEmailTemplate, { template_id: TPL, replace_body: true })).toMatchObject({ ok: false, code: 'invalid_input' })
    updateAgentTemplate.mockResolvedValue(null)
    expect(await run(updateEmailTemplate, { template_id: TPL, name: 'X' })).toMatchObject({ ok: false, code: 'not_found' })
  })
})
