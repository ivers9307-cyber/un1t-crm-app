// DOORMODE.1 — the door's camera scanner. No React: the component hands in
// the <video> and the window, so this tests without a browser.
//
// Two ways to read the QR, behind one interface (a detector is
// `read(video) → Promise<string|null>`):
//   - the browser's own BarcodeDetector, where it exists and reads `qr_code`;
//   - DOORSCAN.2: otherwise jsQR (Apache-2.0), on frames drawn from the
//     <video> to one reused canvas. iPhone Safari and Firefox have no
//     BarcodeDetector. jsQR is loaded with a dynamic import only on this path
//     and only when Scan is pressed, so it is not in the page's first bundle
//     and never loads where the browser can read the code itself. If it
//     cannot be loaded (no signal at the door), there is no scanner: the
//     caller shows the "not supported" line and the list.
//
// Cheap on a phone: one read at a time (the next is scheduled only when the
// last has finished), at most about seven a second on the jsQR path, each
// frame scaled so its longer side is at most FRAME_MAX_SIDE.
//
// The camera is asked for only when scanning starts (rear camera), and every
// track is stopped by stop(): leaving scan mode, a hidden tab and unmount all
// call it, and every failure after the camera opened stops it too.

export const SCAN_INTERVAL_MS = 250
export const DECODE_INTERVAL_MS = 150 // the jsQR path: the wait between one read ending and the next
export const FRAME_MAX_SIDE = 640
export const SCAN_DEBOUNCE_MS = 3000

const hasCamera = (win) => typeof win?.navigator?.mediaDevices?.getUserMedia === 'function'

/** Can the browser's own BarcodeDetector read a QR code here? */
export async function nativeQr(win) {
  const Detector = win?.BarcodeDetector
  if (typeof Detector !== 'function') return false
  try {
    if (typeof Detector.getSupportedFormats === 'function') {
      const formats = await Detector.getSupportedFormats()
      if (!Array.isArray(formats) || !formats.includes('qr_code')) return false
    }
  } catch {
    return false
  }
  return true
}

/**
 * Which reader this browser gets, before anything is loaded or opened:
 * 'native' | 'decoder' (jsQR, to be loaded) | 'no_camera'.
 */
export async function scannerSupport(win) {
  if (!hasCamera(win)) return 'no_camera'
  return (await nativeQr(win)) ? 'native' : 'decoder'
}

/** The size a frame is decoded at: the same shape, its longer side at most `maxSide`. Never scaled up. */
export function frameSize(width, height, maxSide = FRAME_MAX_SIDE) {
  const w = Math.floor(Number(width) || 0)
  const h = Math.floor(Number(height) || 0)
  if (w <= 0 || h <= 0) return null
  const scale = Math.min(1, maxSide / Math.max(w, h))
  return { width: Math.max(1, Math.round(w * scale)), height: Math.max(1, Math.round(h * scale)) }
}

// jsQR is CommonJS: a dynamic import hands back the function as `default`.
function decoderOf(mod) {
  for (const c of [mod, mod?.default, mod?.default?.default]) if (typeof c === 'function') return c
  return null
}
const loadJsQr = () => import('jsqr')

/**
 * A reader on jsQR: draws the video's current frame, scaled down, to ONE
 * canvas kept for the whole scan, and decodes its pixels. Null when the
 * browser gives no 2D canvas. `read` answers the text, or null for a frame
 * with no code (or a video that has no picture yet).
 */
export function createFrameReader(decode, doc, maxSide = FRAME_MAX_SIDE) {
  const canvas = doc?.createElement?.('canvas')
  const ctx = canvas?.getContext?.('2d', { willReadFrequently: true })
  if (!ctx) return null
  return async (video) => {
    const size = frameSize(video?.videoWidth, video?.videoHeight, maxSide)
    if (!size) return null
    if (canvas.width !== size.width) canvas.width = size.width
    if (canvas.height !== size.height) canvas.height = size.height
    ctx.drawImage(video, 0, 0, size.width, size.height)
    const image = ctx.getImageData(0, 0, size.width, size.height)
    const found = decode(image.data, size.width, size.height, { inversionAttempts: 'dontInvert' })
    return typeof found?.data === 'string' && found.data ? found.data : null
  }
}

function createNativeReader(win) {
  const detector = new win.BarcodeDetector({ formats: ['qr_code'] })
  return async (video) => {
    for (const code of (await detector.detect(video)) || []) if (typeof code?.rawValue === 'string' && code.rawValue) return code.rawValue
    return null
  }
}

