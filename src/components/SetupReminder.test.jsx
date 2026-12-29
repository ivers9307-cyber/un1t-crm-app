// @vitest-environment jsdom
// ONBOARD.8 — the line above the staff pages.
import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import SetupReminder from './SetupReminder.jsx'

const answer = (data) => { global.fetch = vi.fn(async () => ({ json: async () => ({ success: true, data }) })) }
const photo = { key: 'photo', label: 'Your photo', words: 'A clear headshot, for the rota', state: 'todo' }
afterEach(cleanup)

it('names the next thing and leads to it', async () => {
  answer({ remind: true, steps: [{ key: 'details', state: 'done' }, photo] })
  render(<SetupReminder />)
  expect(await screen.findByText(/Finish your setup\. Your photo/)).toBeTruthy()
  expect(screen.getByRole('link', { name: 'Open' }).getAttribute('href')).toBe('/setup')
})
it.each([
  ['in the first two weeks', { remind: false, steps: [photo] }],
  ['with nobody being set up', null],
  ['for a contract or the app, which ask for themselves', { remind: true, steps: [{ ...photo, key: 'contract' }, { ...photo, key: 'app' }] }],
])('says nothing %s', async (_, data) => {
  answer(data)
  const { container } = render(<SetupReminder />)
  await waitFor(() => expect(fetch).toHaveBeenCalled())
  await new Promise((r) => setTimeout(r, 0))
  expect(container.textContent).toBe('')
})
