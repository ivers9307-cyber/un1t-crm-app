// PUSH-HISTORY.1 — the phone's Notifications screen. There is no RN component
// test runner and the app cannot be run here, so the decisions live in tested
// pure code (mobile/lib/notifications-api.js: the call; notification-history.js:
// the days, the times, the paging merge; notification-side.js: openNotification
// and notificationOpens) and this pins the screen's use of it:
//   - it imports only mobile-local modules, packages and the shared/ seam;
//   - it reaches the API only through notifications-api (so through api():
//     never a hand-built header, never a fetch of its own, never the table);
//   - a tapped row goes through openNotification, the SAME function the root
//     layout runs for a tapped push: the screen holds no routing of its own;
//   - it names no time zone (the days and times are the viewer's);
//   - every pressable says what it is to a screen reader;
//   - the More tile is there for every signed-in staff member, behind no
//     permission key, and the stack registers the folder.
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, it, expect } from 'vitest'
import { stripComments } from './helpers/js-code.js'
import { MOBILE_NAV_FEATURES } from '../shared/mobile-nav.js'
import { MOBILE_PERMISSIONS, WEB_PERMISSIONS } from '../shared/permissions.js'

const ROOT = path.resolve(import.meta.dirname, '..')
const read = (rel) => stripComments(readFileSync(path.join(ROOT, rel), 'utf8'), path.basename(rel))

const SCREEN = read('mobile/app/(staff)/notifications/index.jsx')
const STACK = read('mobile/app/(staff)/notifications/_layout.jsx')
const ROOT_LAYOUT = read('mobile/app/_layout.jsx')
const STAFF_LAYOUT = read('mobile/app/(staff)/_layout.jsx')
const MORE = read('mobile/app/(staff)/(tabs)/more.jsx')
const HISTORY = read('mobile/lib/notification-history.js')
const SIDE = read('mobile/lib/notification-side.js')

