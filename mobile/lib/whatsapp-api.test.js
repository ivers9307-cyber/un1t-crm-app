// WATPLPICKER.1 — the phone's WhatsApp template picker: the read that fills it
// and the request that sends a pick.
//
// listTemplates selected `body_text, header_text`, two columns that never
// existed on whatsapp_templates. PostgREST refuses the whole select (42703), so
// from 2026-04-30 every tap on the template button ended in "Couldn't load
// templates", and a closed 24h window could not be reopened from the phone.
// The mocked supabase client below accepts any column string, which is exactly
// why no test noticed: the exact select string is pinned here, and
// check:select-columns (which now scans mobile/) checks it against the schema.
//
// ./api and ./supabase are mocked BEFORE import: they pull the React Native
// runtime, which never loads under vitest (see vitest.config.js).

import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('./api', () => ({ api: vi.fn(), authHeaders: vi.fn(), API_BASE: 'https://crm.example.test' }))
vi.mock('./supabase', () => ({ supabase: { from: vi.fn(), storage: { from: vi.fn() } } }))
// The native file read (expo-file-system) never loads under vitest.
vi.mock('./upload-bytes', () => ({ readFileAsArrayBuffer: vi.fn() }))

import { api } from './api'
import { supabase } from './supabase'
import { readFileAsArrayBuffer } from './upload-bytes'
import { STEP_TIMEOUT_MS } from './upload-slots'
import { WA_ATTACHMENT_TEXT } from './wa-attachment-rules'
import { ACTIVE_SET_LIMIT, ACTIVE_SET_OR } from 'shared/inbox-active-set'
import { WHATSAPP_MEDIA_BUCKET } from 'shared/whatsapp-media'
import {
  listConversations, listTemplates, sendTemplate, getInboxConfig, snoozeConversation,
  sendAttachment, readAttachmentSendAnswer, nothingSentText, resolveWaAttachmentMime, WA_ATTACH_TEXT,
} from './whatsapp-api'

const LOC = '11111111-1111-1111-1111-111111111111'
const CONV = '22222222-2222-2222-2222-222222222222'

// A thenable query builder that records every link, like supabase-js.
function builder(result) {
  const calls = []
  const b = {
    calls,
    select: (...a) => { calls.push(['select', ...a]); return b },
    eq: (...a) => { calls.push(['eq', ...a]); return b },
    is: (...a) => { calls.push(['is', ...a]); return b },
    or: (...a) => { calls.push(['or', ...a]); return b },
    order: (...a) => { calls.push(['order', ...a]); return b },
    limit: (...a) => { calls.push(['limit', ...a]); return b },
    then: (resolve, reject) => Promise.resolve(result).then(resolve, reject),
  }
  return b
}

beforeEach(() => { vi.clearAllMocks() })

