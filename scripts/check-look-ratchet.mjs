#!/usr/bin/env node
// LOOK.1: the look ratchet. Run by `npm run check:look`.
//
// Why: the staff CRM redesign replaces hand styling (typed colours, tiny
// text, raw buttons and tables, browser pop-ups, home-made overlays) with the
// shared parts in src/components/ui, screen by screen. Until the last screen
// is done, new work could add hand styling faster than the redesign removes
// it. This counts it and lets each total only go down.
//
// What fails: a category TOTAL above its ceiling in .look-ratchet.json, or a
// staff file the parser cannot read. Moving, renaming or splitting a file does
// not fail while the total holds. A ceiling that is too HIGH is only a note,
// so two pull requests that both remove hand styling need not touch the file.
//
//   npm run check:look                              check
//   npm run check:look -- --write                   lower the ceiling to today's counts
//   npm run check:look -- --write --allow-raise     raise it too (say why in the PR)
//
// What counts, and the list of files that are not staff screens (NOT_STAFF),
// are in scripts/lib/look-ratchet.mjs. It is a floor, not a proof: it cannot
// see a class name built from pieces, or rgb() colours.

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  ceilingProblem, compare, countSources, formatRises, formatTotals, isStaffSource, mayWrite, serialiseCeiling,
} from './lib/look-ratchet.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const CEILING_FILE = '.look-ratchet.json'
const FLAGS = ['--write', '--allow-raise']

function fail(message) {
  console.error(message)
  process.exit(1)
}

function readSources() {
  const sources = {}
  for (const dir of ['src/app', 'src/components']) {
    for (const entry of fs.readdirSync(path.join(ROOT, dir), { recursive: true })) {
      const file = `${dir}/${entry.split(path.sep).join('/')}`
      if (isStaffSource(file)) sources[file] = fs.readFileSync(path.join(ROOT, file), 'utf8')
    }
  }
  return sources
}

function readCeiling() {
  const file = path.join(ROOT, CEILING_FILE)
  if (!fs.existsSync(file)) return null
  let ceiling
  try {
    ceiling = JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch (e) {
    fail(`check:look: ${CEILING_FILE} is not valid JSON (${e.message}). After a merge conflict, take main's copy.`)
  }
  const problem = ceilingProblem(ceiling)
  if (problem) fail(`check:look: ${CEILING_FILE} cannot be used: ${problem}.`)
  return ceiling
}

const args = process.argv.slice(2)
const unknown = args.filter((a) => !FLAGS.includes(a))
if (unknown.length) fail(`check:look: unknown option ${unknown.join(' ')}. Options: ${FLAGS.join(', ')}.`)
const write = args.includes('--write')
const allowRaise = args.includes('--allow-raise')
if (allowRaise && !write) fail('check:look: --allow-raise only works together with --write.')

const ceiling = readCeiling()
const current = countSources(readSources())
if (current.errors.length) fail(`check:look could not parse:\n  ${current.errors.join('\n  ')}`)

if (write) {
  if (!mayWrite(current, ceiling, { allowRaise })) {
    fail(`${formatRises(compare(current, ceiling).rises)}\n\nThe ceiling was NOT changed. If the rise is deliberate, add --allow-raise and say why in the pull request.`)
  }
  fs.writeFileSync(path.join(ROOT, CEILING_FILE), serialiseCeiling(current))
  console.log(`check:look: wrote ${CEILING_FILE} from ${current.scanned} staff files.\n${formatTotals(current.totals)}`)
} else {
  if (!ceiling) fail(`check:look: ${CEILING_FILE} is missing. Create it with: npm run check:look -- --write`)
  const { rises, lowerable } = compare(current, ceiling)
  if (rises.length) fail(formatRises(rises))
  console.log(`check:look OK: ${current.scanned} staff files, no total above its ceiling.\n${formatTotals(current.totals)}`)
  if (lowerable.length) {
    console.log(`Note: the ceiling can come down (${lowerable.map((l) => `${l.category} ${l.was} -> ${l.now}`).join(', ')}). When convenient: npm run check:look -- --write`)
  }
}
