// PUSH-HISTORY.1 — who may touch public.push_notification_log (mig 915).
//
// The table holds what each push showed a person, which can be a customer's
// name or the start of a message. So: ONE writer (recordPushHistory, called by
// sendPush), ONE reader (GET /api/mobile/notifications, the caller's own rows)
// and ONE deleter (the retention cron). The phone never reads it directly.
//
// A source scan: a FLOOR, not proof (it cannot see a name built at runtime).
// Test files may name the table.
import { describe, it, expect } from 'vitest'
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { SCAN_TIMEOUT_MS } from './helpers/scan-timeout.js'
import { stripCommentsOfFile } from './helpers/js-code.js'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const SKIP_DIRS = new Set(['node_modules', 'ios', 'android', 'dist', 'build'])
const SOURCE = /\.(js|jsx|mjs)$/
const TEST = /\.test\.(js|jsx|mjs)$/

const WRITER = 'src/lib/push-history.js'
const SENDER = 'src/lib/push.js'
const READER = 'src/app/api/mobile/notifications/route.js'
const PURGE = 'src/app/api/cron/purge-push-notification-log/route.js'

function walk(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith('.') || SKIP_DIRS.has(entry.name)) continue
    const full = join(dir, entry.name)
    if (entry.isDirectory()) walk(full, out)
    else if (SOURCE.test(entry.name) && !TEST.test(entry.name)) out.push(full)
  }
  return out
}
const rel = (full) => relative(ROOT, full).split(sep).join('/')
const code = (file) => stripCommentsOfFile(join(ROOT, file))
// Files under `dirs` whose CODE (comments blanked) matches `re`. The raw text
// is tested first, so only the handful of candidates is ever parsed.
const filesWith = (re, ...dirs) => dirs.flatMap((d) => walk(join(ROOT, d)))
  .filter((full) => re.test(readFileSync(full, 'utf8')) && re.test(stripCommentsOfFile(full)))
  .map(rel)
  .sort()

describe('push_notification_log has one writer, one reader and one deleter', () => {
  it('only the history module, the read route and the purge cron name the table or its constant', () => {
    const naming = filesWith(/['"`]push_notification_log['"`]|\bPUSH_HISTORY_TABLE\b/, 'src', 'shared', 'scripts')
    expect(naming).toEqual([PURGE, READER, WRITER].sort())
  }, SCAN_TIMEOUT_MS)

  it('the phone never names the table: it reads its history through the route', () => {
    expect(filesWith(/push_notification_log/, 'mobile')).toEqual([])
  }, SCAN_TIMEOUT_MS)

  it('recordPushHistory is called by sendPush and by nothing else', () => {
    const callers = filesWith(/\brecordPushHistory\s*\(/, 'src', 'shared', 'scripts').filter((file) => file !== WRITER)
    expect(callers).toEqual([SENDER])
    // Once, and awaited: a builder that is not awaited never runs.
    expect(code(SENDER).match(/\brecordPushHistory\s*\(/g)).toHaveLength(1)
    expect(code(SENDER)).toMatch(/await recordPushHistory\(/)
  }, SCAN_TIMEOUT_MS)

  it('the history module inserts and does nothing else to the table', () => {
    const c = code(WRITER)
    expect(c.match(/\.insert\(/g)).toHaveLength(1)
    expect(c).not.toMatch(/\.(update|upsert|delete|select)\(/)
  })

  it('the read route only reads, and only the session\'s own rows', () => {
    const c = code(READER)
    expect(c).not.toMatch(/\.(insert|update|upsert|delete)\(/)
    expect(c.match(/\.from\(/g)).toHaveLength(1)
    expect(c).toMatch(/\.eq\(\s*'profile_id'\s*,\s*user\.id\s*\)/)
    // The person is never taken from the request.
    expect(c).not.toMatch(/searchParams\.get\(\s*['"](profile_id|user_id|profileId|userId|id)['"]/)
    expect(c).not.toMatch(/select\(\s*['"]\*['"]/)
  })

  it('the purge cron only reads ids and deletes', () => {
    const c = code(PURGE)
    expect(c).not.toMatch(/\.(insert|update|upsert)\(/)
    expect(c).toMatch(/\.delete\(\)/)
  })
})
