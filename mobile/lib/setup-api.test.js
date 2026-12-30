import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ api: vi.fn(), read: vi.fn(), send: vi.fn() }))
vi.mock('./api', () => ({ api: h.api }))
vi.mock('./upload-slots', () => ({ readPickedFiles: h.read, uploadToSlots: h.send, resolvePhotoMime: () => 'image/jpeg' }))
import { sendMyPhoto } from './setup-api'

beforeEach(() => {
  vi.clearAllMocks()
  h.api.mockResolvedValue({ success: true })
  h.read.mockResolvedValue({ ok: true, files: ['f'] })
  h.send.mockResolvedValue({ ok: true, uploaded: [{ path: 'staff-me/x.jpg' }] })
})

describe('their photo', () => {
  it('goes to the private bucket, and the server is told where', async () => {
    expect((await sendMyPhoto({ uri: 'file:///p' })).success).toBe(true)
    expect(h.send).toHaveBeenCalledWith({ signUrl: '/api/me/photo/upload-sign', bucket: 'event-photo-uploads', files: ['f'] })
    expect(h.api).toHaveBeenCalledWith('/api/me/photo', { method: 'POST', body: { path: 'staff-me/x.jpg' } })
  })
  it('a failure at any point is an answer, never a throw', async () => {
    h.read.mockResolvedValueOnce({ ok: false, error: 'unreadable' })
    expect(await sendMyPhoto({})).toEqual({ success: false, error: 'unreadable' })
    h.send.mockResolvedValueOnce({ ok: false, error: 'refused' })
    expect(await sendMyPhoto({})).toEqual({ success: false, error: 'refused' })
    h.send.mockRejectedValueOnce(new Error('timed out'))
    expect((await sendMyPhoto({})).error).toMatch(/did not upload/)
    expect(h.api).not.toHaveBeenCalled()
  })
})
