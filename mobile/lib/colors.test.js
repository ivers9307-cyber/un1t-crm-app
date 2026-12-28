import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { un1t, tone, stage, semantic } from './colors.js'

// Drift guard. The web's green look, mobile/tailwind.config.js and colors.js
// must hold the same values. Both files are read as TEXT: importing the
// Tailwind config runs require('nativewind/preset'), which does not load here.
const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8')
const kebab = (k) => k.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)

const css = read('../../src/app/globals.css')
const green = css.slice(css.indexOf("[data-look='green'] {"))
const web = {}
for (const m of green.slice(0, green.indexOf('\n}')).matchAll(/--un1t-([a-z-]+):\s*(\d+) (\d+) (\d+)/g)) {
  web[m[1]] = `#${[m[2], m[3], m[4]].map((n) => Number(n).toString(16).padStart(2, '0')).join('')}`.toUpperCase()
}
const cfg = read('../tailwind.config.js')
const tw = {}
for (const m of cfg.matchAll(/'un1t-([a-z-]+)':\s*'(#[0-9A-Fa-f]{6})'/g)) tw[m[1]] = m[2].toUpperCase()

// Only on the phone: words and a raised button on the dark green top.
const PHONE_ONLY = ['menuText', 'menuRaised']

const luminance = (hex) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
const contrast = (a, b) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

describe('one palette in three places', () => {
  for (const [key, value] of Object.entries(un1t)) {
    it(`un1t.${key}`, () => {
      expect(tw[kebab(key)]).toBe(value)
      if (!PHONE_ONLY.includes(key)) expect(web[kebab(key)]).toBe(value)
    })
  }
  for (const [name, { bg, ink }] of Object.entries(tone)) {
    it(`tone.${name}`, () => {
      expect(web[`tone-${name}`]).toBe(bg)
      expect(web[`tone-${name}-ink`]).toBe(ink)
      expect(cfg).toContain(`${name}: { DEFAULT: '${bg}', ink: '${ink}' }`)
    })
  }
})

describe('words can be read (4.5:1)', () => {
  const pairs = [
    ...['text', 'muted', 'subtle', 'accent', 'danger'].flatMap((k) => [[k, un1t[k], un1t.bg], [`${k} on surface`, un1t[k], un1t.surface]]),
    ['white on accent', '#FFFFFF', un1t.accent],
    ['white on danger', '#FFFFFF', un1t.danger],
    ['white on the dark green top', '#FFFFFF', un1t.menu],
    ['quiet words on the dark green top', un1t.menuText, un1t.menu],
    ['white on its raised button', '#FFFFFF', un1t.menuRaised],
    ['accent on selected', un1t.accentHover, un1t.selected],
    ...Object.entries(tone).map(([k, t]) => [`tone ${k}`, t.ink, t.bg]),
  ]
  for (const [name, fg, bg] of pairs) it(name, () => expect(contrast(fg, bg)).toBeGreaterThanOrEqual(4.5))
})

describe('shape', () => {
  it('all values are 6-digit hex', () => {
    for (const v of [...Object.values(un1t), ...Object.values(stage), ...Object.values(semantic)]) expect(v).toMatch(/^#[0-9A-Fa-f]{6}$/)
  })
})
