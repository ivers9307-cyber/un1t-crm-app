import { describe, it, expect, vi } from 'vitest'
import { blankEventForm, eventSetup, formFromEvent } from './event-form'
import { PHOTO_FAILED, saveEventForm } from './event-form-save'

const LOC = 'a0000000-0000-4000-8000-0000000000a1'
const PICKED = { uri: 'file:///x.jpg', name: 'x.jpg', mimeType: 'image/jpeg' }
const form = (over = {}) => ({ ...blankEventForm(), name: 'Rowing', date: '2027-01-09', sessions: [{ key: 's1', id: null, time: '10:00', places: '', label: null, booked: 0 }], ...over })
const saved = () => formFromEvent(eventSetup({ id: 'e1', name: 'Rowing', kind: 'workshop', race_date: '2027-01-09', hero_image_url: 'https://files.example.test/a.jpg', waves: [{ id: 'w1', start_time: '10:00:00' }] }))
const calls = (over = {}) => ({
  create: vi.fn(async () => ({ success: true, data: { id: 'e1' } })),
  update: vi.fn(async () => ({ success: true })),
  uploadPhoto: vi.fn(async () => ({ success: true })),
  removePhoto: vi.fn(async () => ({ success: true })),
  ...over,
})
const run = (args, c = calls()) => saveEventForm({ original: null, id: null, locationId: LOC, calls: c, ...args })

describe('saveEventForm', () => {
  it('makes the event, then sends its photo', async () => {
    const c = calls()
    expect(await run({ form: form({ photo: { url: null, picked: PICKED } }) }, c)).toEqual({ ok: true, id: 'e1' })
    expect(c.create.mock.calls[0][0]).toMatchObject({ location_id: LOC, active: false })
    expect(c.uploadPhoto).toHaveBeenCalledWith('e1', PICKED)
  })
  it('sends no photo when the event was refused', async () => {
    const c = calls({ create: vi.fn(async () => ({ success: false, error: 'No.' })) })
    expect(await run({ form: form({ photo: { url: null, picked: PICKED } }) }, c)).toEqual({ ok: false, id: null, error: 'No.' })
    expect(c.uploadPhoto).not.toHaveBeenCalled()
  })
  it('a failed or thrown photo still says the event is saved', async () => {
    const f = form({ photo: { url: null, picked: PICKED } })
    const said = await run({ form: f }, calls({ uploadPhoto: vi.fn(async () => ({ success: false, error: 'Too large.' })) }))
    expect(said).toEqual({ ok: true, id: 'e1', photoError: `${PHOTO_FAILED} Too large.` })
    expect(await run({ form: f }, calls({ uploadPhoto: vi.fn(async () => { throw new Error('x') }) }))).toMatchObject({ ok: true, photoError: PHOTO_FAILED })
  })
  it('an edit sends only the change, and nothing when there is none', async () => {
    const original = saved()
    const c = calls()
    await run({ form: { ...original, name: 'Rowing 2' }, original, id: 'e1' }, c)
    expect(c.update).toHaveBeenCalledWith('e1', { name: 'Rowing 2' })
    c.update.mockClear()
    expect(await run({ form: original, original, id: 'e1' }, c)).toEqual({ ok: true, id: 'e1' })
    expect(c.update).not.toHaveBeenCalled()
    expect(c.create).not.toHaveBeenCalled()
  })
  it('takes a photo off', async () => {
    const original = saved()
    const c = calls()
    await run({ form: { ...original, photo: { url: null, picked: null } }, original, id: 'e1' }, c)
    expect(c.removePhoto).toHaveBeenCalledWith('e1')
    expect(c.update).not.toHaveBeenCalled()
  })
  it('a create with no answer is not called saved', async () => {
    expect((await run({ form: form() }, calls({ create: vi.fn(async () => ({ success: false, transport: true })) }))).ok).toBe(false)
    expect((await run({ form: form() }, calls({ create: vi.fn(async () => ({ success: true })) }))).ok).toBe(false)
  })
})
