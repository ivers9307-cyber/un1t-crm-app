// HYGIENE-PII.1 — this repository is PUBLIC, and the Mail audit found real
// people used as test fixtures: a staff member's name, a customer's name and
// work email, the owner's personal domain and mobile number. All of them were
// renamed to fictional stand-ins (Alex Example, Jordan Sample, example.test).
// This guard keeps them out.
//
// Deliberately NARROW: it lists the specific strings the audit identified,
// not "any name". A broad no-names rule would be noise (every fixture has a
// name) and would still miss the next real person. Add to BANNED only when a
// real person / real personal address is found in a fixture again.
//
// Scope is the test-and-fixture surface — `*.test.{js,jsx,mjs}`,
// `*.fixture.*`, `__fixtures__/`, `tests/fixtures/` — across the whole tree
// (mobile/ included, which check:guardrails does not lint), PLUS a short
// list of build/release config files (CONFIG_SURFACE). Non-test source is
// out of scope on purpose: a real staff name in a seed migration or a
// sequence sender is a product fact, not a fixture.
//
// EAS-SECRET.1 (2026-09-05) added CONFIG_SURFACE: `mobile/eas.json` carried
// the owner's personal Apple ID in both iOS submit profiles for months —
// the first cut of this guard explicitly waved it through as "operational
// config, not a fixture". It is operational config, and it is also a
// personal address in a PUBLIC repo. The Apple ID now travels as the
// `EXPO_APPLE_ID` env var at `eas submit` time (eas.json schema: "Your
// Apple ID username (you can also set the `EXPO_APPLE_ID` env variable)"),
// and this list keeps it from coming back — here, in `app.config.js`, or
// in a GitHub workflow. Keep the list SHORT and literal: it is the files
// that are edited by hand at release time, not "all config".
//
// Files come from `git ls-files`, so an untracked scratch file is not a
// finding and CI (a git checkout) sees the same set as a local run.
//
// HYGIENE-PII.2 (2026-12-04) added a second, wider check. Fixtures were
// only half of it: customers' addresses had also been pasted into source
// comments, migration comments, plans and the changelog, often beside a fact
// about the person (opted out, bounced, owes fees). So EVERY tracked text
// file is now scanned for an address at a consumer or university mail
// provider (WEBMAIL_PROVIDERS, UNIVERSITY_DOMAINS), and one fails the run
// unless that exact address is in WEBMAIL_ALLOWLIST: invented addresses,
// each kept because the text is about the provider's name. Write
// `someone@example.test`, or refer to a contact by id. A finding prints the
// file, the line and the domain, never the address. This file never spells a
// real address, in BANNED, in the allowlist or in a test case: that would
// publish it again.

