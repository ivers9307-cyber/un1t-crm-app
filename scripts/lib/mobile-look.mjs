// APPLOOK.1: the pure half of `npm run check:mobile-look`: what counts as old
// hand styling on the staff side of the phone app. No file system access, so
// tests drive it with source strings.

import * as espree from 'espree'

/** What is counted, in report order. `use` is the advice on a failure. */
export const MOBILE_CATEGORIES = Object.freeze({
  colours: { label: 'typed hex colours', use: 'colors.* from mobile/lib/colors.js, or an un1t-* / tone-* class' },
  palette: { label: 'raw palette classes (text-red-700)', use: 'an un1t-* or tone-* class, or Tag / Notice from components/ui' },
  tinyText: { label: 'text below 13px', use: 'text-[13px] or larger' },
  caps: { label: 'capital-letter labels', use: 'sentence case' },
})

// Staff files that keep their own colours, each with the reason. A path ending
// in '/' is a directory.
export const EXEMPT = Object.freeze([
  { path: 'mobile/components/member/', reason: 'the member side has its own dark look' },
  { path: 'mobile/components/TvTemplateCanvas.jsx', reason: 'draws what a studio TV shows' },
  { path: 'mobile/components/HyroxBoardRN.jsx', reason: 'draws the HYROX TV board' },
  { path: 'mobile/components/RepsetLoader.jsx', reason: 'the Repset mark, shared with the member side' },
  { path: 'mobile/components/IdentitySwitcher.jsx', reason: 'shared with the member side, drawn in the member colours' },
])

const ROOTS = ['mobile/app/(staff)/', 'mobile/components/']

/** Is this file a staff screen or a part of one? */
export function isStaffMobileSource(file) {
  if (!/\.jsx?$/.test(file) || /\.test\.jsx?$/.test(file)) return false
  if (!ROOTS.some((r) => file.startsWith(r))) return false
  return !EXEMPT.some(({ path }) => (path.endsWith('/') ? file.startsWith(path) : file === path))
}

const HUES = 'slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose'
const PATTERNS = {
  colours: /(?<![\w&/#-])#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3})(?![\w-])/gi,
  palette: new RegExp(`(?<![\\w-])(?:bg|text|border(?:-[xytrbl])?|fill|stroke)-(?:${HUES})-(?:50|[1-9]00|950)(?![\\w-])`, 'g'),
  tinyText: /(?<![\w-])text-xs(?![\w-])|(?<![\w-])text-\[(?:\d|1[0-2])(?:\.\d+)?px\]|fontSize:\s*(?:\d|1[0-2])(?:\.\d+)?(?![\d.])/g,
  caps: /(?<![\w-])uppercase(?![\w-])/g,
}

/** The source with every comment blanked, so prose about colours never counts. */
function withoutComments(code) {
  const { comments } = espree.parse(code, { ecmaVersion: 'latest', sourceType: 'module', ecmaFeatures: { jsx: true }, comment: true, range: true })
  let out = code
  for (const { range: [a, b] } of comments) out = out.slice(0, a) + ' '.repeat(b - a) + out.slice(b)
  return out
}

/** @param {string} source @returns {{ colours: number, palette: number, tinyText: number, caps: number }} */
export function countMobileLook(source) {
  const code = withoutComments(source)
  return Object.fromEntries(Object.entries(PATTERNS).map(([k, re]) => [k, [...code.matchAll(re)].length]))
}

/** Totals over `{ path: source }`, and the files that still hold any. */
export function countMobileSources(sources) {
  const totals = Object.fromEntries(Object.keys(MOBILE_CATEGORIES).map((c) => [c, 0]))
  const files = {}
  for (const file of Object.keys(sources).filter(isStaffMobileSource).sort()) {
    const counts = countMobileLook(sources[file])
    for (const c of Object.keys(totals)) totals[c] += counts[c]
    if (Object.values(counts).some(Boolean)) files[file] = counts
  }
  return { totals, files }
}

/** The categories whose total is above the ceiling. */
export function risesAbove(totals, ceiling) {
  return Object.keys(MOBILE_CATEGORIES)
    .filter((c) => !Number.isInteger(ceiling?.[c]) || totals[c] > ceiling[c])
    .map((c) => ({ category: c, was: ceiling?.[c] ?? null, now: totals[c] }))
}
