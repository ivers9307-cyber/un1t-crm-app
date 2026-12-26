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
  const plugins = config.slice(config.indexOf('plugins: ['))

  it('is linked: the subscriber Expo is told about exists', () => {
    const [name] = JSON.parse(read('modules/scene-start/expo-module.config.json')).apple.appDelegateSubscribers
    expect(read(`modules/scene-start/ios/${name}.swift`)).toContain(`public class ${name}: ExpoAppDelegateSubscriber`)
  })

  it('names a scene delegate that exists under that Objective-C name', () => {
    const [, name] = /UISceneDelegateClassName:\s*'(\w+)'/.exec(config)
    expect(read(`modules/scene-start/ios/${name}.swift`)).toContain(`@objc(${name})`)
  })

  it('swaps the class after Expo writes the manifest: listed above expo-build-properties', () => {
    const ours = plugins.indexOf('withRepsetSceneDelegate')
    expect(ours).toBeGreaterThan(-1)
    expect(ours).toBeLessThan(plugins.indexOf("'expo-build-properties'"))
  })
})
