// DOORMODE.1 — the camera scanner, with a stand-in window: where the browser
// has no BarcodeDetector, where the camera is refused, and that the stream is
// always stopped.
import { describe, it, expect, vi } from 'vitest'
import { scannerSupport, startScanner, cameraFailure, cameraBlockedByPolicy, createScanDebounce, SCAN_DEBOUNCE_MS, SCANNER_MESSAGE } from './door-scan.js'

function fakeWindow({ detector = true, formats = ['qr_code'], getUserMedia, detect } = {}) {
  const track = { stop: vi.fn() }
  const stream = { getTracks: () => [track] }
  class Detector {
    constructor(opts) { Detector.opts = opts }
    detect(...a) { return (detect || (async () => []))(...a) }
    static async getSupportedFormats() { return formats }
  }
  const win = { navigator: { mediaDevices: { getUserMedia: getUserMedia || vi.fn(async () => stream) } } }
  if (detector) win.BarcodeDetector = Detector
  return { win, track, stream, Detector }
}
function timers() {
  const pending = []
  return { pending, setTimer: (fn) => { pending.push(fn); return fn }, clearTimer: (fn) => { const i = pending.indexOf(fn); if (i >= 0) pending.splice(i, 1) } }
}

describe('scannerSupport', () => {
  it('is ok only with a camera API and a detector that reads QR', async () => {
    expect(await scannerSupport(fakeWindow().win)).toBe('ok')
    expect(await scannerSupport(fakeWindow({ detector: false }).win)).toBe('no_detector')
    expect(await scannerSupport(fakeWindow({ formats: ['ean_13'] }).win)).toBe('no_detector')
    expect(await scannerSupport({ navigator: {}, BarcodeDetector: function D() {} })).toBe('no_camera')
    expect(await scannerSupport(undefined)).toBe('no_camera')
  })
})

describe('startScanner', () => {
  it('falls back without opening the camera when BarcodeDetector is missing', async () => {
    const { win } = fakeWindow({ detector: false })
    const out = await startScanner({ video: {}, win, onCode: () => {} })
    expect(out).toEqual({ ok: false, reason: 'no_detector' })
    expect(win.navigator.mediaDevices.getUserMedia).not.toHaveBeenCalled()
    expect(SCANNER_MESSAGE.no_detector).toMatch(/not supported in this browser/)
  })

  it('says the camera is blocked when permission is denied', async () => {
    const denied = Object.assign(new Error('denied'), { name: 'NotAllowedError' })
    const { win } = fakeWindow({ getUserMedia: vi.fn(async () => { throw denied }) })
    expect(await startScanner({ video: {}, win, onCode: () => {} })).toEqual({ ok: false, reason: 'denied' })
    expect(cameraFailure({ name: 'NotFoundError' })).toBe('no_camera')
    expect(cameraFailure(new Error('x'))).toBe('camera_failed')
  })

  it('asks for the rear camera, reads QR only, and reports what it read', async () => {
    const t = timers()
    const { win, Detector } = fakeWindow({ detect: async () => [{ rawValue: 'https://example.test/events/e1/checkin/scan?t=a.b' }] })
    const video = { play: vi.fn(async () => {}) }
    const onCode = vi.fn()
    const out = await startScanner({ video, win, onCode, ...t })
    expect(out.ok).toBe(true)
    expect(win.navigator.mediaDevices.getUserMedia).toHaveBeenCalledWith({ video: { facingMode: { ideal: 'environment' } }, audio: false })
    expect(Detector.opts).toEqual({ formats: ['qr_code'] })
    await t.pending.shift()()
    expect(onCode).toHaveBeenCalledWith('https://example.test/events/e1/checkin/scan?t=a.b')
    expect(t.pending).toHaveLength(1)
    out.stop()
  })

  it('stop ends every track, clears the video and reads nothing more', async () => {
    const t = timers()
    const onCode = vi.fn()
    const { win, track } = fakeWindow({ detect: async () => [{ rawValue: 'x' }] })
    const video = { play: async () => {}, srcObject: null }
    const out = await startScanner({ video, win, onCode, ...t })
    const tick = t.pending[0]
    out.stop()
    expect(track.stop).toHaveBeenCalledTimes(1)
    expect(video.srcObject).toBeNull()
    expect(t.pending).toHaveLength(0)
    await tick()
    expect(onCode).not.toHaveBeenCalled()
  })

  it('stops the camera it opened when the video cannot start', async () => {
    const { win, track } = fakeWindow()
    const out = await startScanner({ video: { play: async () => { throw new Error('no') } }, win, onCode: () => {} })
    expect(out).toEqual({ ok: false, reason: 'camera_failed' })
    expect(track.stop).toHaveBeenCalled()
  })
})

describe('createScanDebounce', () => {
  it('a ticket held in view is one scan however long it stays', () => {
    const fresh = createScanDebounce()
    expect(fresh('A', 0)).toBe(true)
    for (let t = 250; t <= SCAN_DEBOUNCE_MS * 4; t += 250) expect(fresh('A', t)).toBe(false)
  })

  it('counts again only after it has been out of view for the window', () => {
    const fresh = createScanDebounce()
    expect(fresh('A', 0)).toBe(true)
    expect(fresh('A', 1000)).toBe(false)
    expect(fresh('A', 1000 + SCAN_DEBOUNCE_MS - 1)).toBe(false)
    expect(fresh('A', 1000 + SCAN_DEBOUNCE_MS - 1 + SCAN_DEBOUNCE_MS)).toBe(true)
  })

  it('another ticket is a new scan at once', () => {
    const fresh = createScanDebounce()
    expect(fresh('A', 0)).toBe(true)
    expect(fresh('B', 10)).toBe(true)
    expect(fresh('A', 20)).toBe(true)
  })
})

describe('cameraBlockedByPolicy', () => {
  it('is true only when the document says the camera is not allowed', () => {
    expect(cameraBlockedByPolicy({ featurePolicy: { allowsFeature: () => false } })).toBe(true)
    expect(cameraBlockedByPolicy({ featurePolicy: { allowsFeature: () => true } })).toBe(false)
    expect(cameraBlockedByPolicy({})).toBe(false)
    expect(cameraBlockedByPolicy(undefined)).toBe(false)
  })
})
