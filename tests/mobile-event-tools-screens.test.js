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
import { raffleOpen, raffleForm, waitlistView } from '../mobile/lib/event-door-tools.js'

const ROOT = path.resolve(import.meta.dirname, '..')
const read = (rel) => stripComments(readFileSync(path.join(ROOT, rel), 'utf8'), path.basename(rel))

const DETAIL = read('mobile/app/(staff)/events/[id].jsx')
const ENTRIES = read('mobile/app/(staff)/events/entries/[id].jsx')
const SOLOS = read('mobile/app/(staff)/events/solos/[id].jsx')
const WALKUP = read('mobile/app/(staff)/events/walk-up/[id].jsx')
const WAITLIST = read('mobile/app/(staff)/events/waitlist/[id].jsx')
const RAFFLE = read('mobile/app/(staff)/events/raffle/[id].jsx')
const DOOR_LIB = read('mobile/lib/event-door-tools.js')
const CARD = read('mobile/components/EventSalesCard.jsx')
const BITS = read('mobile/components/EventToolBits.jsx')
const API = read('mobile/lib/event-tools-api.js')
const ENTRIES_LIB = read('mobile/lib/event-entries.js')
const SALES_LIB = read('mobile/lib/event-sales.js')

const calls = (code, name) => new RegExp(`\\b${name}\\(`).test(code)
const SCREENS = { DETAIL, ENTRIES, SOLOS, CARD, BITS, WALKUP, WAITLIST, RAFFLE }
const DOOR = { WALKUP, WAITLIST, RAFFLE }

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
    expect(API).not.toMatch(/pair-solos|gap-link|settle/)
    // W19b added exactly these waitlist and raffle calls, and no others: no
    // removal, no round to everyone, no void, draw or unclaim.
    const doorRoutes = (API.match(/\/api\/events\/\$\{enc\(eventId\)\}\/(waitlist|raffle)[^`]*/g) || []).sort()
    expect(doorRoutes).toEqual([
      '/api/events/${enc(eventId)}/raffle/sales',
      '/api/events/${enc(eventId)}/raffle?summary=1',
      '/api/events/${enc(eventId)}/waitlist',
      '/api/events/${enc(eventId)}/waitlist/offer',
    ])
    expect(API).not.toMatch(/void|draw|unclaim|notices/i)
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
    expect(load).not.toMatch(/getEventSales|setSales|loadSales|getEventRaffle|setRaffle|loadRaffle|getWalkUpForm|getEventWaitlist/)
    // W19b: the raffle read is the same kind of read, and the only one added.
    expect(DETAIL).not.toMatch(/await\s+loadRaffle\(/)
    expect(DETAIL).not.toMatch(/await\s+getEventRaffle\(/)
    expect(DETAIL).not.toMatch(/getWalkUpForm|getEventWaitlist|getEventEntries/)
    expect(DETAIL.match(/\bawait\s+\w+\(/g)).toEqual(['await getCheckinRoster(', 'await load('])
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
    for (const [name, code] of Object.entries({ ...SCREENS, ENTRIES_LIB, SALES_LIB, DOOR_LIB })) expect(code, name).not.toMatch(/replaceAll/)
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
    for (const [name, code] of Object.entries({ ...SCREENS, ENTRIES_LIB, SALES_LIB, DOOR_LIB })) {
      expect(code, name).not.toMatch(/Europe\/|America\//)
      expect(code, name).not.toMatch(/toLocale(Date|Time)?String\(/)
    }
  })

  it('pressable rows are at least 44pt tall', () => {
    for (const [name, code] of Object.entries({ ENTRIES, SOLOS, BITS, WALKUP, WAITLIST, RAFFLE })) {
      const pressables = code.split('<Pressable').slice(1).map((chunk) => chunk.slice(0, chunk.indexOf('>\n') === -1 ? 600 : chunk.indexOf('>\n')))
      expect(pressables.length, name).toBeGreaterThan(0)
      for (const p of pressables) expect(p, `${name}: ${p.slice(0, 80)}`).toMatch(/min-h-\[(44|48|56)px\]/)
    }
  })
})

// W19b — the three door tools: a walk-up paid by link, offering a waitlist
// place, recording a raffle sale. The same kind of check as above: wiring only.
describe('W19b — phone door tools (wiring)', () => {
  it('the API module calls the walk-up route and the web\'s own waitlist and raffle routes', () => {
    for (const route of [
      '/api/events/${enc(eventId)}/walk-up',
      '/api/events/${enc(eventId)}/waitlist',
      '/api/events/${enc(eventId)}/waitlist/offer',
      '/api/events/${enc(eventId)}/raffle?summary=1',
      '/api/events/${enc(eventId)}/raffle/sales',
    ]) expect(API, route).toContain(route)
    // The raffle is only ever read as its summary: no call asks for the page's whole state.
    expect(API).not.toMatch(/\/raffle`/)
  })

  it('an offer always names one person: the app cannot offer to the whole list', () => {
    const fn = API.slice(API.indexOf('export function offerWaitlistPlace('))
    const body = fn.slice(0, fn.indexOf('\n}\n'))
    expect(body).toMatch(/if \(!rowId\) return Promise\.resolve\(\{ success: false/)
    expect(body).toMatch(/body: \{ row_id: rowId \}/)
  })

  it('"add anyway" is sent only as a real true, and only when asked', () => {
    expect(API).toMatch(/confirmOverCapacity === true \? \{ confirm_over_capacity: true \} : \{\}/)
    expect(WALKUP).toMatch(/confirmOverCapacity: over !== null/)
    // `over` is set only from the server's own over_capacity answer.
    expect(WALKUP.match(/setOver\((?!null)/g)).toEqual(['setOver('])
    expect(WALKUP).toMatch(/if \(outcome\.kind === 'over_capacity'\) \{\s*setOver\(outcome\.detail/)
  })

  it('a raffle sale carries a request id made once per sale and kept across a retry', () => {
    expect(API).toMatch(/request_id: requestId/)
    expect(RAFFLE).toMatch(/request = useRef\(null\)/)
    const confirm = RAFFLE.slice(RAFFLE.indexOf('async function confirmSale('))
    const body = confirm.slice(0, confirm.indexOf('\n  }\n'))
    expect(body).toMatch(/requestId: request\.current\.id/)
    // The id comes only from the pure rule (same sale, same id), on Next. The
    // confirm press never makes one, and the screen mints none by itself.
    expect(body).not.toMatch(/saleRequest\(|newRequestId\(/)
    expect(RAFFLE).not.toMatch(/newRequestId\(/)
    expect(RAFFLE.match(/saleRequest\(/g)).toEqual(['saleRequest('])
    expect(RAFFLE).toMatch(/request\.current = saleRequest\(request\.current, checked\.input\)/)
    // Given up only by a recorded sale and by "Sell more".
    expect(RAFFLE.match(/request\.current = null/g)).toHaveLength(2)
  })

  it('the event screen links each tool to the right people', () => {
    expect(DETAIL).toMatch(/from\s+['"][./]+\/lib\/event-door-tools['"]/)
    expect(DETAIL).toMatch(/const showWalkUp = canView && canWalkUp\(profile\)/)
    expect(DETAIL).toMatch(/const showRaffle = canView && raffleIsOpen/)
    expect(DETAIL).toMatch(/\{showWalkUp \? \(\s*<Pressable\s+onPress=\{\(\) => router\.push\(`\/events\/walk-up\/\$\{id\}`\)\}/)
    expect(DETAIL).toMatch(/\{canManage \? \(\s*<Pressable\s+onPress=\{\(\) => router\.push\(`\/events\/waitlist\/\$\{id\}`\)\}/)
    expect(DETAIL).toMatch(/\{showRaffle \? \(\s*<Pressable\s+onPress=\{\(\) => router\.push\(`\/events\/raffle\/\$\{id\}`\)\}/)
    expect(DOOR_LIB).toContain("export const WALK_UP_LINK_LABEL = 'Walk-up: take payment by link'")
  })

  it('the raffle link\'s read is fire-and-settle: a failure hides the link, never the screen', () => {
    const fn = DETAIL.slice(DETAIL.indexOf('const loadRaffle = useCallback('))
    const body = fn.slice(0, fn.indexOf('}, ['))
    expect(body).toMatch(/if \(!canView\) return\n\s+getEventRaffle\(/)
    expect(body).toMatch(/\.then\(\(res\) => setRaffleIsOpen\(raffleOpen\(res\)\)\)/)
    expect(body).toMatch(/\.catch\(\(\) => setRaffleIsOpen\(false\)\)/)
    expect(body).not.toMatch(/setError|setLoading|setData|await/)
  })

  it('the door screens decide nothing themselves', () => {
    for (const [name, code] of Object.entries(DOOR)) {
      expect(code, name).toMatch(/from\s+['"][./]+\/lib\/event-door-tools['"]/)
      expect(code, name).toMatch(/from\s+['"][./]+\/lib\/event-tools-api['"]/)
      expect(code, name).not.toMatch(/\.status\s*===/)
      expect(code, name).not.toMatch(/success === false|\.success\b|(res|answer|next)\??\.(error|message|status|data)\b/)
      expect(code, name).not.toMatch(/console\./)
    }
    for (const name of ['canWalkUp', 'walkUpForm', 'walkUpInput', 'walkUpConfirm', 'walkUpOutcome', 'walkUpShareMessage', 'walkUpPaidCheck', 'getWalkUpForm', 'createWalkUp', 'getEventEntries']) expect(calls(WALKUP, name), name).toBe(true)
    for (const name of ['canManageEntries', 'waitlistView', 'offerConfirm', 'offerOutcome', 'getEventWaitlist', 'offerWaitlistPlace', 'useStudioZone']) expect(calls(WAITLIST, name), name).toBe(true)
    for (const name of ['raffleForm', 'raffleInput', 'raffleConfirm', 'raffleOutcome', 'saleRequest', 'quantityTyping', 'quantityOnBlur', 'quantityStep', 'getEventRaffle', 'recordRaffleSale']) expect(calls(RAFFLE, name), name).toBe(true)
  })

  it('the phone works out no money', () => {
    // No price is multiplied, summed or divided on a screen or in the module:
    // the walk-up's amount is the server's label and a sale's total the server's.
    for (const [name, code] of Object.entries({ ...DOOR, DOOR_LIB })) {
      expect(code, name).not.toMatch(/_cents\s*[*+/-]|[*+/]\s*\w+[._]?(price|cents)/i)
      expect(code, name).not.toMatch(/priceForQuantity/)
    }
    expect(WALKUP).toMatch(/\{result\.amount\}/)
    expect(RAFFLE).toMatch(/sale\.total/)
  })

  // What the three screens keep in state is what these reducers answer. A
  // payload with contact details in it goes in; none may come out.
  const LEAKS = /example\.test|\+353|8500000|Alex|Sam Example|c0000000|buyer|email|phone|contact|total|sales|draws/i
  const WAITLIST_PAYLOAD = {
    success: true,
    data: {
      waiting: 2,
      open_notices: [{ email: 'notice@example.test' }],
      rows: [
        { id: 'w1', name: 'Pat', email: 'pat@example.test', phone: '+353850000001', headcount: 2, status: 'waiting', contact_id: 'c0000000-0000-4000-8000-0000000000c1' },
        { id: 'w2', name: 'Jo', email: 'jo@example.test', phone: '+353850000002', headcount: 1, status: 'offered', last_offered_at: '2026-10-03T13:05:00Z', removed_by_name: 'Sam Example' },
      ],
    },
  }
  // The whole page state an older server answers when it ignores ?summary=1.
  const RAFFLE_PAYLOAD = {
    success: true,
    data: {
      raffle: { id: 'r1', name: 'Raffle', sales_open: true, currency: 'EUR', ticket_price_cents: 500, ticket_options: [{ tickets: 3, price_cents: 1200 }], email_subject: 'Your tickets', next_ticket_number: 44 },
      sales: [{ id: 's1', contact_id: 'c0000000-0000-4000-8000-0000000000c1', buyer_name: 'Alex', buyer_email: 'alex@example.test', total_cents: 1200 }],
      draws: [{ id: 'd1', buyer_name: 'Alex', buyer_email: 'alex@example.test', ticket_number: 41 }],
      totals: { tickets: 3, cents: 1200 },
      can_manage: true,
    },
  }

  it('nothing with an email, a phone or a buyer in it survives the reducers the screens store', () => {
    const waitlist = waitlistView(WAITLIST_PAYLOAD, { zone: 'UTC', canManage: true })
    expect(waitlist.rows.map((r) => r.name)).toEqual(['Pat', 'Jo'])
    expect(JSON.stringify(waitlist)).not.toMatch(LEAKS)

    const form = raffleForm(RAFFLE_PAYLOAD, (cents) => `€${cents / 100}`)
    expect(form).toMatchObject({ state: 'ok', name: 'Raffle', presets: [1, 3] })
    expect(JSON.stringify(form)).not.toMatch(LEAKS)

    // The event screen keeps one boolean.
    expect(raffleOpen(RAFFLE_PAYLOAD)).toBe(true)
    expect(typeof raffleOpen(RAFFLE_PAYLOAD)).toBe('boolean')
  })

  it('no raw answer is put in state on the waitlist, raffle or event screen', () => {
    // Every setter that takes a read takes the reducer's answer.
    expect(WAITLIST.match(/setView\(/g)).toEqual(['setView('])
    expect(WAITLIST).toMatch(/reduced = waitlistView\(await getEventWaitlist\(/)
    expect(WAITLIST).toMatch(/setView\(reduced\)/)
    expect(RAFFLE.match(/setForm\(/g)).toEqual(['setForm('])
    expect(RAFFLE).toMatch(/reduced = raffleForm\(await getEventRaffle\(/)
    expect(RAFFLE).toMatch(/setForm\(reduced\)/)
    expect(DETAIL.match(/setRaffle\w*\(/g)).toEqual(['setRaffleIsOpen(', 'setRaffleIsOpen('])
    // The route's answer is never given a name that could be stored: the two
    // reads are reduced in the same expression that awaits them.
    for (const [name, code] of Object.entries({ WAITLIST, RAFFLE })) {
      expect(code, name).not.toMatch(/(const|let)\s+(res|next|raw|payload)\b/)
      expect(code, name).not.toMatch(/=\s*await\s+(getEventWaitlist|getEventRaffle)\(/)
      // The write's answer goes to the outcome function and nowhere else.
      expect(code.match(/\banswer\b(?!\s*=)/g), name).toEqual(['answer'])
      expect(code, name).not.toMatch(/set[A-Z]\w*\(\s*answer\b/)
    }
    expect(WAITLIST).not.toMatch(/\.email|\.phone|selectable/)
    expect(WAITLIST).toMatch(/\{WAITLIST_ALL_NOTE\}/)
    expect(RAFFLE).not.toMatch(/\.sales\b|\.draws\b|\.totals\b|void|unclaim/i)
  })

  it('a payment link on screen is never hidden by the form\'s own reload', () => {
    // The result is tested before the form's load state, and the form is not
    // read again while a result shows.
    const jsx = WALKUP.slice(WALKUP.indexOf('{!canUse ? ('))
    expect(jsx.indexOf("step === 'result' && result ? (")).toBeGreaterThan(-1)
    expect(jsx.indexOf("step === 'result' && result ? (")).toBeLessThan(jsx.indexOf(') : !form ? ('))
    expect(jsx.indexOf("step === 'confirm' && input ? (")).toBeLessThan(jsx.indexOf(') : !form ? ('))
    const load = WALKUP.slice(WALKUP.indexOf('const load = useCallback('))
    expect(load.slice(0, load.indexOf('}, ['))).toMatch(/if \(showingResult\.current\) return\s+let next = null/)
    expect(WALKUP).toMatch(/showingResult\.current = true\s+setResult\(/)
  })

  it('an entry found again shows what it holds, in the module\'s words', () => {
    expect(WALKUP).toMatch(/walkUpOutcome\(res, \{ name: input\.name, input \}\)/)
    expect(WALKUP).toMatch(/\{result\.existing \? /)
    expect(WALKUP).toMatch(/\{result\.differs \? /)
    expect(DOOR_LIB).toContain("'This is not what you entered. To change it, cancel that entry in Entries first.'")
  })

  it('the raffle quantity field keeps what is typed and is held to its limits only on blur and on Next', () => {
    expect(RAFFLE).toMatch(/useState\('1'\)/)
    expect(RAFFLE).toMatch(/onChangeText=\{\(v\) => setQuantity\(quantityTyping\(v\)\)\}/)
    expect(RAFFLE).toMatch(/onBlur=\{\(\) => setQuantity\(\(q\) => quantityOnBlur\(q\)\)\}/)
    expect(RAFFLE).not.toMatch(/clampQuantity/)
  })

  it('every write goes through a confirm step and ends in a worded answer', () => {
    expect(WALKUP).toMatch(/onConfirm=\{confirmCreate\}/)
    expect(WAITLIST).toMatch(/onConfirm=\{confirmOffer\}/)
    expect(RAFFLE).toMatch(/onConfirm=\{confirmSale\}/)
    for (const [name, code, write, fn] of [['WALKUP', WALKUP, 'createWalkUp', 'confirmCreate'], ['WAITLIST', WAITLIST, 'offerWaitlistPlace', 'confirmOffer'], ['RAFFLE', RAFFLE, 'recordRaffleSale', 'confirmSale']]) {
      expect(code, name).toMatch(/<ConfirmBlock/)
      expect(code, name).toMatch(/<Notice /)
      // The write is called in one place: the function the confirm button runs.
      expect(code.split(`${write}(`).length, name).toBe(2)
      const from = code.indexOf(`async function ${fn}(`)
      const body = code.slice(from, code.indexOf('\n  }\n', from))
      expect(body, name).toContain(`${write}(`)
      expect(body, name).toMatch(/inFlight\.current\) return\n\s+inFlight\.current = true/)
      expect(body, name).toMatch(/finally \{\s*inFlight\.current = false\s*setBusy\(false\)\s*\}/)
      expect(body.split('inFlight.current = false').length, name).toBe(2)
    }
  })

  it('the waitlist is read again from the server after an offer', () => {
    const body = WAITLIST.slice(WAITLIST.indexOf('async function confirmOffer('))
    expect(body.slice(0, body.indexOf('\n  }\n'))).toMatch(/await load\(\)/)
  })

  it('"Check if paid" is a button: nothing polls', () => {
    for (const [name, code] of Object.entries(DOOR)) expect(code, name).not.toMatch(/setInterval|setTimeout/)
    expect(WALKUP).toMatch(/onPress=\{checkPaid\}/)
    const fn = WALKUP.slice(WALKUP.indexOf('async function checkPaid('))
    const body = fn.slice(0, fn.indexOf('\n  }\n'))
    expect(body).toMatch(/getEventEntries\(/)
    expect(body).toMatch(/finally \{\s*checkFlight\.current = false\s*setChecking\(false\)\s*\}/)
    expect(WALKUP.split('checkPaid').length).toBe(3)
  })

  it('the QR code is the server\'s picture: no QR or SVG library on the phone', () => {
    expect(WALKUP).toMatch(/<Image\s+source=\{\{ uri: result\.qr \}\}/)
    expect(WALKUP).not.toMatch(/qrcode|react-native-svg|expo-barcode/i)
    expect(WALKUP).toMatch(/Share\.share\(/)
    expect(WALKUP).toMatch(/selectable>\{result\.payUrl\}/)
    const pkg = JSON.parse(readFileSync(path.join(ROOT, 'mobile/package.json'), 'utf8'))
    expect(Object.keys({ ...pkg.dependencies, ...pkg.devDependencies }).filter((d) => /qr/i.test(d))).toEqual([])
  })

  it('the agreed words are in the module, not on a screen', () => {
    for (const words of [
      "'This holds their place and creates a payment link. Nothing is charged until they pay. Nothing is sent to them now. When they pay, their ticket is emailed. If they never pay, any follow-up this studio sends for unfinished bookings applies.'",
      "'Ask them to scan this with their phone camera.'",
      "'The entry may or may not have been created. Check Entries before trying again.'",
      "'Not available yet. Update pending.'",
      "'To offer to everyone, use the web.'",
      "'The place is not held for them: it goes to whoever books first.'",
      "'It does not charge anyone: take the money first.'",
      "'The sale may or may not have been recorded. Check Raffle on the web before selling again.'",
      "R('paid', 'ok', 'Paid — they are on the list')",
      "R('unpaid', 'warn', 'Not paid yet')",
    ]) expect(DOOR_LIB, words).toContain(words)
  })

  it('the pure module has no clock and no IO', () => {
    expect(DOOR_LIB).not.toMatch(/new Date\(|Date\.now\(|\bfetch\(|from\s+['"]react|from\s+['"]\.\/api['"]/)
  })
})

