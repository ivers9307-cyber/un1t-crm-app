// MOBILE-RADAR.2 — the phone's Radar screen, pinned as source.
//
// WHY A SOURCE SCAN. vitest reaches mobile/lib and nothing under mobile/app:
// there is no React Native component runner, and this worktree cannot run the
// app. The decisions live in tested pure code (mobile/lib/radar-view.js: which
// row gets which action, the words; mobile/lib/radar-api.js: the calls). What
// is left is the screen's use of them:
//   - the member list and every action are drawn only on the server's own
//     `canAct` (never on a permission the phone works out for itself);
//   - it reaches the API only through radar-api (so through api(): never a
//     hand-built header, never a fetch of its own);
//   - a message is sent only after a confirm, and a double tap sends once;
//   - a failure shows the server's words, a success refreshes the list;
//   - what stays on the web is not in the file at all;
//   - every pressable says what it is.
// A floor, not proof; the handset check is the rest.
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, it, expect } from 'vitest'
import { stripComments } from './helpers/js-code.js'

const ROOT = path.resolve(import.meta.dirname, '..')
const read = (rel) => stripComments(readFileSync(path.join(ROOT, rel), 'utf8'), rel)

const SCREEN = read('mobile/app/(staff)/radar/index.jsx')
const API = read('mobile/lib/radar-api.js')
const VIEW = read('mobile/lib/radar-view.js')

const count = (code, re) => (code.match(re) || []).length

