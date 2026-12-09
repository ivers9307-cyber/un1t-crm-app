// AIDOOR.1 — one retry per call, not two.
//
// The door to Claude (src/lib/anthropic.js) retries a rate limit, a server
// error or a dropped connection when a caller passes `retry` in its meta. A
// caller with a retry loop of its own (Mia's, in src/lib/agent/auto-reply.js)
// imports the shared rules from src/lib/anthropic-retry.js instead. A file
// that did both would send three attempts of three attempts: nine calls on a
// day the API is already refusing them.
//
// So: a file that imports the shared retry rules never passes `retry` to the
// door, and every call to Claude goes through the door.
import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'

const SRC = path.resolve(import.meta.dirname, '../src')
const DOOR = 'lib/anthropic.js'
const RULES = 'lib/anthropic-retry.js'

const files = readdirSync(SRC, { recursive: true })
  .map(String)
  .filter((f) => /\.(js|jsx)$/.test(f) && !/\.test\.jsx?$/.test(f) && !f.includes('__mocks__'))
  .map((f) => ({ name: f.split(path.sep).join('/'), src: readFileSync(path.join(SRC, f), 'utf8') }))

const importsRules = (src) => /from\s+['"](?:@\/lib\/|\.\/|\.\.\/)*(?:lib\/)?anthropic-retry(?:\.js)?['"]/.test(src)
const callsDoor = (src) => /\banthropicMessages\(/.test(src)
// `retry:` or a shorthand `retry` handed to the door's meta object.
const passesRetry = (src) => /\bretry\s*:/.test(src)

describe('one retry per call to Claude', () => {
  it('finds the door, the rules and their callers', () => {
    expect(files.some((f) => f.name === DOOR)).toBe(true)
    expect(files.some((f) => f.name === RULES)).toBe(true)
    expect(files.filter((f) => f.name !== DOOR && callsDoor(f.src)).length).toBeGreaterThan(5)
  })

  it('a file with its own retry loop never also asks the door to retry', () => {
    const both = files
      .filter((f) => f.name !== DOOR && importsRules(f.src) && passesRetry(f.src))
      .map((f) => f.name)
    expect(both).toEqual([])
  })

  // Two files keep a loop of their own, because each retries on more than the
  // door can see: Mia's turn (a cut-off answer, a tool error) and the nightly
  // reviewer (an answer cut off by the token limit, or one that cannot be
  // read). Both take "is this status worth another try" from the shared
  // rules, and the test above keeps both from also asking the door to retry.
  it('the loops outside the door that use the shared rules are the two listed', () => {
    const users = files.filter((f) => f.name !== DOOR && importsRules(f.src)).map((f) => f.name).sort()
    expect(users).toEqual(['lib/agent/auto-reply.js', 'lib/agent/review.js'])
  })

  // The Hyrox generator keeps a direct call as the fallback of its injectable
  // caller. Every route and the expand runner pass a caller that goes through
  // the door, so no production path reaches it. Listed so that it stays the
  // only one: a new entry here is the wrong fix.
  const DIRECT_CALL_FALLBACKS = ['lib/hyrox/generate.js']

  it('nothing else calls the Messages API except through the door', () => {
    const direct = files
      .filter((f) => f.name !== DOOR && /api\.anthropic\.com\/v1\/messages/.test(f.src))
      .map((f) => f.name)
    expect(direct).toEqual(DIRECT_CALL_FALLBACKS)
  })

  // A failed call is a row on its own meter (quantity 1, no cost). It moves no
  // cap, allowance or bill only because every reader of the ledger says which
  // meter it is reading.
  it('every reader of usage_events filters on a meter', () => {
    const readers = files.filter((f) => f.name !== 'lib/usage.js' && /from\('usage_events'\)/.test(f.src))
    expect(readers.length).toBeGreaterThan(3)
    expect(readers.filter((f) => !/\.eq\('meter',/.test(f.src)).map((f) => f.name)).toEqual([])
  })

  it('every Hyrox call site hands the generator a caller', () => {
    const sites = files.filter((f) => f.name !== 'lib/hyrox/generate.js' && /\b(generateArc|expandSession)\(/.test(f.src))
    expect(sites.length).toBeGreaterThan(2)
    expect(sites.filter((f) => !/\bcaller\b/.test(f.src)).map((f) => f.name)).toEqual([])
  })
})
