// @vitest-environment jsdom
//
// OPENSOON.1 — while booking has not opened the page says WHEN, on the event
// studio's clock, takes an email for one notice, and turns into "Booking is
// open" at the opening time.
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import { render, cleanup, screen, fireEvent, waitFor, act } from '@testing-library/react'
import { renderToString } from 'react-dom/server'
import EventOpensSoon, { opensAtLabel, OPENS_SOON_COPY } from './EventOpensSoon.jsx'

let viewerZone = null
vi.mock('@/lib/use-viewer-zone', () => ({ useViewerZone: () => viewerZone }))
vi.mock('@/components/useTurnstile', () => ({ useTurnstile: () => ({ headers: async () => ({ 'cf-turnstile-response': 'tok' }) }) }))

const OPENS = '2026-07-04T08:00:00Z' // 09:00 in Dublin (summer), 04:00 in New York
const jsonRes = (status, body) => ({ ok: status < 400, status, json: async () => body })

beforeEach(() => { viewerZone = null })
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers() })

describe('opensAtLabel', () => {
  it('writes the opening on the studio\'s clock, whatever the machine\'s zone', () => {
    expect(opensAtLabel(OPENS, 'Europe/Dublin')).toMatch(/Saturday,? 4 July.*09:00/)
    expect(opensAtLabel(OPENS, 'America/New_York')).toMatch(/Saturday,? 4 July.*04:00/)
  })
  it('names the zone only for a visitor on another clock', () => {
    expect(opensAtLabel(OPENS, 'Europe/Dublin', 'Europe/Dublin')).not.toMatch(/IST|GMT/)
    expect(opensAtLabel(OPENS, 'Europe/Dublin', 'America/New_York')).toMatch(/09:00 \S+$/)
  })
  it('null without a readable opening time', () => {
    expect(opensAtLabel(null, 'Europe/Dublin')).toBeNull()
    expect(opensAtLabel('not a date', 'Europe/Dublin')).toBeNull()
  })
})

