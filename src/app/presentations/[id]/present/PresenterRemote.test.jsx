// @vitest-environment jsdom
//
// The presenter's remote: each move is one request with the slide to show.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, cleanup, screen, fireEvent, waitFor } from '@testing-library/react'
import PresenterRemote from './PresenterRemote.jsx'

const slides = [{ id: 's1', url: '/a.png' }, { id: 's2', url: '/b.png' }, { id: 's3', url: '/c.png' }]
beforeEach(() => vi.stubGlobal('fetch', vi.fn(async (_u, init) => ({ json: async () => ({ success: true, current_index: JSON.parse(init.body).index }) }))))
afterEach(() => { cleanup(); vi.unstubAllGlobals() })
const indexes = () => fetch.mock.calls.map(([u, init]) => { expect(u).toBe('/api/presentations/p1/advance'); return JSON.parse(init.body).index })

describe('PresenterRemote', () => {
  it('buttons, keys and the slide pictures each send one move', async () => {
    render(<PresenterRemote id="p1" title="Open day" initialIndex={0} slides={slides} />)
    fireEvent.click(screen.getByRole('button', { name: /^Next/ }))
    await screen.findByText('Slide 2 / 3')
    await waitFor(() => expect(screen.getByRole('button', { name: /^Next/ }).disabled).toBe(false))
    fireEvent.keyDown(window, { key: 'End' })
    await screen.findByText('Slide 3 / 3')
    fireEvent.keyDown(window, { key: 'ArrowLeft' })
    await screen.findByText('Slide 2 / 3')
    fireEvent.click([...document.querySelectorAll('button')].filter((b) => b.querySelector('img'))[0])
    await screen.findByText('Slide 1 / 3')
    expect(indexes()).toEqual([1, 2, 1, 0])
  })
})