// Every `from '<specifier>'`, bare `import '<specifier>'` and `require('<specifier>')`.
function specifiers(code) {
  const found = []
  for (const m of code.matchAll(/\bfrom\s+['"]([^'"]+)['"]/g)) found.push(m[1])
  for (const m of code.matchAll(/\bimport\s*\(?\s*['"]([^'"]+)['"]/g)) found.push(m[1])
  for (const m of code.matchAll(/\brequire\(\s*['"]([^'"]+)['"]/g)) found.push(m[1])
  return found
}

/** Each `<Name …>` opening tag, read to the `>` that closes it (a `>` inside `{…}` or a string is not it). */
function openingTags(code, name) {
  const tags = []
  const open = `<${name}`
  for (let at = code.indexOf(open); at !== -1; at = code.indexOf(open, at + 1)) {
    if (/[A-Za-z0-9_.]/.test(code[at + open.length] || '')) continue
    let depth = 0
    let quote = null
    let end = -1
    for (let i = at + open.length; i < code.length; i++) {
      const ch = code[i]
      if (quote) {
        if (ch === quote) quote = null
        continue
      }
      if (depth === 0 && (ch === '"' || ch === "'")) quote = ch
      else if (ch === '{') depth++
      else if (ch === '}') depth--
      else if (ch === '>' && depth === 0) { end = i; break }
    }
    expect(end, `the end of a <${name}> tag`).toBeGreaterThan(at)
    tags.push(code.slice(at, end + 1))
  }
  return tags
}

describe('MOBILE-RADAR.2 — phone Radar screen: where its data comes from', () => {
  it('imports only mobile-local modules and its packages: nothing from src/', () => {
    const PACKAGES = new Set(['react', 'react-native', 'expo-router', '@expo/vector-icons'])
    const allowed = (spec) => PACKAGES.has(spec) || /^\.\.\/\.\.\/\.\.\/(lib|components)\/[A-Za-z0-9-]+$/.test(spec)
    const specs = specifiers(SCREEN)
    expect(specs.length).toBeGreaterThan(6)
    expect(specs.filter((spec) => !allowed(spec))).toEqual([])
  })

  it('reaches the API only through radar-api', () => {
    expect(SCREEN).toMatch(/from '\.\.\/\.\.\/\.\.\/lib\/radar-api'/)
    expect(specifiers(SCREEN).filter((spec) => /\/lib\/(api|api-headers|supabase)$/.test(spec))).toEqual([])
    expect(SCREEN).not.toMatch(/\bfetch\s*\(/)
    expect(SCREEN).not.toMatch(/Authorization/i)
    expect(SCREEN).not.toMatch(/Bearer/)
    expect(SCREEN).not.toMatch(/\/api\//)
    expect(SCREEN).not.toMatch(/\bapi\s*\(/)
    expect(SCREEN).not.toMatch(/\bsupabase\b/)
  })

  it('radar-api calls its four routes through api(), and no other', () => {
    expect(specifiers(API).sort()).toEqual(['./api', './radar-view'])
    const routes = [...API.matchAll(/api\('([^']+)'/g)].map((m) => m[1]).sort()
    expect(routes).toEqual(['/api/churn-radar', '/api/churn-radar/action', '/api/mobile/radar', '/api/radar-outreach/templates'])
    expect(count(API, /\bapi\(/g)).toBe(4)
    expect(API).not.toMatch(/\bfetch\s*\(/)
    expect(API).not.toMatch(/Authorization|Bearer/)
  })

  it('radar-view is pure: it imports nothing and reads no clock but the one it is handed', () => {
    expect(specifiers(VIEW)).toEqual([])
    // Date.now() only as a default for an argument, never in a body
    expect(count(VIEW, /Date\.now\(\)/g)).toBe(count(VIEW, /nowMs = Date\.now\(\)/g))
  })
})

describe('MOBILE-RADAR.2 — phone Radar screen: who sees members and actions', () => {
  it('canAct is the server\'s own true, and nothing else sets it', () => {
    expect(SCREEN).toMatch(/const canAct = data\?\.canAct === true\n/)
    expect(count(SCREEN, /\bcanAct\s*=[^=]/g)).toBe(1)
    expect(SCREEN).toMatch(/const showMembers = canAct && !!churn\n/)
  })

  it('the member list is read only when the glance said canAct', () => {
    // fetchRadarList is called in one place, loadList…
    expect(count(SCREEN, /fetchRadarList\(/g)).toBe(1)
    expect(SCREEN).toMatch(/const loadList = useCallback\(async \(studioId, seq\) => \{[\s\S]*?await fetchRadarList\(\{ locationId: studioId \}\)/)
    // …and loadList is called in two: under the server's flag, and after an action
    expect(count(SCREEN, /\bloadList\(/g)).toBe(2)
    expect(SCREEN).toMatch(/if \(glance\.canAct === true && glance\.churn\) \{\s*await loadList\(activeLocation\.id, seq\)/)
    expect(SCREEN).toMatch(/if \(locationId\) await loadList\(locationId, loadSeq\.current\)/)
  })

  it('every member row, list message and footnote sits under showMembers', () => {
    const rows = [...SCREEN.matchAll(/<MemberRow\b/g)]
    expect(rows.length).toBe(2)
    for (const m of rows) {
      const before = SCREEN.slice(0, m.index)
      const gate = before.lastIndexOf('{showMembers && list?.available')
      expect(gate, 'a showMembers gate before the row').toBeGreaterThan(-1)
      // no other top-level block opens between the gate and the row
      expect(before.slice(gate)).not.toMatch(/\n {12}\{[a-zA-Z!]/)
    }
    expect(count(SCREEN, /\{showMembers && /g)).toBe(4)
    expect(count(SCREEN, /listError\b[^\n]*&&/g)).toBe(1)
    expect(SCREEN).toMatch(/\{showMembers && listError && \(/)
  })

  it('a sheet opens only from a member row, so only for a person who may act', () => {
    expect(count(SCREEN, /setSheet\(\{/g)).toBe(2)
    expect(SCREEN).toMatch(/onPress=\{\(\) => setSheet\(\{ kind: 'payment_failed', row \}\)\}/)
    expect(SCREEN).toMatch(/onPress=\{\(\) => setSheet\(\{ kind: 'at_risk', row \}\)\}/)
  })

  it('a refused list read takes the names off the screen; a studio switch clears them', () => {
    expect(SCREEN).toMatch(/if \(res\.status === 403\) setList\(null\)/)
    expect(SCREEN).toMatch(/useEffect\(\(\) => \{\s*setList\(null\)\s*setListError\(null\)\s*setTemplates\(null\)\s*closeSheet\(\)\s*\}, \[locationId, closeSheet\]\)/)
    expect(SCREEN).toMatch(/if \(loadSeq\.current !== seq\) return/)
  })

  it('which actions a row gets comes from radarRowActions, with the answer\'s source and outreach flag', () => {
    expect(SCREEN).toMatch(/radarRowActions\(\{\s*kind: sheet\.kind,\s*row: sheet\.row,\s*source: list\?\.source \?\? null,\s*outreachAvailable: list\?\.outreachAvailable !== false,\s*canOpenContact,\s*\}\)/)
    expect(SCREEN).toMatch(/\{sheetActions\.map\(\(actionKey\) => \(/)
    expect(count(SCREEN, /<SheetAction\b/g)).toBe(1)
  })

  it('Open contact is for a person who may open contacts on the phone', () => {
    expect(SCREEN).toMatch(/const canOpenContact = !!profile && canMobile\(profile, 'contacts', activeLocation\)/)
    expect(SCREEN).toMatch(/router\.push\(`\/contacts\/\$\{id\}`\)/)
  })
})

describe('MOBILE-RADAR.2 — phone Radar screen: sending', () => {
  it('one action posts in one place, inside the in-flight guard', () => {
    expect(SCREEN).toMatch(/import \{ createInFlightGuard \} from '\.\.\/\.\.\/\.\.\/lib\/in-flight-guard'/)
    expect(SCREEN).toMatch(/if \(actGuard\.current === null\) actGuard\.current = createInFlightGuard\(\)/)
    expect(count(SCREEN, /postRadarAction\(/g)).toBe(1)
    expect(SCREEN).toMatch(/return actGuard\.current\.run\(async \(\) => \{\s*setActing\(true\)\s*try \{\s*const res = await postRadarAction\(/)
    expect(SCREEN).toMatch(/\} finally \{\s*setActing\(false\)\s*\}/)
  })

  it('perform is reached only through confirmThenPerform, which asks first when radarActionConfirm says to', () => {
    // its definition, the no-confirm path and the confirm button: nothing else calls it
    expect(count(SCREEN, /\bperform\(/g)).toBe(3)
    expect(SCREEN).toMatch(/function perform\(row, action, extra = \{\}\) \{/)
    expect(SCREEN).toMatch(/const confirm = radarActionConfirm\(action, \{ name, \.\.\.extra \}\)\s*if \(!confirm\) \{\s*perform\(row, action, extra\)\s*return\s*\}\s*Alert\.alert\(confirm\.title, confirm\.message, \[\s*\{ text: 'Cancel', style: 'cancel' \},\s*\{ text: confirm\.confirm, onPress: \(\) => perform\(row, action, extra\) \},\s*\]\)/)
  })

  it('a template is picked, previewed, then sent by its own press through the confirm', () => {
    // picking shows the preview: it does not send
    expect(SCREEN).toMatch(/onPress=\{\(\) => setChosen\(t\)\}/)
    expect(SCREEN).toMatch(/\{pickable\.map\(\(t\) => \(/)
    expect(SCREEN).toMatch(/const pickable = sendableTemplates\(studioTemplates\?\.rows\)/)
    expect(SCREEN).toMatch(/const preview = chosen \? templatePreview\(chosen\) : null/)
    expect(SCREEN).toMatch(/\{preview\.body\}/)
    expect(SCREEN).toMatch(/onPress=\{\(\) => confirmThenPerform\(sheet\.row, 'outreach_sent', sheetView\.name, \{ templateName: chosen\.name \}\)\}/)
    // the only place the screen names outreach_sent besides the sheet's branch to the picker
    expect(count(SCREEN, /'outreach_sent'/g)).toBe(2)
    expect(SCREEN).toMatch(/if \(actionKey === 'outreach_sent'\) \{\s*openTemplates\(\)\s*return\s*\}/)
  })

  it('the templates are read for the studio on screen, and one studio\'s are never listed at another', () => {
    expect(count(SCREEN, /fetchOutreachTemplates\(/g)).toBe(1)
    expect(SCREEN).toMatch(/await fetchOutreachTemplates\(\{ locationId: studio \}\)/)
    expect(SCREEN).toMatch(/if \(cur\?\.locationId !== studio\) return cur/)
    expect(SCREEN).toMatch(/const studioTemplates = templates\?\.locationId === locationId \? templates : null/)
  })

  it('a failure shows the server\'s words; a success closes the sheet, says so and refreshes the list', () => {
    expect(SCREEN).toMatch(/const outcome = radarActionOutcome\(action, res\)\s*if \(!outcome\.ok\) \{\s*Alert\.alert\(ACTION_FAILED_TITLE, outcome\.message\)\s*return\s*\}\s*closeSheet\(\)\s*showNotice\(outcome\.message\)\s*if \(locationId\) await loadList\(locationId, loadSeq\.current\)/)
  })

  it('what stays on the web is not on the phone', () => {
    for (const code of [SCREEN, API]) {
      expect(code).not.toMatch(/winback/i)
      expect(code).not.toMatch(/dismiss(ed)?['"]/)
      // no quarantine action, and none of the web radar's other routes
      expect(code).not.toMatch(/quarantine_|\/quarantine|refresh-member|digest-settings|dunning-settings|unpaid-charges|awaiting-authorization|\/overdue/)
      expect(code).not.toMatch(/\bmessage:\s|\bnote:\s/)
    }
    // the screen names them twice: the glance's own Quarantine count, and the
    // line that says where they are
    expect(count(SCREEN, /quarantine/g)).toBe(2)
    expect(SCREEN).toMatch(/\{ label: 'Quarantine',\s+key: 'quarantine',\s+goodDir: 'down' \}/)
    expect(SCREEN).toMatch(/'Win-backs, the overdue list, quarantine and settings are on the web radar\.'/)
    expect(SCREEN).not.toMatch(/TextInput/)
  })
})

describe('MOBILE-RADAR.2 — phone Radar screen: accessibility', () => {
  it('every pressable is a button with a label', () => {
    const tags = openingTags(SCREEN, 'Pressable')
    expect(tags.length).toBeGreaterThanOrEqual(8)
    for (const tag of tags) {
      expect(tag, tag).toMatch(/\baccessibilityLabel=/)
      expect(tag, tag).toMatch(/\baccessibilityRole="button"/)
    }
    // and nothing presses that is not a Pressable
    expect(SCREEN).not.toMatch(/Touchable(Opacity|Highlight|WithoutFeedback)/)
    expect(count(SCREEN, /\bonPress=/g)).toBe(tags.length + count(SCREEN, /<(MemberRow|SheetAction)\b/g))
  })

  it('a member row reads its whole content, and an action names the member', () => {
    expect(SCREEN).toMatch(/accessibilityLabel=\{rowAccessibilityLabel\(view\)\}/)
    expect(SCREEN).toMatch(/accessibilityLabel=\{`\$\{label\} for \$\{name\}`\}/)
    expect(SCREEN).toMatch(/accessibilityLabel=\{`Send \$\{preview\.name\} to \$\{sheetView\.name\}`\}/)
  })
})
