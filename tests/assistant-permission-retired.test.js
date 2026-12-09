// ASSISTRETIRE.2 — the `assistant` permission is gone.
//
// ASSISTRETIRE.1 removed the in-app staff assistant (the bubble on the web,
// the screen on the phone, its route). Its permission key stayed for one
// release so that removing the feature and removing the key were two separate
// deploys. This file pins the second half: nothing offers the key, nothing
// defaults it, nothing asks for it, and the SQL mirror of the bundle map is
// reseeded without it.

import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import path from 'node:path'
import {
  WEB_PERMISSIONS,
  MOBILE_PERMISSIONS,
  WEB_PERMISSION_KEYS,
  MOBILE_PERMISSION_KEYS,
  DEFAULT_WEB_PERMISSIONS_BY_ROLE,
  DEFAULT_MOBILE_PERMISSIONS_BY_ROLE,
  CROSS_PLATFORM_KEYS,
  resolvePermission,
  sanitizePermissionsBlob,
} from '../shared/permissions.js'
import { KEY_BUNDLES } from '../shared/permission-bundles.js'
import { USAGE_FEATURES, isUsageFeature, featureForWebPath, featureForPhonePath } from '../shared/usage-features.js'

const ROOT = process.cwd()
const KEY = 'assistant'

describe('the assistant key is offered nowhere', () => {
  it('is not a web or a phone permission', () => {
    expect(WEB_PERMISSIONS.map((p) => p.key)).not.toContain(KEY)
    expect(MOBILE_PERMISSIONS.map((p) => p.key)).not.toContain(KEY)
    expect(WEB_PERMISSION_KEYS).not.toContain(KEY)
    expect(MOBILE_PERMISSION_KEYS).not.toContain(KEY)
    expect(CROSS_PLATFORM_KEYS).not.toContain(KEY)
  })

  it('no phone permission points at it as its web twin', () => {
    expect(MOBILE_PERMISSIONS.filter((p) => p.webEquivalent === KEY)).toEqual([])
  })

  it('no role defaults it, on or off, on either platform', () => {
    for (const [role, defaults] of Object.entries(DEFAULT_WEB_PERMISSIONS_BY_ROLE)) {
      expect(Object.keys(defaults), `web ${role}`).not.toContain(KEY)
    }
    for (const [role, defaults] of Object.entries(DEFAULT_MOBILE_PERMISSIONS_BY_ROLE)) {
      expect(Object.keys(defaults), `phone ${role}`).not.toContain(KEY)
    }
  })

  it('is in no bundle', () => {
    expect(Object.keys(KEY_BUNDLES)).not.toContain(KEY)
  })

  it('is not a usage feature, and its old path is filed under Other', () => {
    expect(USAGE_FEATURES.map((f) => f.key)).not.toContain(KEY)
    expect(isUsageFeature(KEY)).toBe(false)
    expect(featureForWebPath('/assistant')).toBe('other')
    expect(featureForPhonePath('/assistant')).toBe('other')
  })

  it('"Connect an Agent" no longer explains itself against a chat that is gone', () => {
    const entry = WEB_PERMISSIONS.find((p) => p.key === 'mcp_access')
    expect(entry.hint).toBe('Connect Claude or another MCP client to the CRM as yourself.')
  })
})

describe('a flag left in a stored blob does nothing', () => {
  it('is dropped when a blob is saved', () => {
    const clean = sanitizePermissionsBlob({ assistant: true, contacts: true, mobile: { assistant: true, contacts: true } })
    expect(clean).toEqual({ contacts: true, mobile: { contacts: true } })
  })

  it('no role holds it by default', () => {
    for (const role of ['owner', 'manager', 'head_coach', 'staff']) {
      expect(resolvePermission({
        role, location: { features: {} }, permissions: null, defaults: DEFAULT_WEB_PERMISSIONS_BY_ROLE, key: KEY,
      }), role).toBe(false)
      expect(resolvePermission({
        role, location: { features: {} }, permissions: null, defaults: DEFAULT_MOBILE_PERMISSIONS_BY_ROLE, key: KEY,
      }), role).toBe(false)
    }
  })
})

