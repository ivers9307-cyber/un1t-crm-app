// BOOKWINDOW.1 — an event's booking window is decided in one file,
// src/lib/event-booking-window.js. An empty closing time means "shuts when the
// event starts", which a reader comparing the column for itself gets wrong (it
// reads empty as "never closes" and a past event keeps taking paid entries).
// This guard fails when any other source file parses either column.
import { describe, it, expect } from 'vitest'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'

const ROOT = join(__dirname, '..')
const RULE = 'src/lib/event-booking-window.js'
const PARSES = /Date\.parse\([^)]*registration_(opens|closes)_at|new Date\([^)]*registration_(opens|closes)_at[^)]*\)\s*[<>]/

function sourceFiles(dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name.startsWith('.')) continue
    const full = join(dir, name)
    if (statSync(full).isDirectory()) sourceFiles(full, out)
    else if (/\.(js|jsx)$/.test(name) && !/\.test\.jsx?$/.test(name)) out.push(full)
  }
  return out
}

describe('the booking window has one rule', () => {
  it('no file but the rule compares registration_opens_at or registration_closes_at', () => {
    const offenders = sourceFiles(join(ROOT, 'src'))
      .map((f) => relative(ROOT, f))
      .filter((f) => f !== RULE && PARSES.test(readFileSync(join(ROOT, f), 'utf8')))
    expect(offenders).toEqual([])
  }, 30_000)
})
