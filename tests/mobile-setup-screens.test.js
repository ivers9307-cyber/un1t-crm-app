// ONBOARD.6 — there is no React Native test runner, so the rules live in
// mobile/lib/setup.js (tested) and this pins that the screens use them.
import fs from 'node:fs'
import { describe, expect, it } from 'vitest'
import { stripComments } from './helpers/js-code.js'

const read = (f) => stripComments(fs.readFileSync(`mobile/${f}`, 'utf8'), f)
const SETUP = 'app/(staff)/setup'

describe('a new person’s setup in the app', () => {
  it('covers every staff screen, a deep link’s included', () => {
    const layout = read('app/(staff)/_layout.jsx')
    expect(layout.indexOf('<SetupGate')).toBeGreaterThan(layout.indexOf('</Stack>'))
    expect(read('components/SetupGate.jsx')).toMatch(/setupHolds\(\{ setup, segments, pathname \}\)/)
  })
  it('comes before the location screen', () => {
    const layout = read('app/(staff)/_layout.jsx')
    expect(layout.indexOf('<LocationGate')).toBeGreaterThan(layout.indexOf('<SetupGate'))
  })
  it('the tabs do not ask about notifications while the setup is open', () => {
    expect(read('app/(staff)/(tabs)/_layout.jsx')).toMatch(/profile && !settingUp &&/)
  })
  it('nobody is set up on a shared studio iPad', () => {
    expect(read('lib/setup-context.jsx')).toMatch(/if \(await getPairing\(\)\) return \{ success: true, data: null \}/)
  })
  it('opens one photo picker at a time, held from before the question', () => {
    const photo = read(`${SETUP}/photo.jsx`)
    expect(photo.indexOf('opening.current = true')).toBeLessThan(photo.indexOf('requestCameraPermissionsAsync'))
    expect(photo).toMatch(/finally \{\s+opening\.current = false/)
  })
  it('never asks to see all of somebody’s photos', () => {
    expect(read(`${SETUP}/photo.jsx`)).not.toMatch(/requestMediaLibraryPermissions/)
  })
  it('agrees to the version on the screen, in the server’s words', () => {
    const policy = read('app/(staff)/policies/[slug].jsx')
    expect(policy).toMatch(/versionId=\{ver\.id\}/)
    expect(policy).toMatch(/\{words\.statement\}/)
  })
  it('never says a photo is optional', () => {
    expect(read(`${SETUP}/photo.jsx`)).not.toMatch(/optional/i)
  })
  it('somebody asked for one step has no "Your setup", and looks again when the app comes back', () => {
    expect(read('app/(staff)/(tabs)/more.jsx')).toMatch(/if \(setup && !setup\.hereBefore\) tiles\.push/)
    expect(read(`${SETUP}/index.jsx`)).toMatch(/<Redirect href=\{straightTo\}/)
    expect(read('lib/setup-context.jsx')).toMatch(/again \|\| Date\.now\(\) - askedAt\.current > ASK_AGAIN_MS/)
  })
})
