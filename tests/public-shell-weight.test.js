// PERF.6 — AppShell is on every page, public ones included, so whatever it
// imports statically every visitor downloads. The staff shell and what only it
// renders stay behind next/dynamic.
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { staticImportsOf } from './_static-imports.js'

const source = readFileSync('src/components/AppShell.jsx', 'utf8')

// Exactly what AppShell imports. Anything added here is downloaded by every
// public visitor; staff-only things belong in StaffShell.jsx.
const ALLOWED = ['next/navigation', 'react', 'next/dynamic', '@/lib/page-slug']

describe('public shell weight', () => {
  it('AppShell statically imports only what a public page needs', () => {
    expect(staticImportsOf(source).sort()).toEqual([...ALLOWED].sort())
  })

  it('AppShell reaches StaffShell only through next/dynamic', () => {
    expect(source).toMatch(/dynamic\(\s*\(\)\s*=>\s*import\(['"]\.\/StaffShell['"]\)/)
    expect(staticImportsOf(source)).not.toContain('./StaffShell')
  })
})