// Every `from '<specifier>'` and bare `import '<specifier>'` / `require('<specifier>')`.
function specifiers(code) {
  const found = []
  for (const m of code.matchAll(/\bfrom\s+['"]([^'"]+)['"]/g)) found.push(m[1])
  for (const m of code.matchAll(/\bimport\s*\(?\s*['"]([^'"]+)['"]/g)) found.push(m[1])
  for (const m of code.matchAll(/\brequire\(\s*['"]([^'"]+)['"]/g)) found.push(m[1])
  return found
}

// The opening tag of every <Name …> in `code`: up to the first `>` outside
// braces, so the `>` of an arrow function in a prop does not end it.
function openingTags(code, name) {
  const tags = []
  const re = new RegExp(`<${name}\\b`, 'g')
  for (let m = re.exec(code); m; m = re.exec(code)) {
    let depth = 0
    let end = -1
    for (let i = m.index; i < code.length; i++) {
      const ch = code[i]
      if (ch === '{') depth += 1
      else if (ch === '}') depth -= 1
      else if (ch === '>' && depth === 0) { end = i; break }
    }
    tags.push(code.slice(m.index, end + 1))
  }
  return tags
}

const PACKAGES = new Set(['react', 'react-native', 'expo-router', '@expo/vector-icons'])
const allowed = (spec) =>
  PACKAGES.has(spec) || /^shared\/[a-z0-9-]+$/.test(spec) || /^\.\.\/\.\.\/\.\.\/(lib|components)\/[A-Za-z0-9-]+$/.test(spec)

describe('PUSH-HISTORY.1 — the phone Notifications screen', () => {
  it('imports only mobile-local modules, its packages and shared/', () => {
    const specs = specifiers(SCREEN)
    expect(specs.length).toBeGreaterThan(5)
    expect(specs.filter((spec) => !allowed(spec))).toEqual([])
    expect(specs.filter((spec) => /(^|\/)src\/|^@\/|^@shared\//.test(spec))).toEqual([])
  })

  it('reaches the API only through notifications-api, and never the table', () => {
    expect(SCREEN).toMatch(/import \{ listNotifications \} from '\.\.\/\.\.\/\.\.\/lib\/notifications-api'/)
    expect(specifiers(SCREEN).filter((spec) => /\/lib\/(api|api-headers|supabase)$/.test(spec))).toEqual([])
    expect(SCREEN).not.toMatch(/\bfetch\s*\(/)
    expect(SCREEN).not.toMatch(/Authorization/i)
    expect(SCREEN).not.toMatch(/Bearer/)
    expect(SCREEN).not.toMatch(/\/api\//)
    expect(SCREEN).not.toMatch(/\bapi\s*\(/)
    expect(SCREEN).not.toMatch(/\bsupabase\b/)
    expect(SCREEN).not.toMatch(/push_notification_log/)
  })

  it('reads the newest page, then the next one from the cursor the last page gave', () => {
    expect(SCREEN.match(/listNotifications\(/g)).toHaveLength(2)
    expect(SCREEN).toMatch(/await listNotifications\(\)/)
    expect(SCREEN).toMatch(/await listNotifications\(\{ before: nextBefore \}\)/)
    expect(SCREEN).toMatch(/setRows\(\(shown\) => appendNotifications\(shown, page\.notifications\)\)/)
    expect(SCREEN).toMatch(/setNextBefore\(page\.nextBefore\)/)
  })

  it('a tapped row goes through openNotification, with the row\'s own data', () => {
    expect(SCREEN).toMatch(/import \{ openNotification, notificationOpens \} from '\.\.\/\.\.\/\.\.\/lib\/notification-side'/)
    expect(SCREEN).toMatch(/import \{ writeLastSide \} from '\.\.\/\.\.\/\.\.\/lib\/last-side'/)
    expect(SCREEN.match(/openNotification\(/g)).toHaveLength(1)
    expect(SCREEN).toMatch(/await openNotification\(item\.data, \{ router, writeLastSide \}\)/)
  })

  it('holds no routing of its own: no type switch, no route table, no navigation call', () => {
    expect(specifiers(SCREEN).filter((spec) => /notification-nav/.test(spec))).toEqual([])
    expect(SCREEN).not.toMatch(/resolveNotificationTap|routeForNotification|routeForMemberNotification/)
    expect(SCREEN).not.toMatch(/\bswitch\s*\(/)
    expect(SCREEN).not.toMatch(/data\??\.type/)
    expect(SCREEN).not.toMatch(/router\.(push|replace|navigate)\(/)
  })

  it('the root layout runs the same function for a tapped push, and routes nowhere itself', () => {
    expect(ROOT_LAYOUT).toMatch(/import \{ openNotification, presentationForNotification \} from '\.\.\/lib\/notification-side'/)
    expect(ROOT_LAYOUT).toMatch(/await openNotification\(data, \{ router, writeLastSide \}\)/)
    expect(ROOT_LAYOUT).not.toMatch(/resolveNotificationTap/)
    expect(ROOT_LAYOUT).not.toMatch(/router\.(push|replace)\(resolved/)
    // It still says so when a push carries a type this build does not know.
    expect(ROOT_LAYOUT).toMatch(/if \(outcome === 'unknown'\) \{\s*console\.error\('\[notif-router\] unhandled push type', data\.type\)/)
  })

  it('openNotification is the one place a push\'s route is acted on', () => {
    expect(SIDE.match(/router\.push\(/g)).toHaveLength(1)
    expect(SIDE.match(/router\.replace\(/g)).toHaveLength(1)
    expect(SIDE).toMatch(/const resolved = resolveNotificationTap\(data\)/)
  })

  it('a row that leads nowhere is not drawn as something to press', () => {
    expect(SCREEN).toMatch(/const opens = notificationOpens\(item\.data\)/)
    expect(SCREEN).toMatch(/if \(!opens\) \{\s*return \(\s*<View /)
  })

  it('groups the rows by day with groupNotificationsByDay and shows each row\'s title, body and time', () => {
    expect(SCREEN).toMatch(/const groups = groupNotificationsByDay\(rows\)/)
    expect(SCREEN).toContain('{group.label}')
    expect(SCREEN).toContain('{item.title}')
    expect(SCREEN).toContain('{item.body}')
    expect(SCREEN).toContain('{item.time}')
  })

  it('has pull to refresh, Load more, the empty state and an error state with a retry', () => {
    expect(SCREEN).toMatch(/<RefreshControl refreshing=\{refreshing\} onRefresh=\{onRefresh\}/)
    expect(SCREEN).toMatch(/onPress=\{loadMore\}/)
    expect(SCREEN).toContain('Load more')
    expect(SCREEN).toContain('Nothing in the last 30 days.')
    expect(SCREEN).toMatch(/onPress=\{retry\}/)
    expect(SCREEN).toContain('Try again')
    // The empty state is not shown in place of an error.
    expect(SCREEN).toMatch(/groups\.length === 0 \? \(\s*error \? null : \(/)
  })

  it('names no time zone: the screen and its day grouping use the viewer\'s own', () => {
    for (const code of [SCREEN, HISTORY]) {
      expect(code).not.toMatch(/Europe\/|America\/|\bUTC\b|timeZone|zoned-time|location-time|DEFAULT_TZ/)
    }
    expect(SCREEN).not.toMatch(/toLocale/)
    expect(HISTORY).toMatch(/toLocaleTimeString\(undefined, /)
    expect(HISTORY).toMatch(/toLocaleDateString\(undefined, /)
    expect(HISTORY).toMatch(/import \{ isoDate, addDays \} from '\.\/dates'/)
  })

  it('every pressable carries an accessibilityLabel', () => {
    const tags = openingTags(SCREEN, 'Pressable')
    expect(tags.length).toBeGreaterThanOrEqual(3)
    for (const tag of tags) {
      expect(tag, tag).toMatch(/accessibilityLabel=/)
      expect(tag, tag).toMatch(/accessibilityRole="button"/)
    }
  })

  it('looks like its sibling stacks: BackHeaderLeft to More, the light header, un1t tokens', () => {
    expect(SCREEN).toMatch(/<BackHeaderLeft label="More" fallbackHref="\/\(tabs\)\/more" \/>/)
    expect(STACK).toMatch(/headerStyle: \{ backgroundColor: '#FFFFFF' \}/)
    expect(STACK).toMatch(/<Stack\.Screen name="index" options=\{\{ title: 'Notifications' \}\} \/>/)
    expect(SCREEN).toMatch(/bg-un1t-bg/)
    expect(SCREEN).toMatch(/border-un1t-border/)
  })
})

describe('PUSH-HISTORY.1 — the More tile and the stack', () => {
  it('the tile opens /notifications and is behind no gate at all', () => {
    const line = MORE.split('\n').find((l) => l.includes("key: 'notifications'"))
    expect(line).toBeDefined()
    expect(line.trim()).toMatch(/^tiles\.push\(\{ key: 'notifications', icon: 'notifications-outline', label: 'Notifications', accessibilityLabel: 'Notifications', onPress: \(\) => router\.push\('\/notifications'\) \}\)$/)
    expect(MORE.match(/key: 'notifications'/g)).toHaveLength(1)
  })

  it('the tile component passes the label to its pressable', () => {
    const [tile] = openingTags(MORE.slice(MORE.indexOf('function Tile('), MORE.indexOf('export default function More')), 'Pressable')
    expect(tile).toMatch(/accessibilityLabel=\{accessibilityLabel\}/)
  })

  it('it is not a permission and not a bar feature: nothing new to grant', () => {
    expect(MOBILE_NAV_FEATURES.map((f) => f.key)).not.toContain('notifications')
    expect(MOBILE_PERMISSIONS.map((p) => p.key)).not.toContain('notifications')
    expect(WEB_PERMISSIONS.map((p) => p.key)).not.toContain('notifications')
  })

  it('the staff stack registers the folder', () => {
    expect(STAFF_LAYOUT).toMatch(/<Stack\.Screen name="notifications" options=\{\{ headerShown: false \}\} \/>/)
  })
})
