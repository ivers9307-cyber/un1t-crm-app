// @vitest-environment jsdom
//
// MEMBERWRITESWEEP.1f — the web TV admin acts through the session routes
// (/api/admin/tv-displays*, /api/admin/tv-templates*), never the browser
// Supabase client. Until this PR every action here (list, register, delete,
// rotate, push, clear, template delete/save) was a direct tv_* read or write
// under nothing but the membership policy; mig 685 (PR 1g) closes the tables.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, cleanup, screen, fireEvent, waitFor, act } from '@testing-library/react'

vi.mock('@/lib/supabase', () => ({
  createBrowserClient: vi.fn(() => { throw new Error('TVAdmin must not create a browser Supabase client') }),
}))
// next/font/local only runs under the Next compiler.
vi.mock('@/components/tv-font', () => ({ tvFont: { style: { fontFamily: 'sans-serif' } }, tvFontFamily: 'sans-serif' }))

import TVAdmin from './TVAdmin.jsx'
import TemplateEditor from './TemplateEditor.jsx'

const LOC = 'a0000000-0000-4000-8000-00000000000a'
const OTHER = 'b0000000-0000-4000-8000-00000000000b'
const TV = { id: 'tv-1', label: 'Lobby TV', token: 'tok-1', active: true, rotation: 0, location_id: LOC, created_at: '2026-09-01T09:00:00Z', tv_content: null }
const TPL = { id: 'tpl-1', name: 'Welcome board', base_image_path: `${LOC}/templates/a.png`, zones: [], location_id: LOC }

let answers
const ok = (data) => ({ ok: true, status: 200, json: async () => ({ success: true, ...(data === undefined ? {} : { data }) }) })
const fail = (status, error) => ({ ok: false, status, json: async () => ({ success: false, error }) })
const callsTo = (method, url) => fetch.mock.calls.filter(([u, init]) => u === url && (init?.method || 'GET') === method)

