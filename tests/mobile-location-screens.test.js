// ONBOARD.7 — there is no React Native test runner, so the rules live in
// mobile/lib/location-wall.js (tested) and this pins that the screens use them.
import fs from 'node:fs'
import { describe, expect, it } from 'vitest'
import { stripComments } from './helpers/js-code.js'

const read = (f) => stripComments(fs.readFileSync(`mobile/${f}`, 'utf8'), f)
const page = read('app/(staff)/location/index.jsx')

describe('location in the app', () => {
  it('covers every staff screen, a deep link’s included', () => {
    const layout = read('app/(staff)/_layout.jsx')
    expect(layout.indexOf('<LocationGate')).toBeGreaterThan(layout.indexOf('</Stack>'))
    expect(read('components/LocationGate.jsx')).toMatch(/locationHolds\(\{ state, setup, setupLoading, segments, pathname \}\)/)
  })
  it('says what it is for before the phone asks (Google Play)', () => {
    expect(page.indexOf('{config.gate_copy}')).toBeGreaterThan(0)
    expect(page.indexOf('{config.gate_copy}')).toBeLessThan(page.indexOf('turnItOn}'))
    // Only the button asks: nothing on the page does so by itself.
    expect(page).not.toMatch(/request(Fore|Back)groundPermissions|useEffect/)
  })
  it('always offers a way to say no', () => {
    expect(page).toMatch(/router\.push\('\/location\/excuse'\)/)
  })
  it('asks nothing of a shared studio iPad, or of somebody viewing as a colleague', () => {
    const provider = read('lib/location-context.jsx')
    expect(provider).toMatch(/const key = userId && !impersonatingFrom \? userId : null/)
    expect(provider).toMatch(/const config = key && isKiosk === false &&/)
  })
  it('Home does not ask again for what they said no to', () => {
    expect(read('app/(staff)/(tabs)/index.jsx')).toMatch(/const showNudge = !byHand && /)
  })
})
