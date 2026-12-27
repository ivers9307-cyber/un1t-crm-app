// INCPLAN.3 — the phone's plan screens (the list and one plan), read-only. There is no RN component
// test runner, so the wording lives in tested pure code (shared/incentive-words.js, the same module the
// web plan pages say things with; mobile/lib/incentive-plans-api.js: the calls) and this pins the
// screens' use of it:
//   - they import only mobile-local modules, their packages and the shared/ seam: nothing from src/;
//   - they reach the API only through incentive-plans-api (so through api(): no header of their own,
//     no fetch, no Supabase read);
//   - their words come from shared/incentive-words;
//   - they are read-only: no entry, lock, reopen or end, no text field and no write;
//   - nothing renders a profit minimum or result, or an event's sales or costs, even if present.
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, it, expect } from 'vitest'
import { stripComments } from './helpers/js-code.js'

const ROOT = path.resolve(import.meta.dirname, '..')
const DIR = path.join(ROOT, 'mobile/app/(staff)/plan')
const read = (name) => stripComments(readFileSync(path.join(DIR, name), 'utf8'), name)

const SCREENS = { 'index.jsx': read('index.jsx'), '[id].jsx': read('[id].jsx') }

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

describe('INCPLAN.3 — phone plan screens', () => {
  for (const [name, code] of Object.entries(SCREENS)) {
    describe(name, () => {
      it('imports only mobile-local modules, its packages and shared/', () => {
        const specs = specifiers(code)
        expect(specs.length).toBeGreaterThan(3)
        expect(specs.filter((spec) => !allowed(spec))).toEqual([])
        expect(specs.filter((spec) => /(^|\/)src\/|^@\/|^@shared\//.test(spec))).toEqual([])
      })

      it('reaches the API only through incentive-plans-api', () => {
        expect(code).toMatch(/import \{[^}]+\} from '\.\.\/\.\.\/\.\.\/lib\/incentive-plans-api'/)
        expect(specifiers(code).filter((spec) => /\/lib\/(api|api-headers|supabase)$/.test(spec))).toEqual([])
        expect(code).not.toMatch(/\bfetch\s*\(/)
        expect(code).not.toMatch(/Authorization|Bearer/i)
        expect(code).not.toMatch(/\/api\//)
        expect(code).not.toMatch(/\bapi\s*\(/)
        expect(code).not.toMatch(/\bsupabase\b/)
      })

      it('takes its words from shared/incentive-words, and the only shared module it reads is that one', () => {
        expect(code).toMatch(/import \{[^}]+\} from 'shared\/incentive-words'/)
        expect(specifiers(code).filter((spec) => spec.startsWith('shared/'))).toEqual(['shared/incentive-words'])
        // The unknown and sign-off words are the shared constants, never retyped.
        for (const literal of ['Not known yet', 'Not tracked yet', 'Awaiting sign-off', 'Worked out once', 'On target', 'Earning half', 'Below threshold']) {
          expect(code, literal).not.toContain(literal)
        }
      })

      it('is read-only: no entry, lock, reopen or end, and no write', () => {
        expect(code).not.toMatch(/\bTextInput\b|\bSwitch\b/)
        expect(code).not.toMatch(/method:\s*['"](POST|PUT|PATCH|DELETE)['"]/i)
        expect(code).not.toMatch(/\b(lock|reopen|withdraw|endPlan|saveInput|enterFigure)\w*\s*\(/i)
        expect(code).not.toMatch(/\bLinking\b|WebBrowser|WebView|dangerouslySetInnerHTML/)
      })

      it('renders no profit minimum or result and no event sales or costs, even if the answer had them', () => {
        for (const field of ['minimum', 'profit_min', '.result', 'profit_result', 'sales', 'costs', '.events', 'debt']) {
          expect(code, field).not.toContain(field)
        }
        // The entered figures themselves (`inputs`) are never read; only whether they could be.
        expect(code).not.toMatch(/\binputs\b/)
        // The profit check is read by its state only.
        if (code.includes('profit_gate')) expect([...code.matchAll(/profit_gate\??\.(\w+)/g)].map((m) => m[1]).every((k) => k === 'passed')).toBe(true)
        // No payout month wording.
        expect(code).not.toMatch(/\bpaid (in|on)\b|payout/i)
      })
    })
  }

  it('the list reads the plans the person may see and words each row with the shared words', () => {
    const code = SCREENS['index.jsx']
    expect(code).toMatch(/listPlans\(\)/)
    expect(code).toMatch(/bonusWords\(/)
    expect(code).toMatch(/paidTierWords\(/)
    expect(code).toMatch(/router\.push\(`\/plan\/\$\{\w+\.id\}`\)/)
  })

  it('the plan reads one plan, and says when it is not available', () => {
    const code = SCREENS['[id].jsx']
    expect(code).toMatch(/const \{ id \} = useLocalSearchParams\(\)/)
    expect(code.match(/getPlan\(/g)).toHaveLength(1)
    expect(code).toMatch(/getPlan\(id\)/)
    expect(code).toContain('This plan is not available.')
    // Pay now, the tier per studio, the KPI table with status words, pay due by month, quarters.
    for (const piece of ['detail.pay', 'measures', 'kpiStatusWords(', 'detail.months', 'detail.quarters', 'bonusWords(', 'monthLabel(', 'quarterLabel(', 'payDueMonthNote(']) {
      expect(code, piece).toContain(piece)
    }
    // Pay due names the tier each month is paid at (payDueMonthNote), never the tier it reached.
    expect(code).not.toMatch(/paidTierWords\(m\.tier\)/)
  })

  it('a long value wraps and never squeezes its label', () => {
    const row = SCREENS['[id].jsx'].split('function Row(')[1].split('\nfunction ')[0]
    const [label, value] = row.match(/<Text [^\n]*/g)
    expect(label).toContain('{label}')
    // The label takes its own width; a flex-1 label is left only what the value does not want.
    expect(label).not.toContain('flex-1')
    expect(value).toContain('flex-1')
  })

  it('an ended plan says Ended for pay now, in the list and on the plan', () => {
    expect(SCREENS['index.jsx']).toMatch(/row\.state === 'ended' \? ENDED : euro\(row\.provisional_pay\?\.total\)/)
    expect(SCREENS['[id].jsx']).toMatch(/const ended = detail\.state === 'ended'/)
    expect(SCREENS['[id].jsx']).toMatch(/<PayNow [^\n]*endedPlan=\{ended \? plan : null\}/)
    expect(SCREENS['[id].jsx']).toMatch(/if \(endedPlan\) \{/)
  })

  it('the More tile opens /plan only when the plans list is not empty, and the stack registers the folder', () => {
    const more = stripComments(readFileSync(path.join(ROOT, 'mobile/app/(staff)/(tabs)/more.jsx'), 'utf8'), 'more.jsx')
    expect(more).toMatch(/import \{ listPlans, knownToHaveNoPlans, notePlanList, planTileFor, shownPlanLabel \} from '\.\.\/\.\.\/\.\.\/lib\/incentive-plans-api'/)
    expect(more).toMatch(/if \(planLabel\) tiles\.push\(\{ key: 'plan',[^\n]*label: planLabel,[^\n]*router\.push\('\/plan'\)/)
    // The label shown is only ever the signed-in person's own (shownPlanLabel), cleared before any read.
    expect(more).toMatch(/const planLabel = shownPlanLabel\(planTile, profile\?\.id\)/)
    expect(more).toMatch(/if \(!profile\?\.id \|\| knownToHaveNoPlans\(profile\.id\)\) \{ setPlanTile\(null\); return \}/)
    expect(more).not.toMatch(/setPlanLabel/)
    const layout = stripComments(readFileSync(path.join(ROOT, 'mobile/app/(staff)/_layout.jsx'), 'utf8'), '_layout.jsx')
    expect(layout).toMatch(/<Stack\.Screen name="plan" options=\{\{ headerShown: false \}\} \/>/)
  })
})
