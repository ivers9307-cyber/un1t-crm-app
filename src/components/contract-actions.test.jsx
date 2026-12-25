// @vitest-environment jsdom
//
// What each contract button sends: send and discard a draft, resend, revoke,
// make the PDF, sign and decline. Fictional ids and names.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, cleanup, waitFor, within } from '@testing-library/react'

const push = vi.fn()
const refresh = vi.fn()
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh, push }) }))

import ContractDraftActions from './ContractDraftActions'
import ContractResendButton from './ContractResendButton'
import ContractRevokeButton from './ContractRevokeButton'
import ContractPdfGenerateButton from './ContractPdfGenerateButton'
import ContractSignForm from './ContractSignForm'

let answer
beforeEach(() => {
  push.mockClear(); refresh.mockClear()
  answer = { ok: true, status: 200, body: { success: true } }
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: answer.ok, status: answer.status, json: async () => answer.body })))
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

const refuse = (error) => { answer = { ok: false, status: 409, body: { success: false, error } } }
const last = (name) => screen.getAllByRole('button', { name }).at(-1)
const sent = () => fetch.mock.calls.map(([url, init]) => [init.method, url, init.body ? JSON.parse(init.body) : null])
const reply = (name) => fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name }))

describe('a draft', () => {
  it('Send now posts to /send with no body and refreshes', async () => {
    render(<ContractDraftActions contractId="c-1" />)
    fireEvent.click(screen.getByRole('button', { name: 'Send now' }))
    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1))
    expect(sent()).toEqual([['POST', '/api/contracts/c-1/send', null]])
  })

  it('Discard asks, then posts to /discard', async () => {
    render(<ContractDraftActions contractId="c-1" />)
    fireEvent.click(screen.getByRole('button', { name: 'Discard draft' }))
    expect(fetch).not.toHaveBeenCalled()
    reply('Discard draft')
    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1))
    expect(sent()).toEqual([['POST', '/api/contracts/c-1/discard', null]])
  })

  it('keeping the draft sends nothing', async () => {
    render(<ContractDraftActions contractId="c-1" />)
    fireEvent.click(screen.getByRole('button', { name: 'Discard draft' }))
    reply('Keep it')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(fetch).not.toHaveBeenCalled()
  })

  it('a refusal is shown and the page is not refreshed', async () => {
    refuse('Already sent')
    render(<ContractDraftActions contractId="c-1" />)
    fireEvent.click(screen.getByRole('button', { name: 'Send now' }))
    expect(await screen.findByText('Already sent')).toBeTruthy()
    expect(refresh).not.toHaveBeenCalled()
  })
})

describe('resend', () => {
  it('posts once, says so, and leaves the page alone', async () => {
    render(<ContractResendButton contractId="c-1" />)
    fireEvent.click(screen.getByRole('button', { name: 'Resend email' }))
    expect(await screen.findByText('Email resent.')).toBeTruthy()
    expect(sent()).toEqual([['POST', '/api/contracts/c-1/resend', null]])
    expect(refresh).not.toHaveBeenCalled()
  })

  it('shows a warning instead of the good news', async () => {
    answer.body = { success: true, warning: 'The email bounced' }
    render(<ContractResendButton contractId="c-1" />)
    fireEvent.click(screen.getByRole('button', { name: 'Resend email' }))
    expect(await screen.findByText('The email bounced')).toBeTruthy()
    expect(screen.queryByText('Email resent.')).toBeNull()
  })
})

