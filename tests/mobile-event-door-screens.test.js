// W18 — the phone's event check-in screens (the roster and the scanner).
//
// This pins WIRING, not rendering: there is no RN component test runner, so
// nothing here draws a screen or proves what a person sees. The decisions live
// in tested pure code (mobile/lib/event-door.js, event-door.test.js); these
// checks only say the screens import that module and call its named functions,
// reach the API only through event-checkin-api (so through api()), and no
// longer judge a check-in answer by "it did not say false".
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, it, expect } from 'vitest'
import { stripComments } from './helpers/js-code.js'

const ROOT = path.resolve(import.meta.dirname, '..')
const read = (rel) => stripComments(readFileSync(path.join(ROOT, rel), 'utf8'), path.basename(rel))

const ROSTER = read('mobile/app/(staff)/races/checkin/[id].jsx')
const SCAN = read('mobile/app/(staff)/races/scan.jsx')

const calls = (code, name) => new RegExp(`\\b${name}\\(`).test(code)

describe('W18 — phone event check-in screens (wiring)', () => {
  it('both import the pure module', () => {
    for (const code of [ROSTER, SCAN]) expect(code).toMatch(/from\s+['"][./]+\/lib\/event-door['"]/)
  })

  it('both reach the API only through event-checkin-api', () => {
    for (const code of [ROSTER, SCAN]) {
      expect(code).toMatch(/from\s+['"][./]+\/lib\/event-checkin-api['"]/)
      expect(code).not.toMatch(/\bfetch\(/)
      expect(code).not.toMatch(/Authorization|Bearer/)
      expect(code).not.toMatch(/from\s+['"][^'"]*\/src\//)
      expect(code).not.toMatch(/supabase/)
    }
  })

  it('the roster calls the named functions', () => {
    for (const name of ['doorOutcome', 'undoOutcome', 'teamOutcome', 'checkedInAtLabel', 'payChip', 'buildDoorView', 'findOthers', 'createTapClock']) {
      expect(calls(ROSTER, name), name).toBe(true)
    }
    expect(ROSTER).toMatch(/DOOR_FILTERS/)
    expect(ROSTER).toMatch(/useStudioZone\(\)/)
  })

  it('the scanner words a repeat with the first check-in time, in the studio zone', () => {
    expect(SCAN).toMatch(/const zone = useStudioZone\(\)/)
    expect(SCAN).toMatch(/doorOutcome\(res, \{ at: checkedInAtLabel\(res\?\.data\?\.checked_in_at, zone\) \}\)/)
  })

  it('the scanner calls the named functions', () => {
    for (const name of ['doorOutcome', 'createScanGate', 'holdsTicket']) expect(calls(SCAN, name), name).toBe(true)
    expect(SCAN).toMatch(/onBarcodeScanned=\{handleScan\}/)
  })

  it('no check-in answer is judged by success === false', () => {
    // The roster's list read still reports a refused load that way; that is not a check-in.
    expect(SCAN).not.toMatch(/success === false/)
    expect(ROSTER).not.toMatch(/success === false\) patch/)
    expect(SCAN).not.toMatch(/result\.ok\b/)
  })

  it('no zone is typed on these screens', () => {
    for (const code of [ROSTER, SCAN]) expect(code).not.toMatch(/Europe\/|America\//)
  })
})