/**
 * The camera is switched off everywhere but the door pages by the
 * Permissions-Policy header (next.config.js), and a page reached by an in-app
 * link keeps the policy of the page that was first loaded. True when this
 * document's policy is known to forbid the camera, so the caller can reload
 * the door page once and get its own policy. Unknown (a browser that does not
 * say) is false: the camera is simply asked for.
 */
export function cameraBlockedByPolicy(doc) {
  try {
    const policy = doc?.permissionsPolicy || doc?.featurePolicy
    return typeof policy?.allowsFeature === 'function' ? policy.allowsFeature('camera') === false : false
  } catch {
    return false
  }
}

/** The one full page load that brings the door page its own camera policy. */
export function reloadPage(win) {
  win.location.reload()
}

/** Why the camera did not open: 'denied' | 'no_camera' | 'camera_failed'. */
export function cameraFailure(err) {
  const name = err?.name || ''
  if (name === 'NotAllowedError' || name === 'SecurityError' || name === 'PermissionDeniedError') return 'denied'
  if (name === 'NotFoundError' || name === 'OverconstrainedError' || name === 'DevicesNotFoundError') return 'no_camera'
  return 'camera_failed'
}

/**
 * Open the rear camera into `video` and report each QR read to onCode(text).
 * `loadDecoder` is the dynamic import of jsQR: called only where the browser
 * cannot read a QR itself.
 * @returns {Promise<{ ok: true, stop: () => void, reader: 'native'|'decoder' } | { ok: false, reason: string }>}
 */
export async function startScanner({
  video, win, onCode, loadDecoder = loadJsQr,
  intervalMs = null, setTimer = (fn, ms) => setTimeout(fn, ms), clearTimer = (id) => clearTimeout(id),
}) {
  const support = await scannerSupport(win)
  if (support === 'no_camera') return { ok: false, reason: support }
  // On the jsQR path the decoder is fetched while the camera opens. The camera
  // is still asked for straight away, inside the tap that pressed Scan.
  const decoder = support === 'decoder' ? Promise.resolve().then(loadDecoder).then(decoderOf, () => null) : null
  let stream
  try {
    stream = await win.navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false })
  } catch (err) {
    return { ok: false, reason: cameraFailure(err) }
  }
  let stopped = false
  let timer = null
  const stop = () => {
    stopped = true
    if (timer !== null) clearTimer(timer)
    timer = null
    for (const track of stream.getTracks?.() || []) { try { track.stop() } catch { /* already ended */ } }
    if (video) { try { video.srcObject = null } catch { /* detached */ } }
  }
  let read = null
  try {
    if (support === 'native') {
      read = createNativeReader(win)
    } else {
      const decode = await decoder
      read = decode ? createFrameReader(decode, win.document) : null
      // No decoder (it could not be loaded) or no canvas: no scanner here.
      if (!read) { stop(); return { ok: false, reason: 'no_detector' } }
    }
    if (video) {
      video.srcObject = stream
      await video.play?.()
    }
  } catch {
    stop()
    return { ok: false, reason: 'camera_failed' }
  }
  const wait = intervalMs ?? (support === 'native' ? SCAN_INTERVAL_MS : DECODE_INTERVAL_MS)
  // One read at a time: the next is scheduled only after this one has ended.
  const tick = async () => {
    timer = null
    if (stopped) return
    try {
      const text = await read(video)
      if (!stopped && text) onCode(text)
    } catch { /* a frame that could not be read: try the next */ }
    if (!stopped) timer = setTimer(tick, wait)
  }
  timer = setTimer(tick, wait)
  return { ok: true, stop, reader: support }
}

/**
 * A ticket held in front of the camera is read several times a second: it is
 * ONE scan for as long as it stays in view. Every sighting of the same code
 * moves the window on, so it counts again only after it has been out of view
 * for `windowMs`.
 */
export function createScanDebounce(windowMs = SCAN_DEBOUNCE_MS) {
  let last = null
  let at = -Infinity
  return (value, nowMs = Date.now()) => {
    const repeat = value === last && nowMs - at < windowMs
    last = value
    at = nowMs
    return !repeat
  }
}

export const SCANNER_MESSAGE = {
  no_detector: 'Scanning is not supported in this browser. Find the person in the list and tap their name.',
  no_camera: 'No camera was found on this device. Find the person in the list and tap their name.',
  denied: 'The camera is blocked on this page. Reload the page and allow the camera when asked, or find the person in the list and tap their name.',
  camera_failed: 'The camera could not be started. Find the person in the list and tap their name.',
  reload_later: 'To scan, this page has to be reloaded, and it is holding a check-in that has not been sent or saved yet. Wait for it to send, then tap Scan ticket again.',
}
