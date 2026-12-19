// MOBILE-INBOX.1 — who owns an inbox thread, from the phone: the two calls
// (read the picker, assign) on all three channels, and the words the header
// label and the sheet show.
//
// ./api and ./supabase are mocked BEFORE import: they pull the React Native
// runtime, which never loads under vitest (see vitest.config.js).

import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('./api', () => ({ api: vi.fn(), authHeaders: vi.fn(), API_BASE: 'https://crm.example.test' }))
vi.mock('./supabase', () => ({ supabase: { from: vi.fn(), storage: { from: vi.fn() } } }))
vi.mock('./upload-bytes', () => ({ readFileAsArrayBuffer: vi.fn() }))

import { api } from './api'
import { STEP_TIMEOUT_MS } from './upload-slots'
import {
  ASSIGN_CHANNELS, ASSIGN_LOAD_FAILED, ASSIGN_SAVE_FAILED, ASSIGN_FORBIDDEN, UNNAMED_STAFF,
  assignEndpoint, getAssignPicker, assignConversation,
  ownerChipLabel, ownerSentence, assigneeFor, assignSheetRows,
} from './inbox-assign'

const LOC = '11111111-1111-1111-1111-111111111111'
const CONV = '22222222-2222-2222-2222-222222222222'
const ME = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const SAM = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const ALEX = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
const GONE = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd'

const ROUTES = {
  whatsapp: `/api/whatsapp/conversations/${CONV}/assign`,
  instagram: `/api/instagram/conversations/${CONV}/assign`,
  mail: `/api/email/mail/${CONV}/assign`,
}

beforeEach(() => { vi.clearAllMocks() })

describe('assignEndpoint', () => {
  it('names one route per channel, and nothing for an unknown channel or a missing id', () => {
    expect(ASSIGN_CHANNELS).toEqual(['whatsapp', 'instagram', 'mail'])
    for (const channel of ASSIGN_CHANNELS) expect(assignEndpoint(channel, CONV)).toBe(ROUTES[channel])
    expect(assignEndpoint('sms', CONV)).toBeNull()
    expect(assignEndpoint('whatsapp', '')).toBeNull()
    expect(assignEndpoint('mail', undefined)).toBeNull()
  })

  it('escapes the id, so a thread id can never reach another path', () => {
    expect(assignEndpoint('mail', '../../staff')).toBe('/api/email/mail/..%2F..%2Fstaff/assign')
  })
})

describe('getAssignPicker', () => {
  const data = {
    assigned_to: SAM, assignee_name: 'Sam Example', viewer_id: ME,
    staff: [{ id: ALEX, full_name: 'Alex Example' }, { id: SAM, full_name: 'Sam Example' }],
  }

  it.each(ASSIGN_CHANNELS)('GETs the %s route through api(), at the studio the screen names', async (channel) => {
    api.mockResolvedValue({ success: true, data })
    expect(await getAssignPicker(channel, CONV, LOC)).toEqual({ success: true, data })
    expect(api).toHaveBeenCalledTimes(1)
    expect(api).toHaveBeenCalledWith(ROUTES[channel], { locationId: LOC })
  })

  it('an unowned thread and a missing list read as null and [], never undefined', async () => {
    api.mockResolvedValue({ success: true, data: { assigned_to: null, viewer_id: ME } })
    expect(await getAssignPicker('whatsapp', CONV, LOC)).toEqual({
      success: true, data: { assigned_to: null, assignee_name: null, viewer_id: ME, staff: [] },
    })
  })

  it('a refusal is the route\'s own sentence, with its status', async () => {
    api.mockResolvedValue({ success: false, status: 500, error: 'Could not load who can take this conversation. Try again.' })
    expect(await getAssignPicker('mail', CONV, LOC)).toEqual({
      success: false, status: 500, error: 'Could not load who can take this conversation. Try again.',
    })
  })

  it('a failed read is a failure, never an empty list (nobody to assign to is a different fact)', async () => {
    for (const res of [
      { success: false, transport: true, error: 'Network error: Network request failed' },
      { success: false, status: 502, error: 'HTTP 502' },
      { success: true }, // 200 with no data: not an answer
      { success: true, data: 'nope' },
      undefined,
    ]) {
      api.mockResolvedValue(res)
      const out = await getAssignPicker('instagram', CONV, LOC)
      expect(out.success).toBe(false)
      expect(out.error).toBe(ASSIGN_LOAD_FAILED)
      expect(out.data).toBeUndefined()
    }
  })

  it('makes no call for an unknown channel', async () => {
    expect(await getAssignPicker('sms', CONV, LOC)).toEqual({ success: false, error: ASSIGN_LOAD_FAILED })
    expect(api).not.toHaveBeenCalled()
  })
})