// INBOXFOLLOW.1 — the phone's list read feeds the shared queue rules, so its
// select names every column they read. needsMiaHelp reads handoff_requested_at
// (not agent_handed_off_at): a select without it leaves "Mia needs help" empty.
describe('listConversations', () => {
  const RULE_COLUMNS = [
    'customer_waiting_since', 'staff_owned_since', 'staff_waiting_since', 'staff_nudged_at',
    'staff_nudge_outcome', 'handoff_requested_at', 'snoozed_until', 'snooze_note',
  ]
  const row = (id, at, extra = {}) => ({ id, last_message_at: at, ...extra })

  // supabase.from is called twice, newest-100 first, then the active set.
  function mockReads(latest, active) {
    const latestQ = builder(latest)
    const activeQ = builder(active)
    supabase.from.mockReturnValueOnce(latestQ).mockReturnValueOnce(activeQ)
    return { latestQ, activeQ }
  }

  it('selects the follow-up columns the queue rules read, and never snoozed_by or a profiles embed', async () => {
    const { latestQ, activeQ } = mockReads({ data: [], error: null }, { data: [], error: null })
    await listConversations(LOC)
    expect(supabase.from).toHaveBeenCalledTimes(2)
    for (const q of [latestQ, activeQ]) {
      const cols = q.calls[0][1].split(',').map((c) => c.trim())
      for (const col of RULE_COLUMNS) expect(cols).toContain(col)
      expect(q.calls[0][1]).not.toMatch(/snoozed_by|profiles/)
    }
    expect(activeQ.calls[0][1]).toBe(latestQ.calls[0][1])
  })

  it('reads the newest 100 and, beside it, the active set oldest first with the shared filter', async () => {
    const { latestQ, activeQ } = mockReads({ data: [], error: null }, { data: [], error: null })
    await listConversations(LOC)
    expect(latestQ.calls.slice(1)).toEqual([
      ['order', 'last_message_at', { ascending: false, nullsFirst: false }],
      ['limit', 100],
      ['eq', 'location_id', LOC],
    ])
    expect(activeQ.calls.slice(1)).toEqual([
      ['is', 'resolved_at', null],
      ['or', ACTIVE_SET_OR],
      ['order', 'last_message_at', { ascending: true, nullsFirst: false }],
      ['limit', ACTIVE_SET_LIMIT],
      ['eq', 'location_id', LOC],
    ])
    expect(ACTIVE_SET_LIMIT).toBe(300)
  })

  it('merges the two reads by id, newest message first', async () => {
    mockReads(
      { data: [row('a', '2026-11-25T10:00:00Z'), row('b', '2026-11-24T10:00:00Z')], error: null },
      { data: [row('old', '2026-10-01T10:00:00Z', { last_message_direction: 'inbound' }), row('b', '2026-11-24T10:00:00Z')], error: null },
    )
    const res = await listConversations(LOC)
    expect(res.success).toBe(true)
    expect(res.data.map((c) => c.id)).toEqual(['a', 'b', 'old'])
  })

  it('shows the newest 100 when the active-set read fails, and says so in the log', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const latest = [row('a', '2026-11-25T10:00:00Z')]
    mockReads({ data: latest, error: null }, { data: null, error: { message: 'boom' } })
    expect(await listConversations(LOC)).toEqual({ success: true, data: latest })
    expect(warn).toHaveBeenCalledTimes(1)
    warn.mockRestore()
  })

  it('warns when the active set hits its limit, naming limit and studio, and not below it', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const many = (n) => Array.from({ length: n }, (_, i) => row(`r${i}`, '2026-10-01T10:00:00Z'))
    mockReads({ data: [], error: null }, { data: many(300), error: null })
    await listConversations(LOC)
    expect(warn).toHaveBeenCalledTimes(1)
    expect(warn.mock.calls[0][0]).toContain('300')
    expect(warn.mock.calls[0][0]).toContain(LOC)
    warn.mockClear()
    mockReads({ data: [], error: null }, { data: many(299), error: null })
    await listConversations(LOC)
    expect(warn).not.toHaveBeenCalled()
    warn.mockRestore()
  })

  it('a failed newest-100 read is a failure, whatever the active set says', async () => {
    mockReads({ data: null, error: { message: 'down' } }, { data: [row('x', '2026-11-25T10:00:00Z')], error: null })
    expect(await listConversations(LOC)).toEqual({ success: false, error: 'down' })
  })
})

describe('listTemplates', () => {
  it('selects components (the template text), never the phantom body_text/header_text', async () => {
    const q = builder({ data: [], error: null })
    supabase.from.mockReturnValue(q)
    await listTemplates(LOC)
    expect(supabase.from).toHaveBeenCalledWith('whatsapp_templates')
    expect(q.calls[0]).toEqual(['select', 'id, name, status, category, language, components, header_media_url, display_group'])
    expect(q.calls[0][1]).not.toMatch(/body_text|header_text/)
  })

  it('reads approved templates at the given location, by name', async () => {
    const q = builder({ data: [], error: null })
    supabase.from.mockReturnValue(q)
    await listTemplates(LOC)
    expect(q.calls.slice(1)).toEqual([
      ['eq', 'status', 'APPROVED'],
      ['order', 'name', { ascending: true }],
      ['eq', 'location_id', LOC],
    ])
  })

  it('returns the rows on success', async () => {
    const rows = [{ id: 't1', name: 'reopen_message_', components: [{ type: 'BODY', text: 'Hi {{1}}' }] }]
    supabase.from.mockReturnValue(builder({ data: rows, error: null }))
    expect(await listTemplates(LOC)).toEqual({ success: true, data: rows })
  })

  it('returns a failed read as a failure, never as an empty list', async () => {
    supabase.from.mockReturnValue(builder({ data: null, error: { message: 'column whatsapp_templates.body_text does not exist' } }))
    expect(await listTemplates(LOC)).toEqual({ success: false, error: 'column whatsapp_templates.body_text does not exist' })
  })
})