describe('EventOpensSoon', () => {
  it('says when booking opens, with the kind\'s own label', () => {
    render(<EventOpensSoon slug="mob" opensAt={OPENS} zone="Europe/Dublin" opensLabel="Reservations open" notYetCopy="Not yet." />)
    const text = document.body.textContent
    expect(text).toMatch(/Reservations open Saturday,? 4 July.*09:00\./)
    expect(text).not.toContain('Not yet.')
  })

  it('the server render and the first client render say the same thing (no zone suffix until the browser\'s zone is known)', () => {
    const el = <EventOpensSoon slug="mob" opensAt={OPENS} zone="Europe/Dublin" opensLabel="Booking opens" />
    const server = renderToString(el)
    viewerZone = null
    const { container } = render(el)
    expect(container.textContent).toContain('09:00.')
    expect(server).toContain('09:00')
    expect(server).not.toMatch(/09:00 (IST|GMT)/)
  })

  it('falls back to the plain sentence when there is no opening time', () => {
    render(<EventOpensSoon slug="mob" opensAt={null} zone="Europe/Dublin" notYetCopy="Bookings haven't opened yet for this workshop." />)
    expect(screen.getByText("Bookings haven't opened yet for this workshop.")).toBeTruthy()
  })

  it('asks for an address and nothing else: no name field', () => {
    render(<EventOpensSoon slug="mob" opensAt={OPENS} zone="Europe/Dublin" />)
    expect(screen.queryByLabelText('Name')).toBeNull()
    expect(document.querySelectorAll('form input')).toHaveLength(1)
  })

  it('posts the address (lower-cased) and only that, then says one email is coming', async () => {
    const fetchMock = vi.fn(async () => jsonRes(200, { success: true }))
    vi.stubGlobal('fetch', fetchMock)
    render(<EventOpensSoon slug="mob" opensAt={OPENS} zone="Europe/Dublin" />)
    fireEvent.change(screen.getByLabelText('Email *'), { target: { value: ' Ann@Example.TEST ' } })
    fireEvent.submit(screen.getByRole('form', { name: OPENS_SOON_COPY.form_heading }))
    expect(await screen.findByText(OPENS_SOON_COPY.done)).toBeTruthy()
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('/api/public/events/mob/notify-open')
    expect(JSON.parse(init.body)).toEqual({ email: 'ann@example.test' })
    expect(init.headers['cf-turnstile-response']).toBe('tok')
  })

  it('has no marketing tick and sends no consent', async () => {
    const fetchMock = vi.fn(async () => jsonRes(200, { success: true }))
    vi.stubGlobal('fetch', fetchMock)
    render(<EventOpensSoon slug="mob" opensAt={OPENS} zone="Europe/Dublin" />)
    expect(document.querySelector('input[type="checkbox"]')).toBeNull()
    fireEvent.change(screen.getByLabelText('Email *'), { target: { value: 'ann@example.test' } })
    fireEvent.submit(screen.getByRole('form', { name: OPENS_SOON_COPY.form_heading }))
    await screen.findByText(OPENS_SOON_COPY.done)
    expect(Object.keys(JSON.parse(fetchMock.mock.calls[0][1].body))).toEqual(['email'])
  })

  it('refuses a bad address without a request', () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    render(<EventOpensSoon slug="mob" opensAt={OPENS} zone="Europe/Dublin" />)
    fireEvent.change(screen.getByLabelText('Email *'), { target: { value: 'nope' } })
    fireEvent.submit(screen.getByRole('form', { name: OPENS_SOON_COPY.form_heading }))
    expect(screen.getByRole('alert').textContent).toContain('Add a valid email.')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('shows the server\'s refusal', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonRes(429, { success: false, error: 'Too many attempts. Please wait a few minutes and try again.' })))
    render(<EventOpensSoon slug="mob" opensAt={OPENS} zone="Europe/Dublin" />)
    fireEvent.change(screen.getByLabelText('Email *'), { target: { value: 'ann@example.test' } })
    fireEvent.submit(screen.getByRole('form', { name: OPENS_SOON_COPY.form_heading }))
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('Too many attempts'))
  })

  // The page's own clock only says WHEN to ask: the server says whether it is open.
  const readSays = (state, extra = {}) => vi.fn(async () => jsonRes(200, { success: true, data: { registration_state: state, registration_opens_at: OPENS, ...extra } }))
  const atOpening = (fetchMock) => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-07-04T07:59:00Z'))
    vi.stubGlobal('fetch', fetchMock)
    render(<EventOpensSoon slug="mob" opensAt={OPENS} zone="Europe/Dublin" />)
  }

  it('at the opening time it asks the server, and turns into "Booking is open" when the server says so', async () => {
    const fetchMock = readSays('open')
    atOpening(fetchMock)
    expect(fetchMock).not.toHaveBeenCalled()
    await act(async () => { await vi.advanceTimersByTimeAsync(62_000) })
    expect(fetchMock).toHaveBeenCalledWith('/api/public/events/mob', expect.objectContaining({ cache: 'no-store' }))
    expect(screen.getByText(OPENS_SOON_COPY.open_now)).toBeTruthy()
    expect(screen.getByRole('button', { name: new RegExp(OPENS_SOON_COPY.book_now) })).toBeTruthy()
    expect(screen.queryByRole('form')).toBeNull()
  })

  it('stays as it is while the server still says not open (a visitor\'s fast clock), and asks again with a growing wait', async () => {
    const fetchMock = readSays('not_yet_open')
    atOpening(fetchMock)
    await act(async () => { await vi.advanceTimersByTimeAsync(62_000) })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(screen.queryByText(OPENS_SOON_COPY.open_now)).toBeNull()
    expect(screen.getByRole('form', { name: OPENS_SOON_COPY.form_heading })).toBeTruthy()
    await act(async () => { await vi.advanceTimersByTimeAsync(5_000) })
    expect(fetchMock).toHaveBeenCalledTimes(2)
    await act(async () => { await vi.advanceTimersByTimeAsync(5_000) })
    expect(fetchMock).toHaveBeenCalledTimes(2)
    await act(async () => { await vi.advanceTimersByTimeAsync(5_000) })
    expect(fetchMock).toHaveBeenCalledTimes(3)
  })

  it('shows the new time when the opening was moved later, and never reloads by itself', async () => {
    const reload = vi.fn()
    vi.stubGlobal('location', { ...window.location, reload })
    const fetchMock = readSays('not_yet_open', { registration_opens_at: '2026-07-11T08:00:00Z' })
    atOpening(fetchMock)
    await act(async () => { await vi.advanceTimersByTimeAsync(62_000) })
    expect(document.body.textContent).toMatch(/Saturday,? 11 July/)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    await act(async () => { await vi.advanceTimersByTimeAsync(120_000) })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(reload).not.toHaveBeenCalled()
  })

  it('a read that fails keeps the page as it is and is tried again', async () => {
    const fetchMock = vi.fn().mockRejectedValueOnce(new Error('offline')).mockImplementation(readSays('open'))
    atOpening(fetchMock)
    await act(async () => { await vi.advanceTimersByTimeAsync(62_000) })
    expect(screen.queryByText(OPENS_SOON_COPY.open_now)).toBeNull()
    await act(async () => { await vi.advanceTimersByTimeAsync(5_000) })
    expect(screen.getByText(OPENS_SOON_COPY.open_now)).toBeTruthy()
  })

  it('gives up asking after a while, with the page still saying when', async () => {
    const fetchMock = readSays('not_yet_open')
    atOpening(fetchMock)
    await act(async () => { await vi.advanceTimersByTimeAsync(3_600_000) })
    const calls = fetchMock.mock.calls.length
    expect(calls).toBeLessThanOrEqual(12)
    await act(async () => { await vi.advanceTimersByTimeAsync(3_600_000) })
    expect(fetchMock.mock.calls.length).toBe(calls)
  })

  it('an ask that arrives after the opening is answered with "Booking is open"', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonRes(409, { success: false, code: 'open', error: 'Booking is open now.' })))
    render(<EventOpensSoon slug="mob" opensAt="2099-01-01T00:00:00Z" zone="Europe/Dublin" />)
    fireEvent.change(screen.getByLabelText('Email *'), { target: { value: 'ann@example.test' } })
    fireEvent.submit(screen.getByRole('form', { name: OPENS_SOON_COPY.form_heading }))
    expect(await screen.findByText(OPENS_SOON_COPY.open_now)).toBeTruthy()
  })
})
