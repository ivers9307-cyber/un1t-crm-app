// One call to a host route. Resolves to the answer's `data`. Throws an Error in
// the server's own words when it refused, and a NoAnswer when nothing readable
// came back: then it is not known whether the change went through.
import { changeProblem } from '@/components/money/answers'

export class NoAnswer extends Error {
  constructor() {
    super('No answer came back.')
    this.name = 'NoAnswer'
  }
}

// What withAuth answers when a route threw: it does not say how far it got.
export const CRASHED = 'Something went wrong. Try again.'

/** Judge a reply: `{ res, j }` in, the envelope out. */
export function judge(res, j) {
  if (res.ok && j?.success) return j
  const words = j?.issues?.[0]?.message || j?.error
  if (words && words !== CRASHED) throw new Error(words)
  if (j && !words && res.status < 500) throw new Error(`The server refused this (HTTP ${res.status}).`)
  throw new NoAnswer()
}

export async function send(url, { method = 'POST', body } = {}) {
  const init = body === undefined
    ? { method }
    : { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
  const res = await fetch(url, init)
  const j = await res.json().catch(() => null)
  return judge(res, j).data
}

export async function read(url) {
  const res = await fetch(url)
  const j = await res.json().catch(() => null)
  return judge(res, j).data
}

/** The words for a change that did not end well; `where` says what to look at. */
export const problem = (e, where = 'Reload the page to check before trying again.') =>
  changeProblem(e, `No clear answer came back, so it is not known whether this went through. ${where}`)
