// @vitest-environment jsdom
//
// What each step on an issue sends, and that a failure keeps the notes.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, cleanup, screen, fireEvent, waitFor } from '@testing-library/react'
import IssuesInbox from './IssuesInbox.jsx'

const ISSUE = { id: 'is-1', status: 'open', description: 'SkiErg 2 pulls to one side', created_at: new Date().toISOString(), submitter: { full_name: 'Fionn Marsh' }, claimant: null, issue_attachments: [] }
const ok = (data) => ({ ok: true, status: 200, json: async () => ({ success: true, data }) })
const fail = (error) => ({ ok: false, status: 500, json: async () => ({ success: false, error }) })
let answers
const calls = (method) => fetch.mock.calls.filter(([, init]) => (init?.method || 'GET') === method)

beforeEach(() => {
  answers = { 'GET /api/issues/inbox?status=open,in_progress': ok([ISSUE]), 'GET /api/issues/is-1/inbox': ok(ISSUE) }
  vi.stubGlobal('fetch', vi.fn(async (url, init) => {
    const a = answers[`${init?.method || 'GET'} ${url}`]
    if (a instanceof Error) throw a
    return a || ok([])
  }))
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

const openIssue = async () => {
  render(<IssuesInbox />)
  fireEvent.click(await screen.findByText(ISSUE.description))
  await screen.findByRole('button', { name: 'Mark resolved' })
}

describe('IssuesInbox', () => {
  it('a list that cannot be read says so, never that there are none', async () => {
    answers['GET /api/issues/inbox?status=open,in_progress'] = fail('Database away')
    render(<IssuesInbox />)
    expect(await screen.findByText(/couldn.t load the issues. Database away/)).toBeTruthy()
    expect(screen.queryByText(/No open issues|Nothing/i)).toBeNull()
  })

  it('claims with one press and no body, then reads the list again', async () => {
    answers['POST /api/issues/is-1/claim'] = ok({ ...ISSUE, status: 'in_progress', claimant: { full_name: 'Isolde Byrne' } })
    await openIssue()
    fireEvent.click(screen.getByRole('button', { name: 'Claim' }))
    expect(await screen.findByText(/Claimed by Isolde Byrne/)).toBeTruthy()
    expect(calls('POST')).toEqual([['/api/issues/is-1/claim', { method: 'POST' }]])
    await waitFor(() => expect(calls('GET').filter(([u]) => u === '/api/issues/inbox?status=open,in_progress')).toHaveLength(2))
    expect(screen.queryByRole('button', { name: 'Claim' })).toBeNull()
  })

  it('resolving needs notes, sends them trimmed, and keeps them when it fails', async () => {
    answers['POST /api/issues/is-1/resolve'] = fail('Could not save')
    await openIssue()
    fireEvent.click(screen.getByRole('button', { name: 'Mark resolved' }))
    expect(screen.getByRole('button', { name: 'Mark resolved' }).disabled).toBe(true)
    fireEvent.change(screen.getByPlaceholderText(/What was fixed/), { target: { value: ' New belt fitted ' } })
    fireEvent.click(screen.getByRole('button', { name: 'Mark resolved' }))
    expect(await screen.findByText('Could not save')).toBeTruthy()
    expect(screen.getByPlaceholderText(/What was fixed/).value).toBe(' New belt fitted ')
    expect(JSON.parse(calls('POST')[0][1].body)).toEqual({ notes: 'New belt fitted' })
  })

  it('a resolved issue offers only the close step', async () => {
    const done = { ...ISSUE, status: 'resolved', resolution_notes: 'New belt fitted' }
    answers['GET /api/issues/is-1/inbox'] = ok(done)
    answers['POST /api/issues/is-1/close'] = ok({ ...done, status: 'closed' })
    render(<IssuesInbox />)
    fireEvent.click(await screen.findByText(ISSUE.description))
    expect(await screen.findByText('New belt fitted')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Claim' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Mark resolved' })).toBeNull()
    fireEvent.click(screen.getAllByText(/^Close( issue)?$/).at(-1))
    await waitFor(() => expect(calls('POST')).toEqual([['/api/issues/is-1/close', { method: 'POST' }]]))
  })
})