import { describe, it, expect } from 'vitest'
import { execFileSync } from 'node:child_process'
import { readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
// This file names what it bans, so it is the one exemption. It names as little
// as the rule needs: a first name, a company's domain, the shape and last
// four digits of a number. Never a whole name or a whole number.
const SELF = 'tests/fixture-pii.test.js'

export const BANNED = [
  { label: "owner's personal domain / address", re: /richardivers/i },
  // Matched by its shape (an Irish mobile) and its last four digits, so the
  // number itself is not written in this file.
  { label: "owner's mobile number", re: /(?:\+?353[\s-]?|0)8[35679][\s-]?\d{3}[\s-]?7675\b/ },
  { label: 'real staff first name', re: /\bdean\b/i },
  { label: 'real customer first name', re: /\bcaitlin\b/i },
  // Both the plain address and its regex-escaped form (`flogas\.ie`).
  { label: "real customer's work email domain", re: /@flogas\\?\.ie/i },
]

export const isFixturePath = (relPath) =>
  /\.test\.(js|jsx|mjs)$/.test(relPath) ||
  /\.fixture\./.test(relPath) ||
  /(^|\/)__fixtures__\//.test(relPath) ||
  /^tests\/fixtures\//.test(relPath)

// Build/release config that is hand-edited at release time and has already
// carried a personal address once (EAS-SECRET.1). Literal paths + one glob.
export const CONFIG_SURFACE = ['mobile/eas.json', 'mobile/app.config.js']
export const isConfigPath = (relPath) =>
  CONFIG_SURFACE.includes(relPath) || /^\.github\/workflows\/[^/]+\.ya?ml$/.test(relPath)

export const isScannedPath = (relPath) => isFixturePath(relPath) || isConfigPath(relPath)

export function scanText(relPath, text) {
  const findings = []
  const lines = text.split('\n')
  for (let i = 0; i < lines.length; i++) {
    for (const { label, re } of BANNED) {
      if (re.test(lines[i])) findings.push(`${relPath}:${i + 1}  [${label}]`)
    }
  }
  return findings
}

function trackedFiles() {
  return execFileSync('git', ['ls-files', '-z'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
    .split('\0')
    .filter((p) => p && p !== SELF)
}

function trackedFixtureFiles() {
  return trackedFiles().filter(isScannedPath)
}

// ── HYGIENE-PII.2: personal mail addresses, in every tracked text file ──

// Providers whose addresses belong to private people, at any real top-level
// domain (gmail.com, hotmail.ie, live.co.uk), and three universities.
export const WEBMAIL_PROVIDERS = ['gmail', 'googlemail', 'hotmail', 'live', 'icloud', 'me', 'yahoo', 'ymail', 'outlook', 'msn', 'aol', 'proton', 'protonmail', 'eircom']
export const UNIVERSITY_DOMAINS = ['tcd.ie', 'ucd.ie', 'dcu.ie']
// Reserved by RFC 2606/6761: an address there cannot be anybody's.
const RESERVED_TLDS = new Set(['test', 'example', 'invalid', 'localhost'])

// The local part starts with a letter or digit, so a pattern such as
// `[^@]+@gmail\.com` is not read as an address. The domain follows the `@`
// directly, so a Message-ID at `mail.gmail.com` is not one either. A dot may
// be regex-escaped (`gmail\.com`), as in BANNED.
const DOT = String.raw`\\?\.`
const WEBMAIL_RE = new RegExp(
  '[A-Za-z0-9][A-Za-z0-9._%+-]*@(?:' +
    `(?:${WEBMAIL_PROVIDERS.join('|')})${DOT}(?:co${DOT}(?:uk|nz|za|in|jp)|com${DOT}(?:au|br|mx|sg|hk)|[A-Za-z]{2,10})` +
    `|(?:${UNIVERSITY_DOMAINS.map((d) => d.split('.').join(DOT)).join('|')})` +
  ')(?![A-Za-z0-9-])',
  'gi',
)

// Invented addresses, each here deliberately, compared whole and lower-cased.
// Keep it small: a new entry needs the same kind of reason as these.
export const WEBMAIL_ALLOWLIST = new Set([
  // TYPOHINT.1: the typo hint is about the provider's name ("gmial" → "gmail"),
  // so its examples have to be at the real providers.
  'anne@gmail.com', 'anne@gmail.co', 'anne@gmail.ie', 'anne.b@hotmail.com', 'anne@hotmail.ie',
  'anne@outlook.com', 'anne@icloud.com', 'anne@icloud.co', 'anne@yahoo.com', 'anne@tcd.ie',
  // "A bounce clears when the address is corrected": the mistyped provider is the point.
  'real@gmail.com',
  // Invented compose fixtures (case-folding of a provider name) in
  // mobile/lib/mail-compose.test.js, which the scrub could not edit: a change
  // under mobile/ publishes an update to every phone. Move them to
  // example.test with the next mobile change, then delete these two.
  'sarah.obrien@gmail.com', 'niamh.doyle@gmail.com',
])

// A personal value in the executable SQL of an applied, forward-only
// migration cannot be edited out. Exempt that file and line shape only (the
// pattern does not spell the value), with the reason.
export const WEBMAIL_EXEMPT_LINES = [
  {
    file: 'supabase/migrations/551_staff_invite_positive_marker.sql',
    line: /^\s*AND (?:p\.)?email = '[^']+';\s*$/,
    reason: 'executable SQL of an applied migration: a one-off delete of a leftover test account, matched by its address',
  },
]

const LOCKFILE = /(^|\/)(package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?)$/
const MAX_SCANNED_BYTES = 2 * 1024 * 1024

export function scanWebmail(relPath, text) {
  const findings = []
  const exempt = WEBMAIL_EXEMPT_LINES.filter((e) => e.file === relPath)
  const lines = text.split('\n')
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i].includes('@')) continue
    if (exempt.some((e) => e.line.test(lines[i]))) continue
    for (const m of lines[i].matchAll(WEBMAIL_RE)) {
      const address = m[0].replace(/\\/g, '').toLowerCase()
      const domain = address.slice(address.lastIndexOf('@') + 1)
      if (RESERVED_TLDS.has(domain.slice(domain.lastIndexOf('.') + 1))) continue
      if (WEBMAIL_ALLOWLIST.has(address)) continue
      findings.push(`${relPath}:${i + 1}  [personal mail address @${domain}]`)
    }
  }
  return findings
}

