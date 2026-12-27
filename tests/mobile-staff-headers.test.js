import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

// APPLOOK.1: every staff page has one header, drawn by StaffStackHeader (or
// StaffTabHeader on the tabs) from the title the screen already sets.
const ROOT = 'mobile/app/(staff)'
const files = fs.readdirSync(ROOT, { recursive: true }).map((f) => path.posix.join(ROOT, f)).filter((f) => f.endsWith('.jsx'))
const layouts = files.filter((f) => f.endsWith('/_layout.jsx') && !/\((tabs|auth)\)/.test(f))

describe('staff headers', () => {
  it('found the layouts', () => expect(layouts.length).toBeGreaterThan(25))
  it.each(layouts)('%s uses the shared stack header', (f) => {
    expect(fs.readFileSync(f, 'utf8')).toMatch(/\.\.\.staff(Stack|Chat)Options/)
  })
  it('the tabs use the shared tab header', () => {
    expect(fs.readFileSync(`${ROOT}/(tabs)/_layout.jsx`, 'utf8')).toMatch(/header: \(props\) => <StaffTabHeader/)
  })
  it('no screen colours or styles its own header', () => {
    const wrong = files.filter((f) => /header(Style|TintColor|TitleStyle)\s*:|<BackHeaderLeft[^>]*\btint=/.test(fs.readFileSync(f, 'utf8')))
    expect(wrong).toEqual([])
  })
})
