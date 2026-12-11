// HBROW.1 — STAMPED_HEARTBEATS is every cron_heartbeats row the code stamps.
//
// stampHeartbeat() only updates (src/lib/cron-heartbeat.js), so a cron whose row
// was never seeded on live stamps nothing, and nothing watches it: the stale-job
// watchdog and the health check read cron_health, which has no row for it. Twice
// a cron ran unwatched for weeks. In July 2026 four crons had no seed migration
// at all (CRON-HB-AUDIT.1). From October 2026 mia-purchase-intents ran every five
// minutes with no row, because mig 755 was written but never applied. The
// watchdog now names, in its 08:00 digest, every name on STAMPED_HEARTBEATS that
// has no row on live; this file keeps that list equal to what the code stamps, so
// a new cron cannot ship without its name on it.
//
// How names are read: every non-test file under src/ that mentions a heartbeat
// or defineCron, through codeOf in tests/helpers/js-code.js (the TypeScript
// parser's own comment ranges, so a '/*' in a string or in a line comment hides
// nothing), and the first token after `stampHeartbeat(` and after a `heartbeat:`
// key (defineCron's option, an arm, any object handed on to a stamp). A token is
// a string literal, or a constant resolved in its own file or in the module it
// is imported from. Anything else fails "every stamped name resolves", and so do
// the shapes whose name the scan cannot see: a `{ heartbeat }` shorthand outside
// SHORTHAND_ALLOWED, and a stampHeartbeat that is not called by its own name (an
// alias, or the function handed on). Teach the scan a new shape rather than
// leave a name unread.

import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs'
import path from 'node:path'
import { codeOf } from './helpers/js-code.js'
import { STAMPED_HEARTBEATS } from '../src/lib/stamped-heartbeats.js'

const root = path.resolve(import.meta.dirname, '..')
const SRC = path.join(root, 'src')
const vercel = JSON.parse(readFileSync(path.join(root, 'vercel.json'), 'utf8'))

// Routes whose defineCron name is never stamped: each answers `stamp: false` on
// every path and is not scheduled, so it needs no row and stays off the list.
const NEVER_STAMPED = {
  'ad-insights-backfill': 'a one-off backfill, run by hand',
  'health-check': 'the endpoint outside monitors poll; it only reads cron_health',
}

// The stamp itself, and the wrapper that hands on whatever name it is given.
const FORWARDERS = new Set(['src/lib/cron-heartbeat.js', 'src/lib/define-cron.js'])

// Files that may write the `{ heartbeat }` shorthand, whose name the scan cannot
// see, each with the reason. An entry whose file no longer writes it fails, so
// the list only shrinks.
const SHORTHAND_ALLOWED = {
  'src/app/api/cron/contract-reminders/route.js':
    "runArmOnSlot hands on its arm's row name, and both of its callers pass that name as a `heartbeat:` key the scan reads",
}

const toRel = (full) => path.relative(root, full).split(path.sep).join('/')
const isTestFile = (rel) => /\.test\.(js|jsx|mjs|ts|tsx)$/.test(rel) || rel.split('/').includes('__tests__')

function sourceFiles(dir = SRC, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) sourceFiles(full, out)
    else if (/\.(js|jsx|mjs|ts|tsx)$/.test(entry.name) && !isTestFile(toRel(full))) out.push(toRel(full))
  }
  return out
}

// A file with neither word holds no stamp, no heartbeat key and no cron.
const MENTIONS = /heartbeat|defineCron/i

const codeCache = new Map()
function codeIn(rel, text) {
  if (!codeCache.has(rel)) codeCache.set(rel, codeOf(text ?? readFileSync(path.join(root, rel), 'utf8'), rel))
  return codeCache.get(rel)
}

