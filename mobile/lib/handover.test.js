import { describe, it, expect, vi } from 'vitest'

const api = vi.hoisted(() => vi.fn())
vi.mock('./api', () => ({ api }))
const { handoverPrompt, handoverStudio, addHandover, listHandovers } = await import('./handover.js')

const at = (hhmm) => new Date(`2027-01-04T${hhmm}:00`) // phone-local, as the shifts are
const shift = (location_id, start, end, over = {}) => ({
  location_id, shift_date: '2027-01-04', block_start_time: start, block_end_time: end, status: 'assigned', published: true, shift_templates: {}, ...over,
})

describe('handoverPrompt', () => {
  const day = [shift('north', '06:00:00', '10:00:00'), shift('north', '12:00:00', '14:00:00')]
  it('asks from 30 minutes before the last shift ends until 2 hours after', () => {
    expect(handoverPrompt(day, 'north', at('13:29'))).toBeNull()
    expect(handoverPrompt(day, 'north', at('13:30'))).toEqual({ key: 'north:2027-01-04', time: '14:00', finished: false })
    expect(handoverPrompt(day, 'north', at('14:00'))).toMatchObject({ finished: true })
    expect(handoverPrompt(day, 'north', at('16:00'))).not.toBeNull()
    expect(handoverPrompt(day, 'north', at('16:01'))).toBeNull()
  })
  it('does not ask at the end of an earlier shift that day', () => {
    expect(handoverPrompt(day, 'north', at('10:00'))).toBeNull()
  })
  it('uses the person’s own changed finish time', () => {
    const changed = [shift('north', '06:00:00', '10:00:00', { end_time_override: '09:00:00' })]
    expect(handoverPrompt(changed, 'north', at('09:00'))).toMatchObject({ time: '09:00' })
  })
  it('ignores another studio, another day, a cancelled, draft or untimed shift, and no shifts', () => {
    const now = at('14:00')
    expect(handoverPrompt(day, 'south', now)).toBeNull()
    for (const over of [{ status: 'cancelled' }, { published: false }, { shift_date: '2027-01-05' }, { block_end_time: null }]) {
      expect(handoverPrompt([shift('north', '12:00:00', '14:00:00', over)], 'north', now)).toBeNull()
    }
    expect(handoverPrompt(null, 'north', now)).toBeNull()
  })
  it('counts a shift taken in a swap', () => {
    expect(handoverPrompt([shift('north', '12:00:00', '14:00:00', { status: 'swapped' })], 'north', at('14:00'))).not.toBeNull()
  })
})

describe('handoverStudio', () => {
  const day = [shift('south', '15:00:00', '18:00:00'), shift('north', '06:00:00', '10:00:00')]
  it('is the studio you stand in, whatever the rota says', () => {
    expect(handoverStudio(day, 'east', at('09:00'))).toBe('east')
  })
  it('otherwise the one you are finishing at, then the next one today', () => {
    expect(handoverStudio(day, null, at('08:00'))).toBe('north')
    expect(handoverStudio(day, null, at('11:00'))).toBe('north')
    expect(handoverStudio(day, null, at('13:00'))).toBe('south')
  })
  it('is the second studio as soon as the shift there starts, not when the first stops asking', () => {
    const close = [shift('north', '06:00:00', '10:00:00'), shift('south', '10:30:00', '14:00:00')]
    expect(handoverStudio(close, null, at('10:15'))).toBe('north')
    expect(handoverStudio(close, null, at('10:45'))).toBe('south')
  })
  it('is none when today is over, empty or not loaded', () => {
    expect(handoverStudio(day, null, at('21:00'))).toBeNull()
    expect(handoverStudio([], null, at('09:00'))).toBeNull()
    expect(handoverStudio(null, null, at('09:00'))).toBeNull()
  })
})

describe('the calls', () => {
  it('hands back the data, and throws the server’s words when refused', async () => {
    api.mockResolvedValueOnce({ success: true, data: { notes: [] } })
    expect(await listHandovers('a b')).toEqual({ notes: [] })
    expect(api.mock.calls[0][0]).toBe('/api/schedule/handovers?location_id=a%20b')
    api.mockResolvedValueOnce({ success: false, error: 'Not today' })
    await expect(addHandover('x', 'y')).rejects.toThrow('Not today')
  })
  it('a lost answer says to check the list, because the note may be saved', async () => {
    api.mockResolvedValueOnce({ success: false, transport: true, error: 'Network error: x' })
    await expect(addHandover('x', 'y')).rejects.toThrow('Check the list before you try again')
  })
})
