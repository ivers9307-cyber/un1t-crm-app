// @vitest-environment jsdom
//
// What actually leaves the Mail surface: the request each of the three sends
// makes, driven through the real screen. The pieces have their own tests; this
// pins the join between them, where a layout change could drop a recipient, a
// file or a draft without any one piece being wrong.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, cleanup, screen, fireEvent, waitFor, within, act } from '@testing-library/react'

vi.mock('next/navigation', () => {
  const router = { replace: () => {}, push: () => {} }
  const params = new URLSearchParams()
  return { useRouter: () => router, useSearchParams: () => params }
})

const uploads = vi.hoisted(() => [])
vi.mock('@/lib/supabase', () => ({
  createBrowserClient: () => ({
    auth: { getSession: async () => ({ data: { session: { user: { id: 'viewer-1' } } } }) },
    storage: {
      from: (bucket) => ({
        uploadToSignedUrl: async (path, token, file) => {
          uploads.push({ bucket, path, token, name: file.name })
          return { error: null }
        },
      }),
    },
  }),
}))

import MailSurface from './MailSurface.jsx'

const LOC = 'a0000000-0000-0000-0000-000000000001'
const STUDIO = { id: 'mb-1', label: 'Studio', address: 'studio@example.test', is_default: true, active: true }
const ACCOUNTS = { id: 'mb-2', label: 'Accounts', address: 'accounts@example.test', is_default: false, active: true }

const row = (id, name, subject) => ({
  id, mailbox_id: 'mb-1', requester_name: name, requester_email: `${id}@example.test`, subject,
  last_message_preview: 'Hello', last_message_direction: 'inbound', last_message_at: '2026-08-26T09:00:00Z',
  status: 'open', needs_reply: true, archived: false, unread: false, message_count: 1,
})
const ELLA = row('ella', 'Ella Sample', 'Membership freeze')
const FIONN = row('fionn', 'Fionn Sample', 'Class times')

const FILES = [
  { id: 'att-1', filename: 'letter.pdf', size_bytes: 1000, mime_type: 'application/pdf', stored: true },
  { id: 'att-2', filename: 'photo.jpg', size_bytes: 2000, mime_type: 'image/jpeg', stored: true },
]

let calls
const json = (body) => ({ ok: true, status: 200, json: async () => body })
const bodyOf = (suffix, method = 'POST') => {
  const hits = calls.filter(c => c.method === method && c.url.endsWith(suffix))
  expect(hits, suffix).toHaveLength(1)
  return hits[0].body
}

beforeEach(() => {
  calls = []
  uploads.length = 0
  window.localStorage.clear()
  window.HTMLElement.prototype.scrollIntoView = vi.fn()
  window.matchMedia = vi.fn(() => ({ matches: true }))
  vi.stubGlobal('fetch', vi.fn(async (url, init) => {
    const u = String(url)
    calls.push({ url: u, method: init?.method || 'GET', body: init?.body ? JSON.parse(init.body) : null })
    if (u.startsWith('/api/email/mail?')) {
      return json({ success: true, data: { mailboxes: [STUDIO, ACCOUNTS], conversations: [ELLA, FIONN], needs_reply_count: 2 } })
    }
    if (u.endsWith('/upload-sign')) return json({ success: true, data: { path: 'outbound/x', token: 'tok' } })
    if (u.endsWith('/compose')) return json({ success: true, data: { ticket: null, ticket_id: 'new' } })
    if (/\/(reply|forward|participants|seen)$/.test(u)) return json({ success: true, data: {} })
    if (u.includes('/related')) return json({ success: true, data: { related: [], open_count: 0 } })
    if (u.endsWith('/assign')) return json({ success: true, data: { staff: [] } })
    if (u.startsWith('/api/email/mail/')) {
      const conv = u.split('/')[4] === 'fionn' ? FIONN : ELLA
      return json({
        success: true,
        data: {
          ticket: { ...conv, mailbox: STUDIO, excluded_participants: ['left@example.test'] },
          messages: [{
            id: `m-${conv.id}`, direction: 'inbound', is_internal_note: false, from_email: conv.requester_email,
            text_body: `Message on ${conv.subject}`, created_at: '2026-08-26T08:00:00Z', attachments: FILES,
          }],
          reply_recipients: { to: [conv.requester_email, 'colleague@example.test'], mode: 'reply' },
        },
      })
    }
    return json({ success: true, data: {} })
  }))
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  delete window.matchMedia
})

