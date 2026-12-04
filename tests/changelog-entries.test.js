// CHANGELOG-FILES.1: one file per PR under docs/changelog/entries, so no two
// PRs edit the same file (GitHub ignores merge=union, and every merge used to
// make the other open PRs conflict on docs/CHANGELOG.md).
// REPOMOVE.1: PR numbers restarted at #1 on 4 Dec 2026; the old repository's
// entries are frozen in docs/changelog/archive and print after the new ones.
import { describe, it, expect } from 'vitest'
import { execFileSync } from 'node:child_process'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { readEntries, ENTRIES_DIR, ARCHIVE_DIR } from '../scripts/changelog.mjs'

for (const DIR of [ENTRIES_DIR, ARCHIVE_DIR]) {
  describe(`changelog entries in ${DIR}`, () => {
    const files = readdirSync(DIR).filter((f) => f !== 'README.md')

    it('every entry file is named <PR number>.md', () => {
      for (const f of files) expect(f, f).toMatch(/^\d+\.md$/)
    })

    it('every entry is exactly one table row keyed by its own PR number', () => {
      for (const f of files) {
        const lines = readFileSync(join(DIR, f), 'utf8').split('\n').filter((l) => l.trim() !== '')
        expect(lines.length, `${f}: one row`).toBe(1)
        const pr = f.replace(/\.md$/, '')
        expect(lines[0], f).toMatch(new RegExp(`^\\| #${pr} \\| .+ \\| .+ \\|$`))
      }
    })

    it('the reader lists entries newest first', () => {
      const prs = readEntries(DIR).map((e) => e.pr)
      expect(prs).toEqual([...prs].sort((a, b) => b - a))
    })
  })
}

describe('the changelog archive (REPOMOVE.1)', () => {
  it('is frozen: exactly the old repository\'s 761 entries, #1774 to #2675', () => {
    const prs = readEntries(ARCHIVE_DIR).map((e) => e.pr)
    expect(prs.length).toBe(761)
    expect(prs[0]).toBe(2675)
    expect(prs[prs.length - 1]).toBe(1774)
  })

  it('prints after the new entries and before the frozen table', () => {
    const out = execFileSync(process.execPath, ['scripts/changelog.mjs'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
    const entries = out.indexOf(`entries from ${ENTRIES_DIR}`)
    const archive = out.indexOf(`entries (${ARCHIVE_DIR}`)
    const legacy = out.indexOf('# Changelog — shipped work')
    expect(entries).toBeGreaterThanOrEqual(0)
    expect(archive).toBeGreaterThan(entries)
    expect(legacy).toBeGreaterThan(archive)
    expect(out.indexOf('| #2675 |')).toBeGreaterThan(archive)
  })
})