describe('sendTemplate', () => {
  it('POSTs the built payload to the conversation send route unchanged', async () => {
    api.mockResolvedValue({ success: true, messageId: 'wamid.1' })
    const payload = {
      type: 'template',
      template_name: 'hello_world',
      template_language: 'en_US',
      template_components: [{ type: 'body', parameters: [{ type: 'text', text: 'Sam' }] }],
    }
    const res = await sendTemplate(CONV, payload, LOC)
    expect(api).toHaveBeenCalledTimes(1)
    expect(api).toHaveBeenCalledWith(`/api/whatsapp/conversations/${CONV}/send`, {
      method: 'POST',
      locationId: LOC,
      body: payload,
    })
    expect(res).toEqual({ success: true, messageId: 'wamid.1' })
  })

  it('never writes through the supabase client (the route owns the Meta call and the log row)', async () => {
    api.mockResolvedValue({ success: true })
    await sendTemplate(CONV, { type: 'template', template_name: 'x', template_language: 'en', template_components: [] }, LOC)
    expect(supabase.from).not.toHaveBeenCalled()
  })
})

describe('getInboxConfig', () => {
  it("asks the studio's inbox-config route through api()", async () => {
    api.mockResolvedValue({ success: true, data: { quietHours: 72, nudgeEnabled: true } })
    expect(await getInboxConfig(LOC)).toEqual({ quietHours: 72, nudgeEnabled: true })
    expect(api).toHaveBeenCalledWith(`/api/whatsapp/inbox-config?location_id=${LOC}`, { locationId: LOC })
  })

  it('falls back to the shared default when the call fails or answers an odd shape', async () => {
    api.mockResolvedValue({ success: false, error: 'Network error' })
    expect(await getInboxConfig(LOC)).toEqual({ quietHours: 48, nudgeEnabled: false })
    api.mockResolvedValue({ success: true, data: { quietHours: 'soon' } })
    expect(await getInboxConfig(LOC)).toEqual({ quietHours: 48, nudgeEnabled: false })
    api.mockResolvedValue(undefined)
    expect(await getInboxConfig(LOC)).toEqual({ quietHours: 48, nudgeEnabled: false })
  })

  it('makes no call without a studio', async () => {
    expect(await getInboxConfig(null)).toEqual({ quietHours: 48, nudgeEnabled: false })
    expect(api).not.toHaveBeenCalled()
  })
})

describe('snoozeConversation', () => {
  it('POSTs the body to the WhatsApp snooze route unchanged', async () => {
    api.mockResolvedValue({ success: true })
    const body = { until: '2026-11-26T09:00:00.000Z', seen_last_message_at: null }
    await snoozeConversation(CONV, body, LOC)
    expect(api).toHaveBeenCalledWith(`/api/whatsapp/conversations/${CONV}/snooze`, { method: 'POST', locationId: LOC, body })
  })
})