const LITERAL = /^(['"`])([a-z0-9][a-z0-9:_.-]*)\1$/
const IDENTIFIER = /^[A-Za-z_$][\w$]*$/
// `{ heartbeat }` or `, heartbeat }`: a shorthand key, or the same in a
// destructured parameter (never a template's `${heartbeat}`).
const SHORTHAND = /(?<!\$)[{,]\s*heartbeat\s*(?=[,}])/
const IMPORT_LIST = /\bimport\s*\{[^}]*\}\s*from\s*['"][^'"]+['"]/g

function constantIn(code, name) {
  const m = code.match(new RegExp(`(?:^|[\\s;{])(?:export\\s+)?const\\s+${name}\\s*=\\s*(['"\`])([a-z0-9][a-z0-9:_.-]*)\\1`, 'm'))
  return m ? m[2] : null
}

function moduleFile(fromRel, spec) {
  const base = spec.startsWith('@/') ? path.join(SRC, spec.slice(2))
    : spec.startsWith('.') ? path.resolve(root, path.dirname(fromRel), spec)
      : null
  if (!base) return null
  for (const candidate of [base, `${base}.js`, `${base}.mjs`, `${base}.ts`, path.join(base, 'index.js')]) {
    if (existsSync(candidate) && statSync(candidate).isFile()) return toRel(candidate)
  }
  return null
}

function resolveConstant(rel, code, name) {
  const local = constantIn(code, name)
  if (local) return local
  for (const [, names, spec] of code.matchAll(/import\s*\{([^}]*)\}\s*from\s*['"]([^'"]+)['"]/g)) {
    for (const part of names.split(',')) {
      const [imported, alias = imported] = part.trim().split(/\s+as\s+/)
      if (alias !== name) continue
      const mod = moduleFile(rel, spec)
      return mod ? constantIn(codeIn(mod), imported) : null
    }
  }
  return null
}

