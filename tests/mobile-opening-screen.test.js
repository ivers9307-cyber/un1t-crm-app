// IOS27.3: the app opened on plain white because its splash settings sat in a
// top-level `splash` key SDK 57 does not read, while the plugin was listed with
// no options and so did nothing. The full rule is in docs/rules/mobile.md.
import { describe, expect, it } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { stripComments } from './helpers/js-code.js'

const MOBILE = join(__dirname, '..', 'mobile')
const config = stripComments(readFileSync(join(MOBILE, 'app.config.js'), 'utf8'))
const INK = '#131316'

// The options object handed to the plugin, or null when it is listed bare.
const plugin = /\[\s*'expo-splash-screen',\s*(\{[\s\S]*?\n {6}\}),\s*\]/.exec(config)?.[1] ?? null

describe('the opening screen', () => {
  it('gives expo-splash-screen its options, on both phones', () => {
    expect(plugin).not.toBeNull()
    expect(plugin.match(/backgroundColor: '([^']+)'/g)).toEqual([
      `backgroundColor: '${INK}'`,
      `backgroundColor: '${INK}'`,
    ])
    expect(plugin).toContain('android: {')
  })

  it('names pictures that exist', () => {
    const images = [...plugin.matchAll(/image: '([^']+)'/g)].map((m) => m[1])
    expect(images).toHaveLength(2)
    images.forEach((path) => expect(existsSync(join(MOBILE, path))).toBe(true))
  })

  it('has no top-level splash key, which nothing reads', () => {
    expect(config).not.toMatch(/^ {2}splash:/m)
  })
})