const flush = () => act(async () => {})
const renderSurface = () => render(<MailSurface locationId={LOC} locationName="Sample Studio" userId="viewer-1" />)

async function open(conv = ELLA) {
  fireEvent.click((await screen.findAllByText(conv.subject))[0])
  await screen.findByText(`Message on ${conv.subject}`)
  await flush()
}
const startReply = () => fireEvent.click(screen.getByRole('button', { name: 'Reply ↵' }))
const composer = () => document.getElementById('conversation-composer')
const type = (el, value) => fireEvent.change(el, { target: { value } })
const addAddress = (id, address) => {
  type(document.getElementById(id), address)
  fireEvent.keyDown(document.getElementById(id), { key: 'Enter' })
}
const attach = async (scope, file) => {
  fireEvent.change(scope.querySelector('input[type="file"]'), { target: { files: [file] } })
  await waitFor(() => expect(scope.textContent).not.toContain('Uploading…'))
  await flush()
}

describe('a reply', () => {
  it('goes to this conversation with the added people and the uploaded file', async () => {
    renderSurface()
    await open()
    startReply()
    type(composer(), 'Yes, from Monday.')
    addAddress('conversation-reply-recipients-to', 'extra@example.test')
    fireEvent.click(screen.getByRole('button', { name: 'Cc / Bcc' }))
    addAddress('conversation-reply-recipients-cc', 'copied@example.test')
    addAddress('conversation-reply-recipients-bcc', 'hidden@example.test')
    await attach(composer().form, new File(['x'], 'form.pdf', { type: 'application/pdf' }))
    fireEvent.submit(composer().form)
    await waitFor(() => bodyOf('/ella/reply'))

    const body = bodyOf('/ella/reply')
    expect(body).toMatchObject({
      text: 'Yes, from Monday.',
      to: ['extra@example.test'], cc: ['copied@example.test'], bcc: ['hidden@example.test'],
    })
    expect(body.attachments).toEqual([
      { draft_id: expect.any(String), index: 0, filename: 'form.pdf', mime: 'application/pdf' },
    ])
    expect(uploads).toEqual([expect.objectContaining({ path: 'outbound/x', token: 'tok', name: 'form.pdf' })])
    // The upload is authorised against the conversation it will be sent on.
    expect(bodyOf('/upload-sign')).toMatchObject({ ticket_id: 'ella' })
  })

  it('a note carries no recipients and no files', async () => {
    renderSurface()
    await open()
    fireEvent.click(screen.getByRole('button', { name: 'Note' }))
    type(composer(), 'Rang them.')
    fireEvent.submit(composer().form)
    await waitFor(() => bodyOf('/ella/reply'))
    expect(bodyOf('/ella/reply')).toEqual({ text: 'Rang them.', internal: true })
  })

  it('taking a person off, and putting one back, are written to the conversation', async () => {
    renderSurface()
    await open()
    startReply()
    fireEvent.click(screen.getByRole('button', { name: 'Remove colleague@example.test' }))
    await waitFor(() => bodyOf('/ella/participants', 'PATCH'))
    expect(bodyOf('/ella/participants', 'PATCH')).toEqual({ remove: ['colleague@example.test'] })
    await waitFor(() => expect(screen.getByRole('button', { name: 'Restore left@example.test' }).disabled).toBe(false))
    calls.length = 0
    fireEvent.click(screen.getByRole('button', { name: 'Restore left@example.test' }))
    await waitFor(() => bodyOf('/ella/participants', 'PATCH'))
    expect(bodyOf('/ella/participants', 'PATCH')).toEqual({ restore: ['left@example.test'] })
  })

  it('an unsent draft survives moving to another conversation and back', async () => {
    renderSurface()
    await open()
    startReply()
    await flush()
    type(composer(), 'Half a reply')
    await open(FIONN)
    expect(composer()).toBeNull()
    await open()
    await waitFor(() => expect(composer()?.value).toBe('Half a reply'))
  })

  it('an unsent draft survives leaving the page and coming back', async () => {
    renderSurface()
    await open()
    startReply()
    await flush()
    type(composer(), 'Half a reply')
    cleanup()
    renderSurface()
    await open()
    await waitFor(() => expect(composer()?.value).toBe('Half a reply'))
  })

  it('discards an uploaded file from storage when it is taken off', async () => {
    renderSurface()
    await open()
    startReply()
    await attach(composer().form, new File(['x'], 'wrong.pdf', { type: 'application/pdf' }))
    fireEvent.click(screen.getByRole('button', { name: 'Remove wrong.pdf' }))
    expect(bodyOf('/attachments/discard')).toMatchObject({ index: 0, filename: 'wrong.pdf' })
    type(composer(), 'No file')
    fireEvent.submit(composer().form)
    await waitFor(() => bodyOf('/ella/reply'))
    expect(bodyOf('/ella/reply')).not.toHaveProperty('attachments')
  })
})