describe('revoke', () => {
  it('needs a reason, then sends it trimmed and refreshes', async () => {
    render(<ContractRevokeButton contractId="c-1" />)
    fireEvent.click(screen.getByRole('button', { name: 'Revoke' }))
    fireEvent.click(last(/revoke/i))
    expect(screen.getByText('Reason is required.')).toBeTruthy()
    expect(fetch).not.toHaveBeenCalled()
    fireEvent.change(screen.getByRole('textbox'), { target: { value: '  Wrong date ' } })
    fireEvent.click(last(/revoke/i))
    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1))
    expect(sent()).toEqual([['POST', '/api/contracts/c-1/revoke', { revoked_reason: 'Wrong date' }]])
    expect(push).not.toHaveBeenCalled()
  })

  it('Revoke & re-issue opens the wizard from this contract', async () => {
    render(<ContractRevokeButton contractId="c-1" reissueAfter="c-1" label="Revoke & re-issue" />)
    fireEvent.click(screen.getByRole('button', { name: 'Revoke & re-issue' }))
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Wrong date' } })
    fireEvent.click(last('Revoke & re-issue'))
    await waitFor(() => expect(push).toHaveBeenCalledWith('/contracts/issue?from=c-1'))
    expect(refresh).not.toHaveBeenCalled()
  })

  it('Cancel sends nothing and forgets the reason; a refusal keeps it', async () => {
    render(<ContractRevokeButton contractId="c-1" />)
    fireEvent.click(screen.getByRole('button', { name: 'Revoke' }))
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Wrong date' } })
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(fetch).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Revoke' }))
    expect(screen.getByRole('textbox').value).toBe('')
    refuse('Already signed')
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Wrong date' } })
    fireEvent.click(last(/revoke/i))
    expect(await screen.findByText('Already signed')).toBeTruthy()
    expect(screen.getByRole('textbox').value).toBe('Wrong date')
  })
})

describe('the missing PDF', () => {
  it('Generate posts to /pdf and refreshes', async () => {
    render(<ContractPdfGenerateButton contractId="c-1" canGenerate />)
    fireEvent.click(screen.getByRole('button', { name: 'Generate PDF' }))
    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1))
    expect(sent()).toEqual([['POST', '/api/contracts/c-1/pdf', null]])
    expect(screen.queryByRole('button', { name: 'Generate PDF' })).toBeNull()
  })

  it('offers no button to someone who cannot make it', () => {
    render(<ContractPdfGenerateButton contractId="c-1" />)
    expect(screen.queryByRole('button')).toBeNull()
  })
})

describe('signing', () => {
  const form = (props) => render(<ContractSignForm contract={{ id: 'c-1' }} recipientName="Ada Example" issuerLabel="Example Fitness Ltd" {...props} />)

  it('sends the typed name, trimmed, and the method', async () => {
    form()
    expect(screen.getByPlaceholderText('Your full name').value).toBe('Ada Example')
    fireEvent.change(screen.getByPlaceholderText('Your full name'), { target: { value: ' Ada B Example ' } })
    fireEvent.click(screen.getByRole('button', { name: 'Sign contract' }))
    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1))
    expect(sent()).toEqual([['POST', '/api/contracts/c-1/sign', { signature_value: 'Ada B Example', signature_method: 'typed' }]])
  })

  it('an empty name cannot sign; a refusal keeps the name', async () => {
    form()
    fireEvent.change(screen.getByPlaceholderText('Your full name'), { target: { value: '  ' } })
    expect(screen.getByRole('button', { name: 'Sign contract' }).disabled).toBe(true)
    fireEvent.change(screen.getByPlaceholderText('Your full name'), { target: { value: 'Ada' } })
    refuse('Contract was withdrawn')
    fireEvent.click(screen.getByRole('button', { name: 'Sign contract' }))
    expect(await screen.findByText('Contract was withdrawn')).toBeTruthy()
    expect(screen.getByPlaceholderText('Your full name').value).toBe('Ada')
  })

  it('declining needs a reason and sends it trimmed; a refusal keeps it', async () => {
    form()
    fireEvent.click(screen.getByRole('button', { name: 'Decline' }))
    fireEvent.click(screen.getByRole('button', { name: 'Decline contract' }))
    expect(screen.getByText("Please tell us why you're declining.")).toBeTruthy()
    expect(fetch).not.toHaveBeenCalled()
    refuse('No answer')
    fireEvent.change(screen.getByRole('textbox'), { target: { value: ' Wrong hours ' } })
    fireEvent.click(screen.getByRole('button', { name: 'Decline contract' }))
    expect(await screen.findByText('No answer')).toBeTruthy()
    expect(screen.getByRole('textbox').value).toBe(' Wrong hours ')
    expect(sent()).toEqual([['POST', '/api/contracts/c-1/decline', { declined_reason: 'Wrong hours' }]])
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.getByRole('button', { name: 'Sign contract' })).toBeTruthy()
  })

  it('nobody signs while viewing as someone else', () => {
    form({ impersonating: true })
    expect(screen.queryByRole('textbox')).toBeNull()
    expect(screen.queryByRole('button')).toBeNull()
  })
})