describe('assignConversation', () => {
  it.each(ASSIGN_CHANNELS)('POSTs { assignee } to the %s route', async (channel) => {
    api.mockResolvedValue({ success: true, data: { assigned_to: SAM, assignee_name: 'Sam Example' } })
    expect(await assignConversation(channel, CONV, SAM, LOC)).toEqual({
      success: true, data: { assigned_to: SAM, assignee_name: 'Sam Example' },
    })
    expect(api).toHaveBeenCalledWith(ROUTES[channel], { method: 'POST', locationId: LOC, body: { assignee: SAM } })
  })

  it('sends "me" to claim and null to unassign (undefined is null, never a missing key)', async () => {
    api.mockResolvedValue({ success: true, data: { assigned_to: ME, assignee_name: 'Me Example' } })
    await assignConversation('whatsapp', CONV, 'me', LOC)
    expect(api.mock.calls[0][1].body).toEqual({ assignee: 'me' })

    api.mockResolvedValue({ success: true, data: { assigned_to: null, assignee_name: null } })
    expect(await assignConversation('whatsapp', CONV, null, LOC)).toEqual({ success: true, data: { assigned_to: null, assignee_name: null } })
    await assignConversation('whatsapp', CONV, undefined, LOC)
    expect(api.mock.calls[1][1].body).toEqual({ assignee: null })
    expect(api.mock.calls[2][1].body).toEqual({ assignee: null })
  })

  it('shows the route\'s refusal: not eligible (400), changed under you (409), merged away (409)', async () => {
    for (const [status, error] of [
      [400, 'That person cannot work this conversation at this studio.'],
      [409, 'This conversation changed while you were looking at it. Reload and try again.'],
      [409, 'This conversation was merged into another one. Assign the conversation it was merged into.'],
      [404, 'Not found'],
    ]) {
      api.mockResolvedValue({ success: false, status, error })
      expect(await assignConversation('mail', CONV, SAM, LOC)).toEqual({ success: false, status, error })
    }
  })

  it('a 403 is said in the phone\'s own words, on the read and on the write', async () => {
    // The Instagram assign route takes the web key only: a phone-only inbox
    // user can open the thread and is refused here.
    api.mockResolvedValue({ success: false, status: 403, error: 'Forbidden — inbox permission required' })
    expect(await getAssignPicker('instagram', CONV, LOC)).toEqual({ success: false, status: 403, error: ASSIGN_FORBIDDEN })
    expect(await assignConversation('instagram', CONV, 'me', LOC)).toEqual({ success: false, status: 403, error: ASSIGN_FORBIDDEN })
  })

  it('an unanswered write is a failure in plain words, never assumed saved', async () => {
    for (const res of [
      { success: false, transport: true, error: 'Network error: Network request failed' },
      { success: false, status: 504, error: 'HTTP 504' },
      { success: true },
      null,
    ]) {
      api.mockResolvedValue(res)
      const out = await assignConversation('whatsapp', CONV, 'me', LOC)
      expect(out.success).toBe(false)
      expect(out.error).toBe(ASSIGN_SAVE_FAILED)
    }
  })
})

