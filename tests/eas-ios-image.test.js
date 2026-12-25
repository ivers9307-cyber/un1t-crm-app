// IOS27.1: an app linked against the iOS 27 SDK (Xcode 27) that has not adopted
// the UIScene life cycle is stopped by iOS 27 at launch. Until this app adopts
// it, both store profiles must name an EAS image with Xcode 26, so that a change
// in what EAS picks by itself cannot produce a store build that never opens.
// The full rule and the way out are in docs/rules/mobile.md.
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { stripComments } from './helpers/js-code.js'

const read = (path) => readFileSync(join(__dirname, '..', path), 'utf8')

const LAST_XCODE_WITHOUT_SCENES = 26

/** The iOS settings a profile builds with, following `extends` as EAS does. */
function iosSettings(profiles, name) {
  const { extends: parent, ios } = profiles[name]
  return { ...(parent ? iosSettings(profiles, parent) : {}), ...ios }
}

/** The Xcode major a fully named image carries; null for an alias or nothing. */
function xcodeMajor(image) {
  const match = /^macos-.+-xcode-(\d+)\.\d+$/.exec(image ?? '')
  return match ? Number(match[1]) : null
}

/** SDK 58 adopts scenes by itself; SDK 57 does from 57.0.23, with the switch on. */
function adoptsScenes(expoVersion, appConfig) {
  const [major, minor, patch] = expoVersion.split('.').map((part) => parseInt(part, 10))
  if (major >= 58) return true
  if (major < 57) return false
  const newEnough = minor > 0 || patch >= 23
  return newEnough && /enableSceneSupport:\s*true/.test(stripComments(appConfig))
}

describe('the EAS image the iOS store builds use', () => {
  const { build } = JSON.parse(read('mobile/eas.json'))
  const lock = JSON.parse(read('mobile/package-lock.json'))
  const adopted = adoptsScenes(lock.packages['node_modules/expo'].version, read('mobile/app.config.js'))

  it.each(['production', 'production-legacy'])('%s names an image whose Xcode this app can open with', (profile) => {
    const { image } = iosSettings(build, profile)
    const major = xcodeMajor(image)
    expect(major, `${profile} must name a full image, not "${image}"`).not.toBeNull()
    if (!adopted) expect(major).toBeLessThanOrEqual(LAST_XCODE_WITHOUT_SCENES)
  })

  it('reads an alias as no pin, and a full name as its Xcode', () => {
    for (const alias of [undefined, 'auto', 'latest', 'sdk-57']) expect(xcodeMajor(alias)).toBeNull()
    expect(xcodeMajor('macos-tahoe-26.5-xcode-26.6')).toBe(26)
    expect(xcodeMajor('macos-tahoe-26.6-xcode-27.1')).toBe(27)
  })

  it('counts scenes as adopted only with both the version and the switch', () => {
    const on = 'ios: { enableSceneSupport: true }'
    expect(adoptsScenes('57.0.8', on)).toBe(false)
    expect(adoptsScenes('57.0.34', '')).toBe(false)
    expect(adoptsScenes('57.0.34', '  // enableSceneSupport: true')).toBe(false)
    expect(adoptsScenes('57.0.23', on)).toBe(true)
    expect(adoptsScenes('58.0.1', '')).toBe(true)
  })
})
