// W19 — the phone's event tools: live sales on the event screen, the entries
// list (move to another time, cancel) and the solo entrants list (place in a
// team).
//
// This pins WIRING, not rendering: there is no RN component test runner, so
// nothing here draws a screen or proves what a person sees. The decisions live
// in tested pure code (mobile/lib/event-entries.js, event-sales.js and their
// tests); these checks only say the screens take their words and decisions
// from those modules, reach the API only through event-tools-api (so through
// api()), judge an answer only through the outcome functions, and call the
// staff web's own routes and no others.
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, it, expect } from 'vitest'
import { stripComments } from './helpers/js-code.js'

const ROOT = path.resolve(import.meta.dirname, '..')
const read = (rel) => stripComments(readFileSync(path.join(ROOT, rel), 'utf8'), path.basename(rel))

const DETAIL = read('mobile/app/(staff)/events/[id].jsx')
const ENTRIES = read('mobile/app/(staff)/events/entries/[id].jsx')
const SOLOS = read('mobile/app/(staff)/events/solos/[id].jsx')
const CARD = read('mobile/components/EventSalesCard.jsx')
const BITS = read('mobile/components/EventToolBits.jsx')
const API = read('mobile/lib/event-tools-api.js')
const ENTRIES_LIB = read('mobile/lib/event-entries.js')
const SALES_LIB = read('mobile/lib/event-sales.js')

const calls = (code, name) => new RegExp(`\\b${name}\\(`).test(code)
const SCREENS = { DETAIL, ENTRIES, SOLOS, CARD, BITS }

