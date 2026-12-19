// MOBILE-RADAR.2 — the phone radar's calls: each goes through api() to the
// route it names, for the studio it is given, and postRadarAction sends only
// the phone's five actions.
import { describe, it, expect, beforeEach, vi } from 'vitest'

vi.mock('./api', () => ({ api: vi.fn() }))

import { api } from './api'
import { fetchRadarGlance, fetchRadarList, fetchOutreachTemplates, postRadarAction } from './radar-api'
import { PHONE_RADAR_ACTIONS, LIST_LOAD_FAILED } from './radar-view'

const LOC = '0a000000-0000-4000-8000-000000000001'
const CONTACT = '00000000-0000-4000-8000-000000000c01'

beforeEach(() => {
  vi.clearAllMocks()
  api.mockResolvedValue({ success: true, data: null })
})

describe('fetchRadarGlance', () => {
  it('GET /api/mobile/radar through api(), for the studio it is given, answer untouched', async () => {
    const answer = { success: true, data: { churn: null, lead: null, canAct: false } }
    api.mockResolvedValue(answer)
    expect(await fetchRadarGlance({ locationId: LOC })).toBe(answer)
    expect(api).toHaveBeenCalledTimes(1)
    expect(api).toHaveBeenCalledWith('/api/mobile/radar', { locationId: LOC })
  })
})

describe('fetchRadarList', () => {
  it('GET /api/churn-radar through api(), read as the screen reads it', async () => {
    const row = { contactId: CONTACT, name: 'Member One', tier: 'high', signals: [] }
    api.mockResolvedValue({ success: true, data: { radar: [row], summary: { snoozed: 1 } }, source: 'glofox', outreachAvailable: false })
    expect(await fetchRadarList({ locationId: LOC })).toEqual({
      success: true,
      data: { available: true, radar: [row], pinned: [], snoozed: 1, source: 'glofox', outreachAvailable: false },
    })
    expect(api).toHaveBeenCalledTimes(1)
    expect(api).toHaveBeenCalledWith('/api/churn-radar', { locationId: LOC })
  })

  it('a failed read is an envelope, never a throw', async () => {
    api.mockResolvedValue({ success: false, status: 500, error: 'fetch_failed' })
    expect(await fetchRadarList({ locationId: LOC })).toEqual({ success: false, error: LIST_LOAD_FAILED, status: 500 })
  })
})

describe('fetchOutreachTemplates', () => {
  it('GET /api/radar-outreach/templates through api(); the list is data.templates', async () => {
    const templates = [{ name: 'check_in', language: 'en', bodyText: 'Hi {{1}}', varCount: 1, sendable: true }]
    api.mockResolvedValue({ success: true, data: { templates } })
    expect(await fetchOutreachTemplates({ locationId: LOC })).toEqual({ success: true, data: templates })
    expect(api).toHaveBeenCalledWith('/api/radar-outreach/templates', { locationId: LOC })
  })

  it('an answer with no list is an empty list', async () => {
    api.mockResolvedValue({ success: true, data: {} })
    expect(await fetchOutreachTemplates({ locationId: LOC })).toEqual({ success: true, data: [] })
    api.mockResolvedValue({ success: true, data: { templates: 'x' } })
    expect(await fetchOutreachTemplates({ locationId: LOC })).toEqual({ success: true, data: [] })
  })

  it("a failure carries the route's words, or a sentence when it has none", async () => {
    api.mockResolvedValue({ success: false, status: 500, error: 'Could not load the templates. Try again.' })
    expect(await fetchOutreachTemplates({ locationId: LOC })).toEqual({ success: false, status: 500, error: 'Could not load the templates. Try again.' })
    api.mockResolvedValue({ success: false })
    const res = await fetchOutreachTemplates({ locationId: LOC })
    expect(res.success).toBe(false)
    expect(res.error).toEqual(expect.any(String))
    expect(res.error.length).toBeGreaterThan(5)
  })
})

