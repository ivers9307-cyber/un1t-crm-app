// DOORMODE.1 — the door's camera scanner, on the browser's own BarcodeDetector
// (no decoder is shipped). No React: the component hands in the <video>, the
// navigator and the detector class, so this tests without a browser.
//
// A browser without BarcodeDetector, or one whose detector cannot read QR, has
// no scanner here: the caller falls back to the list. The camera is asked for
// only when scanning starts (rear camera), and every track is stopped by
// stop(): leaving scan mode, a hidden tab and unmount all call it.

export const SCAN_INTERVAL_MS = 250
export const SCAN_DEBOUNCE_MS = 3000

/** 'ok' | 'no_detector' | 'no_camera' */
export async function scannerSupport(win) {
  if (!win?.navigator?.mediaDevices?.getUserMedia) return 'no_camera'
  const Detector = win.BarcodeDetector
  if (typeof Detector !== 'function') return 'no_detector'
  try {
    if (typeof Detector.getSupportedFormats === 'function') {
      const formats = await Detector.getSupportedFormats()
      if (!Array.isArray(formats) || !formats.includes('qr_code')) return 'no_detector'
    }
  } catch {
    return 'no_detector'
  }
  return 'ok'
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
 * @returns {Promise<{ ok: true, stop: () => void } | { ok: false, reason: string }>}
 */
export async function startScanner({ video, win, onCode, intervalMs = SCAN_INTERVAL_MS, setTimer = (fn, ms) => setTimeout(fn, ms), clearTimer = (id) => clearTimeout(id) }) {
  const support = await scannerSupport(win)
  if (support !== 'ok') return { ok: false, reason: support }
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
  let detector
  try {
    detector = new win.BarcodeDetector({ formats: ['qr_code'] })
    if (video) {
      video.srcObject = stream
      await video.play?.()
    }
  } catch {
    stop()
    return { ok: false, reason: 'camera_failed' }
  }
  const tick = async () => {
    timer = null
    if (stopped) return
    try {
      const found = await detector.detect(video)
      if (!stopped) for (const code of found || []) if (typeof code?.rawValue === 'string' && code.rawValue) { onCode(code.rawValue); break }
    } catch { /* a frame that could not be read: try the next */ }
    if (!stopped) timer = setTimer(tick, intervalMs)
  }
  timer = setTimer(tick, intervalMs)
  return { ok: true, stop }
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
