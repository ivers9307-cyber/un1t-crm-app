#!/usr/bin/env node
// APPLOOK.1: the staff app's look counter, the phone twin of check:look.
// Counts old hand styling on the staff screens in mobile/ and fails when a
// total rises above its ceiling in .mobile-look.json. Totals may only fall.
//
//   npm run check:mobile-look               check
//   npm run check:mobile-look -- --write    lower the ceiling to today's counts
//   npm run check:mobile-look -- --files    also list the files that hold any

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { MOBILE_CATEGORIES, countMobileSources, isStaffMobileSource, risesAbove } from './lib/mobile-look.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const CEILING = path.join(ROOT, '.mobile-look.json')

const sources = {}
for (const dir of ['mobile/app/(staff)', 'mobile/components']) {
  for (const entry of fs.readdirSync(path.join(ROOT, dir), { recursive: true })) {
    const file = `${dir}/${entry.split(path.sep).join('/')}`
    if (isStaffMobileSource(file)) sources[file] = fs.readFileSync(path.join(ROOT, file), 'utf8')
  }
}
const { totals, files } = countMobileSources(sources)
const ceiling = fs.existsSync(CEILING) ? JSON.parse(fs.readFileSync(CEILING, 'utf8')) : null
const rises = risesAbove(totals, ceiling)
const write = process.argv.includes('--write')

if (process.argv.includes('--files')) {
  for (const [f, c] of Object.entries(files)) console.log(`${Object.values(c).join('\t')}\t${f}`)
}
if (rises.length && !(write && !ceiling)) {
  console.error('Old hand styling went up on the staff app:')
  for (const { category, was, now } of rises) {
    console.error(`  ${MOBILE_CATEGORIES[category].label}: ${was} -> ${now}. Use ${MOBILE_CATEGORIES[category].use}.`)
  }
  console.error('See where: npm run check:mobile-look -- --files')
  process.exit(1)
}
if (write) fs.writeFileSync(CEILING, `${JSON.stringify(totals, null, 2)}\n`)
console.log(`check:mobile-look OK: ${Object.entries(totals).map(([c, n]) => `${MOBILE_CATEGORIES[c].label} ${n}`).join(', ')}.`)