describe('W19 — phone event tools (wiring)', () => {
  it('no screen reaches the network, the database or the web source by itself', () => {
    for (const [name, code] of Object.entries(SCREENS)) {
      expect(code, name).not.toMatch(/\bfetch\(/)
      expect(code, name).not.toMatch(/Authorization|Bearer/)
      expect(code, name).not.toMatch(/from\s+['"][^'"]*\/src\//)
      expect(code, name).not.toMatch(/supabase/)
    }
  })

  it('the API module goes through api() and calls the staff web\'s own routes', () => {
    expect(API).toMatch(/import \{ api \} from '\.\/api'/)
    expect(API).not.toMatch(/\bfetch\(|Authorization|Bearer|supabase/)
    for (const route of [
      '/api/events/${enc(eventId)}/sales',
      '/api/events/${enc(eventId)}/teams',
      '/api/event-registrations/${enc(registrationId)}/move-targets',
      '/api/event-registrations/${enc(registrationId)}/move',
      '/api/registrations/${enc(registrationId)}/cancel',
      '/api/registrations/${enc(registrationId)}/place',
    ]) expect(API, route).toContain(route)
  })

  it('the app has no call that refunds, deletes an entry, pairs solos or sets a status', () => {
    expect(API).not.toMatch(/refund/i)
    expect(API).not.toMatch(/method:\s*'(DELETE|PUT|PATCH)'/)
    expect(API).not.toMatch(/pair-solos|gap-link|settle|waitlist|raffle/)
  })

  it('a move always says whether to email, and forces only when told to', () => {
    expect(API).toMatch(/notify: notify === true/)
    expect(API).toMatch(/force: force === true/)
  })

  it('the event screen shows live sales to managers only and reads it again on refresh', () => {
    expect(DETAIL).toMatch(/from\s+['"][./]+\/lib\/event-tools-api['"]/)
    expect(calls(DETAIL, 'getEventSales')).toBe(true)
    expect(calls(DETAIL, 'canManageEntries')).toBe(true)
    expect(calls(DETAIL, 'getEventSales')).toBe(true)
    expect(DETAIL).toMatch(/if \(!canManage\) return\n\s+getEventSales\(/)
    expect(DETAIL).toMatch(/canManage \? <EventSalesCard/)
    expect(DETAIL).toMatch(/RefreshControl/)
    expect(DETAIL).toMatch(/useFocusEffect\(/)
  })

  it('the roster never waits on the sales read', () => {
    // No read is bundled with another, and nothing awaits the sales read: the
    // roster sets its data and clears the spinner as soon as it answers.
    expect(DETAIL).not.toMatch(/Promise\.all/)
    expect(DETAIL).not.toMatch(/await\s+loadSales\(/)
    expect(DETAIL).not.toMatch(/await\s+getEventSales\(/)
    const load = DETAIL.slice(DETAIL.indexOf('const load = useCallback('), DETAIL.indexOf('const loadSales = useCallback('))
    expect(load).toMatch(/await getCheckinRoster\(/)
    expect(load).toMatch(/setData\(res\.data\)/)
    expect(load).not.toMatch(/getEventSales|setSales|loadSales/)
    expect(DETAIL).toMatch(/load\(\)\.finally\(/)
  })

  it('the event screen never pulls the entries list: the solo count rides on the sales answer', () => {
    expect(DETAIL).not.toMatch(/getEventEntries/)
    expect(calls(DETAIL, 'solosWaiting')).toBe(true)
  })

  it('the way in to the solo entrants shows a count only when someone is waiting', () => {
    expect(DETAIL).toMatch(/typeof solos === 'number' \? solos > 0 : isRaceKind\(/)
    expect(DETAIL).toContain('/events/solos/${id}')
    expect(DETAIL).toContain('/events/entries/${id}')
  })

  it('the sales card takes every word from the pure module, and draws no chart library', () => {
    expect(CARD).toMatch(/from\s+['"][./]+\/lib\/event-sales['"]/)
    expect(calls(CARD, 'salesView')).toBe(true)
    expect(CARD).not.toMatch(/svg|chart-kit|victory|recharts/i)
    expect(SALES_LIB).not.toMatch(/new Date\(|Date\.now\(/)
  })

  it('the entries screen decides nothing itself', () => {
    expect(ENTRIES).toMatch(/from\s+['"][./]+\/lib\/event-entries['"]/)
    expect(ENTRIES).toMatch(/from\s+['"][./]+\/lib\/event-tools-api['"]/)
    for (const name of ['canManageEntries', 'buildEntriesView', 'entryActions', 'cancelConfirm', 'cancelOutcome', 'moveChoices', 'moveConfirm', 'moveOutcome', 'moveNotifyLabel']) {
      expect(calls(ENTRIES, name), name).toBe(true)
    }
    for (const name of ['getEventEntries', 'getMoveTargets', 'moveEntry', 'cancelEntry']) expect(calls(ENTRIES, name), name).toBe(true)
    // The status of an entry is never read on the screen to allow an action.
    expect(ENTRIES).not.toMatch(/\.status\s*===/)
  })

  it('the solos screen decides nothing itself, and has no pairing', () => {
    expect(SOLOS).toMatch(/from\s+['"][./]+\/lib\/event-entries['"]/)
    for (const name of ['canManageEntries', 'buildSolosView', 'teamsForSolo', 'placeConfirm', 'placeOutcome', 'getEventEntries', 'placeSolo']) {
      expect(calls(SOLOS, name), name).toBe(true)
    }
    expect(SOLOS).not.toMatch(/\.status\s*===/)
    expect(SOLOS).not.toMatch(/pair-solos|pairSolos/)
  })

  it('every action goes through a confirm step and ends in a worded answer', () => {
    for (const code of [ENTRIES, SOLOS]) {
      expect(code).toMatch(/<ConfirmBlock/)
      expect(code).toMatch(/<Notice /)
      expect(code).toMatch(/setNotice\(/)
    }
    // The write calls sit only inside the functions the confirm buttons run.
    expect(ENTRIES).toMatch(/onConfirm=\{confirmCancel\}/)
    expect(ENTRIES).toMatch(/onConfirm=\{confirmMove\}/)
    expect(SOLOS).toMatch(/onConfirm=\{confirmPlace\}/)
  })

  it('no answer is judged on the screens: only the outcome functions read it', () => {
    for (const code of [ENTRIES, SOLOS]) {
      expect(code).not.toMatch(/success === false/)
      expect(code).not.toMatch(/\.ok\b/)
    }
    // The only `success` the screens read is the list load's own.
    expect(ENTRIES).toMatch(/res\?\.success !== true/)
    expect(SOLOS).toMatch(/res\?\.success !== true/)
  })

  it('a failed list read is worded by the pure module, never printed raw', () => {
    for (const code of [ENTRIES, SOLOS]) {
      expect(calls(code, 'listLoadError')).toBe(true)
      expect(code).not.toMatch(/setError\([^)]*res\??\.(error|message)/)
    }
  })

  it('the double-tap guard and busy state are given back in a finally', () => {
    for (const [code, fns] of [[ENTRIES, ['confirmCancel', 'confirmMove']], [SOLOS, ['confirmPlace']]]) {
      for (const fn of fns) {
        const from = code.indexOf(`async function ${fn}(`)
        const body = code.slice(from, code.indexOf('\n  }\n', from))
        expect(body, fn).toMatch(/finally \{\s*inFlight\.current = false\s*setBusy\(false\)\s*\}/)
        // Nowhere else: one place gives them back.
        expect(body.split('inFlight.current = false').length, fn).toBe(2)
      }
    }
  })

  it('no replaceAll (older JS engines on phones)', () => {
    for (const [name, code] of Object.entries({ ...SCREENS, ENTRIES_LIB, SALES_LIB })) expect(code, name).not.toMatch(/replaceAll/)
  })

  it('the list is read again from the server after every action', () => {
    for (const fn of ['confirmCancel', 'confirmMove']) {
      const body = ENTRIES.slice(ENTRIES.indexOf(`async function ${fn}(`))
      expect(body.slice(0, body.indexOf('\n  }\n')), fn).toMatch(/await load\(\)/)
    }
    const place = SOLOS.slice(SOLOS.indexOf('async function confirmPlace('))
    expect(place.slice(0, place.indexOf('\n  }\n'))).toMatch(/await load\(\)/)
  })

  it('a double tap cannot send twice', () => {
    for (const code of [ENTRIES, SOLOS]) {
      expect(code).toMatch(/inFlight = useRef\(false\)/)
      expect(code).toMatch(/inFlight\.current\) return/)
    }
  })

  it('the confirm step says a paid entry is not refunded, in the agreed words', () => {
    expect(ENTRIES_LIB).toContain("'This does not refund them. Refund from Orders on the web.'")
  })

  it('no zone is typed and no time is re-zoned on these screens', () => {
    for (const [name, code] of Object.entries({ ...SCREENS, ENTRIES_LIB, SALES_LIB })) {
      expect(code, name).not.toMatch(/Europe\/|America\//)
      expect(code, name).not.toMatch(/toLocale(Date|Time)?String\(/)
    }
  })

  it('pressable rows are at least 44pt tall', () => {
    for (const [name, code] of Object.entries({ ENTRIES, SOLOS, BITS })) {
      const pressables = code.split('<Pressable').slice(1).map((chunk) => chunk.slice(0, chunk.indexOf('>\n') === -1 ? 600 : chunk.indexOf('>\n')))
      expect(pressables.length, name).toBeGreaterThan(0)
      for (const p of pressables) expect(p, `${name}: ${p.slice(0, 80)}`).toMatch(/min-h-\[(44|48|56)px\]/)
    }
  })
})