beforeEach(() => {
  answers = {}
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  vi.stubGlobal('fetch', vi.fn(async (url, init) => {
    const key = `${init?.method || 'GET'} ${url}`
    if (answers[key]) return answers[key]
    if (key.startsWith('GET /api/admin/tv-displays?')) return ok([{ ...TV, content: null }])
    if (key.startsWith('GET /api/admin/tv-templates?')) return ok([TPL])
    if (key.endsWith('/schedule') && (init?.method || 'GET') === 'GET') return ok({ today: '2026-11-29', entries: [] })
    return ok(null)
  }))
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

/** The question before something that cannot be undone. */
const answer = async (name) => fireEvent.click(await screen.findByRole('button', { name }))

const renderAdmin = (displays = [TV], templates = [TPL]) =>
  render(<TVAdmin initialDisplays={displays} initialTemplates={templates} locationId={LOC} currentUserId="u-1" />)

describe('TVAdmin — every action goes through a session route', () => {
  it('register: POST /api/admin/tv-displays with the studio and label, then reloads the list from the route', async () => {
    renderAdmin([])
    fireEvent.click(screen.getByText('Register TV'))
    fireEvent.change(screen.getByPlaceholderText('e.g. Lobby TV'), { target: { value: 'Gym floor' } })
    fireEvent.click(screen.getByText('Register'))
    await waitFor(() => expect(callsTo('POST', '/api/admin/tv-displays')).toHaveLength(1))
    expect(JSON.parse(callsTo('POST', '/api/admin/tv-displays')[0][1].body)).toEqual({ location_id: LOC, label: 'Gym floor' })
    await waitFor(() => expect(callsTo('GET', `/api/admin/tv-displays?location_id=${LOC}`)).toHaveLength(1))
    expect(await screen.findByText('Lobby TV')).toBeTruthy()
  })

  it('a refused register shows the route\'s words', async () => {
    answers['POST /api/admin/tv-displays'] = fail(409, 'A TV called "Lobby TV" is already registered here.')
    renderAdmin([])
    fireEvent.click(screen.getByText('Register TV'))
    fireEvent.change(screen.getByPlaceholderText('e.g. Lobby TV'), { target: { value: 'Lobby TV' } })
    fireEvent.click(screen.getByText('Register'))
    expect(await screen.findByText('A TV called "Lobby TV" is already registered here.')).toBeTruthy()
  })

  it('delete TV: DELETE /api/admin/tv-displays/[id]', async () => {
    renderAdmin()
    fireEvent.click(screen.getByTitle('Delete TV'))
    await answer('Delete it')
    await waitFor(() => expect(callsTo('DELETE', '/api/admin/tv-displays/tv-1')).toHaveLength(1))
  })

  it('clear: DELETE /api/admin/tv-displays/[id]/content', async () => {
    renderAdmin([{ ...TV, tv_content: { tv_display_id: 'tv-1', source_type: 'url', source_ref: 'https://example.invalid/a.png', label: 'Promo', pushed_at: '2026-09-30T10:00:00Z' } }])
    fireEvent.click(screen.getByTitle('Revert to idle screen'))
    await answer('Clear it')
    await waitFor(() => expect(callsTo('DELETE', '/api/admin/tv-displays/tv-1/content')).toHaveLength(1))
  })

  it('rotation: PATCH /api/admin/tv-displays/[id] { rotation }', async () => {
    renderAdmin()
    fireEvent.change(screen.getByRole('combobox'), { target: { value: '90' } })
    await waitFor(() => expect(callsTo('PATCH', '/api/admin/tv-displays/tv-1')).toHaveLength(1))
    expect(JSON.parse(callsTo('PATCH', '/api/admin/tv-displays/tv-1')[0][1].body)).toEqual({ rotation: 90 })
  })

  it('push a URL: PUT /api/admin/tv-displays/[id]/content with no pushed_by (the server stamps it)', async () => {
    renderAdmin()
    fireEvent.click(screen.getByText('Push image'))
    fireEvent.click(screen.getByText('URL'))
    fireEvent.change(screen.getByPlaceholderText('https://…image.jpg'), { target: { value: 'https://example.invalid/a.png' } })
    fireEvent.click(screen.getByRole('button', { name: 'Push to TV' }))
    await waitFor(() => expect(callsTo('PUT', '/api/admin/tv-displays/tv-1/content')).toHaveLength(1))
    const body = JSON.parse(callsTo('PUT', '/api/admin/tv-displays/tv-1/content')[0][1].body)
    expect(body).toEqual({ source_type: 'url', source_ref: 'https://example.invalid/a.png', label: null })
  })

  it('a refused push stays in the push window with the route\'s words', async () => {
    answers['PUT /api/admin/tv-displays/tv-1/content'] = fail(400, 'The URL must start with http:// or https://.')
    renderAdmin()
    fireEvent.click(screen.getByText('Push image'))
    fireEvent.click(screen.getByText('URL'))
    fireEvent.change(screen.getByPlaceholderText('https://…image.jpg'), { target: { value: 'javascript:alert(1)' } })
    fireEvent.click(screen.getByRole('button', { name: 'Push to TV' }))
    expect(await screen.findByText('The URL must start with http:// or https://.')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Push to TV' })).toBeTruthy()
  })

  it('delete template: DELETE /api/admin/tv-templates/[id], then the template list reloads from the route', async () => {
    renderAdmin()
    fireEvent.click(screen.getByTitle('Delete template'))
    await answer('Delete it')
    await waitFor(() => expect(callsTo('DELETE', '/api/admin/tv-templates/tpl-1')).toHaveLength(1))
    await waitFor(() => expect(callsTo('GET', `/api/admin/tv-templates?location_id=${LOC}`)).toHaveLength(1))
  })

  it('Cancel on each question sends nothing', async () => {
    answers['GET /api/admin/tv-displays/tv-1/schedule'] = ok({ today: '2026-11-29', entries: [{ id: 'e2', show_on: '2026-12-05', label: null, image_url: 'https://x.invalid/b.png', overridden_at: null }] })
    renderAdmin([{ ...TV, tv_content: { tv_display_id: 'tv-1', source_type: 'url', source_ref: 'https://example.invalid/a.png', label: 'Promo', pushed_at: '2026-09-30T10:00:00Z' } }])
    await screen.findByText('Sat 5 Dec')
    for (const title of ['Delete TV', 'Revert to idle screen', 'Delete template', 'Remove']) {
      fireEvent.click(screen.getByTitle(title))
      await answer('Cancel')
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    }
    expect(fetch.mock.calls.filter(([, init]) => (init?.method || 'GET') !== 'GET')).toEqual([])
  })

  it('TVs, templates and a schedule that could not be read say so, never "none"', async () => {
    answers['GET /api/admin/tv-displays/tv-1/schedule'] = fail(500, 'Could not load the schedule')
    render(<TVAdmin initialDisplays={[]} initialTemplates={[]} locationId={LOC} displaysUnread templatesUnread />)
    expect(screen.getByText(/couldn.t load the TVs/)).toBeTruthy()
    expect(screen.getByText(/couldn.t load the templates/)).toBeTruthy()
    expect(screen.queryByText(/No TVs registered yet|No templates yet/)).toBeNull()
    fireEvent.click(screen.getAllByRole('button', { name: 'Try again' })[0])
    expect(await screen.findByText('Lobby TV')).toBeTruthy()
    fireEvent.click(screen.getByText(/couldn.t load the templates/).parentElement.querySelector('button'))
    expect((await screen.findAllByText('Welcome board')).length).toBeGreaterThan(0)
    expect(await screen.findByText(/couldn.t read what is scheduled/)).toBeTruthy()
    expect(screen.queryByText(/nothing scheduled/i)).toBeNull()
  })

  it('a list that cannot be read shows why and keeps the TVs on screen', async () => {
    answers[`GET /api/admin/tv-displays?location_id=${LOC}`] = fail(500, 'Could not load the TVs')
    renderAdmin()
    fireEvent.click(screen.getByTitle('Delete TV'))
    await answer('Delete it')
    expect(await screen.findByText('Could not load the TVs')).toBeTruthy()
    expect(screen.getByText('Lobby TV')).toBeTruthy()
  })
})

describe('TVAdmin — a push of each kind', () => {
  const ZONE = { id: 'z1', label: 'Headline', x: 10, y: 20, width: 60, height: 20, fontSize: 8, fontWeight: 800, color: '#ffffff', align: 'left', vAlign: 'top', uppercase: false, defaultText: 'Welcome' }
  const CONTENT_URL = '/api/admin/tv-displays/tv-1/content'
  const pushed = () => JSON.parse(callsTo('PUT', CONTENT_URL)[0][1].body)

  it('a template push sends the words and the style of every zone', async () => {
    renderAdmin([TV], [{ ...TPL, zones: [ZONE] }])
    fireEvent.click(screen.getByText('Push image'))
    fireEvent.click(screen.getByText('Template'))
    fireEvent.change(screen.getByRole('option', { name: 'Welcome board' }).closest('select'), { target: { value: 'tpl-1' } })
    const words = screen.getByPlaceholderText('Welcome')
    fireEvent.change(words, { target: { value: 'Open day' } })
    words.setSelectionRange(0, 4)
    fireEvent.select(words)
    fireEvent.click(screen.getByTitle('Bold'))
    fireEvent.click(screen.getByTitle('Bigger text'))
    fireEvent.click(screen.getByRole('checkbox'))
    fireEvent.click(screen.getByRole('button', { name: 'Push to TV' }))
    await waitFor(() => expect(callsTo('PUT', CONTENT_URL)).toHaveLength(1))
    const { defaultText: _d, id: _i, label: _l, ...style } = ZONE
    expect(pushed()).toEqual({
      source_type: 'template', source_ref: 'tpl-1', label: 'Welcome board',
      template_values: { z1: { ...style, lineHeight: 1.15, colorRuns: [], text: 'Open day', uppercase: true, styleRuns: [{ start: 0, end: 4, bold: true, fontSize: 9 }] } },
    })
  })

  it('reopens on the template and words the TV is showing', () => {
    renderAdmin([{ ...TV, tv_content: { source_type: 'template', source_ref: 'tpl-1', template_values: { z1: { text: 'Closed Monday' } }, pushed_at: '2026-09-30T10:00:00Z' } }], [{ ...TPL, zones: [ZONE] }])
    fireEvent.click(screen.getByText('Push image'))
    expect(screen.getByDisplayValue('Closed Monday')).toBeTruthy()
  })

  it('a photo for now is uploaded at the TV\'s studio, then pushed', async () => {
    answers['POST /api/admin/tv-displays/upload'] = { ok: true, status: 200, json: async () => ({ success: true, path: `${LOC}/new.png` }) }
    renderAdmin()
    fireEvent.click(screen.getByText('Push image'))
    fireEvent.change(document.querySelector('input[type="file"]'), { target: { files: [new File(['x'], 'sale.png', { type: 'image/png' })] } })
    fireEvent.click(screen.getByRole('button', { name: 'Push to TV' }))
    await waitFor(() => expect(callsTo('PUT', CONTENT_URL)).toHaveLength(1))
    expect(pushed()).toEqual({ source_type: 'storage', source_ref: `${LOC}/new.png`, label: 'sale.png' })
    const fd = callsTo('POST', '/api/admin/tv-displays/upload')[0][1].body
    expect([fd.get('kind'), fd.get('location_id')]).toEqual(['content', LOC])
  })
})

describe('TVAdmin — dated images (TVDATE.1)', () => {
  const ENTRY_TODAY = { id: 'e1', show_on: '2026-11-29', source_ref: `${LOC}/a.png`, label: 'Open day', image_url: 'https://x.invalid/a.png', overridden_at: null }
  const ENTRY_LATER = { id: 'e2', show_on: '2026-12-05', source_ref: `${LOC}/b.png`, label: 'Sale', image_url: 'https://x.invalid/b.png', overridden_at: null }
  const SCHEDULE_URL = '/api/admin/tv-displays/tv-1/schedule'

  it('the card shows the short address <origin>/tv/<short_code>', () => {
    renderAdmin([{ ...TV, short_code: 'K7M2QX' }])
    expect(screen.getByText(`${window.location.origin}/tv/K7M2QX`)).toBeTruthy()
    // the long address is still there, under the disclosure
    expect(screen.getByText('Show long address')).toBeTruthy()
    expect(screen.getByText(`${window.location.origin}/tv/cast/tok-1`)).toBeTruthy()
  })

  it('On now says scheduled for today when scheduled_today is set', () => {
    renderAdmin([{ ...TV, short_code: 'K7M2QX', scheduled_today: ENTRY_TODAY }])
    expect(screen.getByText(/scheduled for today/i)).toBeTruthy()
    expect(screen.getByText('Open day')).toBeTruthy()
    expect(screen.queryByText(/Idle/)).toBeNull()
  })

  it('Coming up lists entries with a thumbnail and removes one on confirm', async () => {
    answers[`GET ${SCHEDULE_URL}`] = ok({ today: '2026-11-29', entries: [ENTRY_LATER] })
    const { container } = renderAdmin()
    expect(await screen.findByText('Sat 5 Dec')).toBeTruthy()
    expect(container.querySelector('img[src="https://x.invalid/b.png"]')).toBeTruthy()
    fireEvent.click(screen.getByTitle('Remove'))
    await answer('Remove it')
    await waitFor(() => expect(callsTo('DELETE', '/api/admin/tv-displays/tv-1/schedule/e2')).toHaveLength(1))
    // the card re-reads its schedule and the TV list after a removal
    await waitFor(() => expect(callsTo('GET', SCHEDULE_URL).length).toBeGreaterThan(1))
    await waitFor(() => expect(callsTo('GET', `/api/admin/tv-displays?location_id=${LOC}`)).toHaveLength(1))
  })

  it('a refused removal shows the route\'s words', async () => {
    answers[`GET ${SCHEDULE_URL}`] = ok({ today: '2026-11-29', entries: [ENTRY_LATER] })
    answers['DELETE /api/admin/tv-displays/tv-1/schedule/e2'] = fail(500, 'Could not remove that image')
    renderAdmin()
    fireEvent.click(await screen.findByTitle('Remove'))
    await answer('Remove it')
    expect(await screen.findByText('Could not remove that image')).toBeTruthy()
  })

  it('Push -> Upload -> On a date uploads, then PUTs the schedule route with the chosen date', async () => {
    answers['POST /api/admin/tv-displays/upload'] = { ok: true, status: 200, json: async () => ({ success: true, path: `${LOC}/new.png` }) }
    renderAdmin()
    await waitFor(() => expect(callsTo('GET', SCHEDULE_URL)).toHaveLength(1))
    fireEvent.click(screen.getByText('Push image'))
    fireEvent.click(screen.getByText('Upload'))
    fireEvent.change(document.querySelector('input[type="file"]'), { target: { files: [new File([new Uint8Array([1])], 'sale.png', { type: 'image/png' })] } })
    fireEvent.click(screen.getByRole('button', { name: 'On a date' }))
    const date = screen.getByLabelText('Date')
    expect(date.getAttribute('min')).toBe('2026-11-29')
    fireEvent.change(date, { target: { value: '2026-12-05' } })
    fireEvent.click(screen.getByRole('button', { name: 'Schedule' }))
    await waitFor(() => expect(callsTo('PUT', SCHEDULE_URL)).toHaveLength(1))
    expect(JSON.parse(callsTo('PUT', SCHEDULE_URL)[0][1].body)).toEqual({ show_on: '2026-12-05', source_ref: `${LOC}/new.png`, label: 'sale.png' })
    expect(callsTo('PUT', '/api/admin/tv-displays/tv-1/content')).toHaveLength(0)
  })

  it('On a date without a date picked asks for one and uploads nothing', async () => {
    renderAdmin()
    fireEvent.click(screen.getByText('Push image'))
    fireEvent.click(screen.getByText('Upload'))
    fireEvent.change(document.querySelector('input[type="file"]'), { target: { files: [new File([new Uint8Array([1])], 'sale.png', { type: 'image/png' })] } })
    fireEvent.click(screen.getByRole('button', { name: 'On a date' }))
    fireEvent.click(screen.getByRole('button', { name: 'Schedule' }))
    expect(await screen.findByText('Pick a date.')).toBeTruthy()
    expect(callsTo('POST', '/api/admin/tv-displays/upload')).toHaveLength(0)
  })

  it('On a date before the studio\'s today is refused before anything is uploaded', async () => {
    renderAdmin()
    await waitFor(() => expect(callsTo('GET', SCHEDULE_URL)).toHaveLength(1))
    fireEvent.click(screen.getByText('Push image'))
    fireEvent.click(screen.getByText('Upload'))
    fireEvent.change(document.querySelector('input[type="file"]'), { target: { files: [new File([new Uint8Array([1])], 'sale.png', { type: 'image/png' })] } })
    fireEvent.click(screen.getByRole('button', { name: 'On a date' }))
    fireEvent.change(screen.getByLabelText('Date'), { target: { value: '2026-11-28' } })
    fireEvent.click(screen.getByRole('button', { name: 'Schedule' }))
    expect(await screen.findByText('That date has already passed.')).toBeTruthy()
    expect(callsTo('POST', '/api/admin/tv-displays/upload')).toHaveLength(0)
    expect(callsTo('PUT', SCHEDULE_URL)).toHaveLength(0)
  })

  it('a refused schedule stays in the push window with the route\'s words', async () => {
    answers['POST /api/admin/tv-displays/upload'] = { ok: true, status: 200, json: async () => ({ success: true, path: `${LOC}/new.png` }) }
    answers[`PUT ${SCHEDULE_URL}`] = fail(400, 'That date has already passed.')
    renderAdmin()
    fireEvent.click(screen.getByText('Push image'))
    fireEvent.click(screen.getByText('Upload'))
    fireEvent.change(document.querySelector('input[type="file"]'), { target: { files: [new File([new Uint8Array([1])], 'sale.png', { type: 'image/png' })] } })
    fireEvent.click(screen.getByRole('button', { name: 'On a date' }))
    fireEvent.change(screen.getByLabelText('Date'), { target: { value: '2026-12-05' } })
    fireEvent.click(screen.getByRole('button', { name: 'Schedule' }))
    expect(await screen.findByText('That date has already passed.')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Schedule' })).toBeTruthy()
  })

  it('the URL tab offers Now only', () => {
    renderAdmin()
    fireEvent.click(screen.getByText('Push image'))
    fireEvent.click(screen.getByText('URL'))
    expect(screen.queryByRole('button', { name: 'On a date' })).toBeNull()
  })

  it('Clear is offered when only a dated image is on', () => {
    renderAdmin([{ ...TV, scheduled_today: ENTRY_TODAY }])
    expect(screen.getByTitle('Revert to idle screen')).toBeTruthy()
  })
})

describe('TVAdmin — refetches when the window comes back (TVDATE.1)', () => {
  const SCHEDULE_URL = '/api/admin/tv-displays/tv-1/schedule'
  const LIST_URL = `/api/admin/tv-displays?location_id=${LOC}`
  const show = (state) => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state })
    document.dispatchEvent(new Event('visibilitychange'))
  }
  afterEach(() => {
    vi.useRealTimers()
    delete document.visibilityState
  })

  it('refetches the list and each schedule on visible, at most once per 30 s, and stops on unmount', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-11-29T23:59:00Z'))
    const { unmount } = renderAdmin()
    await waitFor(() => expect(callsTo('GET', SCHEDULE_URL)).toHaveLength(1))
    expect(callsTo('GET', LIST_URL)).toHaveLength(0)

    await act(async () => { show('hidden') })
    expect(callsTo('GET', LIST_URL)).toHaveLength(0)

    await act(async () => { show('visible') })
    await waitFor(() => expect(callsTo('GET', LIST_URL)).toHaveLength(1))
    await waitFor(() => expect(callsTo('GET', SCHEDULE_URL)).toHaveLength(2))

    // Within 30 s: throttled.
    await act(async () => { vi.setSystemTime(new Date('2026-11-29T23:59:20Z')); show('visible') })
    expect(callsTo('GET', LIST_URL)).toHaveLength(1)
    expect(callsTo('GET', SCHEDULE_URL)).toHaveLength(2)

    // After 30 s (across midnight): asks again.
    await act(async () => { vi.setSystemTime(new Date('2026-11-30T00:00:01Z')); show('visible') })
    await waitFor(() => expect(callsTo('GET', LIST_URL)).toHaveLength(2))
    await waitFor(() => expect(callsTo('GET', SCHEDULE_URL)).toHaveLength(3))

    unmount()
    await act(async () => { vi.setSystemTime(new Date('2026-11-30T00:10:00Z')); show('visible') })
    expect(callsTo('GET', LIST_URL)).toHaveLength(2)
    expect(callsTo('GET', SCHEDULE_URL)).toHaveLength(3)
  })
})

