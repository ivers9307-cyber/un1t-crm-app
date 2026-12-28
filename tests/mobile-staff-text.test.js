import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { staffInputClasses, staffTextClasses } from '../mobile/lib/ui-styles.js'

describe('staffTextClasses', () => {
  it.each([
    [undefined, 'font-body'],
    ['text-base font-normal', 'text-base font-body'],
    ['text-base font-medium mt-1', 'text-base mt-1 font-body-medium'],
    ['font-semibold text-un1t-text', 'text-un1t-text font-body-semibold'],
    ['font-bold', 'font-body-bold'],
    ['font-extrabold', 'font-body-bold'],
    ['font-medium font-bold', 'font-body-bold'],
    ['font-mono text-sm', 'font-mono text-sm'],
  ])('%s -> %s', (given, want) => expect(staffTextClasses(given)).toBe(want))
  it('nested text keeps its parent\'s weight unless it has one', () => {
    expect(staffTextClasses('text-un1t-subtle', { nested: true })).toBe('text-un1t-subtle')
    expect(staffTextClasses('font-bold', { nested: true })).toBe('font-body-bold')
  })
})

describe('staffInputClasses', () => {
  it.each([
    [undefined, 'text-[16px] font-body'],
    ['text-row flex-1', 'text-row flex-1 font-body'],
    ['flex-1 text-un1t-text', 'text-[16px] flex-1 text-un1t-text font-body'],
    ['text-sm text-un1t-text', 'text-sm text-un1t-text font-body'],
    ['text-[15px]', 'text-[15px] font-body'],
    ['text-2xl font-bold', 'text-2xl font-body-bold'],
  ])('%s -> %s', (given, want) => expect(staffInputClasses(given)).toBe(want))
})

// Files that keep React Native's own text, each for a reason.
const OWN_TEXT = new Set([
  'mobile/components/ui/Text.jsx', // the wrapper itself
  'mobile/components/RootErrorBoundary.jsx', // must draw even when fonts failed
  'mobile/components/RepsetLoader.jsx', // shared with the member side
  'mobile/components/IdentitySwitcher.jsx', // shared with the member side
  'mobile/components/TvTemplateCanvas.jsx', // draws the TV's own fonts
  'mobile/components/HyroxBoardRN.jsx', // draws the TV board
])

describe('staff screens draw text through components/ui/Text', () => {
  const files = ['mobile/app/(staff)', 'mobile/components'].flatMap((dir) =>
    fs.readdirSync(dir, { recursive: true }).map((f) => path.posix.join(dir, f)))
    .filter((f) => f.endsWith('.jsx') && !f.startsWith('mobile/components/member/') && !OWN_TEXT.has(f))
  it('found the staff files', () => expect(files.length).toBeGreaterThan(120))
  it('none imports Text or TextInput from react-native', () => {
    const wrong = files.filter((f) => [...fs.readFileSync(f, 'utf8').matchAll(/import\s*\{([^}]*)\}\s*from 'react-native'/g)]
      .some((m) => /\bText(Input)?\b/.test(m[1])))
    expect(wrong).toEqual([])
  })
  // Both can be on screen before Figtree is; without this iOS cut the last letter off their titles.
  it('the lock and PIN screens draw their words again once the font is in', () => {
    for (const f of ['LockScreen', 'StudioPinPad']) {
      expect(fs.readFileSync(`mobile/components/${f}.jsx`, 'utf8')).toMatch(/key=\{fontLoaded \?/)
    }
  })
  // text-base and text-lg draw at 14 and 15.75 in this app: smaller than the detail under a title.
  it('titles use the staff sizes, text-row and text-section', () => {
    const wrong = [...files, 'mobile/lib/biometric-lock.jsx', 'mobile/lib/ui-styles.js']
      .filter((f) => /\btext-(base|lg)\b(?!\|)/.test(fs.readFileSync(f, 'utf8')))
    expect(wrong).toEqual([])
  })
  // iOS puts a line height's spare room above the letters, so text-row sits low in a one-line box.
  it('no one-line text box sets a line height', () => {
    const boxes = (f) => fs.readFileSync(f, 'utf8').match(/<TextInput\b[\s\S]*?\/>/g) || []
    const wrong = files.filter((f) => boxes(f).some((b) => !/\bmultiline\b/.test(b) && /\btext-(xs|sm|base|lg|xl|row|section)\b/.test(b)))
    expect(wrong).toEqual([])
  })
  // With no options a date prints as 28/12/2026 or 12/28/2026, whichever the phone is set to.
  it('none prints a date as numbers', () => {
    const wrong = files.filter((f) => /new Date\([^)]*\)\.toLocale(Date|Time)?String\(\)/.test(fs.readFileSync(f, 'utf8')))
    expect(wrong).toEqual([])
  })
})
