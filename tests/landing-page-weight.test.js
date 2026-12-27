// PERF.7 — the public landing page downloads only what it renders: the booking
// and funnel widgets and the staff edit tools are reached through the
// next/dynamic wrappers in lazy.jsx, never imported statically.
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { staticImportsOf } from './_static-imports.js'

const BLOCK_RENDERERS = 'src/components/landing-page/BlockRenderers.jsx'
const PUBLIC_PAGE = 'src/app/(public)/[slug]/[[...rest]]/page.js'
const LAZY = 'src/components/landing-page/lazy.jsx'
// The other server-rendered landing files that could import a widget.
const PAGE_LAYOUT = 'src/components/landing-page/PageLayout.jsx'
const EVENTS_PAGE = 'src/components/landing-page/StudioEventsPage.jsx'
const STUDIO_SHELL = 'src/components/landing-page/StudioShell.jsx'

// Both spellings of each: from a sibling file and through the alias.
const LAZY_ONLY = ['@/components/BookingWidget', '@/components/RaceSignupWidget', '@/components/WaitlistWidget',
  '@/components/ClassFunnel',
  ...['PaidTrialFunnel', 'CampaignFunnel', 'CorpPromoFunnel', 'EditModeOverlay', 'EditableImage', 'HeroMediaTools',
    'LogoSwapper'].flatMap((name) => [`./${name}`, `@/components/landing-page/${name}`])]

const VISITOR_WIDGETS = ['BookingWidget', 'RaceSignupWidget', 'WaitlistWidget', 'ClassFunnel', 'PaidTrialFunnel',
  'CampaignFunnel', 'CorpPromoFunnel']
const EDIT_TOOLS = ['EditModeOverlay', 'EditableImage', 'HeroMediaTools', 'LogoSwapper']

// From `export const <name> = dynamic(` to its closing `)`.
function declarationOf(source, name) {
  const start = source.indexOf(`export const ${name} = dynamic(`)
  if (start < 0) throw new Error(`lazy.jsx has no dynamic() export named ${name}`)
  let depth = 0
  for (let i = source.indexOf('(', start); i < source.length; i += 1) {
    if (source[i] === '(') depth += 1
    if (source[i] === ')' && (depth -= 1) === 0) return source.slice(start, i + 1)
  }
  throw new Error(`unclosed dynamic() for ${name}`)
}

describe('landing page weight', () => {
  it.each([BLOCK_RENDERERS, PUBLIC_PAGE, PAGE_LAYOUT, EVENTS_PAGE, STUDIO_SHELL])('%s imports widgets and edit tools only through lazy.jsx', (file) => {
    const imports = staticImportsOf(readFileSync(file, 'utf8'))
    for (const spec of LAZY_ONLY) expect(imports).not.toContain(spec)
  })

  it('lazy.jsx is a client module, so ssr: false is legal in it', () => {
    expect(readFileSync(LAZY, 'utf8')).toMatch(/^'use client'/)
  })

  it('lazy.jsx keeps server rendering for visitor widgets and drops it for edit tools', () => {
    const lazySource = readFileSync(LAZY, 'utf8')
    for (const name of VISITOR_WIDGETS) expect(declarationOf(lazySource, name)).not.toMatch(/ssr:\s*false/)
    for (const name of EDIT_TOOLS) expect(declarationOf(lazySource, name)).toMatch(/ssr:\s*false/)
  })
})
