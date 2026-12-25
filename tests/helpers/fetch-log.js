// A stand-in for fetch that keeps every request, for tests that pin exactly
// what a button sends. `answer(method, url, body)` returns:
//   an object            200 with that JSON
//   { status, json }     that status with that JSON
//   LOST                 the connection dropped: fetch rejects
//   { status, text }     an answer that is not JSON (a gateway's error page)
import { vi } from 'vitest'

export const LOST = Symbol('no answer')

export function stubFetch(answer) {
  const writes = []
  const reads = []
  vi.stubGlobal('fetch', vi.fn(async (url, opts = {}) => {
    const method = opts.method || 'GET'
    let body = null
    if (opts.body instanceof FormData) body = Object.fromEntries(opts.body.entries())
    else if (opts.body) body = JSON.parse(opts.body)
    if (method === 'GET') reads.push(String(url))
    else writes.push([method, String(url), body])
    const a = await answer(method, String(url), body)
    if (a === LOST) throw new TypeError('Failed to fetch')
    const wrapped = a && ('json' in a || 'text' in a) ? a : { status: 200, json: a }
    const status = wrapped.status ?? 200
    return {
      ok: status >= 200 && status < 300,
      status,
      json: async () => { if ('text' in wrapped) throw new SyntaxError('Unexpected token'); return wrapped.json },
    }
  }))
  return { writes, reads }
}

/**
 * Two presses, as a browser delivers them: the screen updates after the first,
 * and the second lands while the first request is still out. `find` runs again
 * for the second press, and may find nothing.
 */
export async function pressTwice(act, fireEvent, find) {
  act(() => { fireEvent.click(find()) })
  let again = null
  try { again = find() } catch { /* gone: it cannot be pressed twice */ }
  if (again) act(() => { fireEvent.click(again) })
  await act(async () => { await new Promise((r) => setTimeout(r, 0)) })
}
