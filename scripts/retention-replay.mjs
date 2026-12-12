// scripts/retention-replay.mjs
// RETAIN.5: replay the candidate warning signs against the stored daily member record
// of ONE studio and write a markdown report. Read-only: it never writes to the database.
// Counts, rates and dates only: no contact id and no person's name is printed or written.
//
//   node scripts/retention-replay.mjs --location <id> [--out <path>]
//
// Needs NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in the environment.
// Default report path: docs/superpowers/reports/<today>-retention-replay-<studio>.md
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { createClient } from '@supabase/supabase-js'
import { FOLLOW_DAYS, replay, renderReport } from '../src/lib/retention/replay.js'
import { readReplayInput } from '../src/lib/retention/replay-read.js'

function fail(message) {
  console.error(message)
  process.exit(1)
}

function argOf(name) {
  const i = process.argv.indexOf(name)
  return i === -1 ? null : (process.argv[i + 1] ?? null)
}

const locationId = argOf('--location')
if (!locationId) fail('--location is required')
const url = process.env.NEXT_PUBLIC_SUPABASE_URL
const key = process.env.SUPABASE_SERVICE_ROLE_KEY
if (!url) fail('NEXT_PUBLIC_SUPABASE_URL is not set')
if (!key) fail('SUPABASE_SERVICE_ROLE_KEY is not set')

const db = createClient(url, key)

const { data: studio, error: studioError } = await db.from('locations').select('id, name').eq('id', locationId).maybeSingle()
if (studioError) fail(`read of locations failed: ${studioError.message}`)
if (!studio) fail('no studio has that id')

let input
try {
  input = await readReplayInput(db, locationId)
} catch (e) {
  fail(`read failed: ${e instanceof Error ? e.message : String(e)}`)
}

const result = replay(input)
// A Monday is judged when it is an ok day and the record runs through day FOLLOW_DAYS + 1 after it.
if (result.mondays.length === 0) fail(`no ok Monday has record through day ${FOLLOW_DAYS + 1} after it`)

const generatedOn = new Date().toISOString().slice(0, 10)
const markdown = renderReport(result, { studioName: studio.name, generatedOn })
const slug = String(studio.name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
const out = argOf('--out') ?? path.join('docs', 'superpowers', 'reports', `${generatedOn}-retention-replay-${slug}.md`)
mkdirSync(path.dirname(out), { recursive: true })
writeFileSync(out, markdown)

console.log(`database host: ${new URL(url).hostname}`)
console.log(`studio: ${studio.id}`)
console.log(`report written: ${out}`)
console.log('')
// The warning-signs table only (section 4): the lines of the table that follow its heading.
const lines = markdown.split('\n')
const start = lines.indexOf('## The warning signs')
const tableStart = lines.findIndex((l, i) => i > start && l.startsWith('|'))
const tableEnd = lines.findIndex((l, i) => i > tableStart && !l.startsWith('|'))
console.log(lines.slice(tableStart, tableEnd === -1 ? lines.length : tableEnd).join('\n'))
