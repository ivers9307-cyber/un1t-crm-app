// @vitest-environment jsdom
//
// What the issue wizard sends, and what it does with the answer: one contract,
// a draft, a hand-edited text, several people at once and the retry, the
// re-issue prefill. Fictional ids and names.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, cleanup, waitFor, within } from '@testing-library/react'

const push = vi.fn()
const refresh = vi.fn()
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh, push }) }))

import ContractIssueWizard from './ContractIssueWizard'

const links = [{ location_id: 'loc-a', is_default: true }]
const person = (id, full_name, x = {}) => ({ id, full_name, email: `${id}@example.test`, employment_type: 'fte', profile_locations: links, ...x })
const staff = [person('p-1', 'Ada Example', { annual_salary: 30000 }), person('p-2', 'Ben Example', { annual_salary: 31000 }), person('p-3', 'Cas Example')]
const template = {
  id: 't-1', name: 'Coach', version: 2, organization_id: 'org-a', employment_type: 'both', active: true,
  body_markdown: '{{full_name}} starts {{start_date}}, notice {{notice}} weeks, size {{shirt}}.',
  variables_schema: [
    { key: 'start_date', label: 'Start date', type: 'date', required: true },
    { key: 'notice', label: 'Notice', type: 'number', required: false, default: '4' },
  ],
}
let posts
let answer
let reads

beforeEach(() => {
  posts = []
  answer = () => ({ ok: true, status: 200, body: { success: true, data: { id: 'c-new' } } })
  reads = { '/api/staff': { success: true, data: staff }, '/api/contract-templates': { success: true, data: [template] } }
  push.mockClear(); refresh.mockClear()
  window.sessionStorage.clear()
  vi.stubGlobal('fetch', vi.fn(async (url, init) => {
    if (init?.method === 'POST') {
      const sent = JSON.parse(init.body)
      posts.push([url, sent])
      const { ok, status, body } = answer(sent)
      return { ok, status, json: async () => body }
    }
    return { ok: true, status: 200, json: async () => reads[url] }
  }))
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

const who = (name) => (_c, el) => el?.tagName === 'SPAN' && el.textContent.startsWith(name)
const button = (name) => screen.getByRole('button', { name })
const next = () => fireEvent.click(button(/Next/))

async function toDetails(names, props = {}) {
  const view = render(<ContractIssueWizard issuerName="Ivy Issuer" locationOrgs={{ 'loc-a': 'org-a' }} {...props} />)
  for (const n of names) fireEvent.click(await screen.findByText(who(n)))
  fireEvent.change(screen.getByRole('combobox'), { target: { value: 't-1' } })
  next()
  return view
}
async function toPreview(names) {
  const view = await toDetails(names)
  fireEvent.change(view.container.querySelector('input[type=date]'), { target: { value: '2027-01-04' } })
  fireEvent.change(screen.getByPlaceholderText('Value for shirt'), { target: { value: 'M' } })
  next()
  return view
}
async function reply(name) {
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name }))
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
}
const variables = { start_date: '2027-01-04', notice: '4', shirt: 'M' }
const base = { template_id: 't-1', profile_id: 'p-1', variables, issuer_signature: 'Ivy Issuer' }

