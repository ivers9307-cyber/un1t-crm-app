// ONEAPP.1: Repset Studio is the only iPhone app. The public app "Repset
// Fitness" was deleted from App Store Connect on 27 Dec 2026, so a build or a
// submission aimed at it can only fail. The widget's App Group is typed in
// three places that cannot import one another; they must agree, or the widget
// reads an empty store and shows nothing.
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { stripComments } from './helpers/js-code.js'

const read = (path) => readFileSync(join(__dirname, '..', path), 'utf8')
const config = stripComments(read('mobile/app.config.js'))

const GROUP = 'group.com.un1tdublin.crm.widgets'

describe('the one iPhone app', () => {
  it('is built as Repset Studio, with no switch to another app', () => {
    expect(config).toMatch(/bundleIdentifier: 'com\.un1tdublin\.crm'/)
    expect(config).not.toMatch(/LEGACY_APP|ie\.repset/)
  })

  it('is submitted to the Repset Studio record, from the one store profile', () => {
    const eas = JSON.parse(read('mobile/eas.json'))
    expect(eas.submit.production.ios.ascAppId).toBe('6770890839')
    expect(Object.keys(eas.submit)).toEqual(['production'])
    expect(Object.keys(eas.build)).toEqual(['development', 'preview', 'production'])
  })

  it.each([
    ['the app config', config],
    ['the app', stripComments(read('mobile/lib/widget-bridge.js'))],
    ['the widget', stripComments(read('mobile/targets/widgets/WidgetAPI.swift'))],
  ])('%s names the one App Group', (_name, code) => {
    expect(code.match(/group\.[a-z0-9.]+\.widgets/g)).toEqual([GROUP])
  })
})
