// @vitest-environment jsdom
//
// What the presentation screens send.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, cleanup, screen, fireEvent, waitFor } from '@testing-library/react'
import PresentationsClient from './PresentationsClient.jsx'
import PresentationEditor from './[id]/PresentationEditor.jsx'

const LIST = '/api/presentations?location_id=loc-1'
const ok = (extra) => ({ ok: true, status: 200, json: async () => ({ success: true, ...extra }) })
const fail = (error) => ({ ok: false, status: 500, json: async () => ({ success: false, error }) })
let answers
const sent = (method) => fetch.mock.calls.filter(([, init]) => init?.method === method)
// The yes to a question, whether the page or the browser asks it.
const yes = async (name) => { const b = await screen.findByRole('button', { name }).catch(() => null); if (b) fireEvent.click(b) }
beforeEach(() => {
  vi.stubGlobal('confirm', () => true)
  answers = {
    [`GET ${LIST}`]: ok({ presentations: [{ id: 'p1', title: 'Open day', slide_count: 2, view_token: 'tok' }] }),
    'GET /api/presentations/p1': ok({ presentation: { slides: [{ id: 's1', url: '/a.png' }, { id: 's2', url: '/b.png' }] } }),
  }
  vi.stubGlobal('fetch', vi.fn(async (url, init) => {
    const a = answers[`${init?.method || 'GET'} ${url}`]
    if (a instanceof Error) throw a
    return a || ok()
  }))
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

describe('the list', () => {
  it('creates a deck at the studio, and keeps the title when refused', async () => {
    answers['POST /api/presentations'] = fail('Could not create that')
    render(<PresentationsClient locationId="loc-1" appUrl="https://crm.example.test" />)
    expect(await screen.findByText('Open day')).toBeTruthy()
    expect(screen.getByRole('link', { name: /Present/ }).getAttribute('href')).toBe('/presentations/p1/present')
    fireEvent.click(screen.getByRole('button', { name: 'New presentation' }))
    fireEvent.change(screen.getByPlaceholderText('Workshop title'), { target: { value: ' Nutrition night ' } })
    fireEvent.click(screen.getByRole('button', { name: 'Create' }))
    expect(await screen.findByText('Could not create that')).toBeTruthy()
    expect(JSON.parse(sent('POST')[0][1].body)).toEqual({ location_id: 'loc-1', title: 'Nutrition night' })
    expect(screen.getByPlaceholderText('Workshop title').value).toBe(' Nutrition night ')
  })
})

describe('the editor', () => {
  const show = async () => {
    render(<PresentationEditor id="p1" title="Open day" viewToken="tok" appUrl="https://crm.example.test" />)
    await waitFor(() => expect(document.querySelectorAll('li img')).toHaveLength(2))
  }
  it('uploads every chosen file in one request', async () => {
    await show()
    fireEvent.change(document.querySelector('input[type=file]'), { target: { files: [new File(['a'], '1.png'), new File(['b'], '2.png')] } })
    await waitFor(() => expect(sent('POST')).toHaveLength(1))
    expect(sent('POST')[0][0]).toBe('/api/presentations/p1/slides')
    expect(sent('POST')[0][1].body.getAll('files').map((f) => f.name)).toEqual(['1.png', '2.png'])
  })
  it('moving a slide sends the whole new order', async () => {
    await show()
    fireEvent.click(document.querySelectorAll('li')[1].querySelectorAll('button')[0])
    await waitFor(() => expect(sent('PUT')).toHaveLength(1))
    expect(sent('PUT')[0][0]).toBe('/api/presentations/p1/slides/reorder')
    expect(JSON.parse(sent('PUT')[0][1].body)).toEqual({ order: ['s2', 's1'] })
  })
  it('deletes a slide only after a yes', async () => {
    await show()
    fireEvent.click(document.querySelectorAll('li')[1].querySelectorAll('button')[2])
    await yes('Delete it')
    await waitFor(() => expect(sent('DELETE').map(([u]) => u)).toEqual(['/api/presentations/p1/slides/s2']))
  })
})

describe('when something cannot be read or saved', () => {
  it('the list and the slides say so, never "none yet"', async () => {
    answers[`GET ${LIST}`] = fail('Database away')
    answers['GET /api/presentations/p1'] = fail('Slides away')
    render(<PresentationsClient locationId="loc-1" appUrl="https://crm.example.test" />)
    render(<PresentationEditor id="p1" title="Open day" viewToken="tok" appUrl="https://crm.example.test" />)
    expect(await screen.findByText(/Database away/)).toBeTruthy()
    expect(await screen.findByText(/Slides away/)).toBeTruthy()
    expect(screen.queryByText(/No decks yet|No slides yet/)).toBeNull()
  })
  it('a new order that was not saved says so and shows the saved order again', async () => {
    answers['PUT /api/presentations/p1/slides/reorder'] = fail('Try later')
    render(<PresentationEditor id="p1" title="Open day" viewToken="tok" appUrl="https://crm.example.test" />)
    await waitFor(() => expect(document.querySelectorAll('li img')).toHaveLength(2))
    fireEvent.click(document.querySelectorAll('li')[1].querySelectorAll('button')[0])
    expect(await screen.findByText(/couldn.t save the new order. Try later/)).toBeTruthy()
    await waitFor(() => expect([...document.querySelectorAll('li img')].map((i) => i.getAttribute('src'))).toEqual(['/a.png', '/b.png']))
  })
})
