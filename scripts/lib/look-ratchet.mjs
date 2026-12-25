// LOOK.1: the pure half of the look ratchet (scripts/check-look-ratchet.mjs):
// what counts as hand styling, which files are staff screens, and the
// raise / lower rules. No file system access here, so tests drive it with
// source strings.
//
// The counting is one local ESLint rule run through ESLint's own Linter, as
// check-dublin-zone does: a real parser (comments are never seen) and real
// scopes (a local function called `confirm` is not the browser's).

import { Linter } from 'eslint'

/** The six categories, in report order. `use` is the advice on a failure. */
export const CATEGORIES = Object.freeze({
  colours: {
    label: 'hand-typed colours',
    use: 'the un1t-* and tone-* colour classes, or Tag from @/components/ui for a coloured label',
  },
  tinyText: {
    label: 'text below 12px',
    use: 'text-xs (12px) or larger; Tag from @/components/ui for a small label',
  },
  buttons: {
    label: 'raw <button> elements',
    use: 'Button from @/components/ui',
  },
  tables: {
    label: 'raw <table> elements',
    use: 'Table from @/components/ui',
  },
  browserDialogs: {
    label: 'browser confirm / alert / prompt calls',
    use: 'ConfirmDialog from @/components/ui (Modal when the person has to type something)',
  },
  overlays: {
    label: 'hand-built overlays',
    use: 'Modal, SidePanel or ConfirmDialog from @/components/ui',
  },
})

// THE EXCLUSION LIST: everything under src/app and src/components that is NOT
// a staff CRM screen, so the redesign does not touch it. A path ending in '/'
// is a directory, any other is one file. `except` names files inside an
// excluded directory that staff screens do use.
//
// Sources: PUBLIC_PATHS (src/components/AppShell.jsx), BRANDS
// (src/lib/brands.js), and which components only those pages import.
// Deliberately NOT here although they are in PUBLIC_PATHS, because only staff
// see them: /login, /reset-password, /studio-login, /oauth/consent and
// /use-the-app. /live is the coach's view, also staff. A component used by
// both staff and customer or host pages counts as staff.
export const NOT_STAFF = Object.freeze([
  // Not screens
  { path: 'src/app/api/', reason: 'API routes' },
  { path: 'src/app/api-docs/', reason: 'developer API reference, a route that returns HTML' },
  { path: 'src/app/global-error.js', reason: 'last-resort crash page for every visitor; renders without the stylesheet, so it must style by hand' },

  // Public website, sale pages and legal pages
  { path: 'src/app/(public)/', reason: 'studio website pages' },
  { path: 'src/app/welcome/', reason: 'public website' },
  { path: 'src/app/offers/', reason: 'public sale pages' },
  { path: 'src/app/givers/', reason: 'Givers Autos public website' },
  { path: 'src/app/technical/', reason: 'public service page' },
  { path: 'src/app/legal/', reason: 'public legal pages' },
  { path: 'src/app/terms/', reason: 'public legal page' },
  { path: 'src/app/privacy/', reason: 'public legal pages' },
  { path: 'src/app/account-deletion/', reason: 'public legal page' },
  { path: 'src/components/landing-page/', reason: 'website blocks', except: ['src/components/landing-page/MediaPicker.jsx'] },
  { path: 'src/components/offers/', reason: 'public sale pages' },
  { path: 'src/components/ClassFunnel.jsx', reason: 'website booking funnel' },
  { path: 'src/components/CookieConsent.jsx', reason: 'website cookie banner' },
  { path: 'src/components/EmailTypoHint.jsx', reason: 'public forms' },
  { path: 'src/components/EmbedLeadForm.jsx', reason: 'embedded lead form' },
  { path: 'src/components/WaitlistWidget.jsx', reason: 'website waitlist form' },

  // Customer pages opened from a link
  { path: 'src/app/bca/', reason: 'car paperwork download' },
  { path: 'src/app/book/', reason: 'customer booking' },
  { path: 'src/app/buy/', reason: 'customer checkout' },
  { path: 'src/app/cancel/', reason: 'customer cancellation' },
  { path: 'src/app/class-pay/', reason: 'customer checkout' },
  { path: 'src/app/deposit/', reason: 'car buyer deposit' },
  { path: 'src/app/embed/', reason: 'widgets on other websites' },
  { path: 'src/app/event/', reason: 'event sign-up, entry and the race display screen' },
  { path: 'src/app/event-pay/', reason: 'customer checkout' },
  { path: 'src/app/fee-appeal/', reason: 'customer form' },
  { path: 'src/app/pay-done/', reason: 'customer checkout' },
  { path: 'src/app/pay-link/', reason: 'customer checkout' },
  { path: 'src/app/preferences/', reason: 'email preferences' },
  { path: 'src/app/unsubscribe/', reason: 'email unsubscribe' },
  { path: 'src/components/BookingManagePage.jsx', reason: 'customer booking' },
  { path: 'src/components/BookingWidget.jsx', reason: 'customer booking' },
  { path: 'src/components/CancellationForm.jsx', reason: 'customer cancellation' },
  { path: 'src/components/CarDepositPage.jsx', reason: 'car buyer deposit' },
  { path: 'src/components/ClassPayStatus.jsx', reason: 'customer checkout' },
  { path: 'src/components/DonateCard.jsx', reason: 'event sign-up' },
  { path: 'src/components/EntryManagePage.jsx', reason: 'event entry' },
  { path: 'src/components/EventOpensSoon.jsx', reason: 'event sign-up' },
  { path: 'src/components/EventRatingPage.jsx', reason: 'event rating' },
  { path: 'src/components/EventWaitlistForm.jsx', reason: 'event sign-up' },
  { path: 'src/components/FeeAppealForm.jsx', reason: 'customer form' },
  { path: 'src/components/PreferenceCentre.jsx', reason: 'email preferences' },
  { path: 'src/components/RaceCheckoutPage.jsx', reason: 'event checkout' },
  { path: 'src/components/RaceConfirmedPage.jsx', reason: 'event confirmation' },
  { path: 'src/components/RaceSignupWidget.jsx', reason: 'event sign-up' },
  { path: 'src/components/RaffleBuyCard.jsx', reason: 'raffle checkout' },
  { path: 'src/components/SeriesDatesPage.jsx', reason: 'event series page' },
  { path: 'src/components/UnsubscribePage.jsx', reason: 'email unsubscribe' },

  // Event hosts: their own portal, with its own themes (host-* classes)
  { path: 'src/app/h/', reason: 'host public pages' },
  { path: 'src/app/host/', reason: 'host portal' },
  { path: 'src/app/host-connect/', reason: 'host payment set-up' },
  { path: 'src/components/host/', reason: 'host portal' },
  { path: 'src/components/HostConnect.jsx', reason: 'host payment set-up' },
  { path: 'src/components/HostListSignup.jsx', reason: 'host mailing list sign-up' },

  // Screens on a wall, sized and coloured for distance
  { path: 'src/app/tv/', reason: 'TV screens' },
  { path: 'src/app/present/', reason: 'presentation screen' },
  { path: 'src/components/HyroxBoard.jsx', reason: 'TV board' },
  { path: 'src/components/RaceDisplayBoard.jsx', reason: 'race display screen' },
  { path: 'src/components/TemplateCanvas.jsx', reason: 'TV slide renderer' },
  { path: 'src/components/tv-font.js', reason: 'TV slide renderer' },

  // Email HTML, which needs inline styles
  { path: 'src/components/account/rich-signature-draft.js', reason: 'builds email signature HTML' },
])

