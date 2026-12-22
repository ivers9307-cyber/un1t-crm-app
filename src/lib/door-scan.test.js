// DOORMODE.1 — the camera scanner, with a stand-in window: where the camera is
// refused, and that the stream is always stopped.
// DOORSCAN.2 — where the browser has no BarcodeDetector the jsQR reader is
// loaded and used; it is never loaded where the browser reads QR itself.
import { describe, it, expect, vi } from 'vitest'
import { scannerSupport, startScanner, cameraFailure, cameraBlockedByPolicy, createScanDebounce, frameSize, createFrameReader, SCAN_DEBOUNCE_MS, SCAN_INTERVAL_MS, DECODE_INTERVAL_MS, FRAME_MAX_SIDE, SCANNER_MESSAGE } from './door-scan.js'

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
  const waits = []
  return { pending, waits, setTimer: (fn, ms) => { pending.push(fn); waits.push(ms); return fn }, clearTimer: (fn) => { const i = pending.indexOf(fn); if (i >= 0) pending.splice(i, 1) } }
}
// A stand-in document whose canvas records what is drawn and read.
function fakeDocument({ context = true } = {}) {
  const ctx = { drawImage: vi.fn(), getImageData: vi.fn((x, y, w, h) => ({ data: new Uint8ClampedArray(4), width: w, height: h })) }
  const canvas = { width: 0, height: 0, getContext: vi.fn(() => (context ? ctx : null)) }
  const doc = { createElement: vi.fn(() => canvas) }
  return { doc, canvas, ctx }
}
const TICKET = 'https://example.test/events/e1/checkin/scan?t=a.b'

describe('scannerSupport', () => {
  it('uses the browser reader only when it can read QR, and the decoder otherwise', async () => {
    expect(await scannerSupport(fakeWindow().win)).toBe('native')
    expect(await scannerSupport(fakeWindow({ detector: false }).win)).toBe('decoder')
    expect(await scannerSupport(fakeWindow({ formats: ['ean_13'] }).win)).toBe('decoder')
    expect(await scannerSupport({ navigator: {}, BarcodeDetector: function D() {} })).toBe('no_camera')
    expect(await scannerSupport(undefined)).toBe('no_camera')
  })
})

describe('frameSize', () => {
  it('keeps the shape and brings the longer side down to the cap', () => {
    expect(frameSize(1920, 1080)).toEqual({ width: 640, height: 360 })
    expect(frameSize(1080, 1920)).toEqual({ width: 360, height: 640 })
    expect(frameSize(1280, 720, 320)).toEqual({ width: 320, height: 180 })
    expect(FRAME_MAX_SIDE).toBe(640)
  })
  it('never scales a small frame up, and has no size for a video with no picture yet', () => {
    expect(frameSize(480, 360)).toEqual({ width: 480, height: 360 })
    expect(frameSize(640, 640)).toEqual({ width: 640, height: 640 })
    expect(frameSize(0, 0)).toBeNull()
    expect(frameSize(undefined, 720)).toBeNull()
  })
})

describe('createFrameReader', () => {
  it('draws the frame scaled down to one reused canvas and hands jsQR its pixels, not inverted', async () => {
    const { doc, canvas, ctx } = fakeDocument()
    const decode = vi.fn(() => ({ data: TICKET }))
    const read = createFrameReader(decode, doc)
    const video = { videoWidth: 1920, videoHeight: 1080 }
    expect(await read(video)).toBe(TICKET)
    expect(await read(video)).toBe(TICKET)
    expect(doc.createElement).toHaveBeenCalledTimes(1)
    expect(canvas.getContext).toHaveBeenCalledTimes(1)
    expect(canvas.getContext).toHaveBeenCalledWith('2d', { willReadFrequently: true })
    expect([canvas.width, canvas.height]).toEqual([640, 360])
    expect(ctx.drawImage).toHaveBeenLastCalledWith(video, 0, 0, 640, 360)
    expect(ctx.getImageData).toHaveBeenLastCalledWith(0, 0, 640, 360)
    expect(decode).toHaveBeenLastCalledWith(expect.any(Uint8ClampedArray), 640, 360, { inversionAttempts: 'dontInvert' })
  })
  it('answers null for a frame with no code and for a video with no picture, and is null without a canvas', async () => {
    const { doc, ctx } = fakeDocument()
    const decode = vi.fn(() => null)
    const read = createFrameReader(decode, doc)
    expect(await read({ videoWidth: 640, videoHeight: 480 })).toBeNull()
    expect(await read({ videoWidth: 0, videoHeight: 0 })).toBeNull()
    expect(ctx.drawImage).toHaveBeenCalledTimes(1)
    expect(createFrameReader(decode, fakeDocument({ context: false }).doc)).toBeNull()
    expect(createFrameReader(decode, undefined)).toBeNull()
  })
})