// MOBILE-INBOX.1 — a photo or a PDF from the phone: sign, upload, send.
describe('sendAttachment', () => {
  const MB = 1024 * 1024
  const SIGN = `/api/whatsapp/conversations/${CONV}/attachments/sign`
  const SEND = `/api/whatsapp/conversations/${CONV}/send`
  const SLOT = `${LOC}/outbound/${CONV}/33333333-3333-4333-8333-333333333333.jpg`
  const PHOTO = { uri: 'file:///cache/photo.jpg', name: 'photo.jpg', mimeType: 'image/jpeg', size: 2048 }
  const PDF = { uri: 'file:///cache/timetable.pdf', name: 'timetable.pdf', mimeType: 'application/pdf', size: 4096 }
  let uploadToSignedUrl

  // api() answers by path, so a test names only the step it is about.
  function answer({ sign, send } = {}) {
    api.mockImplementation(async (path) => {
      if (path === SIGN) return sign ?? { success: true, data: { path: SLOT, token: 'tok', content_type: 'image/jpeg', kind: 'image' } }
      if (path === SEND) return send ?? { success: true, messageId: 'wamid.1' }
      throw new Error(`unexpected call ${path}`)
    })
  }
  const callsTo = (path) => api.mock.calls.filter((c) => c[0] === path)

  beforeEach(() => {
    uploadToSignedUrl = vi.fn(async () => ({ data: { path: SLOT }, error: null }))
    supabase.storage.from.mockReturnValue({ uploadToSignedUrl })
    readFileAsArrayBuffer.mockResolvedValue(new ArrayBuffer(2048))
    answer()
  })

  it('signs the file it read, uploads its bytes to the minted slot, then sends that slot', async () => {
    const res = await sendAttachment(CONV, { file: PHOTO, caption: '  Tonight at 6  ' }, LOC)

    expect(res).toEqual({ success: true, messageId: 'wamid.1' })
    // Sign: the size is the size READ, at the conversation's studio.
    expect(callsTo(SIGN)).toEqual([[SIGN, {
      method: 'POST', locationId: LOC, body: { file_name: 'photo.jpg', mime: 'image/jpeg', size: 2048 },
    }]])
    // Upload: an ArrayBuffer (a Blob stores zero bytes on React Native), to
    // the shared bucket name, with the type the slot was minted for.
    expect(supabase.storage.from).toHaveBeenCalledWith(WHATSAPP_MEDIA_BUCKET)
    expect(uploadToSignedUrl).toHaveBeenCalledTimes(1)
    const [path, token, bytes, opts] = uploadToSignedUrl.mock.calls[0]
    expect([path, token, opts]).toEqual([SLOT, 'tok', { contentType: 'image/jpeg' }])
    expect(bytes).toBeInstanceOf(ArrayBuffer)
    expect(bytes.byteLength).toBe(2048)
    // Send: the kind the sign route answered, the slot, the trimmed caption.
    expect(callsTo(SEND)).toEqual([[SEND, {
      method: 'POST', locationId: LOC,
      body: { type: 'image', attachment_path: SLOT, file_name: 'photo.jpg', caption: 'Tonight at 6' },
    }]])
    // The order is the flow: nothing is sent before the bytes are stored.
    expect(api.mock.invocationCallOrder[0]).toBeLessThan(uploadToSignedUrl.mock.invocationCallOrder[0])
    expect(uploadToSignedUrl.mock.invocationCallOrder[0]).toBeLessThan(api.mock.invocationCallOrder[1])
  })

  it('sends a PDF as a document with its own name, and no caption key when none was typed', async () => {
    const slot = SLOT.replace('.jpg', '.pdf')
    answer({ sign: { success: true, data: { path: slot, token: 'tok', content_type: 'application/pdf', kind: 'document' } } })
    await sendAttachment(CONV, { file: PDF, caption: '   ' }, LOC)
    expect(uploadToSignedUrl.mock.calls[0][3]).toEqual({ contentType: 'application/pdf' })
    expect(callsTo(SEND)[0][1].body).toEqual({ type: 'document', attachment_path: slot, file_name: 'timetable.pdf' })
  })

  it('holds a caption to the route limit of 1,024 characters', async () => {
    await sendAttachment(CONV, { file: PHOTO, caption: 'x'.repeat(1500) }, LOC)
    expect(callsTo(SEND)[0][1].body.caption).toHaveLength(1024)
  })

  it('passes the send route\'s warnings through: the customer has the file', async () => {
    const warnings = ['Sent to the customer, but it could not be saved to this thread. Do not send it again.']
    answer({ send: { success: true, messageId: 'wamid.2', warnings } })
    expect(await sendAttachment(CONV, { file: PHOTO }, LOC)).toEqual({ success: true, messageId: 'wamid.2', warnings })
  })

  it('tells the listener each step, and a listener that throws fails nothing', async () => {
    const stages = []
    await sendAttachment(CONV, { file: PHOTO, onStage: (s) => stages.push(s) }, LOC)
    expect(stages).toEqual(['preparing', 'uploading', 'sending'])
    const res = await sendAttachment(CONV, { file: PHOTO, onStage: () => { throw new Error('listener') } }, LOC)
    expect(res.success).toBe(true)
  })

  describe('refused on the phone, in the server\'s words, before anything is read or uploaded', () => {
    const untouched = () => {
      expect(readFileAsArrayBuffer).not.toHaveBeenCalled()
      expect(api).not.toHaveBeenCalled()
      expect(uploadToSignedUrl).not.toHaveBeenCalled()
    }

    it('a HEIC (an iPhone original the picker did not re-encode)', async () => {
      const res = await sendAttachment(CONV, { file: { ...PHOTO, name: 'IMG_1.HEIC', mimeType: 'image/heic' } }, LOC)
      expect(res).toEqual({ success: false, stage: 'check', error: WA_ATTACHMENT_TEXT.type })
      untouched()
    })

    it('a file with no type and no known extension', async () => {
      const res = await sendAttachment(CONV, { file: { uri: 'file:///cache/thing', name: 'thing' } }, LOC)
      expect(res.error).toBe(WA_ATTACHMENT_TEXT.type)
      untouched()
    })

    it('a photo the picker says is over 5 MB, and a PDF over 16 MB', async () => {
      expect((await sendAttachment(CONV, { file: { ...PHOTO, size: 5 * MB + 1 } }, LOC)).error).toBe(WA_ATTACHMENT_TEXT.imageTooBig)
      expect((await sendAttachment(CONV, { file: { ...PDF, size: 16 * MB + 1 } }, LOC)).error).toBe(WA_ATTACHMENT_TEXT.documentTooBig)
      untouched()
    })

    it('no file at all', async () => {
      expect(await sendAttachment(CONV, {}, LOC)).toEqual({ success: false, stage: 'check', error: WA_ATTACH_TEXT.noFile })
      expect(await sendAttachment(CONV, undefined, LOC)).toEqual({ success: false, stage: 'check', error: WA_ATTACH_TEXT.noFile })
      untouched()
    })
  })

  it('judges the size it READ when the picker reported none, before signing', async () => {
    readFileAsArrayBuffer.mockResolvedValue(new ArrayBuffer(5 * MB + 1))
    const res = await sendAttachment(CONV, { file: { ...PHOTO, size: 0 } }, LOC)
    expect(res).toEqual({ success: false, stage: 'check', error: WA_ATTACHMENT_TEXT.imageTooBig })
    expect(api).not.toHaveBeenCalled()
  })

  it('reads the type from the name when the picker gave none', async () => {
    await sendAttachment(CONV, { file: { uri: PHOTO.uri, name: 'scan.PNG' } }, LOC)
    expect(callsTo(SIGN)[0][1].body.mime).toBe('image/png')
    // What pickedPdf hands over for a provider that said "octet-stream".
    expect(resolveWaAttachmentMime('Timetable.pdf', null)).toBe('application/pdf')
    expect(resolveWaAttachmentMime('Scan', null)).toBe('')
    expect(resolveWaAttachmentMime('IMG_1.HEIC', 'image/jpeg')).toBe('image/jpeg') // the picker's word wins over a stale name
    expect(resolveWaAttachmentMime('notes.txt', null)).toBe('')
  })

  it('a file that cannot be read, or reads back empty, says nothing was sent and uploads nothing', async () => {
    readFileAsArrayBuffer.mockRejectedValueOnce(new Error('ENOENT'))
    expect(await sendAttachment(CONV, { file: PHOTO }, LOC)).toEqual({ success: false, stage: 'read', error: WA_ATTACH_TEXT.unreadable })
    readFileAsArrayBuffer.mockResolvedValueOnce(new ArrayBuffer(0))
    expect(await sendAttachment(CONV, { file: PHOTO }, LOC)).toEqual({ success: false, stage: 'read', error: WA_ATTACH_TEXT.unreadable })
    expect(api).not.toHaveBeenCalled()
    expect(WA_ATTACH_TEXT.unreadable).toMatch(/nothing was sent/)
  })

  describe('the sign route refuses', () => {
    it('shows the route\'s own words and stops: no upload, no send', async () => {
      answer({ sign: { success: false, status: 400, error: WA_ATTACHMENT_TEXT.imageTooBig } })
      const res = await sendAttachment(CONV, { file: PHOTO }, LOC)
      expect(res).toEqual({ success: false, stage: 'sign', error: WA_ATTACHMENT_TEXT.imageTooBig })
      expect(uploadToSignedUrl).not.toHaveBeenCalled()
      expect(callsTo(SEND)).toEqual([])
    })

    it('carries window_expired, so the screen can reload the thread', async () => {
      answer({ sign: { success: false, status: 400, error: WA_ATTACHMENT_TEXT.windowClosed, window_expired: true } })
      expect(await sendAttachment(CONV, { file: PHOTO }, LOC)).toEqual({
        success: false, stage: 'sign', error: WA_ATTACHMENT_TEXT.windowClosed, window_expired: true,
      })
    })

    it('a dropped connection or a bare status is said in plain words, with "nothing was sent"', async () => {
      answer({ sign: { success: false, transport: true, error: 'Network error: Network request failed' } })
      expect((await sendAttachment(CONV, { file: PHOTO }, LOC)).error).toBe(WA_ATTACH_TEXT.offline)
      answer({ sign: { success: false, status: 502, error: 'HTTP 502' } })
      expect((await sendAttachment(CONV, { file: PHOTO }, LOC)).error).toBe(WA_ATTACH_TEXT.signFailed)
      answer({ sign: { success: true, data: { path: SLOT } } }) // no token: not a slot
      expect((await sendAttachment(CONV, { file: PHOTO }, LOC)).error).toBe(WA_ATTACH_TEXT.signFailed)
      for (const text of [WA_ATTACH_TEXT.offline, WA_ATTACH_TEXT.signFailed]) expect(text).toMatch(/nothing was sent/)
      expect(uploadToSignedUrl).not.toHaveBeenCalled()
    })
  })

  describe('the upload fails', () => {
    it('says nothing was sent, with Storage\'s reason, and never calls the send route', async () => {
      uploadToSignedUrl.mockResolvedValueOnce({ data: null, error: { message: 'The resource already exists' } })
      const res = await sendAttachment(CONV, { file: PHOTO }, LOC)
      expect(res).toEqual({ success: false, stage: 'upload', error: `${WA_ATTACH_TEXT.uploadFailed} (The resource already exists)` })
      expect(res.error).toMatch(/nothing was sent/)
      expect(callsTo(SEND)).toEqual([])
    })

    it('a throw from the Storage client is an envelope too', async () => {
      uploadToSignedUrl.mockRejectedValueOnce(new Error('boom'))
      const res = await sendAttachment(CONV, { file: PHOTO }, LOC)
      expect(res).toEqual({ success: false, stage: 'upload', error: WA_ATTACH_TEXT.beforeSend })
      expect(callsTo(SEND)).toEqual([])
    })
  })

  describe('after the upload: the send route', () => {
    it('a refusal says plainly that nothing was sent, then the route\'s reason', async () => {
      answer({ send: { success: false, status: 400, error: 'Could not send the message. Try again. (Meta code 131053)' } })
      expect(await sendAttachment(CONV, { file: PHOTO }, LOC)).toEqual({
        success: false, stage: 'send', error: 'Nothing was sent. Could not send the message. Try again. (Meta code 131053)',
      })
    })

    it('a refusal that already says so is not said twice, and window_expired is carried', async () => {
      answer({ send: { success: false, status: 500, error: 'Could not check the uploaded file, so nothing was sent. Try again.' } })
      expect((await sendAttachment(CONV, { file: PHOTO }, LOC)).error).toBe('Could not check the uploaded file, so nothing was sent. Try again.')
      answer({ send: { success: false, status: 400, error: 'The 24-hour messaging window has expired.', window_expired: true } })
      expect(await sendAttachment(CONV, { file: PHOTO }, LOC)).toEqual({
        success: false, stage: 'send', error: 'Nothing was sent. The 24-hour messaging window has expired.', window_expired: true,
      })
    })

    it('no answer is NOT "nothing was sent": the file may be with the customer', async () => {
      const unconfirmed = { success: false, stage: 'send', unconfirmed: true, error: WA_ATTACH_TEXT.unconfirmed }
      // A dropped connection after the request left.
      answer({ send: { success: false, transport: true, error: 'Network error: Network request failed' } })
      expect(await sendAttachment(CONV, { file: PHOTO }, LOC)).toEqual(unconfirmed)
      // The platform's own 504 page, and the route's catch-all 500.
      answer({ send: { success: false, transport: true, status: 504, error: 'Non-JSON response (504)' } })
      expect(await sendAttachment(CONV, { file: PHOTO }, LOC)).toEqual(unconfirmed)
      answer({ send: { success: false, status: 500, error: 'Something went wrong. Try again.' } })
      expect(await sendAttachment(CONV, { file: PHOTO }, LOC)).toEqual(unconfirmed)
      expect(WA_ATTACH_TEXT.unconfirmed).not.toMatch(/nothing was sent|not sent/i)
      expect(WA_ATTACH_TEXT.unconfirmed).toMatch(/Check the conversation/)
    })
  })

  describe('never throws, and no step hangs', () => {
    it('an api() that breaks its promise never to throw is still an envelope', async () => {
      api.mockImplementation(async () => { throw new Error('unexpected') })
      await expect(sendAttachment(CONV, { file: PHOTO }, LOC)).resolves.toEqual({
        success: false, stage: 'sign', error: WA_ATTACH_TEXT.beforeSend,
      })
    })

    // A step that never settles: the timer answers for it.
    async function stalled(run) {
      vi.useFakeTimers()
      try {
        const settled = run()
        await vi.advanceTimersByTimeAsync(STEP_TIMEOUT_MS + 1)
        return await settled
      } finally {
        vi.useRealTimers()
      }
    }
    const never = () => new Promise(() => {})

    it('a stalled sign or upload gives up saying nothing was sent', async () => {
      api.mockImplementation((path) => (path === SIGN ? never() : Promise.resolve({ success: true })))
      expect(await stalled(() => sendAttachment(CONV, { file: PHOTO }, LOC))).toEqual({
        success: false, stage: 'sign', error: 'Preparing the upload timed out, so nothing was sent. Try again.',
      })
      answer()
      uploadToSignedUrl.mockImplementationOnce(never)
      expect(await stalled(() => sendAttachment(CONV, { file: PHOTO }, LOC))).toEqual({
        success: false, stage: 'upload', error: 'Uploading the file timed out, so nothing was sent. Try again.',
      })
      expect(callsTo(SEND)).toEqual([])
    })

    it('a stalled send gives up as unconfirmed, never as "not sent"', async () => {
      api.mockImplementation((path) => (path === SEND
        ? never()
        : Promise.resolve({ success: true, data: { path: SLOT, token: 'tok', content_type: 'image/jpeg', kind: 'image' } })))
      expect(await stalled(() => sendAttachment(CONV, { file: PHOTO }, LOC))).toEqual({
        success: false, stage: 'send', unconfirmed: true, error: WA_ATTACH_TEXT.unconfirmed,
      })
    })
  })
})

describe('readAttachmentSendAnswer / nothingSentText', () => {
  it('a 4xx is the route refusing; a 5xx is a refusal only when it says nothing was sent', () => {
    expect(readAttachmentSendAnswer({ success: false, status: 409, error: 'This studio has no WhatsApp number switched on.' }))
      .toEqual({ success: false, stage: 'send', error: 'Nothing was sent. This studio has no WhatsApp number switched on.' })
    expect(readAttachmentSendAnswer({ success: false, status: 500, error: 'Could not prepare the file for WhatsApp, so nothing was sent. Try again.' }).unconfirmed)
      .toBeUndefined()
    for (const res of [undefined, null, {}, { success: false }, { success: false, status: 503, error: 'HTTP 503' }]) {
      expect(readAttachmentSendAnswer(res)).toMatchObject({ success: false, unconfirmed: true })
    }
  })

  it('prefixes once, and falls back when the route gave no words', () => {
    expect(nothingSentText('Conversation not found')).toBe('Nothing was sent. Conversation not found')
    expect(nothingSentText('Not sent. Add the sender as a contact first.')).toBe('Not sent. Add the sender as a contact first.')
    expect(nothingSentText('')).toBe(WA_ATTACH_TEXT.refused)
  })
})
