import { describe, it, expect } from 'vitest'
import { countMobileLook, countMobileSources, isStaffMobileSource, risesAbove } from '../scripts/lib/mobile-look.mjs'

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
  it('ignores comments', () => {
    expect(countMobileLook('// was #94A3B8, text-xs uppercase\n/* text-red-700 */ const a = 1'))
      .toEqual({ colours: 0, palette: 0, tinyText: 0, caps: 0 })
  })
  it('does not count the look\'s own classes', () => {
    expect(countMobileLook('const a = <View className="bg-un1t-surface bg-tone-mint text-tone-rose-ink" />').palette).toBe(0)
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
  it('adds up and reports a rise, and a missing ceiling is a rise', () => {
    const { totals, files } = countMobileSources({ 'mobile/components/A.jsx': 'const a = "#FFFFFF"', 'mobile/app/(member)/b.jsx': 'const a = "#FFFFFF"' })
    expect(totals.colours).toBe(1)
    expect(Object.keys(files)).toEqual(['mobile/components/A.jsx'])
    expect(risesAbove(totals, { colours: 0, palette: 0, tinyText: 0, caps: 0 })).toEqual([{ category: 'colours', was: 0, now: 1 }])
    expect(risesAbove(totals, { colours: 1, palette: 0, tinyText: 0, caps: 0 })).toEqual([])
    expect(risesAbove(totals, null)).toHaveLength(4)
  })
})