describe('never throws, and never hangs', () => {
  it('an api() that throws is an envelope', async () => {
    api.mockRejectedValue(new Error('unexpected'))
    await expect(getAssignPicker('whatsapp', CONV, LOC)).resolves.toEqual({ success: false, error: ASSIGN_LOAD_FAILED })
    await expect(assignConversation('whatsapp', CONV, 'me', LOC)).resolves.toEqual({ success: false, error: ASSIGN_SAVE_FAILED })
  })

  it('a call that never answers gives up at the shared step limit', async () => {
    vi.useFakeTimers()
    try {
      api.mockImplementation(() => new Promise(() => {}))
      const read = getAssignPicker('mail', CONV, LOC)
      const write = assignConversation('mail', CONV, null, LOC)
      await vi.advanceTimersByTimeAsync(STEP_TIMEOUT_MS + 1)
      expect(await read).toEqual({ success: false, error: ASSIGN_LOAD_FAILED })
      expect(await write).toEqual({ success: false, error: ASSIGN_SAVE_FAILED })
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('the header label and the sheet\'s sentence', () => {
  it('Unassigned, You, the first name, or Assigned when the name did not resolve', () => {
    expect(ownerChipLabel({ assignedTo: null, viewerId: ME })).toBe('Unassigned')
    expect(ownerChipLabel({ assignedTo: ME, assigneeName: 'Me Example', viewerId: ME })).toBe('You')
    expect(ownerChipLabel({ assignedTo: SAM, assigneeName: '  Sam   Example ', viewerId: ME })).toBe('Sam')
    expect(ownerChipLabel({ assignedTo: SAM, assigneeName: null, viewerId: ME })).toBe('Assigned')
    expect(ownerChipLabel({ assignedTo: SAM, assigneeName: 'Sam Example' })).toBe('Sam') // viewer not known yet
    expect(ownerChipLabel()).toBe('Unassigned')
  })

  it('the sentence names the owner in full', () => {
    expect(ownerSentence({ assignedTo: null })).toBe('Unassigned')
    expect(ownerSentence({ assignedTo: ME, assigneeName: 'Me Example', viewerId: ME })).toBe('Assigned to you')
    expect(ownerSentence({ assignedTo: SAM, assigneeName: 'Sam Example', viewerId: ME })).toBe('Assigned to Sam Example')
    expect(ownerSentence({ assignedTo: SAM, viewerId: ME })).toBe('Assigned')
    expect(ownerSentence()).toBe('Unassigned')
  })
})

describe('assigneeFor', () => {
  it('the viewer\'s own id goes as "me", a colleague\'s as their id, nothing as null', () => {
    expect(assigneeFor(ME, ME)).toBe('me')
    expect(assigneeFor(SAM, ME)).toBe(SAM)
    expect(assigneeFor(null, ME)).toBeNull()
    expect(assigneeFor(undefined, ME)).toBeNull()
    // The picker has not said who the viewer is yet: "Assign to me" still works.
    expect(assigneeFor('me', null)).toBe('me')
  })
})

describe('assignSheetRows', () => {
  const staff = [
    { id: ALEX, full_name: 'Alex Example' },
    { id: ME, full_name: 'Me Example' },
    { id: SAM, full_name: null },
  ]

  it('lists colleagues in the route\'s order, never the viewer, and marks the owner', () => {
    expect(assignSheetRows({ staff, viewerId: ME, assignedTo: ALEX, assigneeName: 'Alex Example' })).toEqual({
      colleagues: [
        { id: ALEX, label: 'Alex Example', current: true },
        { id: SAM, label: UNNAMED_STAFF, current: false },
      ],
      stranded: null,
    })
  })

  it('an owner who can no longer work the thread is said in words, never silently dropped', () => {
    expect(assignSheetRows({ staff, viewerId: ME, assignedTo: GONE, assigneeName: 'Gone Example' }).stranded)
      .toBe('Gone Example (cannot work this thread now)')
    expect(assignSheetRows({ staff, viewerId: ME, assignedTo: GONE, assigneeName: null }).stranded)
      .toBe('Someone who cannot work this thread now')
  })

  it('the viewer owning it, or nobody owning it, strands no one', () => {
    // A master with no membership row is not in the list and is still not "stranded".
    expect(assignSheetRows({ staff: [{ id: ALEX, full_name: 'Alex Example' }], viewerId: ME, assignedTo: ME }).stranded).toBeNull()
    expect(assignSheetRows({ staff, viewerId: ME, assignedTo: null }).stranded).toBeNull()
  })

  it('a list that has not loaded is no colleagues and strands no one; rows without an id are dropped', () => {
    expect(assignSheetRows({ staff: null, viewerId: ME, assignedTo: null })).toEqual({ colleagues: [], stranded: null })
    // Not loaded is not "cannot work this thread": nothing is known yet.
    expect(assignSheetRows({ staff: null, viewerId: ME, assignedTo: SAM, assigneeName: 'Sam Example' })).toEqual({ colleagues: [], stranded: null })
    expect(assignSheetRows({ staff: [], viewerId: ME, assignedTo: SAM, assigneeName: 'Sam Example' }).stranded).toBe('Sam Example (cannot work this thread now)')
    expect(assignSheetRows({ staff: [null, {}, { id: SAM, full_name: 'Sam Example' }], viewerId: ME }).colleagues)
      .toEqual([{ id: SAM, label: 'Sam Example', current: false }])
    expect(assignSheetRows()).toEqual({ colleagues: [], stranded: null })
  })
})
