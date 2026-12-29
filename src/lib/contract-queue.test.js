// ONBOARD.4 — whose contract waits on an admin, and who may open it. Invented names.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createFakeDb } from '../../tests/helpers/fake-db.js'

vi.mock('@/lib/log', () => ({ logError: vi.fn(), logWarn: vi.fn(), logInfo: vi.fn() }))
vi.mock('@/lib/postmark', () => ({ sendEmail: vi.fn(async () => ({ MessageID: 'm' })) }))
vi.mock('@/lib/location-branding', () => ({ getLocationBranding: vi.fn(async () => ({ companyName: 'X' })) }))
vi.mock('@/lib/app-url', () => ({ getAppUrl: () => 'https://crm.example.test' }))
vi.mock('@/lib/contracting-entity', () => ({ getContractingEntity: vi.fn(async () => ({ label: 'Example Ltd (trading as X)', entityName: 'Example Ltd' })) }))
import { sendEmail } from '@/lib/postmark'
import { loadContractStart, loadContractsToCheck, tellAdminsContractReady } from './contract-queue.js'

const admin = { id: 'boss', full_name: 'Sam Lee', isMaster: false, orgAdminOrgIds: ['o1'] }
const owner = { id: 'own', full_name: 'Alex Moor', isMaster: false, orgAdminOrgIds: [], rolesByLocation: { a: 'owner' } }
let db
beforeEach(() => {
  sendEmail.mockClear()
  const studio = (id, organization_id) => ({ id, name: `Studio ${id}`, address: `${id} Road`, organization_id, active: true, timezone: 'Europe/Dublin' })
  const locations = [studio('a', 'o1'), studio('z', 'o2')]
  const p = (id, over = {}) => ({ id, full_name: `Person ${id}`, email: `${id}@example.test`, role: 'staff', employment_type: 'fte', active: true, deleted_at: null, is_service_account: false, ...over })
  const people = [p('ready'), p('gap'), p('sent'), p('here-before'), p('con', { employment_type: 'contractor' }), p('foreign'), p('boss'), p('left', { active: false })]
  const l = (profile_id, location_id = 'a') => ({ id: `${profile_id}-${location_id}`, profile_id, location_id, role: 'staff', is_default: true, unifi_door_access: false, unifi_user_id: null })
  const pay = (profile_id, over = {}) => ({ profile_id, annual_salary: 1000, hourly_rate: null, contracted_hours_per_week: 40, employment_start_date: '2027-03-01', ...over })
  const t = (id, organization_id, auto_for, over = {}) => ({ id, name: `Template ${id}`, organization_id, auto_for, active: true, body_markdown: 'Hi {{start_date}}', variables_schema: [{ key: 'employer_name' }], ...over })
  db = createFakeDb({ tables: {
    locations, profiles: people,
    profile_locations: ['ready', 'gap', 'sent', 'here-before', 'con', 'left'].map((id) => l(id)).concat(l('foreign', 'z')),
    staff_setups: ['ready', 'gap', 'sent', 'con', 'foreign', 'left'].map((profile_id) => ({ profile_id })),
    profile_compensation: [pay('ready'), pay('gap', { employment_start_date: null }), pay('sent'), pay('foreign')],
    contracts: [{ id: 'c1', profile_id: 'sent', organization_id: 'o1', status: 'issued', created_at: '2027-02-01' }, { id: 'c2', profile_id: 'ready', organization_id: 'o1', status: 'revoked', created_at: '2027-02-01' }],
    contract_templates: [t('t1', 'o1', 'salary'), t('old', 'o1', 'salary', { active: false }), t('hand', 'o1', null), t('t2', 'o2', 'salary')],
    profile_organizations: [{ profile_id: 'boss', organization_id: 'o1', role: 'org_admin' }, { profile_id: 'left', organization_id: 'o1', role: 'org_admin' }],
  } })
})

describe('loadContractsToCheck', () => {
  it('new people of this organisation with no contract, ready ones first', async () => {
    expect(await loadContractsToCheck({ db, organizationId: 'o1' })).toEqual([
      { profile_id: 'ready', full_name: 'Person ready', location_name: 'Studio a', ready: true, words: 'Template t1', link: { href: '/contracts/issue?for=ready', label: 'Check contract' } },
      { profile_id: 'gap', full_name: 'Person gap', location_name: 'Studio a', ready: false, words: 'Add their start date first', link: { href: '/settings/staff/gap', label: 'Add details' } },
    ])
  })
})

it('somebody whose contract is on paper is not on the list', async () => {
  const before = await loadContractsToCheck({ db, organizationId: 'o1' })
  const ready = db.tables.staff_setups.find((s) => s.profile_id === 'ready')
  ready.paper_contract_org_ids = ['o2'] // signed with somebody else
  expect(await loadContractsToCheck({ db, organizationId: 'o1' })).toEqual(before)
  ready.paper_contract_org_ids = ['o1']
  const now = await loadContractsToCheck({ db, organizationId: 'o1' })
  expect(before.map((r) => r.profile_id)).toContain('ready')
  expect(now.map((r) => r.profile_id)).toEqual(before.map((r) => r.profile_id).filter((id) => id !== 'ready'))
})

describe('loadContractStart', () => {
  const start = (user, profileId) => loadContractStart({ db, user, profileId, nowMs: Date.parse('2027-02-20T10:00:00Z') })
  it('gives the rule\'s template and what the CRM knows', async () => {
    expect(await start(admin, 'ready')).toEqual({ profileId: 'ready', name: 'Person ready', templateId: 't1', words: '', vars: { start_date: '2027-03-01', employer_name: 'Example Ltd' },
      locationVars: { location_name: 'Studio a', location_address: 'a Road', company_name: 'X', legal_entity_name: 'Example Ltd (trading as X)' } })
  })
  it('without a template, only the person and why', async () => {
    expect(await start(admin, 'gap')).toMatchObject({ templateId: null, vars: {}, words: 'Add their start date first' })
  })
  it('leads to the contract they already have, never a second one', async () => {
    expect(await start(admin, 'sent')).toEqual({ contractId: 'c1' })
  })
  it('a studio owner, another organisation\'s person and someone who left are all "not found"', async () => {
    expect(await start(owner, 'ready')).toBeNull()
    expect(await start(admin, 'foreign')).toBeNull()
    expect(await start(admin, 'left')).toBeNull()
  })
})

describe('tellAdminsContractReady', () => {
  const tell = (user, over = {}) => tellAdminsContractReady({
    db, user, link: { location_id: 'a', role: 'staff' }, person: { id: 'n', full_name: 'Robin <b>Vale</b>', role: 'staff', employment_type: 'fte' },
    pay: { annual_salary: 98765, contracted_hours_per_week: 40, employment_start_date: '2027-03-01', ...over },
  })
  it('tells active admins, with no pay in it, and escapes the name', async () => {
    expect(await tell(owner)).toEqual({ told: 1 })
    const mail = sendEmail.mock.calls[0][0]
    expect(mail.to).toBe('boss@example.test')
    expect(JSON.stringify(mail)).not.toContain('98765')
    expect(mail.htmlBody).not.toContain('<b>Vale')
    expect(mail.textBody).toContain('/contracts/issue?for=n')
  })
  it('says nothing when an admin added them, or it is not ready', async () => {
    await tell(admin)
    await tell(owner, { employment_start_date: null })
    expect(sendEmail).not.toHaveBeenCalled()
  })
  it('a failed send never throws', async () => {
    sendEmail.mockRejectedValueOnce(new Error('no'))
    expect(await tell(owner)).toEqual({ told: 0 })
  })
})
