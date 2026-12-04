// MCP.1 — Edge-runtime-safe peek at an OAuth-issued token.
//
// The staff MCP server (/api/mcp) authenticates with a Supabase OAuth-server
// access token. Unlike a session JWT, that token's payload carries a
// `client_id` claim naming the OAuth client it was issued to. src/proxy.js
// runs on the Edge runtime (no `node:` imports), so this decodes the payload
// with atob and NEVER verifies the signature: the proxy uses the answer only
// to REFUSE such a token on every /api route but /api/mcp. The route itself
// verifies the token properly. A forged `client_id` can therefore only make
// the proxy stricter, never let anything in.

/**
 * @param {string} token a Bearer token
 * @returns {string | null} the payload's `client_id` when it is a non-empty
 *   string, else null. Malformed input is null, never a throw.
 */
export function jwtClientId(token) {
  if (typeof token !== 'string') return null
  const parts = token.split('.')
  if (parts.length !== 3) return null
  try {
    let b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/')
    b64 += '='.repeat((4 - (b64.length % 4)) % 4)
    const payload = JSON.parse(atob(b64))
    const id = payload && typeof payload === 'object' ? payload.client_id : null
    return typeof id === 'string' && id.length > 0 ? id : null
  } catch {
    return null
  }
}

/**
 * The person behind a cookie-bound client's session, or null.
 *
 * MCPBEARER.1 holds per token, not per transport: an OAuth-issued token is
 * refused inside the Supabase session cookie exactly as it is refused as a
 * Bearer. The proxy's cookie gate and getCurrentUser() both resolve the cookie
 * session through here, so there is one rule.
 *
 * The session is read ONCE and that same access token is the one Supabase Auth
 * is asked about. Reading it a second time could refresh it to a different
 * token, and the claims read must be those of the token that was verified.
 *
 * @param {{ auth: { getSession: Function, getUser: Function } }} supabase a
 *   client built over the request's cookies (@supabase/ssr)
 * @returns {Promise<object | null>} the auth user; null for no session, a
 *   token Supabase Auth refuses, or an OAuth-issued token
 */
export async function cookieSessionUser(supabase) {
  const { data: sessionData } = await supabase.auth.getSession()
  const token = sessionData?.session?.access_token
  if (!token || jwtClientId(token)) return null
  const { data } = await supabase.auth.getUser(token)
  return data?.user || null
}