// Every tracked text file: not a lockfile, not binary, not over 2 MB.
function* trackedTextFiles() {
  for (const rel of trackedFiles()) {
    if (LOCKFILE.test(rel)) continue
    const abs = path.join(ROOT, rel)
    let text
    try {
      const st = statSync(abs)
      if (!st.isFile() || st.size > MAX_SCANNED_BYTES) continue
      text = readFileSync(abs, 'utf8')
    } catch { continue }
    if (text.includes('\0')) continue
    yield [rel, text]
  }
}

describe('fixture-pii guard — no real people in test fixtures (public repo)', () => {
  it('scopes to the test-and-fixture surface only', () => {
    expect(isFixturePath('src/lib/foo.test.js')).toBe(true)
    expect(isFixturePath('mobile/lib/foo.test.js')).toBe(true)
    expect(isFixturePath('src/components/Foo.test.jsx')).toBe(true)
    expect(isFixturePath('shared/__fixtures__/session-report.fixture.json')).toBe(true)
    expect(isFixturePath('tests/fixtures/bundle-sql-migrations/001.sql')).toBe(true)
    expect(isFixturePath('src/lib/foo.js')).toBe(false)
    expect(isFixturePath('mobile/eas.json')).toBe(false)
    expect(isFixturePath('supabase/migrations/033_master_role.sql')).toBe(false)
  })

  it('also scans the hand-edited release config (EAS-SECRET.1), and nothing else', () => {
    expect(isConfigPath('mobile/eas.json')).toBe(true)
    expect(isConfigPath('mobile/app.config.js')).toBe(true)
    expect(isConfigPath('.github/workflows/eas-update.yml')).toBe(true)
    expect(isConfigPath('.github/workflows/ci.yaml')).toBe(true)
    expect(isConfigPath('mobile/.eas/workflows/release.yml')).toBe(false) // EAS-hosted, not GitHub — add if it ever grows a credential field
    expect(isConfigPath('mobile/package.json')).toBe(false)
    expect(isConfigPath('src/lib/foo.js')).toBe(false)
    expect(isScannedPath('mobile/eas.json')).toBe(true)
    expect(isScannedPath('mobile/lib/foo.test.js')).toBe(true)
    expect(isScannedPath('supabase/migrations/033_master_role.sql')).toBe(false)
  })

  it('fires on each banned string, in both prose and regex-escaped forms', () => {
    expect(scanText('x.test.js', "name: 'Dean Example'")).toHaveLength(1)
    expect(scanText('x.test.js', "requester_name: 'Caitlin Sample'")).toHaveLength(1)
    expect(scanText('x.test.js', "email: 'richard@richardivers.com'")).toHaveLength(1)
    expect(scanText('x.test.js', 'a@flogas.ie')).toHaveLength(1)
    expect(scanText('x.test.js', '/from a\\.b@flogas\\.ie/')).toHaveLength(1)
    expect(scanText('x.test.js', "wa_phone: '353870007675'")).toHaveLength(1)
    expect(scanText('x.test.js', "normalise('+353 87 000 7675')")).toHaveLength(1)
  })

  it('stays quiet on the fictional stand-ins and on words that merely contain a banned name', () => {
    expect(scanText('x.test.js', "name: 'Alex Example', email: 'jordan.sample@example.test'")).toEqual([])
    expect(scanText('x.test.js', "subject: 'Flogas bill for Hatch Street'")).toEqual([]) // a company, not a person
    expect(scanText('x.test.js', 'the deanery; dean_of_faculty; Deane')).toEqual([])
    expect(scanText('x.test.js', 'caitlinesque')).toEqual([])
  })

  it('no tracked test, fixture or release-config file names a real person', () => {
    const findings = []
    for (const rel of trackedFixtureFiles()) {
      let text
      try { text = readFileSync(path.join(ROOT, rel), 'utf8') } catch { continue }
      if (text.includes('\0')) continue // binary fixture (e.g. heic-sample.heic)
      findings.push(...scanText(rel, text))
    }
    expect(findings, `Real people in test fixtures / release config (rename to fictional stand-ins; for eas.json use the EXPO_APPLE_ID env var — see tests/fixture-pii.test.js):\n  ${findings.join('\n  ')}`).toEqual([])
  })
})

