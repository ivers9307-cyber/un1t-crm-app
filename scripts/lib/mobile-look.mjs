// APPLOOK.1: the pure half of `npm run check:mobile-look`: what counts as old
// hand styling on the staff side of the phone app. No file system access, so
// tests drive it with source strings.

import * as espree from 'espree'

/** What is counted, in report order. `use` is the advice on a failure. */
export const MOBILE_CATEGORIES = Object.freeze({
  colours: { label: 'typed colours', use: 'colors.* from mobile/lib/colors.js, or an un1t-* / tone-* class' },
  palette: { label: 'raw palette classes (text-red-700)', use: 'an un1t-* or tone-* class, or Tag / Notice from components/ui' },
  tinyText: { label: 'text below 13px', use: 'text-[13px] or larger' },
  caps: { label: 'capital-letter labels', use: 'sentence case' },
})

// THE EXCEPTIONS. A path ending in '/' is a directory. `kinds` are the only
// kinds the file may hold; with none named, the whole file is content.
export const EXEMPT = Object.freeze([
  { path: 'mobile/app/(member)/', reason: 'the member side has its own dark look' },
  { path: 'mobile/components/member/', reason: 'the member side has its own dark look' },
  { path: 'mobile/lib/member/', reason: 'the member side has its own dark look' },
  { path: 'mobile/components/TvTemplateCanvas.jsx', reason: 'draws what a studio TV shows' },
  { path: 'mobile/components/HyroxBoardRN.jsx', reason: 'draws the HYROX TV board' },
  { path: 'mobile/lib/tv-api.js', kinds: ['colours'], reason: 'the colour a TV template zone starts with' },
  { path: 'mobile/lib/tv-template-studio.js', kinds: ['colours', 'tinyText'], reason: 'the colours a TV template offers; its sizes are a share of the TV, not pixels' },
  { path: 'mobile/components/RepsetLoader.jsx', kinds: ['colours'], reason: 'the Repset mark, shared with the member side' },
  { path: 'mobile/components/IdentitySwitcher.jsx', kinds: ['colours', 'tinyText', 'caps'], reason: 'shared with the member side, drawn there in the member look' },
  { path: 'mobile/app/account-not-set-up.jsx', kinds: ['colours'], reason: 'for a person with no staff or member side, in the member look' },
  { path: 'mobile/lib/colors.js', kinds: ['colours'], reason: 'where the colours are defined' },
])

const ROOTS = ['mobile/app/', 'mobile/components/', 'mobile/lib/']
const exceptionFor = (file) => EXEMPT.find(({ path }) => (path.endsWith('/') ? file.startsWith(path) : file === path))

/** Does the staff look apply to this file? */
export function isStaffMobileSource(file) {
  if (!/\.jsx?$/.test(file) || /\.test\.jsx?$/.test(file)) return false
  if (!ROOTS.some((r) => file.startsWith(r))) return false
  const exception = exceptionFor(file)
  return !exception || Boolean(exception.kinds)
}

const HUES = 'slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose'
const PATTERNS = {
  colours: /(?<![\w&/#-])#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3})(?![\w-])|\brgba?\(\s*\d/gi,
  palette: new RegExp(`(?<![\\w-])(?:bg|text|border(?:-[xytrbl])?|fill|stroke|divide|ring|shadow|placeholder)-(?:${HUES})-(?:50|[1-9]00|950)(?![\\w-])`, 'g'),
  tinyText: /(?<![\w-])text-xs(?![\w-])|(?<![\w-])text-\[(?:\d|1[0-2])(?:\.\d+)?px\]|fontSize:\s*(?:\d|1[0-2])(?:\.\d+)?(?![\d.])/g,
  // A TV template zone has a field called uppercase; that is data.
  caps: /(?<![\w.-])uppercase(?![\w-]|\s*:)/g,
}

/** The source with every comment blanked, so prose about colours never counts. */
function withoutComments(code) {
  const { comments } = espree.parse(code, { ecmaVersion: 'latest', sourceType: 'module', ecmaFeatures: { jsx: true }, comment: true, range: true })
  let out = code
  for (const { range: [a, b] } of comments) out = out.slice(0, a) + out.slice(a, b).replace(/[^\n]/g, ' ') + out.slice(b)
  return out
}

/** @param {string} source @returns {{ colours: number, palette: number, tinyText: number, caps: number }} */
export function countMobileLook(source) {
  const code = withoutComments(source)
  return Object.fromEntries(Object.entries(PATTERNS).map(([k, re]) => [k, [...code.matchAll(re)].length]))
}

/**
 * Every use of old hand styling in `{ path: source }` that no exception covers.
 * @returns {{ file: string, line: number, category: string, found: string }[]}
 */
export function findMobileLook(sources) {
  const out = []
  for (const file of Object.keys(sources).filter(isStaffMobileSource).sort()) {
    const code = withoutComments(sources[file])
    const allowed = exceptionFor(file)?.kinds || []
    for (const [category, re] of Object.entries(PATTERNS)) {
      if (allowed.includes(category)) continue
      for (const m of code.matchAll(re)) out.push({ file, line: code.slice(0, m.index).split('\n').length, category, found: m[0] })
    }
  }
  return out
}
