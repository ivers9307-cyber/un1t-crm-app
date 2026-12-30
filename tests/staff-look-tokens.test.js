// LOOK.1: the classic look must stay exactly as it was before the tokens
// became variables, both looks must define the same tokens, text must be
// readable, and only the staff shell may switch the look on.
import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import postcss from 'postcss'
import tailwind from 'tailwindcss'
import config from '../tailwind.config.js'

const css = fs.readFileSync('src/app/globals.css', 'utf8')
const tokens = (selector) => {
  const out = {}
  postcss.parse(css).walkRules((r) => {
    if (r.selector !== selector) return
    r.walkDecls(/^--un1t-/, (d) => { out[d.prop.slice(7)] = d.value.trim().split(' ').map(Number) })
  })
  return out
}
const classic = tokens(':root')
const green = tokens("[data-look='green']")
const hex = (rgb) => '#' + rgb.map((n) => n.toString(16).padStart(2, '0')).join('').toUpperCase()
const lum = (rgb) => {
  const [r, g, b] = rgb.map((n) => n / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
const contrast = (a, b) => {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}
const build = async (classes) => (await postcss([tailwind({ ...config, content: [{ raw: classes }], corePlugins: { preflight: false } })])
  .process('@tailwind utilities;', { from: undefined })).css

describe('staff look tokens', () => {
  it('keeps the classic colours', () => {
    const was = { bg: '#FFFFFF', surface: '#F7F8FA', border: '#E2E5E9', muted: '#94A3B8', subtle: '#64748B', text: '#111827', accent: '#1E293B' }
    expect(Object.fromEntries(Object.keys(was).map((k) => [k, hex(classic[k])]))).toEqual(was)
  })

  it('defines the same tokens in both looks, all of them used by Tailwind', () => {
    expect(Object.keys(green).sort()).toEqual(Object.keys(classic).sort())
    const { un1t, tone } = config.theme.extend.colors
    const used = JSON.stringify([un1t, tone]).match(/--un1t-[a-z-]+/g).map((v) => v.slice(7))
    expect([...new Set(used)].sort()).toEqual(Object.keys(classic).sort())
  })

  it('is readable in the green look', () => {
    const pairs = [['text', 'bg'], ['subtle', 'bg'], ['subtle', 'surface'], ['muted', 'surface'], ['bg', 'accent'], ['bg', 'accent-hover'], ['bg', 'menu'], ['bg', 'danger'], ['text', 'selected'], ['text', 'control'], ['accent', 'bg']]
    for (const t of ['mint', 'apricot', 'plum', 'rose', 'neutral']) pairs.push([`tone-${t}-ink`, `tone-${t}`])
    for (const [a, b] of pairs) expect(contrast(green[a], green[b]), `${a} on ${b}`).toBeGreaterThanOrEqual(4.5)
  })

  it('builds opacity classes and the green: variant', async () => {
    const out = await build('bg-un1t-border/60 text-tone-mint-ink green:rounded-xl text-xs')
    expect(out).toContain('rgb(var(--un1t-border) / 0.6)')
    expect(out).toContain('var(--un1t-tone-mint-ink)')
    expect(out).toMatch(/\[data-look="green"\] \.green\\:rounded-xl/)
    expect(out).toContain('var(--text-xs-size, 0.75rem)')
  })

  // The staff shell for a signed-in person, HostLook for the sign-in pages, and
  // a new person's own setup, which is a staff page without the shell.
  it('is switched on by the staff shell, the setup pages and the sign-in pages only', () => {
    const hits = fs.readdirSync('src', { recursive: true })
      .filter((f) => /\.jsx?$/.test(f) && !/\.test\./.test(f))
      .filter((f) => /data-look|LookScope/.test(fs.readFileSync(path.join('src', f), 'utf8').replace(/^\s*(\/\/|\*).*$/gm, '')))
    expect(hits.sort()).toEqual(['app/setup/layout.js', 'components/LookScope.jsx', 'components/StaffShell.jsx', 'components/signin/HostLook.jsx'])
  })

  it('HostLook is used by the staff sign-in pages alone, never by a page customers or hosts reach', () => {
    const hits = fs.readdirSync('src', { recursive: true })
      .filter((f) => /\.jsx?$/.test(f) && !/\.test\./.test(f))
      .filter((f) => /<HostLook/.test(fs.readFileSync(path.join('src', f), 'utf8')))
    expect(hits.sort()).toEqual(['app/login/layout.js', 'app/oauth/consent/layout.js', 'app/studio-login/page.js'])
  })
})