describe('personal mail addresses — none in any tracked file (HYGIENE-PII.2)', () => {
  // Built at run time, so this file holds no address the scan would flag.
  const at = (local, domain) => `${local}@${domain}`
  const UNLISTED = at('pat.unlisted', 'gmail.com')

  it('fires on an unlisted address in a comment, a document, a test and a migration comment', () => {
    expect(scanWebmail('src/lib/foo.js', `// four contacts sat in that state, e.g. ${UNLISTED}`))
      .toEqual(['src/lib/foo.js:1  [personal mail address @gmail.com]'])
    expect(scanWebmail('docs/superpowers/plans/x.md', `first line\n| ${at('someone', 'hotmail.co.uk')} | opted out |`))
      .toEqual(['docs/superpowers/plans/x.md:2  [personal mail address @hotmail.co.uk]'])
    expect(scanWebmail('src/lib/foo.test.js', `const row = { email: '${UNLISTED}' }`)).toHaveLength(1)
    expect(scanWebmail('supabase/migrations/999_x.sql', `-- one contact (${at('someone', 'icloud.com')}) bounced`)).toHaveLength(1)
  })

  it('reads every listed provider, the universities, mixed case and a regex-escaped dot', () => {
    for (const provider of WEBMAIL_PROVIDERS) {
      expect(scanWebmail('a.md', at('someone', `${provider}.com`)), provider).toHaveLength(1)
    }
    for (const domain of UNIVERSITY_DOMAINS) {
      expect(scanWebmail('a.md', at('student.name', domain)), domain).toHaveLength(1)
    }
    expect(scanWebmail('a.js', at('Pat.Unlisted', 'Gmail.COM'))).toHaveLength(1)
    expect(scanWebmail('a.js', `/^${at('pat\\.unlisted', 'gmail\\.com')}$/`)).toHaveLength(1)
    expect(scanWebmail('a.md', `${UNLISTED} and ${at('second.person', 'yahoo.ie')}`)).toHaveLength(2)
  })

  it('never prints the address, only where it is and its domain', () => {
    const [finding] = scanWebmail('a.md', UNLISTED)
    expect(finding).not.toContain('pat.unlisted')
    expect(finding).toContain('a.md:1')
  })

  it('stays quiet on reserved domains, on allowlisted addresses and on things that are not addresses', () => {
    expect(scanWebmail('a.js', "email: 'jordan.sample@example.test', other: 'alex@example.com'")).toEqual([])
    expect(scanWebmail('a.js', at('personal.coach', 'gmail.test'))).toEqual([]) // reserved top-level domain
    for (const address of WEBMAIL_ALLOWLIST) {
      expect(scanWebmail('a.test.js', `'${address}' or '${address.toUpperCase()}'`), address).toEqual([])
    }
    expect(scanWebmail('a.js', "const CONSUMER = ['gmail.com', 'hotmail.com', '@gmail.com']")).toEqual([]) // no local part
    expect(scanWebmail('a.js', `Message-ID: <${at('CAabc123', 'mail.gmail.com')}>`)).toEqual([]) // a subdomain is not a mailbox
    expect(scanWebmail('a.js', '/[^@]+@gmail\\.com$/')).toEqual([]) // a pattern, not an address
    expect(scanWebmail('a.js', at('ops', 'un1tdublin.com'))).toEqual([]) // a business domain
  })

  it('keeps the allowlist small, lower-case and made of addresses the scan would otherwise flag', () => {
    expect(WEBMAIL_ALLOWLIST.size).toBeLessThanOrEqual(16)
    for (const address of WEBMAIL_ALLOWLIST) {
      expect(address).toBe(address.toLowerCase())
      const [local, domain] = address.split('@')
      expect(scanWebmail('a.md', at(`x${local}`, domain)), address).toHaveLength(1)
    }
  })

  it('exempts only the named migration line, and that line is still there', () => {
    for (const { file, line, reason } of WEBMAIL_EXEMPT_LINES) {
      expect(reason.length).toBeGreaterThan(20)
      const sql = `  AND p.email = '${UNLISTED}';`
      expect(line.test(sql)).toBe(true)
      expect(scanWebmail(file, sql)).toEqual([])
      expect(scanWebmail('supabase/migrations/999_other.sql', sql)).toHaveLength(1) // another file is not exempt
      expect(scanWebmail(file, `-- a leftover account (${UNLISTED})`)).toHaveLength(1) // nor a comment in the same file
      const text = readFileSync(path.join(ROOT, file), 'utf8')
      expect(text.split('\n').some((l) => line.test(l)), `stale exemption: ${file}`).toBe(true)
    }
  })

  it('no tracked text file holds a personal mail address', () => {
    const findings = []
    for (const [rel, text] of trackedTextFiles()) findings.push(...scanWebmail(rel, text))
    expect(findings, `Personal mail addresses in tracked files. This repository is PUBLIC: use someone@example.test, or refer to the contact by id, and never paste a real address (see tests/fixture-pii.test.js):\n  ${findings.join('\n  ')}`).toEqual([])
  }, 60_000)
})
