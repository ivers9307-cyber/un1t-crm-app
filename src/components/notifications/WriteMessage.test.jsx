// @vitest-environment jsdom
// NOTIFCENTRE.1 — nothing is sent before the review, and a retry after a lost
// answer carries the same key, so the server keeps one message. Made-up people.
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'

const push = vi.fn()
vi.mock('next/navigation', () => ({ useRouter: () => ({ push, refresh: vi.fn() }) }))

const { default: WriteMessage } = await import('./WriteMessage')

const studio = { id: 'studio-1', name: 'Northside' }
const recipients = [{ id: 'jess', name: 'Jess Marlow', phone: 'yes' }, { id: 'lee', name: 'Lee Hart', phone: 'off' }]
let answers
const posts = () => global.fetch.mock.calls.filter(([, init]) => init?.method === 'POST').map(([, init]) => JSON.parse(init.body))

beforeEach(() => {
  push.mockClear()
  answers = []
  global.fetch = vi.fn(async (_url, init) => {
    const data = init?.method === 'POST' ? answers.shift() : { success: true, data: { recipients, rings_now: true } }
    if (data instanceof Error) throw data
    return { json: async () => data }
  })
})
afterEach(cleanup)

async function fill() {
  render(<WriteMessage studios={[studio]} startStudioId={studio.id} />)
  await screen.findByRole('option', { name: 'Everyone else at Northside (2)' })
  fireEvent.change(screen.getByLabelText('Who gets it'), { target: { value: 'everyone' } })
  fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Car park' } })
  fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'Closed on Saturday' } })
}
const review = () => fireEvent.click(screen.getByRole('button', { name: 'Review and send' }))
const send = () => fireEvent.click(screen.getByRole('button', { name: 'Send to 2 people' }))

it('asks who, and sends nothing before the review is confirmed', async () => {
  await fill()
  fireEvent.change(screen.getByLabelText('Who gets it'), { target: { value: '' } })
  review()
  expect((await screen.findByRole('alert')).textContent).toBe('Choose who gets it.')
  fireEvent.change(screen.getByLabelText('Who gets it'), { target: { value: 'everyone' } })
  review()
  expect(await screen.findByText(/1 person’s phone will ring now/)).toBeTruthy()
  expect(posts()).toEqual([])
})

it('a lost answer keeps the review open, and pressing again sends the same key', async () => {
  answers = [new Error('offline'), { success: true, data: {} }]
  await fill()
  review()
  send()
  expect(await screen.findByText(/will not be sent twice/)).toBeTruthy()
  send()
  await waitFor(() => expect(push).toHaveBeenCalledWith('/notifications?tab=sent'))
  const [first, second] = posts()
  expect(first).toMatchObject({ location_id: 'studio-1', audience: 'everyone', title: 'Car park', body: 'Closed on Saturday' })
  expect(second.client_key).toBe(first.client_key)
})

it('changed words are a new message with a new key', async () => {
  answers = [new Error('offline'), { success: true, data: {} }]
  await fill()
  review()
  send()
  await screen.findByText(/will not be sent twice/)
  fireEvent.click(screen.getByRole('button', { name: 'Go back' }))
  fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Car park again' } })
  review()
  send()
  await waitFor(() => expect(posts()).toHaveLength(2))
  expect(posts()[1].client_key).not.toBe(posts()[0].client_key)
})
