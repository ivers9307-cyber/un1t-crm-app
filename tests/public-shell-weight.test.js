// PERF.6 — AppShell is on every page, public ones included, so whatever it
// imports statically every visitor downloads. The staff shell and what only it
// renders stay behind next/dynamic.
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { staticImportsOf } from './_static-imports.js'

const source = readFileSync('src/components/AppShell.jsx', 'utf8')

const STAFF_ONLY = ['./Sidebar', './CommandPalette', './account/AccountShell', './platform/PlatformShell',
  './ImpersonationBanner', './SupportBanner', './PendingContractsAlert', './UsageTracker',
  '@/lib/supabase', '@vercel/speed-insights/next', '@vercel/analytics/next']

describe('public shell weight', () => {
  it('AppShell statically imports nothing a public page does not render', () => {
    const imports = staticImportsOf(source)
    expect(imports).toContain('next/navigation')
    for (const spec of STAFF_ONLY) expect(imports).not.toContain(spec)
  })

  it('AppShell reaches StaffShell only through next/dynamic', () => {
    expect(source).toMatch(/dynamic\(\s*\(\)\s*=>\s*import\(['"]\.\/StaffShell['"]\)/)
    expect(staticImportsOf(source)).not.toContain('./StaffShell')
  })
})
