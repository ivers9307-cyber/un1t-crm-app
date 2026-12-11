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
// How names are read: every non-test file under src/, comments stripped, and the
// first token after `stampHeartbeat(` and after `heartbeat:` (defineCron's option,
// an arm, any object handed on to a stamp). A token is a string literal, or a
// constant resolved in its own file or in the module it is imported from.
// Anything else fails "every stamped name resolves": teach the scan the new shape
// rather than leave a name unread.

import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs'
import path from 'node:path'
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

// Block comments, then line comments. A `//` right after `:` or a quote stays
// (a URL, or a string that starts with one).
const stripComments = (code) => code.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1')

const codeCache = new Map()
function codeOf(rel) {
  if (!codeCache.has(rel)) codeCache.set(rel, stripComments(readFileSync(path.join(root, rel), 'utf8')))
  return codeCache.get(rel)
}

const LITERAL = /^(['"`])([a-z0-9][a-z0-9:_.-]*)\1$/
const IDENTIFIER = /^[A-Za-z_$][\w$]*$/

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

function resolveConstant(rel, name) {
  const code = codeOf(rel)
  const local = constantIn(code, name)
  if (local) return local
  for (const [, names, spec] of code.matchAll(/import\s*\{([^}]*)\}\s*from\s*['"]([^'"]+)['"]/g)) {
    for (const part of names.split(',')) {
      const [imported, alias = imported] = part.trim().split(/\s+as\s+/)
      if (alias !== name) continue
      const mod = moduleFile(rel, spec)
      return mod ? constantIn(codeOf(mod), imported) : null
    }
  }
  return null
}

function scanStampedNames() {
  const names = new Map() // row name -> Set of the files that stamp it
  const unresolved = []
  for (const rel of sourceFiles()) {
    if (FORWARDERS.has(rel)) continue
    const code = codeOf(rel)
    for (const [, options] of code.matchAll(/\bdefineCron\(\s*\{([^}]*)\}/g)) {
      if (!/\bheartbeat:/.test(options)) unresolved.push(`${rel}: defineCron({${options}}) names no heartbeat:`)
    }
    const tokens = [
      ...[...code.matchAll(/\bstampHeartbeat\(\s*([^,)\s]+)/g)].map((m) => m[1]),
      ...[...code.matchAll(/\bheartbeat:\s*([^,}\s]+)/g)].map((m) => m[1]),
    ]
    for (const token of tokens) {
      const literal = token.match(LITERAL)
      const name = literal ? literal[2] : IDENTIFIER.test(token) ? resolveConstant(rel, token) : null
      if (!name) {
        unresolved.push(`${rel}: ${token}`)
        continue
      }
      if (!names.has(name)) names.set(name, new Set())
      names.get(name).add(rel)
    }
  }
  return { names, unresolved }
}

const { names: stamped, unresolved } = scanStampedNames()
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
