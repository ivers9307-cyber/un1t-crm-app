#!/usr/bin/env node
// CHANGELOG-FILES.1: print the full changelog. New entries live one file per PR
// in docs/changelog/entries/<PR>.md (newest first by PR number); the historical
// table in docs/CHANGELOG.md follows unchanged.
// REPOMOVE.1: PR numbers restarted at #1 on 4 Dec 2026, when this repository
// began as one commit of the old one. The old repository's entries (#1774 to
// #2675) moved, unchanged, to docs/changelog/archive/ and print between the two.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

export const ENTRIES_DIR = 'docs/changelog/entries'
export const ARCHIVE_DIR = 'docs/changelog/archive'
const LEGACY = 'docs/CHANGELOG.md'

export function readEntries(dir = ENTRIES_DIR) {
  return readdirSync(dir)
    .filter((f) => /^\d+\.md$/.test(f))
    .map((f) => ({ pr: Number(f.slice(0, -3)), row: readFileSync(join(dir, f), 'utf8').trim() }))
    .sort((a, b) => b.pr - a.pr)
}

function table(rows) {
  return '| # / PR | Item | Notes |\n|---|------|-------|\n' + rows.join('\n') + (rows.length ? '\n' : '')
}

if (import.meta.url === `file://${process.argv[1]}`) {
  process.stdout.on('error', (e) => { if (e.code === 'EPIPE') process.exit(0); throw e })
  process.stdout.write(`# Changelog (entries from ${ENTRIES_DIR}, newest first)\n\n`)
  process.stdout.write(table(readEntries(ENTRIES_DIR).map((e) => e.row)))
  process.stdout.write('\n---\n\n')
  process.stdout.write(`# Archive: the old repository's entries (${ARCHIVE_DIR}, newest first)\n\n`)
  process.stdout.write('> These PR numbers are PRs on the old repository, ivers9307-cyber/un1t-crm (private, kept as the archive).\n\n')
  process.stdout.write(table(readEntries(ARCHIVE_DIR).map((e) => e.row)))
  process.stdout.write('\n---\n\n')
  process.stdout.write(readFileSync(LEGACY, 'utf8'))
}