// ── Nothing asks for it ────────────────────────────────────────────────────

function sourceFiles(dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name.startsWith('.')) continue
    const full = path.join(dir, name)
    if (statSync(full).isDirectory()) sourceFiles(full, out)
    else if (/\.(js|jsx|mjs|ts|tsx)$/.test(name) && !/\.(test|spec)\./.test(name)) out.push(full)
  }
  return out
}

describe('nothing asks for the assistant permission', () => {
  // A permission check names its key as the last string argument. The model
  // role 'assistant' (Anthropic messages) never appears inside one of these.
  const CHECK = /\b(hasPermission\w*|canMobile|canWeb|can|resolvePermission|requirePermission|permission\s*:)\s*\(?[^)\n]*['"`]assistant['"`]/
  for (const top of ['src', 'mobile', 'shared']) {
    it(`in ${top}/`, () => {
      const hits = []
      for (const file of sourceFiles(path.join(ROOT, top))) {
        readFileSync(file, 'utf8').split('\n').forEach((line, i) => {
          if (CHECK.test(line)) hits.push(`${path.relative(ROOT, file)}:${i + 1}`)
        })
      }
      expect(hits).toEqual([])
    })
  }
})

// ── The SQL mirror ─────────────────────────────────────────────────────────

const MIGRATIONS = path.join(ROOT, 'supabase', 'migrations')
const SEED = /INSERT INTO private\.permission_key_bundles/

function latestSeedMigration() {
  const files = readdirSync(MIGRATIONS).filter((f) => f.endsWith('.sql'))
    .sort((a, b) => parseInt(a, 10) - parseInt(b, 10))
  let latest = null
  for (const file of files) {
    const sql = readFileSync(path.join(MIGRATIONS, file), 'utf8')
    if (SEED.test(sql)) latest = { file, sql }
  }
  return latest
}

// The statements only, so a word in a comment is never read as SQL.
const statements = (sql) => sql.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n')

describe('the bundle table is reseeded without the key', () => {
  const latest = latestSeedMigration()
  const body = statements(latest.sql)

  it('the newest seed has no assistant row and still has mcp_access', () => {
    expect(body).not.toMatch(/\('assistant',/)
    expect(body).toMatch(/\('mcp_access', 'bundle_sales'\)/)
  })

  it('empties and refills the table in one transaction (an empty table fails open)', () => {
    const begin = body.indexOf('BEGIN;')
    const truncate = body.indexOf('TRUNCATE private.permission_key_bundles;')
    const insert = body.search(SEED)
    const commit = body.lastIndexOf('COMMIT;')
    expect(begin).toBeGreaterThan(-1)
    expect(truncate).toBeGreaterThan(begin)
    expect(insert).toBeGreaterThan(truncate)
    expect(commit).toBeGreaterThan(insert)
  })

  it('marks the two spend-cap columns and their function deprecated, and drops nothing', () => {
    expect(body).toMatch(/COMMENT ON COLUMN public\.org_settings\.assistant_hard_cap_cents IS\s+'DEPRECATED/)
    expect(body).toMatch(/COMMENT ON COLUMN public\.org_settings\.assistant_cap_notice_month IS\s+'DEPRECATED/)
    expect(body).toMatch(/COMMENT ON FUNCTION public\.org_assistant_spend_month_cents\([^)]*\) IS\s+'DEPRECATED/)
    expect(body).not.toMatch(/\bDROP\b/i)
    expect(body).not.toMatch(/\bDELETE\b/i)
  })

  it('does not touch what people were granted: no profile or studio row is updated', () => {
    expect(body).not.toMatch(/\bUPDATE\b/i)
  })
})
