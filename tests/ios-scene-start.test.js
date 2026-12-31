// IOS27.2: with scenes, Expo starts React Native only when a window connects,
// so a background wake (a gym arrival with the app closed) would run no
// JavaScript and report nothing. mobile/modules/scene-start covers that. These
// pins catch the ways it could silently stop being part of the app.
// The full rule is in docs/rules/mobile.md.
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { stripComments } from './helpers/js-code.js'

const read = (path) => readFileSync(join(__dirname, '..', 'mobile', path), 'utf8')

describe('the iOS start-up module', () => {
  const config = stripComments(read('app.config.js'))

  it('is linked: the subscriber Expo is told about exists', () => {
    const [name] = JSON.parse(read('modules/scene-start/expo-module.config.json')).apple.appDelegateSubscribers
    expect(read(`modules/scene-start/ios/${name}.swift`)).toContain(`public class ${name}: ExpoAppDelegateSubscriber`)
  })

  it('names a scene delegate that exists under that Objective-C name', () => {
    const [, name] = /UISceneDelegateClassName:\s*'(\w+)'/.exec(config)
    expect(read(`modules/scene-start/ios/${name}.swift`)).toContain(`@objc(${name})`)
  })

  // Expo SDK 58 keeps its own manifest in the project template. EAS reads the
  // config with no template there, so ours is whole, in the config itself.
  it('is named by a whole scene manifest in ios.infoPlist, not patched in by a plugin', () => {
    const infoPlist = config.slice(config.indexOf('infoPlist: {'), config.indexOf('plugins: ['))
    expect(infoPlist).toMatch(/UIApplicationSceneManifest: \{\s*UIApplicationSupportsMultipleScenes: false,/)
    expect(infoPlist).toMatch(/UIWindowSceneSessionRoleApplication: \[\s*\{\s*UISceneConfigurationName: 'Default Configuration',\s*UISceneDelegateClassName: 'RepsetSceneDelegate',\s*\},\s*\]/)
    expect(config).not.toMatch(/modResults\.UIApplicationSceneManifest/)
  })
})