/** One file's stamps: the row names it names, what it cannot resolve, and whether it writes `{ heartbeat }`. */
function scanCode(rel, code) {
  const names = new Set()
  const unresolved = []
  for (const [, options] of code.matchAll(/\bdefineCron\s*\(\s*\{([^}]*)\}/g)) {
    if (!/\bheartbeat['"]?\s*:/.test(options)) unresolved.push(`${rel}: defineCron({${options}}) names no heartbeat:`)
  }
  // A stampHeartbeat that is not a call by that name (an alias, or the function
  // handed on) stamps a name the scan cannot follow. An import under its own
  // name is blanked first, at the same length.
  const unimported = code.replace(IMPORT_LIST, (list) => list.replace(/\bstampHeartbeat\b(?!\s+as\b)/g, (w) => ' '.repeat(w.length)))
  for (const m of unimported.matchAll(/\bstampHeartbeat\b(?!\s*\()/g)) {
    const at = unimported.slice(m.index, m.index + 48).split('\n')[0].trim()
    unresolved.push(`${rel}: stampHeartbeat is not called by its own name (${at}): call stampHeartbeat(<row name>)`)
  }
  const shorthand = SHORTHAND.test(code)
  if (shorthand && !(rel in SHORTHAND_ALLOWED)) unresolved.push(`${rel}: a { heartbeat } shorthand: write heartbeat: <row name>`)
  const tokens = [
    ...[...code.matchAll(/\bstampHeartbeat\s*\(\s*([^,)\s]+)/g)].map((m) => m[1]),
    ...[...code.matchAll(/\bheartbeat['"]?\s*:\s*([^,}\s]+)/g)].map((m) => m[1]),
  ]
  for (const token of tokens) {
    const literal = token.match(LITERAL)
    const name = literal ? literal[2] : IDENTIFIER.test(token) ? resolveConstant(rel, code, token) : null
    if (name) names.add(name)
    else unresolved.push(`${rel}: ${token}`)
  }
  return { names, unresolved, shorthand }
}

const scanText = (rel, text) => scanCode(rel, codeOf(text, rel))

function scanStampedNames() {
  const names = new Map() // row name -> Set of the files that stamp it
  const unresolved = []
  const shorthandFiles = new Set()
  for (const rel of sourceFiles()) {
    if (FORWARDERS.has(rel)) continue
    const text = readFileSync(path.join(root, rel), 'utf8')
    if (!MENTIONS.test(text)) continue
    const found = scanCode(rel, codeIn(rel, text))
    for (const name of found.names) {
      if (!names.has(name)) names.set(name, new Set())
      names.get(name).add(rel)
    }
    unresolved.push(...found.unresolved)
    if (found.shorthand) shorthandFiles.add(rel)
  }
  return { names, unresolved, shorthandFiles }
}

const { names: stamped, unresolved, shorthandFiles } = scanStampedNames()
const scheduledPaths = vercel.crons.map((c) => c.path)

describe('the scan of what src/ stamps', () => {
  it('every stamped name resolves', () => {
    expect(unresolved, 'name the row with a string, or a constant in the file or the module it is imported from').toEqual([])
  })

  it('reads every shape in use', () => {
    // A literal, a constant in the same file, an imported constant, an arm's
    // constant, and a stamp made from src/lib rather than a route.
    for (const name of ['mia-purchase-intents', 'un1t-online-sync', 'stale-job-watchdog', 'shift-reminders', 'purge-event-page-views']) {
      expect(stamped.has(name), `the scan no longer finds ${name}`).toBe(true)
    }
  })

  it('keeps the shorthand allowlist to files that still write it', () => {
    for (const file of Object.keys(SHORTHAND_ALLOWED)) {
      expect(shorthandFiles.has(file), `${file} no longer writes { heartbeat }: take it off SHORTHAND_ALLOWED`).toBe(true)
    }
  })
})

describe('shapes the scan reads, or refuses', () => {
  const rel = 'src/app/api/cron/example-shape/route.js'

  it("a '/*' inside a line comment does not hide the stamp after it", () => {
    const text = [
      '// shares the /api/cron/* secret',
      "arms.push({ heartbeat: 'example-arm', outcome })",
      '/** a later doc comment */',
      'export const maxDuration = 60',
    ].join('\n')
    expect([...scanText(rel, text).names]).toEqual(['example-arm'])
  })

  it('reads a quoted heartbeat key, and one with a space before its colon', () => {
    const text = "arms.push({ 'heartbeat': 'example-quoted' })\narms.push({ heartbeat : 'example-spaced' })"
    expect([...scanText(rel, text).names].sort()).toEqual(['example-quoted', 'example-spaced'])
  })

  it('refuses the { heartbeat } shorthand, whose name it cannot see', () => {
    const text = 'const heartbeat = pickRow()\narms.push({ heartbeat, outcome })'
    expect(scanText(rel, text).unresolved).toEqual([`${rel}: a { heartbeat } shorthand: write heartbeat: <row name>`])
  })

  it('refuses a stampHeartbeat that is not called by its own name', () => {
    const aliased = "import { stampHeartbeat as stamp } from '@/lib/cron-heartbeat'\nawait stamp('example-aliased')"
    const handedOn = "import { stampHeartbeat } from '@/lib/cron-heartbeat'\nexport async function run(db, { stamp = stampHeartbeat } = {}) { await stamp('example-injected') }"
    for (const text of [aliased, handedOn]) {
      const found = scanText(rel, text)
      expect(found.unresolved).toHaveLength(1)
      expect(found.unresolved[0]).toMatch(/stampHeartbeat is not called by its own name/)
    }
  })

  it('takes a plain import and a direct call as they are', () => {
    const text = "import { stampHeartbeat } from '@/lib/cron-heartbeat'\nawait stampHeartbeat('example-direct', { ok: true })"
    const { names, unresolved: none } = scanText(rel, text)
    expect({ names: [...names], unresolved: none }).toEqual({ names: ['example-direct'], unresolved: [] })
  })
})

describe('STAMPED_HEARTBEATS', () => {
  it('is exactly what the code stamps, less the routes that never stamp', () => {
    const listed = new Set(STAMPED_HEARTBEATS)
    const add = [...stamped.keys()].filter((n) => !(n in NEVER_STAMPED) && !listed.has(n)).sort()
    const remove = STAMPED_HEARTBEATS.filter((n) => !stamped.has(n) || n in NEVER_STAMPED)
    expect({ add, remove }, "add a new cron's row name to src/lib/stamped-heartbeats.js, and take a retired one off").toEqual({ add: [], remove: [] })
  })

  it('is frozen and sorted, with no duplicates', () => {
    expect(Object.isFrozen(STAMPED_HEARTBEATS)).toBe(true)
    expect([...STAMPED_HEARTBEATS]).toEqual([...new Set(STAMPED_HEARTBEATS)].sort())
  })

  it('holds a name for every scheduled cron', () => {
    const listed = new Set(STAMPED_HEARTBEATS)
    const silent = scheduledPaths.filter((p) => {
      const files = [`src/app${p}/route.js`, `src/app${p}/route.ts`]
      return ![...stamped].some(([name, by]) => listed.has(name) && files.some((f) => by.has(f)))
    })
    expect(silent, 'a scheduled cron that stamps no listed row is watched by nothing').toEqual([])
  })

  it('leaves out the routes that never stamp, which stay unscheduled', () => {
    for (const name of Object.keys(NEVER_STAMPED)) {
      expect(scheduledPaths, `${name} is scheduled now: seed its row, stamp it and list it`).not.toContain(`/api/cron/${name}`)
      expect(STAMPED_HEARTBEATS).not.toContain(name)
    }
  })
})
