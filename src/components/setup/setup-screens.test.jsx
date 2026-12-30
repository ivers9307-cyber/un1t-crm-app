// @vitest-environment jsdom
// ONBOARD.5 — the setup screens a new person taps through.
import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'

const router = { push: vi.fn(), refresh: vi.fn() }
vi.mock('next/navigation', () => ({ useRouter: () => router }))
vi.mock('@/lib/supabase', () => ({ createBrowserClient: () => ({ auth: { signOut: async () => ({}) } }) }))
import SetupHome from './SetupHome.jsx'
import DetailsForm from './DetailsForm.jsx'
import AgreeForm from './AgreeForm.jsx'
import PhotoForm from './PhotoForm.jsx'
import { StepHead } from './parts.jsx'

const answer = (body, ok = true) => { global.fetch = vi.fn(async () => ({ ok, json: async () => body })) }
beforeEach(() => {
  vi.clearAllMocks()
  URL.createObjectURL = vi.fn(() => 'blob:x'); URL.revokeObjectURL = vi.fn()
  answer({ success: true, data: {} })
})
afterEach(cleanup)

const steps = [
  { key: 'details', label: 'Check your details', state: 'done', words: 'Done', href: '/setup/details' },
  { key: 'policies', label: 'Policies', state: 'todo', words: '3 to read', href: '/setup/policies' },
]
const home = (over) => render(<SetupHome firstName="Robin" setup={{ steps, next: steps[1], locked: true, start: '2027-03-15', today: '2027-03-10', ...over }} />)

describe('the list', () => {
  it('leads to the next step, and offers the CRM only once it is open', () => {
    home()
    expect(screen.getByText('1 of 2 done. You start Monday, 15 March.')).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Continue: policies' }).getAttribute('href')).toBe('/setup/policies')
    expect(screen.queryByText('Go to the CRM')).toBeNull()
    cleanup()
    home({ next: null, locked: false, start: '2027-03-01' })
    expect(screen.getByText('1 of 2 done.')).toBeTruthy()
    expect(screen.getByText('Go to the CRM')).toBeTruthy()
  })
})

describe('one step somebody was asked for', () => {
  it('has no list to go back to and no count', () => {
    render(<StepHead setup={{ steps: [steps[1]], hereBefore: true }} step="policies" title="Our policies" />)
    expect(screen.getByRole('link', { name: 'Back to the CRM' }).getAttribute('href')).toBe('/')
    expect(screen.queryByText(/Step 1/)).toBeNull()
  })
  it('an earlier photo is not offered as the one asked for', () => {
    render(<PhotoForm url="https://files.example.test/me.jpg" state={null} nextHref="/setup/done" laterHref="/" />)
    expect(screen.queryByRole('link', { name: 'Continue' })).toBeNull()
    expect(screen.getByRole('link', { name: 'Do this later' }).getAttribute('href')).toBe('/')
  })
})

describe('details', () => {
  it('saves, then moves on', async () => {
    render(<DetailsForm name="Robin Vale" canRename facts={[]} nextHref="/setup/policies" />)
    fireEvent.change(screen.getByLabelText('Full name'), { target: { value: 'Robin Vail' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save and continue' }))
    await waitFor(() => expect(router.push).toHaveBeenCalledWith('/setup/policies'))
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({ full_name: 'Robin Vail' })
  })
  it('a name on a sent contract cannot be typed over', () => {
    render(<DetailsForm name="Robin Vale" canRename={false} facts={[]} nextHref="/setup" />)
    expect(screen.getByLabelText('Full name').readOnly).toBe(true)
  })
})

describe('a policy', () => {
  it('sends the version read, and a refusal is shown and stays put', async () => {
    answer({ success: false, error: 'This policy has just changed.' }, false)
    render(<AgreeForm slug="handbook" versionId="v1" words={{ statement: 'I have read it.', button: 'I agree' }} nextHref="/setup" />)
    fireEvent.click(screen.getByRole('button', { name: 'I agree' }))
    expect((await screen.findByRole('alert')).textContent).toBe('This policy has just changed.')
    expect(fetch.mock.calls[0][0]).toBe('/api/policies/handbook/agree')
    expect(router.push).not.toHaveBeenCalled()
  })
})

describe('photo', () => {
  it('nothing is sent until they say to use it', async () => {
    render(<PhotoForm url={null} nextHref="/setup/app" />)
    expect(screen.getByRole('link', { name: 'Do this later' }).getAttribute('href')).toBe('/setup/app')
    fireEvent.change(screen.getByLabelText('Choose a photo'), { target: { files: [new File(['x'], 'me.jpg', { type: 'image/jpeg' })] } })
    const use = await screen.findByRole('button', { name: 'Use this photo' })
    expect(fetch).not.toHaveBeenCalled()
    fireEvent.click(use)
    await waitFor(() => expect(router.push).toHaveBeenCalledWith('/setup/app'))
  })
  it('one that was turned down is not shown as theirs', () => {
    render(<PhotoForm url="https://files.example.test/me.jpg" state="again" nextHref="/setup" />)
    expect(screen.queryByAltText('Your photo')).toBeNull()
    expect(screen.queryByRole('link', { name: 'Continue' })).toBeNull()
    cleanup()
    render(<PhotoForm url="https://files.example.test/me.jpg" state="waiting" nextHref="/setup" />)
    expect(screen.getByRole('link', { name: 'Continue' })).toBeTruthy()
  })
})
