// A contract, template or policy page whose read failed says so: never an
// empty list, never "not found". A malformed id is still "not found".
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'

const state = vi.hoisted(() => ({ answer: {} }))
vi.mock('@/lib/auth', async (importOriginal) => ({ ...(await importOriginal()), getCurrentUser: vi.fn() }))
vi.mock('@/lib/supabase', () => {
  const chain = { then: (r) => Promise.resolve(state.answer).then(r), maybeSingle: async () => state.answer }
  for (const m of ['select', 'order', 'eq', 'neq', 'in']) chain[m] = () => chain
  return { createServerClient: vi.fn(() => ({ from: () => chain })) }
})
vi.mock('@/lib/log', () => ({ logError: vi.fn(), logWarn: vi.fn(), logInfo: vi.fn() }))
vi.mock('@/lib/contracting-entity', async (importOriginal) => ({ ...(await importOriginal()), getContractingEntity: async () => ({ label: 'Example Fitness Ltd' }) }))
vi.mock('@/lib/policies', async (importOriginal) => ({ ...(await importOriginal()), currentVersionOpenCounts: async () => ({ viewerCount: new Map(), activeStaffCount: 0 }) }))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn() }),
  redirect: (url) => { throw new Error(`NEXT_REDIRECT:${url}`) },
  notFound: () => { throw new Error('NEXT_NOT_FOUND') },
}))

import ContractsPage from './page.js'
import ContractPage from './[id]/page.js'
import TemplatesPage from './templates/page.js'
import TemplatePage from './templates/[id]/page.js'
import MyContractsPage from '../../account/contracts/page.js'
import MyContractPage from '../../account/contracts/[id]/page.js'
import ManagePoliciesPage from '../policies/manage/page.js'
import ManagePolicyPage from '../policies/manage/[slug]/page.js'
import PolicyVersionPage from '../policies/manage/[slug]/versions/[versionNumber]/page.js'
import { getCurrentUser } from '@/lib/auth'
import { logError } from '@/lib/log'

const master = {
  id: 'u-1', isMaster: true, role: 'master', full_name: 'Mia Master', rolesByLocation: {}, locations: [],
  activeLocation: { id: 'loc-x', organization_id: 'org-x', timezone: 'Europe/Dublin' }, activeOrganization: { id: 'org-x' },
}
const params = (p) => ({ params: Promise.resolve(p) })

beforeEach(() => {
  vi.clearAllMocks()
  getCurrentUser.mockResolvedValue(master)
  state.answer = { data: null, error: { code: '08006', message: 'no answer' } }
})

describe('a failed read', () => {
  it.each([
    ['the contract list', () => ContractsPage(), 'The contracts did not load'],
    ['one contract', () => ContractPage(params({ id: 'c-1' })), 'This contract did not load'],
    ['the template list', () => TemplatesPage(), 'The templates did not load'],
    ['one template', () => TemplatePage(params({ id: 't-1' })), 'This template did not load'],
    ['my contracts', () => MyContractsPage(), 'Your contracts did not load'],
    ['one of my contracts', () => MyContractPage(params({ id: 'c-1' })), 'This contract did not load'],
    ['the policies to manage', () => ManagePoliciesPage(), 'The policies did not load'],
    ['one policy to manage', () => ManagePolicyPage(params({ slug: 'handbook' })), 'This policy did not load'],
    ['one policy version', () => PolicyVersionPage(params({ slug: 'handbook', versionNumber: '1' })), 'This version did not load'],
  ])('%s says so', async (_name, page, words) => {
    const html = renderToStaticMarkup(await page())
    expect(html).toContain(words)
    expect(html).toContain('Try again')
    expect(html).not.toMatch(/No contracts|No templates|No policies/)
    expect(logError).toHaveBeenCalled()
  })

  it.each([
    ['contract', () => ContractPage(params({ id: 'nonsense' }))],
    ['template', () => TemplatePage(params({ id: 'nonsense' }))],
    ['own contract', () => MyContractPage(params({ id: 'nonsense' }))],
  ])('a malformed %s id is still not found', async (_name, page) => {
    state.answer = { data: null, error: { code: '22P02', message: 'invalid input syntax for type uuid' } }
    await expect(page()).rejects.toThrow('NEXT_NOT_FOUND')
  })
})
