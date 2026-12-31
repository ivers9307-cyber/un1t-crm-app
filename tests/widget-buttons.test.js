// WIDGET.5: the Studio Controls widget's buttons. Its Swift is not run by any
// test here, so this holds the few lines that broke it before, each found by
// tapping the widget in the simulator.
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { stripComments } from './helpers/js-code.js'

const read = (name) => stripComments(readFileSync(join(__dirname, '../mobile/targets/widgets', name), 'utf8'))
const view = read('StudioControlsWidget.swift')
const intents = read('StudioControlsIntents.swift')
const devices = read('DeviceEntity.swift')

describe('the Studio Controls buttons', () => {
  it('answer a tap at once: a Toggle, whose position every tap really flips', () => {
    expect(view).toMatch(/Toggle\(isOn: side, intent: intent\)/)
    expect(view).not.toMatch(/Button\(intent:/)
    // The door's own intent, and the one path the other three share.
    expect(intents.match(/TapSide\.flip\(/g)).toHaveLength(2)
  })

  it('never switch off the system fade, which made taps open the app instead', () => {
    expect(view).not.toMatch(/invalidatableContent/)
  })

  it('never throw an answer away', () => {
    expect(intents).not.toMatch(/try\?/)
    expect(intents).not.toMatch(/WidgetAPI\.call/)
  })

  it('read device names from the phone before asking the server', () => {
    const body = devices.slice(devices.indexOf('func entities(for'), devices.indexOf('func suggestedEntities'))
    expect(body).toMatch(/if identifiers\.contains\(where: \{ WidgetDeviceStore\.label\(for: \$0\) == nil \}\)/)
    expect(body).not.toMatch(/WidgetAPI\.call/)
  })

  it('still need two taps to open a door', () => {
    expect(intents).toMatch(/guard ArmState\.isArmed\(doorId\) else/)
  })
})