describe('TemplateEditor — saves through the template routes', () => {
  const editor = (template) => {
    const onSaved = vi.fn(async () => {})
    const onClose = vi.fn()
    render(<TemplateEditor template={template} locationId={LOC} currentUserId="u-1" onClose={onClose} onSaved={onSaved} />)
    return { onSaved, onClose }
  }

  it('an edit is PUT /api/admin/tv-templates/[id] with name, base image and zones (no created_by)', async () => {
    const { onSaved, onClose } = editor(TPL)
    fireEvent.click(screen.getByText('Save changes'))
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    const [[, init]] = callsTo('PUT', '/api/admin/tv-templates/tpl-1').map((c) => c)
    expect(JSON.parse(init.body)).toEqual({ name: 'Welcome board', base_image_path: TPL.base_image_path, zones: [] })
    expect(onSaved).toHaveBeenCalled()
  })

  it('a new template with a zone is POST /api/admin/tv-templates at the page\'s studio', async () => {
    answers['POST /api/admin/tv-displays/upload'] = { ok: true, status: 200, json: async () => ({ success: true, path: `${LOC}/templates/b.png` }) }
    const { onClose } = editor(null)
    fireEvent.change(screen.getByPlaceholderText('e.g. Welcome board'), { target: { value: ' Open day ' } })
    fireEvent.change(document.querySelector('input[type="file"]'), { target: { files: [new File(['x'], 'b.png', { type: 'image/png' })] } })
    fireEvent.click(await screen.findByText('Add zone'))
    fireEvent.change(screen.getByPlaceholderText('Pre-fills when staff push this template'), { target: { value: 'Welcome' } })
    fireEvent.click(screen.getByRole('button', { name: 'Create template' }))
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    const body = JSON.parse(callsTo('POST', '/api/admin/tv-templates')[0][1].body)
    expect(body).toMatchObject({ location_id: LOC, name: 'Open day', base_image_path: `${LOC}/templates/b.png` })
    expect(body.zones).toHaveLength(1)
    expect(body.zones[0]).toMatchObject({ label: 'Text', x: 12, y: 40, width: 76, height: 18, fontSize: 8, fontWeight: 800, color: '#FFFFFF', align: 'center', vAlign: 'middle', uppercase: false, defaultText: 'Welcome' })
  })

  it('a refused save stays open with the route\'s words', async () => {
    answers['PUT /api/admin/tv-templates/tpl-1'] = fail(409, 'A template called "Welcome board" already exists here.')
    const { onClose } = editor(TPL)
    fireEvent.click(screen.getByText('Save changes'))
    expect(await screen.findByText('A template called "Welcome board" already exists here.')).toBeTruthy()
    expect(onClose).not.toHaveBeenCalled()
  })

  it('a replacement base image for another studio\'s template is uploaded at THAT studio', async () => {
    answers['POST /api/admin/tv-displays/upload'] = ok()
    editor({ ...TPL, location_id: OTHER, base_image_path: `${OTHER}/templates/a.png` })
    const input = document.querySelector('input[type="file"]')
    fireEvent.change(input, { target: { files: [new File([new Uint8Array([1])], 'b.png', { type: 'image/png' })] } })
    await waitFor(() => expect(callsTo('POST', '/api/admin/tv-displays/upload')).toHaveLength(1))
    const fd = callsTo('POST', '/api/admin/tv-displays/upload')[0][1].body
    expect(fd.get('location_id')).toBe(OTHER)
    expect(fd.get('kind')).toBe('template')
  })
})
