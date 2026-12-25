// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'

const refresh = vi.fn()
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }))
import LookSwitch from './LookSwitch.jsx'

const PEOPLE = [
  { id: 'p1', full_name: 'Alex Sample', email: 'alex@example.test', staff_look: null },
  { id: 'p2', full_name: 'Sam Sample', email: 'sam@example.test', staff_look: 'green' },
]
const show = (props) => render(<LookSwitch personal={null} look="classic" organizations={[{ id: 'o1', name: 'Test Studios', staff_look: 'classic' }]} people={PEOPLE} {...props} />)
const sent = () => fetch.mock.calls.map(([, init]) => JSON.parse(init.body))

beforeEach(() => {
  refresh.mockClear()
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ success: true }) })))
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

describe('LookSwitch, a few people first', () => {
  it('finds one person and gives only them the green look', async () => {
    show()
    expect(screen.queryByText('Alex Sample')).toBeNull()
    fireEvent.change(screen.getByLabelText('Find someone'), { target: { value: 'alex' } })
    fireEvent.click(screen.getByRole('button', { name: 'Give the green look to Alex Sample' }))
    await waitFor(() => expect(refresh).toHaveBeenCalled())
    expect(sent()).toEqual([{ scope: 'person', profileId: 'p1', look: 'green' }])
    await waitFor(() => expect(screen.getByLabelText('Find someone').value).toBe(''))
  })
  it('lists who has their own look and puts them back with their company', async () => {
    show()
    fireEvent.click(screen.getByRole('button', { name: 'Same as their company, Sam Sample' }))
    await waitFor(() => expect(refresh).toHaveBeenCalled())
    expect(sent()).toEqual([{ scope: 'person', profileId: 'p2', look: null }])
  })
  it('says when a save failed and keeps what was typed', async () => {
    fetch.mockResolvedValue({ ok: false, json: async () => ({ success: false, error: 'Could not save the look.' }) })
    show()
    fireEvent.change(screen.getByLabelText('Find someone'), { target: { value: 'alex' } })
    fireEvent.click(screen.getByRole('button', { name: /Alex Sample/ }))
    expect((await screen.findByRole('alert')).textContent).toContain('Could not save the look.')
    expect(screen.getByLabelText('Find someone').value).toBe('alex')
    expect(refresh).not.toHaveBeenCalled()
  })
  it('says when the staff list could not be read, and changes nothing while viewing as someone', () => {
    show({ people: null })
    expect(screen.getByText(/staff list could not be loaded/)).toBeTruthy()
    cleanup()
    show({ viewingAs: true })
    expect(screen.getByRole('button', { name: 'Same as their company, Sam Sample' }).disabled).toBe(true)
  })
  it('asks before a whole company changes', async () => {
    show()
    fireEvent.click(screen.getByRole('button', { name: 'Change to green look' }))
    expect(fetch).not.toHaveBeenCalled()
    fireEvent.click(await screen.findByRole('button', { name: 'Use the green look' }))
    await waitFor(() => expect(refresh).toHaveBeenCalled())
    expect(sent()).toEqual([{ scope: 'organization', organizationId: 'o1', look: 'green' }])
  })
})
