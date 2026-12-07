import { RESERVED_PAGE_SLUGS } from './page-slug'

// Normalise operator-typed links. People type bare domains
// ("un1tdublin.com/start") but Meta's cta_url and zod's .url() both need a
// scheme. Prefix https:// when no scheme is present; leave anything that
// already carries a scheme (http, https, or otherwise) untouched so genuinely
// invalid values still fail validation loudly instead of being mangled.
export function normalizeUrlish(value) {
  const s = String(value || '').trim()
  if (!s) return ''
  return /^[a-z][a-z0-9+.-]*:\/\//i.test(s) ? s : `https://${s}`
}

// Validate an untrusted post-login / post-action redirect target before it is
// handed to router.push()/window.location. Only same-origin, root-relative
// paths are allowed; anything that could navigate off-origin or execute a
// scheme (protocol-relative "//host", "https://", "javascript:", backslash
// tricks browsers normalise to "//", or control/whitespace smuggling) falls
// back to `fallback` (default "/"). Centralised so every caller shares one
// hardened implementation. See docs/LESSONS.md.
export function safeInternalPath(value, fallback = '/') {
  const s = String(value ?? '')
  if (s === '') return fallback
  // Whitespace, control chars and backslashes are either malformed or used to
  // slip past naive startsWith checks (browsers strip/normalise them).
  if (/[\s\x00-\x1F\x7F\\]/.test(s)) return fallback
  if (!s.startsWith('/')) return fallback // must be root-relative
  if (s.startsWith('//')) return fallback // protocol-relative → off-origin
  return s
}

// Route folders that answer requests but are not pages a person is sent to:
// the API, Next's own files, the sign-in callback and the OAuth consent
// screen.
const NOT_A_PAGE = new Set(['api', '_next', 'auth', 'oauth'])
// Any origin does: a root-relative path resolves the same against all of them.
const PLACEHOLDER_ORIGIN = 'https://app.invalid'

// A path chosen by something other than the person at the keyboard (a model's
// tool call, say) is opened only when it is a page of this app. Returns the
// path to hand to router.push(), or null. Its two callers, the in-app
// assistant's chat route and bubble, were retired with the assistant; it is
// kept for the next surface that opens a path a model chose.
//   - a backslash or a control character is refused outright: a browser does
//     not read those the way they are written;
//   - the path is resolved the way a browser resolves it and must still be on
//     this origin;
//   - its first segment must be one of the app's own route folders
//     (RESERVED_PAGE_SLUGS, which page-slug.test.js keeps in step with
//     src/app), and not one of the non-pages above.
// The value returned is the resolved one, so what was judged is what is
// opened. A studio's own landing page (/<slug>) is not on the list.
export function appPagePath(value) {
  if (typeof value !== 'string' || value === '') return null
  if (/[\x00-\x1F\x7F\\]/.test(value)) return null
  if (!value.startsWith('/') || value.startsWith('//')) return null
  let url
  try {
    url = new URL(value, PLACEHOLDER_ORIGIN)
  } catch {
    return null
  }
  if (url.origin !== PLACEHOLDER_ORIGIN) return null
  const segment = url.pathname.split('/')[1] || ''
  if (segment !== '' && (!RESERVED_PAGE_SLUGS.has(segment) || NOT_A_PAGE.has(segment))) return null
  return `${url.pathname}${url.search}${url.hash}`
}
