// MCPBEARER.1 guard: an OAuth-issued token (a Bearer JWT carrying `client_id`)
// opens /api/mcp ONLY. Two places refuse it everywhere else: src/proxy.js on
// every /api path but /api/mcp, and getCurrentUser() (src/lib/auth.js) on every
// path, so a route the proxy leaves public cannot be reached with one either.
// The single resolver that accepts one is getCurrentUserForMcp(), and only the
// MCP door (verifyMcpToken in src/lib/mcp/auth.js) may call it. This guard:
//
//  1. fails any file outside the allow-list that names getCurrentUserForMcp;
//  2. pins the refusal inside getUserFromBearer (the opt-in defaults to off);
//  3. pins that getCurrentUser() resolves with allowOAuthToken: false;
//  4. pins the same refusal on the COOKIE path: the proxy's cookie gate and
//     getCurrentUser() read the Supabase session cookie only through
//     cookieSessionUser() (src/lib/oauth-token-edge.js), which refuses a
//     session whose token carries `client_id`; getCurrentHost() (the host
//     portal, src/lib/host-auth.js) reads it the same way. Behaviour, against the real
//     @supabase/ssr client: tests/oauth-token-cookie-path.test.js.

import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'

const ROOT = join(__dirname, '..')
const ALLOWED = new Set([
  'src/lib/auth.js',
  'src/lib/auth.getCurrentUser.test.js',
  'src/lib/mcp/auth.js',
  'src/lib/mcp/auth.test.js',
  'tests/oauth-token-reach-guard.test.js',
  'tests/oauth-token-cookie-path.test.js',
])

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name.startsWith('.')) continue
    const full = join(dir, name)
    if (statSync(full).isDirectory()) walk(full, out)
    else if (/\.(m?js|jsx|ts|tsx)$/.test(name)) out.push(full)
  }
  return out
}

describe('OAuth-issued tokens reach /api/mcp only (MCPBEARER.1)', () => {
  it('only the MCP door names getCurrentUserForMcp', () => {
    const offenders = [...walk(join(ROOT, 'src')), ...walk(join(ROOT, 'tests')), ...walk(join(ROOT, 'shared'))]
      .map((f) => relative(ROOT, f))
      .filter((rel) => !ALLOWED.has(rel))
      .filter((rel) => readFileSync(join(ROOT, rel), 'utf8').includes('getCurrentUserForMcp'))
    expect(offenders).toEqual([])
  })

  const auth = readFileSync(join(ROOT, 'src/lib/auth.js'), 'utf8')

  it('getUserFromBearer refuses a client_id token unless the caller opts in, and the opt-in defaults off', () => {
    expect(auth).toMatch(/async function getUserFromBearer\(\{ allowOAuthToken = false \} = \{\}\)/)
    expect(auth).toMatch(/if \(!allowOAuthToken && jwtClientId\(token\)\) return null/)
  })

  it('getCurrentUser() resolves with allowOAuthToken: false', () => {
    expect(auth).toMatch(/export const getCurrentUser = cache\(function getCurrentUser\(\) \{\s*return resolveCurrentUser\(\{ allowOAuthToken: false \}\)/)
  })

  // The cookie path. A zero-argument auth.getUser() verifies whatever token the
  // session cookie holds without reading its claims, so neither file may call
  // it: both go through cookieSessionUser(), whatever allowOAuthToken says.
  const code = (src) => src.split('\n').filter((line) => !line.trim().startsWith('//')).join('\n')

  it('cookieSessionUser refuses a session whose token carries client_id, and verifies that same token', () => {
    const edge = readFileSync(join(ROOT, 'src/lib/oauth-token-edge.js'), 'utf8')
    const body = edge.slice(edge.indexOf('export async function cookieSessionUser(supabase)'))
    expect(body).toMatch(/if \(!token \|\| jwtClientId\(token\)\) return null\s+const \{ data \} = await supabase\.auth\.getUser\(token\)/)
  })

  it('getCurrentUser(), getCurrentHost() and the proxy read the cookie session only through cookieSessionUser', () => {
    const proxy = readFileSync(join(ROOT, 'src/proxy.js'), 'utf8')
    const host = readFileSync(join(ROOT, 'src/lib/host-auth.js'), 'utf8')
    expect(code(host)).toMatch(/authUser = await cookieSessionUser\(await createAuthClient\(\)\)/)
    expect(code(auth)).toMatch(/user = await cookieSessionUser\(await createAuthClient\(\)\)/)
    expect(code(proxy)).toMatch(/const user = await cookieSessionUser\(supabase\)/)
    for (const src of [auth, proxy, host]) {
      expect(code(src)).not.toMatch(/auth\.getUser\(\s*\)/)
      expect(code(src)).not.toMatch(/auth\.getSession\(/)
    }
  })
})