const TEST_FILE = /\.(test|spec|test-helpers)\.jsx?$|\/_test-[^/]*$|\/__(tests|mocks|fixtures)__\//

/** Is this repo-relative posix path a staff screen or component? */
export function isStaffSource(file) {
  if (!/^src\/(app|components)\/.*\.jsx?$/.test(file) || TEST_FILE.test(file)) return false
  return !NOT_STAFF.some((e) => (e.path.endsWith('/') ? file.startsWith(e.path) : file === e.path) && !e.except?.includes(file))
}

// The shared parts are where the one real <button>, <table> and overlay live.
const isSharedPart = (file) => file.startsWith('src/components/ui/')

// ---------------------------------------------------------------- counting

const HEX = /(?<![\w&/#-])#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4})(?![\w-])/gi
const HUES = 'slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose'
const UTILITIES = 'bg|text|border(?:-[xytrblse])?|ring(?:-offset)?|outline|divide|from|via|to|fill|stroke|shadow|accent|caret|decoration|placeholder'
const PALETTE = new RegExp(`(?<![\\w./-])(?:${UTILITIES})-(?:${HUES})-(?:50|[1-9]00|950)(?![\\w-])`, 'g')
const TINY = /(?<![\w./-])text-\[(?:length:)?(\d*\.?\d+)px\]/g
const MIN_PX = 12

// 'Order #1234' is a reference, not a colour: digits only, after a
// capitalised word. CSS words before a hex ('solid #333') are lower case.
const isReference = (text, m) => /^#\d+$/.test(m[0]) && /(?:^|\s)[A-Z][A-Za-z]*\s$/.test(text.slice(0, m.index))

const countColours = (text) =>
  [...text.matchAll(HEX)].filter((m) => !isReference(text, m)).length + [...text.matchAll(PALETTE)].length
const countTinyClasses = (text) => [...text.matchAll(TINY)].filter((m) => Number(m[1]) < MIN_PX).length

const splitVariants = (token) => {
  const at = token.replace(/\[[^\]]*\]/g, (s) => '_'.repeat(s.length)).lastIndexOf(':')
  return [token.slice(0, at + 1), token.slice(at + 1).replace(/^!/, '')]
}
const BACKDROP = /^(?:bg-black|bg-\S+\/\S+|bg-\[rgba.*|bg-opacity-\S+|backdrop-\S+)$/
const ON_INTERACTION = /hover|focus|active|disabled|group|peer/

function classFacts(text) {
  const names = new Set()
  let backdrop = false
  for (const token of text.split(/\s+/)) {
    const [variants, name] = splitVariants(token)
    names.add(name)
    if (BACKDROP.test(name) && !ON_INTERACTION.test(variants)) backdrop = true
  }
  return { fills: names.has('inset-0'), fixed: names.has('fixed'), absolute: names.has('absolute'), backdrop }
}

const isNode = (v) => v && typeof v.type === 'string'
const isFunction = (n) => /Function/.test(n.type)
const staticString = (n) =>
  n?.type === 'Literal' && typeof n.value === 'string' ? n.value
    : n?.type === 'TemplateLiteral' && n.expressions.length === 0 ? n.quasis[0].value.cooked
      : null
const keyName = (p) => (p.computed ? staticString(p.key) : p.key?.name ?? p.key?.value)
const pixels = (n) => {
  if (n?.type === 'JSXExpressionContainer') return pixels(n.expression)
  if (n?.type === 'Literal' && typeof n.value === 'number') return n.value
  const m = /^\s*(\d*\.?\d+)(?:px)?\s*$/.exec(staticString(n) ?? '')
  return m ? Number(m[1]) : null
}

// Links and element ids: '#add' there is an anchor, not a colour.
const ANCHOR_PROPS = new Set(['href', 'to', 'id', 'htmlFor', 'xlinkHref', 'action'])
const DIALOGS = new Set(['confirm', 'alert', 'prompt'])
const BROWSER_OBJECTS = new Set(['window', 'globalThis', 'self'])

const countRule = {
  meta: { type: 'suggestion', schema: [{ type: 'object' }] },
  create(context) {
    const { sourceCode } = context
    const { shared } = context.options[0]
    const visitorKeys = sourceCode.visitorKeys
    const add = (node, category, n = 1) => {
      for (let i = 0; i < n; i++) context.report({ node, message: category })
    }

    const findVariable = (node, name) => {
      for (let s = sourceCode.getScope(node); s; s = s.upper) if (s.set.has(name)) return s.set.get(name)
      return null
    }
    const isBrowserGlobal = (id) => !findVariable(id, id.name)?.defs.length

    // Every string inside a className value, following a same-file const.
    const classText = (node, seen = new Set()) => {
      if (!isNode(node) || isFunction(node)) return ''
      if (node.type === 'Literal') return typeof node.value === 'string' ? node.value : ''
      if (node.type === 'TemplateElement') return node.value.cooked ?? ''
      if (node.type === 'Identifier') {
        const def = findVariable(node, node.name)?.defs[0]
        if (def?.type !== 'Variable' || def.parent.kind !== 'const' || def.node.id.type !== 'Identifier' || seen.has(def.node)) return ''
        seen.add(def.node)
        return staticString(def.node.init) ?? (def.node.init?.type === 'TemplateLiteral' ? classText(def.node.init, seen) : '')
      }
      return (visitorKeys[node.type] ?? [])
        .flatMap((k) => node[k])
        .map((child) => classText(child, seen))
        .join(node.type === 'TemplateLiteral' ? '' : ' ')
    }
    const attribute = (opening, name) =>
      opening.attributes.find((a) => a.type === 'JSXAttribute' && a.name.name === name)?.value
    const facts = (opening) => classFacts(classText(attribute(opening, 'className')))

    const hasInlineOverlay = (opening) => {
      const style = attribute(opening, 'style')?.expression
      if (style?.type !== 'ObjectExpression') return false
      const props = new Map(style.properties.filter((p) => p.type === 'Property').map((p) => [keyName(p), p.value]))
      const zero = (k) => pixels(props.get(k)) === 0
      return staticString(props.get('position')) === 'fixed'
        && (zero('inset') || ['top', 'right', 'bottom', 'left'].every(zero))
        && ['background', 'backgroundColor', 'backdropFilter'].some((k) => props.has(k))
    }
    const isOverlay = (element) => {
      const own = facts(element.openingElement)
      if (hasInlineOverlay(element.openingElement)) return true
      if (!own.fixed || !own.fills) return false
      return own.backdrop || element.children.some((c) => {
        if (c.type !== 'JSXElement') return false
        const f = facts(c.openingElement)
        return f.absolute && f.fills && f.backdrop
      })
    }

    // A style value, not data: written straight into a JSX attribute (style,
    // tick, label...) or in a const whose name says style. A `fontSize` passed
    // to a handler or held in a slide template is the user's content.
    const isInlineStyle = (node) => {
      for (let p = node.parent; p; p = p.parent) {
        if (p.type === 'JSXAttribute') return true
        if (p.type === 'VariableDeclarator') return p.id.type === 'Identifier' && /style|tick|axis/i.test(p.id.name)
        if (isFunction(p) || p.type === 'CallExpression') return false
      }
      return false
    }

    const isAnchor = (node) => {
      const p = node.parent.type === 'JSXExpressionContainer' ? node.parent.parent : node.parent
      if (p.type === 'JSXAttribute') return ANCHOR_PROPS.has(p.name.name)
      if (p.type === 'Property' && p.value === node) return keyName(p) === 'href'
      return p.type === 'CallExpression' && /^(querySelector(All)?|closest|matches)$/.test(p.callee.property?.name ?? '')
    }
    const text = (node, value) => {
      if (!value) return
      if (!isAnchor(node)) add(node, 'colours', countColours(value))
      add(node, 'tinyText', countTinyClasses(value))
    }

    const rawElement = (node, tag) => {
      if (shared) return
      if (tag === 'button') add(node, 'buttons')
      if (tag === 'table') add(node, 'tables')
    }

    return {
      Literal(node) {
        if (typeof node.value !== 'string' || /^(Import|Export)/.test(node.parent.type)) return
        text(node, node.value)
      },
      TemplateElement(node) {
        text(node.parent, node.value.cooked)
      },
      Property(node) {
        const px = keyName(node) === 'fontSize' ? pixels(node.value) : null
        if (px !== null && px < MIN_PX && isInlineStyle(node)) add(node, 'tinyText')
      },
      JSXAttribute(node) {
        const px = node.name.name === 'fontSize' ? pixels(node.value) : null
        if (px !== null && px < MIN_PX) add(node, 'tinyText')
      },
      JSXElement(node) {
        rawElement(node, node.openingElement.name.name)
        if (!shared && isOverlay(node)) add(node, 'overlays')
      },
      CallExpression(node) {
        const { callee } = node
        if (callee.type === 'Identifier') {
          if (DIALOGS.has(callee.name) && isBrowserGlobal(callee)) add(node, 'browserDialogs')
          if (callee.name === 'createElement') rawElement(node, staticString(node.arguments[0]))
        } else if (callee.type === 'MemberExpression' && callee.object.type === 'Identifier') {
          const name = callee.computed ? staticString(callee.property) : callee.property.name
          if (DIALOGS.has(name) && BROWSER_OBJECTS.has(callee.object.name) && isBrowserGlobal(callee.object)) add(node, 'browserDialogs')
          if (callee.object.name === 'React' && name === 'createElement') rawElement(node, staticString(node.arguments[0]))
        }
      },
    }
  },
}

const linter = new Linter({ configType: 'flat' })
const plugins = { look: { rules: { count: countRule } } }

/**
 * Count one file. Returns { counts } with only the non-zero categories, or
 * { error } when the parser cannot read it.
 */
export function countSource(code, file = 'src/components/Example.jsx') {
  const messages = linter.verify(code, {
    files: ['**/*.jsx'],
    plugins,
    // An eslint-disable comment must not hide anything from the count.
    linterOptions: { noInlineConfig: true, reportUnusedDisableDirectives: 'off' },
    languageOptions: { ecmaVersion: 'latest', sourceType: 'module', parserOptions: { ecmaFeatures: { jsx: true } } },
    rules: { 'look/count': ['error', { shared: isSharedPart(file) }] },
  }, { filename: 'file.jsx' })
  const fatal = messages.find((m) => m.fatal)
  if (fatal) return { error: `${file}:${fatal.line}:${fatal.column}  ${fatal.message}` }
  const counts = {}
  for (const category of Object.keys(CATEGORIES)) {
    const n = messages.filter((m) => m.message === category).length
    if (n) counts[category] = n
  }
  return { counts }
}

/** Count a { path: source } map; files that are not staff code are skipped. */
export function countSources(sources) {
  const files = {}
  const errors = []
  let scanned = 0
  for (const [file, code] of Object.entries(sources)) {
    if (!isStaffSource(file)) continue
    scanned++
    const { counts, error } = countSource(code, file)
    if (error) errors.push(error)
    else if (Object.keys(counts).length) files[file] = counts
  }
  return { totals: totalsOf(files), files, errors, scanned }
}

function totalsOf(files) {
  const totals = Object.fromEntries(Object.keys(CATEGORIES).map((c) => [c, 0]))
  for (const counts of Object.values(files)) for (const [c, n] of Object.entries(counts)) totals[c] += n
  return totals
}

// ----------------------------------------------------------- the ratchet

/** Why this parsed ceiling cannot be used, or null. */
export function ceilingProblem(ceiling) {
  if (!ceiling?.files || typeof ceiling.files !== 'object') return 'it has no "files"'
  const missing = Object.keys(CATEGORIES).filter((c) => !Number.isInteger(ceiling.totals?.[c]))
  return missing.length ? `it has no whole-number total for: ${missing.join(', ')}` : null
}

/**
 * Compare counts with the ceiling. Only a category TOTAL can rise, so moving,
 * renaming or splitting a file is never a rise; the per-file numbers are
 * there to name where a rise came from.
 */
export function compare(current, ceiling) {
  const rises = []
  const lowerable = []
  for (const category of Object.keys(CATEGORIES)) {
    const was = ceiling.totals[category]
    const now = current.totals[category]
    if (now < was) lowerable.push({ category, was, now })
    if (now <= was) continue
    const changed = [...new Set([...Object.keys(current.files), ...Object.keys(ceiling.files)])]
      .map((file) => ({ file, was: ceiling.files[file]?.[category] ?? 0, now: current.files[file]?.[category] ?? 0 }))
      .sort((a, b) => b.now - b.was - (a.now - a.was) || (a.file < b.file ? -1 : 1))
    rises.push({ category, was, now, rose: changed.filter((f) => f.now > f.was), fell: changed.filter((f) => f.now < f.was) })
  }
  return { rises, lowerable }
}

/** May `--write` save these counts? Raising needs an explicit --allow-raise. */
export function mayWrite(current, ceiling, { allowRaise = false } = {}) {
  return !ceiling || allowRaise || compare(current, ceiling).rises.length === 0
}

/**
 * Sorted, with one line per file, so two branches that change different files
 * change different lines.
 */
export function serialiseCeiling({ totals, files }) {
  const order = Object.keys(CATEGORIES)
  const pick = (counts) => Object.fromEntries(order.filter((c) => counts[c] !== undefined).map((c) => [c, counts[c]]))
  const lines = Object.keys(files).sort().map((f) => `    ${JSON.stringify(f)}: ${JSON.stringify(pick(files[f]))}`)
  const totalLines = order.map((c) => `    ${JSON.stringify(c)}: ${totals[c]}`)
  return `{\n  "totals": {\n${totalLines.join(',\n')}\n  },\n  "files": {${lines.length ? `\n${lines.join(',\n')}\n  ` : ''}}\n}\n`
}

const MAX_LISTED = 25

export function formatRises(rises) {
  const out = ['Hand styling went up on staff screens. Use the shared parts instead:']
  for (const { category, was, now, rose, fell } of rises) {
    const { label, use } = CATEGORIES[category]
    out.push('', `${label}: ${was} -> ${now} (+${now - was}). Use ${use}.`)
    for (const f of rose.slice(0, MAX_LISTED)) out.push(`  ${f.file}  ${f.was} -> ${f.now}`)
    if (rose.length > MAX_LISTED) out.push(`  ...and ${rose.length - MAX_LISTED} more files`)
    if (fell.length) out.push(`  (${fell.length} other file${fell.length === 1 ? '' : 's'} fell, by ${fell.reduce((n, f) => n + f.was - f.now, 0)}; a renamed file shows as a rise and a fall)`)
  }
  return out.join('\n')
}

export function formatTotals(totals) {
  return Object.entries(CATEGORIES).map(([c, { label }]) => `  ${label}: ${totals[c]}`).join('\n')
}
