// @vitest-environment jsdom
//
// What the WhatsApp template editor sends when it submits, updates, resubmits,
// deletes, saves a group and uploads a header file. Made-up ids and words.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, cleanup, fireEvent, waitFor, within, act } from '@testing-library/react'
import { stubFetch, LOST } from '../../tests/helpers/fetch-log.js'

const push = vi.fn()
const refresh = vi.fn()
vi.mock('next/navigation', () => ({ useRouter: () => ({ push, refresh }) }))
const uploadToSignedUrl = vi.fn(async () => ({ error: null }))
vi.mock('@/lib/supabase', () => ({ createBrowserClient: () => ({ storage: { from: (bucket) => ({ uploadToSignedUrl: (...a) => uploadToSignedUrl(bucket, ...a) }) } }) }))

import WATemplateEditor from './WATemplateEditor.jsx'

const BASE = {
  id: 't1', name: 'promo_x', status: 'draft', category: 'MARKETING', language: 'en', display_group: 'Offers',
  components: [{ type: 'BODY', text: 'Hi {{1}}', example: { body_text: [['Ada']] } }],
}
let answer
let log
beforeEach(() => {
  push.mockClear(); refresh.mockClear(); uploadToSignedUrl.mockClear()
  answer = () => ({ success: true })
  log = stubFetch((method, url, body) => (method === 'GET' ? { success: true, templates: [{ display_group: 'Offers' }] } : answer(method, url, body)))
  // stubFetch answers json(); this editor reads text() so a gateway page is not a crash.
  const inner = globalThis.fetch
  vi.stubGlobal('fetch', vi.fn(async (...a) => { const r = await inner(...a); return { ...r, text: async () => { try { return JSON.stringify(await r.json()) } catch { return 'Request Entity Too Large' } } } }))
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

const open = async (template, props = {}) => {
  const r = render(<WATemplateEditor template={template} locationId="loc-1" userId="u1" canManage {...props} />)
  await act(async () => {})
  return r
}
const press = (name) => fireEvent.click(screen.getByRole('button', { name }))
const type = (placeholder, value) => fireEvent.change(screen.getByPlaceholderText(placeholder), { target: { value } })

describe('WATemplateEditor: what each button sends', () => {
  it('opening sends nothing but the group list read', async () => {
    await open(BASE)
    expect(log.writes).toEqual([])
    expect(log.reads).toEqual(['/api/whatsapp/templates?location_id=loc-1'])
  })

  it('Submit to Meta: one POST with the cleaned name, samples and buttons', async () => {
    await open(null)
    type(/welcome_new_member/, 'Spring Offer!')
    type(/Bookings, Payments/, ' Offers ')
    type(/^Hello/, 'Hi {{1}}, see you soon')
    type(/Example for/, 'Ada')
    type(/Reply STOP/, 'Reply STOP')
    press(/Quick reply/i)
    type('Button text', 'Yes')
    press(/URL button/i)
    fireEvent.change(screen.getAllByPlaceholderText('Button text')[1], { target: { value: 'See it' } })
    type(/^https/, 'https://example.test/o/{{1}}')
    type(/Sample value for the link/, 'spring')
    press(/Submit to Meta/)
    await waitFor(() => expect(push).toHaveBeenCalledWith('/communications/templates?channel=whatsapp'))
    expect(refresh).toHaveBeenCalledTimes(1)
    expect(log.writes).toEqual([['POST', '/api/whatsapp/templates', {
      name: 'spring_offer_', category: 'MARKETING', language: 'en', parameter_format: 'POSITIONAL', location_id: 'loc-1', created_by: 'u1',
      header_media_handle: null, header_media_url: null, header_media_path: null, display_group: 'Offers',
      components: [
        { type: 'BODY', text: 'Hi {{1}}, see you soon', example: { body_text: [['Ada']] } },
        { type: 'FOOTER', text: 'Reply STOP' },
        { type: 'BUTTONS', buttons: [{ type: 'QUICK_REPLY', text: 'Yes' }, { type: 'URL', text: 'See it', url: 'https://example.test/o/{{1}}', example: ['spring'] }] },
      ],
    }]])
  })

  it('a named variable, a text header, a flow and a call button', async () => {
    await open(null)
    type(/welcome_new_member/, 'named')
    fireEvent.change(screen.getByDisplayValue('No header'), { target: { value: 'TEXT' } })
    type(/Header text/, 'Hello {{1}}')
    fireEvent.change(screen.getByPlaceholderText('Example for {{1}}'), { target: { value: 'Ada' } })
    type(/^Hello/, 'Hi {{first_name}}')
    type('Example for {{first_name}}', 'Bo')
    press(/Flow button/i)
    type('Button text', 'Book')
    type(/Flow ID/, '123')
    fireEvent.change(screen.getByLabelText('How the Flow opens'), { target: { value: 'navigate' } })
    type(/Entry screen/, 'PATH')
    press(/Call button/i)
    fireEvent.change(screen.getAllByPlaceholderText('Button text')[1], { target: { value: 'Call' } })
    type('+353...', '+353000000000')
    press(/Submit to Meta/)
    await waitFor(() => expect(log.writes).toHaveLength(1))
    expect(log.writes[0][2]).toMatchObject({
      parameter_format: 'NAMED', display_group: null,
      components: [
        { type: 'HEADER', format: 'TEXT', text: 'Hello {{1}}', example: { header_text: ['Ada'] } },
        { type: 'BODY', text: 'Hi {{first_name}}', example: { body_text_named_params: [{ param_name: 'first_name', example: 'Bo' }] } },
        { type: 'BUTTONS', buttons: [{ type: 'FLOW', text: 'Book', flow_id: '123', flow_action: 'navigate', navigate_screen: 'PATH' }, { type: 'PHONE_NUMBER', text: 'Call', phone_number: '+353000000000' }] },
      ],
    })
  })

  it.each([
    ['no body', { components: [] }, /name and body text are required/],
    ['no sample', { components: [{ type: 'BODY', text: 'Hi {{1}}' }] }, /sample/i],
    ['both kinds of variable', { components: [{ type: 'BODY', text: 'Hi {{1}} {{first_name}}' }] }, /not both/],
    ['a picture header with no file', { components: [{ type: 'HEADER', format: 'IMAGE' }, { type: 'BODY', text: 'Hi' }] }, /must be uploaded before submitting/],
  ])('%s: says why and sends nothing', async (_l, x, words) => {
    await open({ ...BASE, ...x })
    press(/^Update/)
    expect(screen.getAllByText(words).length).toBeGreaterThan(0)
    expect(log.writes).toEqual([])
  })

  it('Update: one PUT to the template', async () => {
    await open(BASE)
    press(/^Update/)
    await waitFor(() => expect(push).toHaveBeenCalled())
    expect(log.writes).toHaveLength(1)
    expect(log.writes[0].slice(0, 2)).toEqual(['PUT', '/api/whatsapp/templates/t1'])
    expect(log.writes[0][2]).toMatchObject({ name: 'promo_x', display_group: 'Offers', components: BASE.components })
  })

  it('a refused save says why with the field, stays put and keeps what was typed', async () => {
    answer = () => ({ status: 400, json: { success: false, error: 'Invalid request body', issues: [{ path: 'name', message: 'Too long' }] } })
    await open(BASE)
    type(/^Hello/, 'Hi {{1}} again')
    press(/^Update/)
    expect(await screen.findByText(/Invalid request body.*name: Too long/)).toBeTruthy()
    expect(screen.getByPlaceholderText(/^Hello/).value).toBe('Hi {{1}} again')
    expect(push).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: /^Update/ }).disabled).toBe(false)
  })

  it('a gateway page and a lost connection are shown too', async () => {
    answer = () => ({ status: 413, text: 'x' })
    await open(BASE)
    press(/^Update/)
    expect(await screen.findByText(/HTTP 413/)).toBeTruthy()
    answer = () => LOST
    press(/^Update/)
    expect(await screen.findByText(/Failed to fetch/)).toBeTruthy()
    expect(push).not.toHaveBeenCalled()
  })

  it('Edit & resubmit: one POST with the category and components', async () => {
    await open({ ...BASE, status: 'REJECTED', meta_template_id: 'm1' })
    type(/^Hello/, 'Hello {{1}}')
    press(/Edit & resubmit/)
    await waitFor(() => expect(push).toHaveBeenCalledWith('/communications/templates?channel=whatsapp'))
    expect(log.writes).toEqual([['POST', '/api/whatsapp/templates/t1/resubmit', { category: 'MARKETING', components: [{ type: 'BODY', text: 'Hello {{1}}', example: { body_text: [['Ada']] } }] }]])
  })

  it('Delete asks first: no sends nothing, yes sends one DELETE and goes back to the list', async () => {
    await open(BASE)
    let yes = false
    vi.stubGlobal('confirm', () => yes)
    const reply = async (name) => { const d = screen.queryByRole('dialog'); if (d) await act(async () => { fireEvent.click(within(d).getByRole('button', { name })) }) }
    press(/^Delete/)
    await reply('Cancel')
    expect(log.writes).toEqual([])
    yes = true
    press(/^Delete/)
    await reply(/Delete/)
    await waitFor(() => expect(push).toHaveBeenCalledWith('/communications/templates?channel=whatsapp'))
    expect(log.writes).toEqual([['DELETE', '/api/whatsapp/templates/t1', null]])
  })

  it('the group on a submitted template saves by itself when you leave the box, once and only if it changed', async () => {
    await open({ ...BASE, status: 'APPROVED', meta_template_id: 'm1' }, { canManage: false })
    const box = screen.getByPlaceholderText(/Bookings, Payments/)
    fireEvent.blur(box)
    expect(log.writes).toEqual([])
    fireEvent.change(box, { target: { value: ' Leads ' } })
    fireEvent.blur(box)
    expect(await screen.findByText('Saved')).toBeTruthy()
    expect(log.writes).toEqual([['PUT', '/api/whatsapp/templates/t1', { display_group: 'Leads' }]])
  })

  it('a header file: slot, straight to storage, then the finish call; its handle goes in the next save', async () => {
    answer = (_m, url) => (url.endsWith('/sign') ? { success: true, path: 'loc-1/a.png', token: 'tok' }
      : url.endsWith('/upload-media') ? { success: true, handle: 'h1', url: 'https://example.test/a.png', path: 'loc-1/a.png', file_name: 'a.png' } : { success: true })
    const { container } = await open({ ...BASE, components: [{ type: 'HEADER', format: 'IMAGE' }, ...BASE.components] })
    const file = new File(['x'], 'a.png', { type: 'image/png' })
    await act(async () => { fireEvent.change(container.querySelector('input[type=file]'), { target: { files: [file] } }) })
    expect(await screen.findByText('Ready for Meta approval')).toBeTruthy()
    expect(uploadToSignedUrl.mock.calls).toEqual([['whatsapp-templates', 'loc-1/a.png', 'tok', file, { contentType: 'image/png' }]])
    expect(log.writes).toEqual([
      ['POST', '/api/whatsapp/templates/upload-media/sign', { format: 'IMAGE', mime: 'image/png', size: 1, file_name: 'a.png', location_id: 'loc-1' }],
      ['POST', '/api/whatsapp/templates/upload-media', { path: 'loc-1/a.png', format: 'IMAGE', mime: 'image/png', file_name: 'a.png', location_id: 'loc-1' }],
    ])
    press(/^Update/)
    await waitFor(() => expect(log.writes).toHaveLength(3))
    expect(log.writes[2][2]).toMatchObject({ header_media_handle: 'h1', header_media_url: 'https://example.test/a.png', header_media_path: 'loc-1/a.png' })
    expect(log.writes[2][2].components[0]).toEqual({ type: 'HEADER', format: 'IMAGE', example: { header_handle: ['h1'] } })
  })

  it('the wrong kind of file is refused before anything is sent', async () => {
    const { container } = await open({ ...BASE, components: [{ type: 'HEADER', format: 'IMAGE' }, ...BASE.components] })
    await act(async () => { fireEvent.change(container.querySelector('input[type=file]'), { target: { files: [new File(['x'], 'a.gif', { type: 'image/gif' })] } }) })
    expect(log.writes).toEqual([])
    expect(uploadToSignedUrl).not.toHaveBeenCalled()
  })

  it('a group that did not save says so and keeps what was typed', async () => {
    answer = () => ({ status: 500, json: { success: false, error: 'Down for a moment' } })
    await open({ ...BASE, status: 'APPROVED', meta_template_id: 'm1' })
    const box = screen.getByPlaceholderText(/Bookings, Payments/)
    fireEvent.change(box, { target: { value: 'Leads' } })
    fireEvent.blur(box)
    expect((await screen.findByRole('alert')).textContent).toMatch(/not saved.*Down for a moment/)
    expect(box.value).toBe('Leads')
    expect(screen.queryByText('Saved')).toBeNull()
  })
})
