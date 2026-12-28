#!/usr/bin/env node
// APPLOOK: the staff app's look check, the phone twin of check:look. Fails on
// any old hand styling on the staff side of mobile/. The exceptions, each with
// its reason, are EXEMPT in scripts/lib/mobile-look.mjs.
//
//   npm run check:mobile-look

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { EXEMPT, MOBILE_CATEGORIES, findMobileLook, isStaffMobileSource } from './lib/mobile-look.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

const sources = {}
for (const dir of ['mobile/app', 'mobile/components', 'mobile/lib']) {
  for (const entry of fs.readdirSync(path.join(ROOT, dir), { recursive: true })) {
    const file = `${dir}/${entry.split(path.sep).join('/')}`
    if (isStaffMobileSource(file)) sources[file] = fs.readFileSync(path.join(ROOT, file), 'utf8')
  }
}
const found = findMobileLook(sources)
if (found.length) {
  console.error('Old hand styling on the staff app:')
  for (const f of found) {
    const { label, use } = MOBILE_CATEGORIES[f.category]
    console.error(`  ${f.file}:${f.line}  ${f.found}  (${label}). Use ${use}.`)
  }
  process.exit(1)
}
console.log(`check:mobile-look OK: none in ${Object.keys(sources).length} files, ${EXEMPT.length} listed exceptions.`)
