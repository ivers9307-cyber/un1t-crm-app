// MCPAGENT.4 — the phone's Briefs screens (list and detail). There is no RN
// component test runner, so the decisions live in tested pure code
// (shared/brief-view.js: briefSections and the copy; mobile/lib/briefs-api.js:
// the calls, briefRowSubtitle, studioForBrief) and this pins the screens' use
// of it:
//   - they import only mobile-local modules, packages and the shared/ seam:
//     nothing from src/ (mobile cannot import src/lib);
//   - they reach the API only through briefs-api (so through api(): never a
//     hand-built header, never a fetch of their own);
//   - they gate on Contacts with canDashboard, the key the routes enforce;
//   - the brief's words come from shared/brief-view, the same module the web
//     page renders from (Review Focus 5);
//   - the detail reads the brief at the studio studioForBrief answers, so a
//     push for another of the person's studios opens that brief (Review
//     Focus 3).
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, it, expect } from 'vitest'
import { stripComments } from './helpers/js-code.js'

const ROOT = path.resolve(import.meta.dirname, '..')
const DIR = path.join(ROOT, 'mobile/app/(staff)/briefs')
const read = (name) => stripComments(readFileSync(path.join(DIR, name), 'utf8'), name)

const SCREENS = { 'index.jsx': read('index.jsx'), '[id].jsx': read('[id].jsx') }

// Every `from '<specifier>'` and bare `import '<specifier>'` / `require('<specifier>')`.
function specifiers(code) {
  const found = []
  for (const m of code.matchAll(/\bfrom\s+['"]([^'"]+)['"]/g)) found.push(m[1])
  for (const m of code.matchAll(/\bimport\s*\(?\s*['"]([^'"]+)['"]/g)) found.push(m[1])
  for (const m of code.matchAll(/\brequire\(\s*['"]([^'"]+)['"]/g)) found.push(m[1])
  return found
}

const PACKAGES = new Set(['react', 'react-native', 'expo-router', '@expo/vector-icons'])
const allowed = (spec) =>
  PACKAGES.has(spec) || /^shared\/[a-z0-9-]+$/.test(spec) || /^\.\.\/\.\.\/\.\.\/(lib|components|components\/ui)\/[A-Za-z0-9-]+$/.test(spec)

describe('MCPAGENT.4 — phone Briefs screens', () => {
  for (const [name, code] of Object.entries(SCREENS)) {
    describe(name, () => {
      it('imports only mobile-local modules, its packages and shared/', () => {
        const specs = specifiers(code)
        expect(specs.length).toBeGreaterThan(3)
        expect(specs.filter((spec) => !allowed(spec))).toEqual([])
        expect(specs.filter((spec) => /(^|\/)src\/|^@\/|^@shared\//.test(spec))).toEqual([])
      })

      it('reaches the API only through briefs-api', () => {
        expect(code).toMatch(/import \{[^}]+\} from '\.\.\/\.\.\/\.\.\/lib\/briefs-api'/)
        expect(specifiers(code).filter((spec) => /\/lib\/(api|api-headers|supabase)$/.test(spec))).toEqual([])
        expect(code).not.toMatch(/\bfetch\s*\(/)
        expect(code).not.toMatch(/Authorization/i)
        expect(code).not.toMatch(/Bearer/)
        expect(code).not.toMatch(/\/api\//)
        expect(code).not.toMatch(/\bapi\s*\(/)
        expect(code).not.toMatch(/\bsupabase\b/)
      })

      it('gates on Contacts with canDashboard', () => {
        expect(code).toMatch(/import \{ canDashboard \} from '\.\.\/\.\.\/\.\.\/lib\/permissions'/)
        expect(code).toMatch(/const canView = canDashboard\(profile, 'contacts', \w+\)/)
        expect(code).toMatch(/!canView \?|if \(!canView\)/)
      })

      it('takes the brief\'s words from shared/brief-view', () => {
        expect(code).toMatch(/import \{[^}]+\} from 'shared\/brief-view'/)
      })

      // BRIEFSHARE.1 — only a report brief (numbers, no names) can be shared,
      // through the phone's own share sheet, with the text shared/ builds.
      if (name === '[id].jsx') {
        it('shares only what briefShareText answers, through the system share sheet', () => {
          expect(code).toMatch(/const shareText = briefShareText\(brief\)/)
          expect(code).toMatch(/\{shareText \? <BriefShare message=\{shareText\} \/> : null\}/)
          expect(code).toMatch(/Share\.share\(\{ message \}\)/)
        })
      }

      it('renders text only: no link opener and no web view', () => {
        expect(code).not.toMatch(/\bLinking\b/)
        expect(code).not.toMatch(/WebBrowser|WebView|expo-web-browser|dangerouslySetInnerHTML/)
      })
    })
  }

  it('the list reads the active studio\'s briefs and words each row with briefRowSubtitle', () => {
    const code = SCREENS['index.jsx']
    expect(code).toMatch(/canDashboard\(profile, 'contacts', activeLocation\)/)
    expect(code).toMatch(/listBriefs\(\{ locationId: activeLocation\?\.id \}\)/)
    expect(code).toMatch(/briefRowSubtitle\(brief\)/)
    expect(code).toContain('No briefs yet.')
  })

  it('the detail reads the brief at the studio studioForBrief answers (Review Focus 3)', () => {
    const code = SCREENS['[id].jsx']
    expect(code).toMatch(/const \{ id, location \} = useLocalSearchParams\(\)/)
    expect(code).toMatch(/const locationId = studioForBrief\(\{ paramLocationId: location, locations, activeLocation \}\)/)
    // The one call, and it carries that studio.
    expect(code.match(/getBrief\(/g)).toHaveLength(1)
    expect(code).toMatch(/getBrief\(id, \{ locationId \}\)/)
    // Nothing else names a studio id for a call.
    expect(code).not.toMatch(/locationId:\s*activeLocation/)
  })

  it('the detail lays out what briefSections answers and decides nothing itself', () => {
    const code = SCREENS['[id].jsx']
    // SALESBRIEF.2: the screen renders briefSections' sections (and the counts on top).
    expect(code).toMatch(/const \{ notice, summary, emptyBody, loose, stats, sections \} = briefSections\(brief\)/)
    expect(code).toContain('sections.map(')
    expect(code).toContain('This brief is not available.')
    for (const decision of ['brief.plain', 'brief.empty', 'brief.groups', 'brief.items', 'brief.summary', 'isBriefNotesGroup', 'group_id']) {
      expect(code, decision).not.toContain(decision)
    }
    // No retyped copy: the labels are the shared constants.
    for (const literal of ['Suggested approach', "'Summary'", 'Prepared by', 'Nobody to flag', 'plain list']) {
      expect(code, literal).not.toContain(literal)
    }
  })

  it('the More tile opens /briefs behind the same gate, and the stack registers the folder', () => {
    const more = stripComments(readFileSync(path.join(ROOT, 'mobile/app/(staff)/(tabs)/more.jsx'), 'utf8'), 'more.jsx')
    expect(more).toMatch(/if \(canDashboard\(profile, 'contacts', activeLocation\)\) tiles\.push\(\{ key: 'briefs',[^\n]*label: 'Briefs',[^\n]*router\.push\('\/briefs'\)/)
    const layout = stripComments(readFileSync(path.join(ROOT, 'mobile/app/(staff)/_layout.jsx'), 'utf8'), '_layout.jsx')
    expect(layout).toMatch(/<Stack\.Screen name="briefs" options=\{\{ headerShown: false \}\} \/>/)
  })
})
