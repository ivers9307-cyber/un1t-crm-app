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
  // Home and More draw their own dark green top, so they have no tab header.
  it('Home draws the top block, with the staff/member switcher on it', () => {
    const layout = fs.readFileSync(`${ROOT}/(tabs)/_layout.jsx`, 'utf8')
    expect(layout).toMatch(/name="index"\s+options=\{\{\s+title: 'Home',\s+headerShown: false/)
    // Every state: profile failed, profile loading, features off, and the page.
    expect(fs.readFileSync(`${ROOT}/(tabs)/index.jsx`, 'utf8').match(/<StaffTopBlock/g)).toHaveLength(4)
    expect(fs.readFileSync('mobile/components/StaffTopBlock.jsx', 'utf8')).toMatch(/<IdentitySwitcher side="staff" onDark \/>/)
  })
  it('More draws the top block too, also while the profile loads', () => {
    expect(fs.readFileSync(`${ROOT}/(tabs)/_layout.jsx`, 'utf8')).toMatch(/name="more"\s+options=\{\{\s+title: 'More',\s+headerShown: false/)
    expect(fs.readFileSync(`${ROOT}/(tabs)/more.jsx`, 'utf8').match(/<StaffTopBlock/g)).toHaveLength(2)
  })
  // A banner above the tabs has already left the space under the status bar.
  it.each(['StaffTabHeader', 'StaffStackHeader', 'StaffTopBlock'])('%s asks useTopInset for its top space', (name) => {
    const code = fs.readFileSync(`mobile/components/${name}.jsx`, 'utf8')
    expect(code).toMatch(/const top = useTopInset\(\)/)
    expect(code).not.toMatch(/insets\.top/)
  })
  it.each(['ImpersonateBanner', 'PendingContractsBanner'])('%s reports whether it is showing', (name) => {
    const code = fs.readFileSync(`mobile/components/${name}.jsx`, 'utf8')
    expect(code).toMatch(/useReportBanner\(/)
  })
  it('no screen colours or styles its own header', () => {
    const wrong = files.filter((f) => /header(Style|TintColor|TitleStyle)\s*:|<BackHeaderLeft[^>]*\btint=/.test(fs.readFileSync(f, 'utf8')))
    expect(wrong).toEqual([])
  })
  it('a page with nothing under it still has a back link (opened from a notification)', () => {
    const header = fs.readFileSync('mobile/components/StaffStackHeader.jsx', 'utf8')
    expect(header).toMatch(/: <BackHeaderLeft label=/)
    expect(header).not.toMatch(/back \? <BackHeaderLeft/)
  })

  // The shared header takes up space, so a page starts below it. Adding its
  // height again lifts the message box off the keyboard by the same amount.
  it('no screen adds the header height to its keyboard offset', () => {
    expect(files.filter((f) => /useHeaderHeight|keyboardVerticalOffset/.test(fs.readFileSync(f, 'utf8')))).toEqual([])
  })
})

describe('sheets', () => {
  // A page that sets its own `presentation` while it has a header is drawn
  // again, loses the setting, and loops until it crashes (seen on Compose).
  it('only a _layout says that a page is a sheet', () => {
    const wrong = fs.readdirSync('mobile/app/(staff)', { recursive: true })
      .filter((f) => f.endsWith('.jsx') && !f.endsWith('_layout.jsx'))
      .filter((f) => /\bpresentation:/.test(fs.readFileSync(path.join('mobile/app/(staff)', f), 'utf8')))
    expect(wrong).toEqual([])
  })
})