describe('startScanner on the jsQR reader (no BarcodeDetector)', () => {
  const setup = (opts = {}) => {
    const t = timers()
    const w = fakeWindow({ detector: false, ...opts })
    const d = fakeDocument()
    w.win.document = d.doc
    const video = { play: vi.fn(async () => {}), srcObject: null, videoWidth: 1280, videoHeight: 720 }
    return { t, ...w, ...d, video }
  }

  it('loads the decoder, opens the rear camera and reports what a frame holds', async () => {
    const { t, win, video } = setup()
    const decode = vi.fn(() => ({ data: TICKET }))
    const loadDecoder = vi.fn(async () => ({ default: decode }))
    const onCode = vi.fn()
    const out = await startScanner({ video, win, onCode, loadDecoder, ...t })
    expect(out.ok).toBe(true)
    expect(out.reader).toBe('decoder')
    expect(loadDecoder).toHaveBeenCalledTimes(1)
    expect(win.navigator.mediaDevices.getUserMedia).toHaveBeenCalledWith({ video: { facingMode: { ideal: 'environment' } }, audio: false })
    await t.pending.shift()()
    expect(onCode).toHaveBeenCalledWith(TICKET)
    out.stop()
  })

  it('also reads a decoder handed over as the module itself or wrapped twice', async () => {
    for (const shape of [(d) => d, (d) => ({ default: { default: d } })]) {
      const { t, win, video } = setup()
      const decode = vi.fn(() => ({ data: 'x' }))
      const out = await startScanner({ video, win, onCode: () => {}, loadDecoder: async () => shape(decode), ...t })
      expect(out.ok).toBe(true)
      out.stop()
    }
  })

  it('never loads the decoder where the browser reads QR itself', async () => {
    const t = timers()
    const { win } = fakeWindow()
    const loadDecoder = vi.fn()
    const out = await startScanner({ video: { play: async () => {} }, win, onCode: () => {}, loadDecoder, ...t })
    expect(out.reader).toBe('native')
    expect(loadDecoder).not.toHaveBeenCalled()
    expect(t.waits[0]).toBe(SCAN_INTERVAL_MS)
    out.stop()
  })

  it('a decoder that cannot be loaded is "not supported", and the camera it opened is stopped', async () => {
    for (const loadDecoder of [async () => { throw new Error('offline') }, async () => ({}), () => { throw new Error('sync') }]) {
      const { t, win, track, video } = setup()
      const out = await startScanner({ video, win, onCode: () => {}, loadDecoder, ...t })
      expect(out).toEqual({ ok: false, reason: 'no_detector' })
      expect(track.stop).toHaveBeenCalledTimes(1)
      expect(video.srcObject).toBeNull()
      expect(video.play).not.toHaveBeenCalled()
      expect(t.pending).toHaveLength(0)
    }
    expect(SCANNER_MESSAGE.no_detector).toMatch(/not supported in this browser/)
  })

  it('a browser with no canvas is "not supported" too, camera stopped', async () => {
    const { t, win, track, video } = setup()
    win.document = fakeDocument({ context: false }).doc
    const out = await startScanner({ video, win, onCode: () => {}, loadDecoder: async () => ({ default: () => null }), ...t })
    expect(out).toEqual({ ok: false, reason: 'no_detector' })
    expect(track.stop).toHaveBeenCalledTimes(1)
  })

  it('a refused camera says so, whatever happened to the decoder', async () => {
    const denied = Object.assign(new Error('denied'), { name: 'NotAllowedError' })
    const { t, win, video } = setup({ getUserMedia: vi.fn(async () => { throw denied }) })
    expect(await startScanner({ video, win, onCode: () => {}, loadDecoder: async () => { throw new Error('offline') }, ...t })).toEqual({ ok: false, reason: 'denied' })
  })

  it('reads one frame at a time, at most about seven a second', async () => {
    const { t, win, video, ctx } = setup()
    const decode = vi.fn(() => null)
    const out = await startScanner({ video, win, onCode: () => {}, loadDecoder: async () => ({ default: decode }), ...t })
    // One timer, and its wait is the cap: 1000 / 150 is under seven a second.
    expect(t.pending).toHaveLength(1)
    expect(t.waits).toEqual([DECODE_INTERVAL_MS])
    expect(1000 / DECODE_INTERVAL_MS).toBeGreaterThanOrEqual(6)
    expect(1000 / DECODE_INTERVAL_MS).toBeLessThanOrEqual(8)
    // While a read is still out nothing else is scheduled: the next read is
    // set only when this one has ended.
    const reading = t.pending.shift()()
    expect(t.pending).toHaveLength(0)
    await reading
    expect(ctx.drawImage).toHaveBeenCalledTimes(1)
    expect(decode).toHaveBeenCalledTimes(1)
    expect(t.pending).toHaveLength(1)
    expect(t.waits).toEqual([DECODE_INTERVAL_MS, DECODE_INTERVAL_MS])
    out.stop()
  })

  it('the browser reader never overlaps either: a slow read holds the next one back', async () => {
    const t = timers()
    let release
    const { win } = fakeWindow({ detect: () => new Promise((r) => { release = () => r([]) }) })
    const out = await startScanner({ video: { play: async () => {} }, win, onCode: () => {}, ...t })
    const reading = t.pending.shift()()
    await Promise.resolve()
    expect(t.pending).toHaveLength(0)
    release()
    await reading
    expect(t.pending).toHaveLength(1)
    out.stop()
  })

  it('a frame that throws is skipped and the loop goes on', async () => {
    const { t, win, video } = setup()
    const decode = vi.fn(() => { throw new Error('bad frame') })
    const onCode = vi.fn()
    const out = await startScanner({ video, win, onCode, loadDecoder: async () => ({ default: decode }), ...t })
    await t.pending.shift()()
    expect(onCode).not.toHaveBeenCalled()
    expect(t.pending).toHaveLength(1)
    out.stop()
  })

  it('stop ends every track, clears the video and decodes nothing more, even for a read already out', async () => {
    const { t, win, track, video } = setup()
    const decode = vi.fn(() => ({ data: TICKET }))
    const onCode = vi.fn()
    const out = await startScanner({ video, win, onCode, loadDecoder: async () => ({ default: decode }), ...t })
    const tick = t.pending[0]
    out.stop()
    expect(track.stop).toHaveBeenCalledTimes(1)
    expect(video.srcObject).toBeNull()
    expect(t.pending).toHaveLength(0)
    await tick()
    expect(decode).not.toHaveBeenCalled()
    expect(onCode).not.toHaveBeenCalled()
    expect(t.pending).toHaveLength(0)
  })

  it('stops the camera it opened when the video cannot start', async () => {
    const { t, win, track, video } = setup()
    video.play = async () => { throw new Error('no') }
    const out = await startScanner({ video, win, onCode: () => {}, loadDecoder: async () => ({ default: () => null }), ...t })
    expect(out).toEqual({ ok: false, reason: 'camera_failed' })
    expect(track.stop).toHaveBeenCalled()
  })
})

describe('startScanner', () => {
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