describe('a forward', () => {
  it('names the message, the new audience, the note and only the ticked files', async () => {
    renderSurface()
    await open()
    fireEvent.click(screen.getByRole('button', { name: 'Forward' }))
    const dialog = await screen.findByRole('dialog', { name: 'Forward this message' })
    expect(dialog.textContent).toContain('studio@example.test')
    addAddress('conversation-forward-to', 'solicitor@example.test')
    type(document.getElementById('conversation-forward-note'), 'For your file')
    fireEvent.click(within(dialog).getByLabelText(/photo\.jpg/))
    fireEvent.submit(dialog.querySelector('form'))
    await waitFor(() => bodyOf('/ella/forward'))
    expect(bodyOf('/ella/forward')).toEqual({
      message_id: 'm-ella', to: ['solicitor@example.test'], cc: [], bcc: [],
      note: 'For your file', attachment_ids: ['att-1'],
    })
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })
})

describe('a new email', () => {
  it('is sent as the account chosen in From, with its people and files', async () => {
    renderSurface()
    await screen.findByText('Membership freeze')
    fireEvent.click(screen.getByRole('button', { name: 'New email' }))
    const from = await screen.findByLabelText(/^From/)
    expect(from.value).toBe('mb-1')
    type(from, 'mb-2')
    addAddress('conversation-compose-to', 'new@example.test')
    type(document.getElementById('conversation-compose-subject'), 'Your invoice')
    type(document.getElementById('conversation-compose-text'), 'Attached.')
    await attach(from.form, new File(['x'], 'invoice.pdf', { type: 'application/pdf' }))
    expect(bodyOf('/upload-sign')).toMatchObject({ mailbox_id: 'mb-2' })
    fireEvent.submit(from.form)
    await waitFor(() => bodyOf('/compose'))
    expect(bodyOf('/compose')).toEqual({
      mailbox_id: 'mb-2', to: ['new@example.test'], cc: [], bcc: [], subject: 'Your invoice', text: 'Attached.',
      attachments: [{ draft_id: expect.any(String), index: 0, filename: 'invoice.pdf', mime: 'application/pdf' }],
    })
  })

  it('starts on the account the list is filtered to', async () => {
    renderSurface()
    await screen.findByText('Membership freeze')
    fireEvent.click(screen.getByRole('button', { name: 'Accounts', pressed: false }))
    await flush()
    fireEvent.click(screen.getByRole('button', { name: 'New email' }))
    expect((await screen.findByLabelText(/^From/)).value).toBe('mb-2')
  })
})
