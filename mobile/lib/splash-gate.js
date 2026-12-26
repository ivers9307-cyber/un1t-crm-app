// IOS27.3: when the opening screen may go (SplashGate in app/_layout.jsx).
// Pure, so the timing rule is testable.

// If the app is ready but no screen has reported itself, show it anyway: a
// person must never be stuck on the opening screen.
export const SPLASH_MAX_WAIT_MS = 3000

// Milliseconds to wait before hiding, or null to keep the splash up.
export function splashHideDelay({ ready, firstScreenUp }) {
  if (!ready) return null
  return firstScreenUp ? 0 : SPLASH_MAX_WAIT_MS
}
