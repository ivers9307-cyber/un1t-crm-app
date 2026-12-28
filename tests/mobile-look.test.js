import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import { EXEMPT, countMobileLook, findMobileLook, isStaffMobileSource } from '../scripts/lib/mobile-look.mjs'

describe('countMobileLook', () => {
  it('counts one of each kind', () => {
    expect(countMobileLook('const a = <Text className="text-[10px] uppercase text-red-700" style={{ color: "#94A3B8" }} />'))
      .toEqual({ colours: 1, palette: 1, tinyText: 1, caps: 1 })
  })
  it('text-xs and a small fontSize are tiny, 13px is not', () => {
    expect(countMobileLook('const a = <Text className="text-xs" style={{ fontSize: 11 }} />').tinyText).toBe(2)
    expect(countMobileLook('const a = <Text className="text-[13px]" style={{ fontSize: 13 }} />').tinyText).toBe(0)
    expect(countMobileLook('const a = { fontSize: 120 }').tinyText).toBe(0)
  })
  it('counts a colour typed as rgb', () => {
    expect(countMobileLook("const a = { backgroundColor: 'rgba(0,0,0,0.45)' }").colours).toBe(1)
  })
  it('ignores comments', () => {
    expect(countMobileLook('// was #94A3B8, text-xs uppercase\n/* text-red-700 */ const a = 1'))
      .toEqual({ colours: 0, palette: 0, tinyText: 0, caps: 0 })
  })
  it('does not count the look\'s own classes', () => {
    expect(countMobileLook('const a = <View className="bg-un1t-surface bg-tone-mint text-tone-rose-ink" />').palette).toBe(0)
  })
  it('counts capitals set in a style, but not a data field called uppercase', () => {
    expect(countMobileLook("const a = { textTransform: 'uppercase' }").caps).toBe(1)
    expect(countMobileLook('const a = { uppercase: !zone.uppercase, b: p?.uppercase }').caps).toBe(0)
  })
})

describe('which files count', () => {
  it('staff screens and parts do, the member side, tests and TV pictures do not', () => {
    expect(isStaffMobileSource('mobile/app/(staff)/approvals.jsx')).toBe(true)
    expect(isStaffMobileSource('mobile/components/ui/Button.jsx')).toBe(true)
    expect(isStaffMobileSource('mobile/app/(member)/live.jsx')).toBe(false)
    expect(isStaffMobileSource('mobile/components/member/HrChart.jsx')).toBe(false)
    expect(isStaffMobileSource('mobile/components/TvTemplateCanvas.jsx')).toBe(false)
    expect(isStaffMobileSource('mobile/components/a.test.jsx')).toBe(false)
  })
  it('the shell and the helpers count too', () => {
    expect(isStaffMobileSource('mobile/app/_layout.jsx')).toBe(true)
    expect(isStaffMobileSource('mobile/lib/ui-styles.js')).toBe(true)
    expect(isStaffMobileSource('mobile/lib/member/theme.js')).toBe(false)
    expect(isStaffMobileSource('src/lib/ui-styles.js')).toBe(false)
  })
})

describe('findMobileLook', () => {
  it('names the file, the line and what was found', () => {
    expect(findMobileLook({ 'mobile/components/A.jsx': 'const a = 1\nconst b = "#FFFFFF"', 'mobile/app/(member)/b.jsx': 'const a = "#FFFFFF"' }))
      .toEqual([{ file: 'mobile/components/A.jsx', line: 2, category: 'colours', found: '#FFFFFF' }])
  })
  it('an exception covers only the kinds it names', () => {
    const source = 'const a = <Text className="text-red-700" style={{ color: "#FFFFFF" }} />'
    expect(findMobileLook({ 'mobile/components/RepsetLoader.jsx': source }).map((f) => f.category)).toEqual(['palette'])
    expect(findMobileLook({ 'mobile/components/TvTemplateCanvas.jsx': source })).toEqual([])
  })
})

describe('the exceptions', () => {
  it.each(EXEMPT.map((e) => [e.path, e]))('%s is there, says why, and still needs it', (path, { reason, kinds }) => {
    expect(fs.existsSync(path)).toBe(true)
    expect(reason).toBeTruthy()
    if (path.endsWith('/')) return
    const counts = countMobileLook(fs.readFileSync(path, 'utf8'))
    if (kinds) for (const kind of kinds) expect(counts[kind], kind).toBeGreaterThan(0)
    else expect(Object.values(counts).some(Boolean)).toBe(true)
  })
})
