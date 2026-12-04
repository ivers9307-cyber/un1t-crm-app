// AUDREFUSE.1 — an audience filter the person can fix is answered as
// invalid_input with its own sentence, by every tool; a filter whose READ
// failed stays a logged, unexplained failed call.
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/lib/log', () => ({ logError: vi.fn(), logWarn: vi.fn(), logInfo: vi.fn() }))
vi.mock('@/lib/email-audience-counts', () => ({ emailAudienceCounts: vi.fn() }))
vi.mock('@/lib/email-audience-sample', () => ({ emailAudienceSample: vi.fn() }))

import { runTool } from './registry.js'
import countEmailAudience from './count-email-audience.js'
import sampleEmailAudience from './sample-email-audience.js'
import { emailAudienceCounts } from '@/lib/email-audience-counts'
import { emailAudienceSample } from '@/lib/email-audience-sample'
import { InvalidAudienceFilterError } from '@/lib/audience-filter'
import { logError } from '@/lib/log'

const DUB = '0b6d5d8e-6f0c-4a49-9a8e-2b8f0c6d1a01'
const ME = '0b6d5d8e-6f0c-4a49-9a8e-2b8f0c6d1b01'
const LIST = '11111111-1111-4111-8111-111111111111'
const FILTER = { logic: 'and', filters: [{ field: 'contact_list', op: 'neq', value: LIST }] }
const SENTENCE = 'The contact_list filter cannot be used: that list is not at this studio.'

function auth() {
  const locations = [{ id: DUB, name: 'Dublin Studio', timezone: 'Europe/Dublin', organization_id: 'org-1' }]
  return {
    token: 't', clientId: 'client-1', scopes: [],
    extra: {
      user: {
        id: ME, full_name: 'Pat', role: 'manager', isMaster: false, locations, activeLocation: locations[0],
        rolesByLocation: { [DUB]: 'manager' },
        assignmentsByLocation: { [DUB]: { role: 'manager', permissions: { mcp_access: true, email: true } } },
      },
      enabledOrgIds: ['org-1'],
      mcpAccessAnywhere: true,
    },
  }
}
const db = { from: () => ({ select() { return this }, eq() { return this }, maybeSingle: async () => ({ data: null, error: null }) }) }
const toolFailures = () => logError.mock.calls.filter((c) => c[1] === 'tool failed')
const run = (tool) => runTool(tool, { filter: FILTER }, auth(), { db })

describe('a filter the person can fix (AUDREFUSE.1)', () => {
  beforeEach(() => vi.clearAllMocks())

  it('count_email_audience answers invalid_input with the sentence, and logs no failure', async () => {
    emailAudienceCounts.mockRejectedValue(new InvalidAudienceFilterError(SENTENCE))
    expect(await run(countEmailAudience)).toMatchObject({ ok: false, code: 'invalid_input', message: SENTENCE })
    // (The fake db has no rate-limit rpc, which logs on its own; the point is no 'tool failed'.)
    expect(toolFailures()).toEqual([])
  })

  it('sample_email_audience answers the same way', async () => {
    emailAudienceSample.mockRejectedValue(new InvalidAudienceFilterError(SENTENCE))
    expect(await run(sampleEmailAudience)).toMatchObject({ ok: false, code: 'invalid_input', message: SENTENCE })
  })

  it('a filter whose read failed stays a failed call: its database text never reaches the agent', async () => {
    emailAudienceCounts.mockRejectedValue(new InvalidAudienceFilterError('contact_list lookup failed: connection to server at "10.0.0.5" failed', { lookupFailed: true }))
    const out = await run(countEmailAudience)
    expect(out).toMatchObject({ ok: false, code: 'tool_failed' })
    expect(JSON.stringify(out)).not.toContain('10.0.0.5')
    expect(toolFailures().length).toBe(1)
  })

  it('any other error is still a failed call', async () => {
    emailAudienceCounts.mockRejectedValue(new Error('boom'))
    expect(await run(countEmailAudience)).toMatchObject({ ok: false, code: 'tool_failed' })
  })
})