describe('ContractIssueWizard sends', () => {
  it('one contract, then opens it', async () => {
    await toPreview(['Ada Example'])
    fireEvent.click(button('Issue contract'))
    await waitFor(() => expect(push).toHaveBeenCalledWith('/contracts/c-new'))
    expect(posts).toEqual([['/api/contracts', base]])
    expect(refresh).toHaveBeenCalled()
    expect(window.sessionStorage.length).toBe(0)
  })

  it('a draft carries save_as_draft and nothing else new', async () => {
    await toPreview(['Ada Example'])
    fireEvent.click(button('Save as draft'))
    await waitFor(() => expect(push).toHaveBeenCalled())
    expect(posts).toEqual([['/api/contracts', { ...base, save_as_draft: true }]])
  })

  it('a hand-edited text goes as body_override; opening the editor without a change does not', async () => {
    const view = await toPreview(['Ada Example'])
    fireEvent.click(button('Edit text'))
    expect(view.container.querySelector('textarea').value).toBe('Ada Example starts 2027-01-04, notice 4 weeks, size M.')
    fireEvent.click(button('Issue contract'))
    await waitFor(() => expect(posts).toHaveLength(1))
    expect(posts[0][1]).toEqual(base)
    cleanup(); posts = []
    const again = await toPreview(['Ada Example'])
    fireEvent.click(button('Edit text'))
    fireEvent.change(again.container.querySelector('textarea'), { target: { value: 'My own words.' } })
    fireEvent.click(button('Issue contract'))
    await waitFor(() => expect(posts).toHaveLength(1))
    expect(posts[0][1]).toEqual({ ...base, body_override: 'My own words.' })
  })

  it('a placeholder left in the edited text stops both buttons', async () => {
    const view = await toPreview(['Ada Example'])
    fireEvent.click(button('Edit text'))
    fireEvent.change(view.container.querySelector('textarea'), { target: { value: 'Pay {{amount}}' } })
    expect(button('Issue contract').disabled).toBe(true)
    expect(button('Save as draft').disabled).toBe(true)
  })

  it('no signature, no send', async () => {
    await toPreview(['Ada Example'])
    fireEvent.change(screen.getByPlaceholderText('Type your full name to countersign'), { target: { value: '' } })
    expect(button('Issue contract').disabled).toBe(true)
    expect(button('Save as draft').disabled).toBe(true)
  })

  it('Next waits for a required detail and for every undeclared placeholder', async () => {
    const view = await toDetails(['Ada Example'])
    expect(button(/Next/).disabled).toBe(true)
    fireEvent.change(view.container.querySelector('input[type=date]'), { target: { value: '2027-01-04' } })
    expect(button(/Next/).disabled).toBe(true)
    fireEvent.change(screen.getByPlaceholderText('Value for shirt'), { target: { value: '  ' } })
    expect(button(/Next/).disabled).toBe(true)
    fireEvent.change(screen.getByPlaceholderText('Value for shirt'), { target: { value: 'M' } })
    expect(button(/Next/).disabled).toBe(false)
  })

  it('keeps an email warning for the contract page', async () => {
    answer = () => ({ ok: true, status: 200, body: { success: true, data: { id: 'c-new' }, warning: 'Email could not be sent' } })
    await toPreview(['Ada Example'])
    fireEvent.click(button('Issue contract'))
    await waitFor(() => expect(push).toHaveBeenCalled())
    expect(window.sessionStorage.getItem('contract-issue-warning:c-new')).toBe('Email could not be sent')
  })

  it('a refusal is shown, nothing is lost and it can be sent again', async () => {
    answer = () => ({ ok: false, status: 400, body: { success: false, error: 'Template is inactive' } })
    await toPreview(['Ada Example'])
    fireEvent.click(button('Issue contract'))
    expect(await screen.findByText('Template is inactive')).toBeTruthy()
    expect(push).not.toHaveBeenCalled()
    expect(screen.getByPlaceholderText('Type your full name to countersign').value).toBe('Ivy Issuer')
    fireEvent.click(button('Issue contract'))
    await waitFor(() => expect(posts).toHaveLength(2))
    expect(posts[1]).toEqual(posts[0])
  })

  it('several people: one request each in order, no page change, and Retry sends only the failed one', async () => {
    let broken = true
    answer = (sent) => (sent.profile_id === 'p-2' && broken
      ? { ok: false, status: 500, body: { success: false, error: 'No answer' } }
      : { ok: true, status: 200, body: { success: true, data: { id: `c-${sent.profile_id}` } } })
    await toPreview(['Ada Example', 'Ben Example'])
    expect(screen.queryByRole('button', { name: 'Edit text' })).toBeNull()
    fireEvent.click(button('Issue 2 contracts'))
    expect(await screen.findByText('No answer')).toBeTruthy()
    expect(posts).toEqual([['/api/contracts', base], ['/api/contracts', { ...base, profile_id: 'p-2' }]])
    expect(push).not.toHaveBeenCalled()
    expect(screen.getAllByRole('link').map((a) => a.getAttribute('href'))).toEqual(['/contracts/c-p-1'])
    broken = false
    fireEvent.click(await screen.findByRole('button', { name: 'Retry failed' }))
    await waitFor(() => expect(screen.queryByText('No answer')).toBeNull())
    await waitFor(() => expect(posts).toHaveLength(3))
    expect(posts[2][1]).toEqual({ ...base, profile_id: 'p-2' })
  })

  it('several drafts all carry save_as_draft', async () => {
    await toPreview(['Ada Example', 'Ben Example'])
    fireEvent.click(button('Save 2 drafts'))
    await waitFor(() => expect(posts).toHaveLength(2))
    expect(posts.every(([, sent]) => sent.save_as_draft === true)).toBe(true)
  })

  it('Back asks before throwing an edited text away, then the preview is the template again', async () => {
    const view = await toPreview(['Ada Example'])
    fireEvent.click(button('Edit text'))
    fireEvent.change(view.container.querySelector('textarea'), { target: { value: 'My own words.' } })
    fireEvent.click(button(/Back/))
    await reply('Keep editing')
    expect(view.container.querySelector('textarea').value).toBe('My own words.')
    fireEvent.click(button(/Back/))
    await reply('Go back')
    fireEvent.click(await screen.findByRole('button', { name: /Next/ }))
    fireEvent.click(button('Issue contract'))
    await waitFor(() => expect(posts).toHaveLength(1))
    expect(posts[0][1]).toEqual(base)
  })

  it('a re-issue starts from the previous contract: person, template and its own details', async () => {
    reads['/api/contracts/c-old'] = { success: true, data: { profile_id: 'p-1', template_id: 't-1', variables_data: { start_date: '2026-05-01', shirt: 'L', notice: '8', full_name: 'Ada Example' }, profile: staff[0] } }
    const view = render(<ContractIssueWizard issuerName="Ivy Issuer" fromContractId="c-old" locationOrgs={{ 'loc-a': 'org-a' }} />)
    await screen.findByText(/Details restored from the previous contract/)
    await waitFor(() => expect(button(/Next/).disabled).toBe(false))
    next()
    await waitFor(() => expect(view.container.querySelector('input[type=date]').value).toBe('2026-05-01'))
    next()
    fireEvent.click(button('Issue contract'))
    await waitFor(() => expect(posts).toHaveLength(1))
    expect(posts[0][1]).toMatchObject({ profile_id: 'p-1', template_id: 't-1', variables: { start_date: '2026-05-01', shirt: 'L', notice: '8' } })
  })

  it('Reset to template asks, then the untouched text is sent', async () => {
    const view = await toPreview(['Ada Example'])
    fireEvent.click(button('Edit text'))
    fireEvent.change(view.container.querySelector('textarea'), { target: { value: 'My own words.' } })
    fireEvent.click(button('Reset to template'))
    await reply('Reset to template')
    fireEvent.click(button('Issue contract'))
    await waitFor(() => expect(posts).toHaveLength(1))
    expect(posts[0][1]).toEqual(base)
  })

  it('lists that did not load say so, never "no staff", and can be tried again', async () => {
    reads['/api/staff'] = { success: false, error: 'No answer' }
    render(<ContractIssueWizard issuerName="Ivy Issuer" locationOrgs={{ 'loc-a': 'org-a' }} />)
    expect(screen.queryByText(/No staff/)).toBeNull()
    expect(await screen.findByText('The people and templates did not load')).toBeTruthy()
    reads['/api/staff'] = { success: true, data: staff }
    fireEvent.click(button('Try again'))
    expect(await screen.findByText(who('Ada Example'))).toBeTruthy()
  })

  it('a re-issue whose previous contract did not load says so and starts blank', async () => {
    reads['/api/contracts/c-old'] = { success: false, error: 'No answer' }
    render(<ContractIssueWizard issuerName="Ivy Issuer" fromContractId="c-old" locationOrgs={{ 'loc-a': 'org-a' }} />)
    expect(await screen.findByText(/could not be read, so nothing is filled in/)).toBeTruthy()
    expect(button(/Next/).disabled).toBe(true)
  })
})