describe('postRadarAction', () => {
  const posted = () => api.mock.calls[0]

  it('POST /api/churn-radar/action through api(), for the studio it is given', async () => {
    const answer = { success: true, data: { action: 'contacted' } }
    api.mockResolvedValue(answer)
    expect(await postRadarAction({ contactId: CONTACT, action: 'contacted', locationId: LOC })).toBe(answer)
    expect(api).toHaveBeenCalledTimes(1)
    expect(posted()).toEqual(['/api/churn-radar/action', { method: 'POST', body: { contact_id: CONTACT, action: 'contacted' }, locationId: LOC }])
  })

  it('a follow-up task and a payment reminder carry the contact and the action, nothing else', async () => {
    await postRadarAction({ contactId: CONTACT, action: 'task_assigned', locationId: LOC })
    expect(posted()[1].body).toEqual({ contact_id: CONTACT, action: 'task_assigned' })
    api.mockClear()
    await postRadarAction({ contactId: CONTACT, action: 'payment_reminder', locationId: LOC, templateName: 'ignored' })
    expect(posted()[1].body).toEqual({ contact_id: CONTACT, action: 'payment_reminder' })
  })

  it('a snooze says its 14 days out loud', async () => {
    await postRadarAction({ contactId: CONTACT, action: 'snoozed', locationId: LOC })
    expect(posted()[1].body).toEqual({ contact_id: CONTACT, action: 'snoozed', snooze_days: 14 })
  })

  it('an outreach names its template', async () => {
    await postRadarAction({ contactId: CONTACT, action: 'outreach_sent', templateName: ' check_in ', locationId: LOC })
    expect(posted()[1].body).toEqual({ contact_id: CONTACT, action: 'outreach_sent', template_name: 'check_in' })
  })

  it('an outreach with no template sends nothing', async () => {
    for (const templateName of [undefined, '', '   ', null, 7]) {
      const res = await postRadarAction({ contactId: CONTACT, action: 'outreach_sent', templateName, locationId: LOC })
      expect(res).toEqual({ success: false, error: 'Pick a template to send.' })
    }
    expect(api).not.toHaveBeenCalled()
  })

  it('never posts the free-text win-back, the dismissal or anything else outside the phone\'s set', async () => {
    for (const action of ['winback_sent', 'dismissed', 'quarantine_stale', 'quarantine_keep', 'open_contact', '', undefined, 'CONTACTED']) {
      const res = await postRadarAction({ contactId: CONTACT, action, locationId: LOC, templateName: 'check_in' })
      expect(res.success).toBe(false)
      expect(res.error).toBe('That action is not available on the phone.')
    }
    expect(api).not.toHaveBeenCalled()
  })

  it('never carries a free-text message or a note, whatever it is handed', async () => {
    await postRadarAction({ contactId: CONTACT, action: 'contacted', locationId: LOC, message: 'hello', note: 'x', snooze_days: 90 })
    expect(Object.keys(posted()[1].body).sort()).toEqual(['action', 'contact_id'])
  })

  it('no contact id sends nothing', async () => {
    for (const contactId of [undefined, null, '', '   ']) {
      const res = await postRadarAction({ contactId, action: 'contacted', locationId: LOC })
      expect(res.success).toBe(false)
    }
    expect(await postRadarAction()).toMatchObject({ success: false })
    expect(api).not.toHaveBeenCalled()
  })

  it("the route's refusal comes back as it was said", async () => {
    const refusal = { success: false, status: 409, error: "Payment reminders go from the member's home studio." }
    api.mockResolvedValue(refusal)
    expect(await postRadarAction({ contactId: CONTACT, action: 'payment_reminder', locationId: LOC })).toBe(refusal)
  })

  it('every action of the phone\'s set is posted under its own name', async () => {
    for (const action of PHONE_RADAR_ACTIONS) {
      api.mockClear()
      await postRadarAction({ contactId: CONTACT, action, templateName: 'check_in', locationId: LOC })
      expect(api).toHaveBeenCalledTimes(1)
      expect(posted()[0]).toBe('/api/churn-radar/action')
      expect(posted()[1].body.action).toBe(action)
    }
  })
})
