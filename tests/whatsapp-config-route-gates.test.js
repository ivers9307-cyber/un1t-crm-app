// WAROLE.1 — every WhatsApp MUTATION handler, and the gate it decides on.
//
// The defect this pins: PUT /api/whatsapp/card-sets and
// POST /api/whatsapp/conversational-automation checked only that the caller
// BELONGS to the location, so any staff member there could rewrite the card
// sets Mia sends and the chat openers Meta shows on the studio's number,
// while the number itself (numbers, embedded signup) was master/owner only.
// Both now decide with guardMasterOrOwner at the location written, the rule
// of the settings page they live on.
//
// What it covers: every route file under src/app/api/whatsapp/**,
// src/app/api/locations/[id]/whatsapp/** and (WAORGNUMBER.1) the
// organisation's number admin src/app/api/organizations/[id]/whatsapp/**, plus
// src/app/api/contacts/[id]/whatsapp (the one session route outside those
// trees that writes to WhatsApp). The WhatsApp crons and Meta's webhook are
// not session routes; check:route-guards covers them.
//
// How it works: each file is parsed with the TypeScript parser. Its exported
// handlers are taken from the AST (an `export async function`, or an
// exported const arrow / function expression), each one's text sliced from
// its own node, so a helper after the last handler is never folded in.
// Comments and the contents of string, template and regex literals are
// blanked first, so a guard NAMED in a comment or a string does not count;
// code inside a template's ${…} is still code. Every non-GET handler is then
// classified by the strongest gate CALL in that text. The table below is
// EXACT: a new handler, a removed one, or a handler whose gate changed fails
// until the table says so, with a reason.
//
// ROUTEWRAP.R9 — a handler on the shared wrapper,
// `export const POST = withAuth({ …options… }, async (ctx) => { … })`, is
// judged too: its text is the inline function's own body, and each withAuth
// option adds the class of the call it stands for (withAuthGates below):
// every wrapper signs the caller in ('session-only'); location: 'param' is
// the path-studio membership check ('membership', withAuth answers 404);
// permission: 'whatsapp' is 'whatsapp-permission'; roles: MANAGER_ROLES /
// ADMIN_ROLES (the constants from @/lib/schemas) are 'manager' /
// 'studio-admin', and MANAGER_ROLES with permission 'whatsapp' is
// 'manager-whatsapp' (canManageWaTemplatesAt's pair); master: true is
// 'master'. permission: null, location: true / false, locationParam, schema,
// forbiddenMessage and allowWidgetToken: false add nothing, so for the
// `{ permission: null, location: false }` shape the body's own gate decides,
// exactly as before the move. The handler's class is the strongest of the
// body and the options. Anything else FAILS as unjudgeable, as before: a
// spread, shorthand or computed option, an option whose value is not a
// literal (or one of the two role constants), any other permission key, an
// `allow` callback, allowWidgetToken other than false, an unknown option, a
// handler that is not an inline arrow or function expression, a withAuth not
// imported from @/lib/with-auth under its own name, and any other shape
// (`export const POST = withAuth(h)`, `export { h as POST }`).
//
// A FLOOR, NOT A PROOF. Not detected: a gate whose result is ignored
// (`guardMasterOrOwner(user, loc)` with no `if (g) return g`), a gate called
// with the wrong location, a gate reached only on some paths or inside a
// callback, and a gate inside a helper the handler calls (it reads as the
// next gate down, usually 'membership'). For a wrapped handler the options
// are read as written, not run: what withAuth does with them is
// src/lib/with-auth.js's own tests' job. The route tests are the proof for
// the rows this PR changed.
//
// Why a parser and not a regex (C74 GUARDSTRIP.1): a regex that removes
// /* … */ first reads `accept="image/*"` or `// the /api/* routes` as the
// start of a comment and hides everything up to the next */. A test below
// requires every scanned file to parse without errors.

import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import ts from 'typescript'

const ROOT = path.resolve(import.meta.dirname, '..')
const API = path.join(ROOT, 'src/app/api')
const DIRS = [path.join(API, 'whatsapp'), path.join(API, 'locations/[id]/whatsapp'), path.join(API, 'organizations/[id]/whatsapp')]
const EXTRA = [path.join(API, 'contacts/[id]/whatsapp/route.js')]

function routeFiles(dir) {
  const out = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) out.push(...routeFiles(full))
    else if (entry.name === 'route.js') out.push(full)
  }
  return out
}

const FILES = () => [...DIRS.flatMap(routeFiles), ...EXTRA]

const rel = (file) => path.relative(API, file).split(path.sep).join('/')

const parse = (text) => ts.createSourceFile('scan.jsx', text, ts.ScriptTarget.Latest, true, ts.ScriptKind.JSX)

const METHODS = new Set(['GET', 'HEAD', 'OPTIONS', 'POST', 'PUT', 'PATCH', 'DELETE'])

// Literal kinds whose TEXT is data, never a call. A template's ${…}
// expressions are separate nodes, so they stay code.
const LITERALS = new Set([
  ts.SyntaxKind.StringLiteral,
  ts.SyntaxKind.NoSubstitutionTemplateLiteral,
  ts.SyntaxKind.TemplateHead,
  ts.SyntaxKind.TemplateMiddle,
  ts.SyntaxKind.TemplateTail,
  ts.SyntaxKind.RegularExpressionLiteral,
  ts.SyntaxKind.JsxText,
])

// Comment ranges as in tests/staff-profile-to-client.test.js (GUARDSTRIP.0),
// JSX text excluded from the comment scan, plus every literal's text. Each
// range is blanked to spaces with newlines kept, so node offsets still hold.
export function blankNonCode(text, sf = parse(text)) {
  // JSX text is not trivia, but asked for comments at its start the scanner
  // reads `<p>/* note</p>` or `<p>// x</p>` as one and would blank the code
  // after it, so no comment range is taken at a position where JSX text
  // begins (a wrapper node can share that position, hence the set).
  const jsxTextAt = new Set()
  const findJsxText = (node) => {
    if (node.kind === ts.SyntaxKind.JsxText) jsxTextAt.add(node.pos)
    for (const child of node.getChildren(sf)) findJsxText(child)
  }
  findJsxText(sf)
  const ranges = []
  const visit = (node) => {
    if (!jsxTextAt.has(node.pos)) {
      for (const r of [...(ts.getLeadingCommentRanges(text, node.pos) || []), ...(ts.getTrailingCommentRanges(text, node.pos) || [])]) ranges.push([r.pos, r.end])
    }
    if (LITERALS.has(node.kind)) ranges.push([node.getStart(sf), node.end])
    for (const child of node.getChildren(sf)) visit(child)
  }
  visit(sf)
  const chars = text.split('')
  for (const [pos, end] of ranges) for (let i = pos; i < end; i++) if (chars[i] !== '\n') chars[i] = ' '
  return chars.join('')
}

// Strongest first. Each test is a CALL shape, not a bare name.
export function classify(handlerSrc) {
  // WAORGNUMBER.1 (R8) — the organisation's number admin: an organisation admin
  // (master passes). Stricter than 'owner', which judges ONE studio.
  if (/assertOrganizationAdmin\(\s*user\b/.test(handlerSrc)) return 'org-admin'
  if (/guardMasterOrOwner\(\s*user\b/.test(handlerSrc)) return 'owner'
  // GATES-3 (b) — MANAGER_ROLES AND `whatsapp` at the template's studio.
  if (/canManageWaTemplatesAt\(\s*user\b/.test(handlerSrc)) return 'manager-whatsapp'
  if (/hasRoleAtLocation\(\s*user\b[^)]*MANAGER_ROLES/.test(handlerSrc)) return 'manager'
  // WAORGNUMBER.1 (Task 6, R8) — master, owner or manager AT the studio
  // (ADMIN_ROLES, not MANAGER_ROLES: a head coach cannot switch a number on).
  if (/hasRoleAtLocation\(\s*user\b[^)]*ADMIN_ROLES/.test(handlerSrc)) return 'studio-admin'
  if (/hasPermissionForLocation\(\s*user\b[^)]*'whatsapp'/.test(handlerSrc)) return 'whatsapp-permission'
  // INBOXLOC.1 — the thread routes' decision: whatsapp (web or mobile) AT the
  // conversation's (or contact's) studio. Above 'inbox', which judges the
  // ACTIVE studio; below the role gates.
  if (/requireWhatsAppInboxAt\(\s*user\b/.test(handlerSrc)) return 'inbox-at-location'
  // INBOXWEBONLY3.1 — the same decision on the WEB key only, for the thread
  // actions only the web calls.
  if (/requireWebWhatsAppInboxAt\(\s*user\b/.test(handlerSrc)) return 'web-inbox-at-location'
  if (/requireInboxPermission\(\s*user\s*,\s*'wa'\s*\)/.test(handlerSrc)) return 'inbox'
  if (/assertLocationAccess(Or404)?\(\s*user\b/.test(handlerSrc)) return 'membership'
  if (!/getCurrentUser\(/.test(handlerSrc)) return 'no-session'
  return 'session-only'
}

const isExported = (node) => !!node.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)
const isFunctionInit = (init) => !!init && (ts.isArrowFunction(init) || ts.isFunctionExpression(init))

// Classifying reads literal CONTENT as blank, so the gate regexes need their
// own quoted arguments back: 'whatsapp' / 'wa' are restored where they are
// the argument of the permission calls the classifier matches.
function restoreGateArgs(code, text, sf) {
  const chars = code.split('')
  const visit = (node) => {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)
      && ['hasPermissionForLocation', 'requireInboxPermission'].includes(node.expression.text)) {
      for (const a of node.arguments) {
        if (ts.isStringLiteral(a)) for (let i = a.getStart(sf); i < a.end; i++) chars[i] = text[i]
      }
    }
    node.forEachChild(visit)
  }
  visit(sf)
  return chars.join('')
}

// Strongest first: the order classify() tests in, with 'master' (withAuth's
// master: true, masters only) above everything.
export const GATE_ORDER = [
  'master', 'org-admin', 'owner', 'manager-whatsapp', 'manager', 'studio-admin', 'whatsapp-permission',
  'inbox-at-location', 'web-inbox-at-location', 'inbox', 'membership', 'session-only', 'no-session',
]
export const strongest = (classes) => GATE_ORDER.find((c) => classes.includes(c)) ?? 'no-session'

// The names a file imports from a module, local name → imported name.
function importsFrom(sf, moduleName) {
  const out = new Map()
  for (const st of sf.statements) {
    if (!ts.isImportDeclaration(st) || !ts.isStringLiteral(st.moduleSpecifier) || st.moduleSpecifier.text !== moduleName) continue
    const named = st.importClause?.namedBindings
    if (named && ts.isNamedImports(named)) for (const el of named.elements) out.set(el.name.text, (el.propertyName ?? el.name).text)
  }
  return out
}

const ROLE_CONSTANTS = { MANAGER_ROLES: 'manager', ADMIN_ROLES: 'studio-admin' }
const isStringish = (n) => ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)
const isBool = (n) => n.kind === ts.SyntaxKind.TrueKeyword || n.kind === ts.SyntaxKind.FalseKeyword
const isNull = (n) => n.kind === ts.SyntaxKind.NullKeyword

// `withAuth({ …literal options… }, inline fn)` → { fn, gates }, or
// { error } saying why it cannot be judged, or null when the initializer is
// not a withAuth call at all. Only a withAuth imported from @/lib/with-auth
// under its own name counts.
export function withAuthGates(init, sf) {
  if (!init || !ts.isCallExpression(init) || !ts.isIdentifier(init.expression) || init.expression.text !== 'withAuth') return null
  if (importsFrom(sf, '@/lib/with-auth').get('withAuth') !== 'withAuth') return { error: 'withAuth is not imported from @/lib/with-auth' }
  if (init.arguments.length !== 2) return { error: 'withAuth takes (options, handler)' }
  const [opts, fn] = init.arguments
  if (!ts.isObjectLiteralExpression(opts)) return { error: 'options are not an object literal' }
  if (!isFunctionInit(fn)) return { error: 'the handler is not an inline function' }
  const roleImports = importsFrom(sf, '@/lib/schemas')
  const gates = ['session-only']
  let permission = null
  let roleClass = null
  for (const prop of opts.properties) {
    if (!ts.isPropertyAssignment(prop) || !ts.isIdentifier(prop.name)) return { error: 'an option is a spread, shorthand, method or computed key' }
    const key = prop.name.text
    const v = prop.initializer
    if (key === 'permission') {
      if (isNull(v)) continue
      if (ts.isStringLiteral(v) && v.text === 'whatsapp') { permission = 'whatsapp'; gates.push('whatsapp-permission'); continue }
      return { error: 'permission is not null or \'whatsapp\'' }
    }
    if (key === 'location') {
      if (isBool(v)) continue
      if (ts.isStringLiteral(v) && v.text === 'param') { gates.push('membership'); continue }
      return { error: 'location is not true, false or \'param\'' }
    }
    if (key === 'roles') {
      const name = ts.isIdentifier(v) ? v.text : null
      if (name && ROLE_CONSTANTS[name] && roleImports.get(name) === name) { roleClass = ROLE_CONSTANTS[name]; gates.push(roleClass); continue }
      return { error: 'roles is not MANAGER_ROLES or ADMIN_ROLES from @/lib/schemas' }
    }
    if (key === 'master') {
      if (v.kind === ts.SyntaxKind.TrueKeyword) { gates.push('master'); continue }
      if (v.kind === ts.SyntaxKind.FalseKeyword) continue
      return { error: 'master is not true or false' }
    }
    if (key === 'allowWidgetToken') {
      if (v.kind === ts.SyntaxKind.FalseKeyword) continue
      return { error: 'allowWidgetToken is not false (a widget token is not a staff session)' }
    }
    if (key === 'locationParam' || key === 'forbiddenMessage') {
      if (isStringish(v)) continue
      return { error: `${key} is not a string literal` }
    }
    if (key === 'schema') continue // validates the body; not a gate
    if (key === 'allow' && isNull(v)) continue
    return { error: `option '${key}' cannot be judged here` }
  }
  if (roleClass === 'manager' && permission === 'whatsapp') gates.push('manager-whatsapp')
  return { fn, gates }
}

// Each exported HTTP handler with its OWN text (comments/literals blanked),
// and for a withAuth-wrapped one the classes its options add.
export function handlers(src) {
  const sf = parse(src)
  const code = restoreGateArgs(blankNonCode(src, sf), src, sf)
  const out = []
  for (const st of sf.statements) {
    if (!isExported(st)) continue
    if (ts.isFunctionDeclaration(st) && st.name && METHODS.has(st.name.text)) {
      out.push({ method: st.name.text, body: code.slice(st.getStart(sf), st.end), gates: [] })
    } else if (ts.isVariableStatement(st)) {
      for (const d of st.declarationList.declarations) {
        if (!ts.isIdentifier(d.name) || !METHODS.has(d.name.text)) continue
        if (isFunctionInit(d.initializer)) {
          out.push({ method: d.name.text, body: code.slice(d.getStart(sf), d.end), gates: [] })
          continue
        }
        const wrapped = withAuthGates(d.initializer, sf)
        if (wrapped?.fn) out.push({ method: d.name.text, body: code.slice(wrapped.fn.getStart(sf), wrapped.fn.end), gates: wrapped.gates })
      }
    }
  }
  return out
}

// A handler's class: the strongest of its body's gate and its wrapper's options.
export const judge = (h) => strongest([classify(h.body), ...(h.gates || [])])

// HTTP handlers exported in a shape handlers() cannot judge.
export function unjudgedExports(src) {
  const sf = parse(src)
  const out = []
  for (const st of sf.statements) {
    if (ts.isVariableStatement(st) && isExported(st)) {
      for (const d of st.declarationList.declarations) {
        if (ts.isIdentifier(d.name) && METHODS.has(d.name.text) && !isFunctionInit(d.initializer) && !withAuthGates(d.initializer, sf)?.fn) out.push(d.name.text)
      }
    } else if (ts.isExportDeclaration(st) && st.exportClause && ts.isNamedExports(st.exportClause)) {
      for (const el of st.exportClause.elements) if (METHODS.has(el.name.text)) out.push(el.name.text)
    }
  }
  return out
}

function actual() {
  const out = {}
  for (const file of FILES()) {
    for (const h of handlers(fs.readFileSync(file, 'utf8'))) {
      if (h.method === 'GET') continue
      out[`${h.method} ${rel(file)}`] = judge(h)
    }
  }
  return out
}

// [gate, reason]. 'membership' rows are the ones a follow-up may tighten;
// each says why it is membership-only today.
export const EXPECTED = {
  // ── The number itself: the ORGANISATION's admin (WAORGNUMBER.1, R8) ──
  'POST organizations/[id]/whatsapp/embedded-signup/route.js': ['org-admin', 'Connects a number through Meta Embedded Signup, for the organisation.'],
  'POST organizations/[id]/whatsapp/numbers/route.js': ['org-admin', 'Registers a Cloud API number (token) with its home studio.'],
  'PATCH organizations/[id]/whatsapp/numbers/[numberId]/route.js': ['org-admin', 'Edits a number, its token, its home studio.'],
  'DELETE organizations/[id]/whatsapp/numbers/[numberId]/route.js': ['org-admin', 'Removes a number (its switch-on rows cascade).'],
  // Retired: they answer 410 with a pointer to the organisation page and write nothing.
  'POST locations/[id]/whatsapp/embedded-signup/route.js': ['session-only', 'WAORGNUMBER.1: retired, answers 410 (moved to the organisation).'],
  'POST locations/[id]/whatsapp/numbers/route.js': ['session-only', 'WAORGNUMBER.1: retired, answers 410 (moved to the organisation).'],
  'PUT locations/[id]/whatsapp/numbers/route.js': ['studio-admin', 'WAORGNUMBER.1 (R8): switches an organisation number on or off at THIS studio and picks its default; owner, manager or master there (ADMIN_ROLES, so a head coach cannot), the number checked against the studio\'s organisation.'],
  'PUT locations/[id]/whatsapp/purpose-templates/route.js': ['studio-admin', 'WAORGNUMBER.2 (R5): picks which of THIS studio\'s own templates its automatic messages use; owner, manager or master there (ADMIN_ROLES), the template checked to be this studio\'s, APPROVED and of an allowed category.'],
  'PUT locations/[id]/whatsapp/blast-signoff/route.js': ['org-admin', 'ORGCONTACTS.0 (spec §3.3, decision 6): sets or clears THIS studio\'s blast sign-off window (settings.whatsapp_blast_signoff_until); the window exists to bind managers, so master or an organisation admin of the studio\'s organisation only (assertOrganizationAdmin), after assertLocationAccess.'],
  'PUT locations/[id]/whatsapp/consent-copy/route.js': ['studio-admin', 'WAORGNUMBER.3 (R6): sets THIS studio\'s STOP / START reply copy (customer-facing); owner, manager or master there (ADMIN_ROLES), merged into settings.whatsapp_consent_copy.'],
  'PATCH locations/[id]/whatsapp/numbers/[numberId]/route.js': ['membership', 'WAORGNUMBER.1: retired, answers 410 (moved to the organisation) after the path-studio access check; writes nothing, so membership is enough.'],
  'DELETE locations/[id]/whatsapp/numbers/[numberId]/route.js': ['membership', 'WAORGNUMBER.1: retired, answers 410 (moved to the organisation) after the path-studio access check; writes nothing, so membership is enough.'],
  // ── What Meta shows on the number: master or owner ──
  'POST whatsapp/conversational-automation/route.js': ['owner', 'WAROLE.1: sets the welcome event + ice breakers AT META on the number.'],
  'PUT whatsapp/card-sets/route.js': ['owner', 'WAROLE.1: replaces the carousel card sets staff and Mia send.'],
  'PUT whatsapp/studio-picker/route.js': ['owner', 'WASTUDIOPICK.1: sets how the studio appears in the picker unknown senders are asked and, with a number, whether it asks.'],

  // ── Templates ──
  'POST whatsapp/templates/[id]/resubmit/route.js': ['manager-whatsapp', 'Edits a rejected/paused template at Meta; GATES-3: MANAGER_ROLES and whatsapp at the template.'],
  'POST whatsapp/templates/route.js': ['manager-whatsapp', 'WATPLROLE.1: creates a template and submits it to Meta; MANAGER_ROLES at the location created at (the resubmit rule); GATES-3: whatsapp there too.'],
  'PUT whatsapp/templates/[id]/route.js': ['manager-whatsapp', 'GATES-3: whatsapp at the template beside the role. WATPLROLE.1: components, header media, name and category drive what is sent, so MANAGER_ROLES at the template; a display_group-only edit (picker grouping) stays membership. WATPLPUT.1: Meta-owned fields (status, rejection_reason, quality_rating, meta_template_id) are refused (400) and a submitted template\'s content is locked (409).'],
  'DELETE whatsapp/templates/[id]/route.js': ['manager-whatsapp', 'WATPLROLE.1: deletes the template AT META by name; MANAGER_ROLES at the template (the resubmit rule); GATES-3: whatsapp there too.'],
  'POST whatsapp/templates/upload-media/route.js': ['membership', 'Uploads header media for a template draft (no Meta state).'],
  'POST whatsapp/templates/upload-media/sign/route.js': ['membership', 'Signs a storage upload for template media (no Meta state).'],

  // ── Broadcasts: drafting is membership, SENDING needs the whatsapp permission ──
  'POST whatsapp/broadcasts/route.js': ['whatsapp-permission', 'Creates a draft or scheduled broadcast; GATES-3: the [id] routes\' rule, at the studio it creates at.'],
  'PUT whatsapp/broadcasts/[id]/route.js': ['whatsapp-permission', 'Edits a draft/scheduled broadcast; GATES-2: /send\'s rule, at the broadcast\'s studio.'],
  'DELETE whatsapp/broadcasts/[id]/route.js': ['whatsapp-permission', 'Deletes a broadcast row; GATES-2: /send\'s rule, at the broadcast\'s studio.'],
  'POST whatsapp/broadcasts/[id]/pause/route.js': ['whatsapp-permission', 'Pauses/resumes a drip; resuming restarts sends, so GATES-2 gives it /send\'s rule.'],
  'POST whatsapp/broadcasts/[id]/send/route.js': ['whatsapp-permission', 'Sends to the audience. WAORGNUMBER.4: inside the studio\'s blast sign-off window an unsigned broadcast also needs an org admin (403 otherwise; theirs stamps it).'],
  'POST whatsapp/broadcasts/[id]/sign-off/route.js': ['org-admin', 'WAORGNUMBER.4 (R7): stamps signed_off_by on a draft/scheduled broadcast so it may go out inside the studio\'s sign-off window; sends nothing. whatsapp at the studio, then assertOrganizationAdmin for the studio\'s organisation.'],

  // ── The inbox: the whatsapp channel permission (INBOX-PERM.1), judged AT the
  // thread's studio since INBOXLOC.1 (web or mobile whatsapp there, after
  // membership; a coarse any-studio check runs before the row is read) ──
  'POST whatsapp/conversations/start/route.js': ['web-inbox-at-location', 'INBOXWEBONLY3.1: starts a thread at the contact\'s studio; web only, so the WEB key there.'],
  'PATCH whatsapp/conversations/[id]/route.js': ['inbox-at-location', 'Read/resolve a thread.'],
  'POST whatsapp/conversations/[id]/add-contact/route.js': ['web-inbox-at-location', 'INBOXWEBONLY3.1: links a thread to a contact; web only, so the WEB key at the thread\'s studio.'],
  'PATCH whatsapp/conversations/[id]/agent/route.js': ['web-inbox-at-location', 'INBOXWEBONLY3.1: Mia pause / take-over; web only, so the WEB key at the thread\'s studio.'],
  'POST whatsapp/conversations/[id]/assign/route.js': ['inbox-at-location', 'INBOXASSIGN.1: sets or clears the thread\'s owner; the thread routes\' pair at the thread\'s studio, and a named owner must hold WhatsApp there too (src/lib/inbox-assignment.js).'],
  'POST whatsapp/conversations/[id]/block/route.js': ['inbox-at-location', 'Blocks a sender.'],
  'POST whatsapp/conversations/[id]/move/route.js': ['inbox-at-location', 'Moves a thread to another studio of the same organisation (WAHOMESTUDIO.1); the target studio is judged by the same pair.'],
  'POST whatsapp/conversations/[id]/react/route.js': ['inbox-at-location', 'Reacts to a message.'],
  'POST whatsapp/conversations/[id]/attachments/sign/route.js': ['inbox-at-location', 'Signs a private upload slot for a photo or PDF to send in the thread (WAATTACH.1); membership at the thread\'s location, then the whatsapp permission there; refused outside the 24-hour window.'],
  'POST whatsapp/conversations/[id]/send/route.js': ['inbox-at-location', 'Sends a text or an approved template in the thread (WATPLSEND.1: template rows judged, Flow token minted); membership at the thread\'s location, then the whatsapp permission there.'],
  'POST whatsapp/conversations/[id]/snooze/route.js': ['inbox-at-location', 'Snoozes a thread until a time or clears it (INBOXFOLLOW.2); the send route\'s gates: the whatsapp permission anywhere, membership (404) once the row is read, then the permission at the thread\'s location.'],
  'POST whatsapp/conversations/[id]/send-carousel/route.js': ['inbox-at-location', 'Sends a card set.'],
  'POST whatsapp/conversations/[id]/send-flow/route.js': ['inbox-at-location', 'Sends a Flow.'],

  // ── Outside the two trees ──
  'POST contacts/[id]/whatsapp/route.js': ['whatsapp-permission', 'Sends a WhatsApp to one contact: the whatsapp permission (web or mobile) at the contact\'s location, after membership.'],

  // ── Meta's own callback ──
  'POST whatsapp/flow/route.js': ['no-session', "Flow data exchange: Meta's X-Hub-Signature-256 is the credential, checked before the RSA/AES envelope is opened (check:route-guards EXEMPT)."],
}

describe('WhatsApp mutation handlers — each one\'s gate (WAROLE.1)', () => {
  it('the classifier reads call shapes, strongest first', () => {
    expect(classify('const g = guardMasterOrOwner(user, id)\nassertLocationAccess(user, id)')).toBe('owner')
    expect(classify('if (!hasRoleAtLocation(user, t.location_id, MANAGER_ROLES)) {}')).toBe('manager')
    expect(classify('if (!hasRoleAtLocation(user, params.id, ADMIN_ROLES)) {}')).toBe('studio-admin')
    expect(classify('if (!canManageWaTemplatesAt(user, t.location_id)) {}')).toBe('manager-whatsapp')
    expect(classify("if (!hasPermissionForLocation(user, row.location_id, 'whatsapp')) {}")).toBe('whatsapp-permission')
    expect(classify("const p = requireInboxPermission(user, 'wa')")).toBe('inbox')
    expect(classify("const p = requireWhatsAppInboxAt(user, conversation.location_id)\nconst q = requireInboxPermission(user, 'wa')")).toBe('inbox-at-location')
    expect(classify('getCurrentUser()\nconst p = requireWhatsAppInboxAnywhere(user)')).toBe('session-only')
    expect(classify('const p = requireWebWhatsAppInboxAt(user, conversation.location_id)')).toBe('web-inbox-at-location')
    expect(classify('getCurrentUser()\nconst p = requireWebWhatsAppInboxAnywhere(user)')).toBe('session-only')
    expect(classify('const g = assertLocationAccessOr404(user, loc)\ngetCurrentUser()')).toBe('membership')
    expect(classify('getCurrentUser()')).toBe('session-only')
    expect(classify('const x = 1')).toBe('no-session')
  })

  it('a comment naming a guard is not a gate (line, block and trailing comments)', () => {
    const body = (gate) => `export async function PUT() {\n  const user = await getCurrentUser()\n  ${gate}\n  const g = assertLocationAccessOr404(user, loc)\n}\n`
    for (const gate of [
      '// guardMasterOrOwner(user, loc)',
      '/* guardMasterOrOwner(user, loc) */',
      '/**\n   * guardMasterOrOwner(user, loc)\n   */',
      'const n = 1 // guardMasterOrOwner(user, loc)',
    ]) expect([gate, handlers(body(gate)).map((h) => classify(h.body))]).toEqual([gate, ['membership']])
  })

  it('a "/*" inside a string or a regex hides no code from the scan (C74 GUARDSTRIP.1)', () => {
    for (const lead of ["const accept = 'image/*'", 'const re = /api\\/*/', 'const t = `/api/* routes`']) {
      // the later block comment gives a regex a */ to run to
      const src = `export async function PUT() {\n  ${lead}\n  const g = guardMasterOrOwner(user, loc)\n  /* done */\n}\n`
      expect([lead, handlers(src).map((h) => classify(h.body))]).toEqual([lead, ['owner']])
    }
  })

  // Review probes: a gate NAMED in a string, a template or a regex is not a
  // gate; a helper after the last handler is not part of it; an exported
  // const arrow is a handler like any other.
  it('a guard named in a string, template or regex literal is not a gate', () => {
    const body = (lead) => `export async function PUT() {\n  const user = await getCurrentUser()\n  ${lead}\n  const g = assertLocationAccessOr404(user, loc)\n}\n`
    for (const lead of [
      "const note = 'call guardMasterOrOwner(user, loc) first'",
      'const note = "call guardMasterOrOwner(user, loc) first"',
      'const note = `call guardMasterOrOwner(user, loc) first`',
      'const note = `${a} guardMasterOrOwner(user, loc) ${b} guardMasterOrOwner(user, x)`',
      'const re = /guardMasterOrOwner\\(user, loc\\)/',
    ]) expect([lead, handlers(body(lead)).map((h) => classify(h.body))]).toEqual([lead, ['membership']])
  })

  it("the permission calls keep their quoted argument ('whatsapp', 'wa') through the blanking", () => {
    const src = (call) => `export async function POST() {\n  const user = await getCurrentUser()\n  const g = assertLocationAccessOr404(user, loc)\n  ${call}\n}\n`
    expect(handlers(src("if (!hasPermissionForLocation(user, loc, 'whatsapp')) return no")).map((h) => classify(h.body))).toEqual(['whatsapp-permission'])
    expect(handlers(src("const p = requireInboxPermission(user, 'wa')")).map((h) => classify(h.body))).toEqual(['inbox'])
    expect(handlers(src("const p = requireInboxPermission(user, 'email')")).map((h) => classify(h.body))).toEqual(['membership'])
  })

  it('a real call inside a template substitution still counts', () => {
    const src = 'export async function PUT() {\n  const g = `${guardMasterOrOwner(user, loc)}`\n}\n'
    expect(handlers(src).map((h) => classify(h.body))).toEqual(['owner'])
  })

  it('a helper after the last handler is not folded into it', () => {
    const src = [
      'export async function PUT() {',
      '  const user = await getCurrentUser()',
      '  const g = assertLocationAccessOr404(user, loc)',
      '}',
      '',
      'function unused(user, loc) {',
      '  return guardMasterOrOwner(user, loc)',
      '}',
      '',
      'const alsoUnused = () => guardMasterOrOwner(user, loc)',
    ].join('\n')
    expect(handlers(src).map((h) => [h.method, classify(h.body)])).toEqual([['PUT', 'membership']])
  })

  it('an exported const arrow or function expression is a handler, judged on its own body', () => {
    const src = [
      'export const PUT = async (request) => {',
      '  const user = await getCurrentUser()',
      '  const g = guardMasterOrOwner(user, loc)',
      '}',
      'export const DELETE = async function (request) {',
      '  const user = await getCurrentUser()',
      '  const g = assertLocationAccessOr404(user, loc)',
      '}',
      "export const dynamic = 'force-dynamic'",
    ].join('\n')
    expect(handlers(src).map((h) => [h.method, classify(h.body)])).toEqual([['PUT', 'owner'], ['DELETE', 'membership']])
  })

  it('a handler exported in a shape the scan cannot judge is reported', () => {
    expect(unjudgedExports('export const POST = withAuth(handler)')).toEqual(['POST'])
    expect(unjudgedExports('async function POST() {}\nexport { POST }')).toEqual(['POST'])
    expect(unjudgedExports('async function h() {}\nexport { h as DELETE }')).toEqual(['DELETE'])
    expect(unjudgedExports("export async function POST() {}\nexport const PUT = async () => {}\nexport const runtime = 'nodejs'")).toEqual([])
  })

  // ROUTEWRAP.R9 — the wrapper shape.
  const WRAP_IMPORTS = "import { withAuth } from '@/lib/with-auth'\nimport { MANAGER_ROLES, ADMIN_ROLES } from '@/lib/schemas'\n"
  const wrapped = (opts, body) => `${WRAP_IMPORTS}export const POST = withAuth(${opts}, async ({ user, params }) => {\n  ${body}\n})\n`
  const judged = (src) => handlers(src).map((h) => [h.method, judge(h)])

  it('a withAuth-wrapped handler is judged from its inline body (permission: null, location: false adds only the session)', () => {
    expect(judged(wrapped('{ permission: null, location: false }', 'const g = guardMasterOrOwner(user, loc)\n  if (g) return g'))).toEqual([['POST', 'owner']])
    expect(judged(wrapped('{ permission: null, location: false }', "if (!hasPermissionForLocation(user, row.location_id, 'whatsapp')) return no"))).toEqual([['POST', 'whatsapp-permission']])
    expect(judged(wrapped('{ permission: null, location: false }', 'const g = assertLocationAccessOr404(user, loc)'))).toEqual([['POST', 'membership']])
    // No gate in the body: withAuth still signed the caller in.
    expect(judged(wrapped('{ permission: null, location: false }', 'return ok()'))).toEqual([['POST', 'session-only']])
    // A function expression handler, and a comment naming a guard is still not one.
    const fnExpr = `${WRAP_IMPORTS}export const PUT = withAuth({ permission: null, location: false }, async function ({ user }) {\n  // guardMasterOrOwner(user, loc)\n  const g = assertLocationAccess(user, loc)\n})\n`
    expect(judged(fnExpr)).toEqual([['PUT', 'membership']])
  })

  it('the same handler classifies the same before and after the move onto withAuth', () => {
    const bodies = [
      'const g = guardMasterOrOwner(user, loc)',
      'if (!canManageWaTemplatesAt(user, t.location_id)) {}',
      "const p = requireWhatsAppInboxAt(user, c.location_id)",
      'const p = requireWebWhatsAppInboxAt(user, c.location_id)',
      'const g = assertOrganizationAdmin(user, org)',
      'if (!hasRoleAtLocation(user, params.id, ADMIN_ROLES)) {}',
      'return ok()',
    ]
    for (const b of bodies) {
      const legacy = `export async function POST(request) {\n  const user = await getCurrentUser()\n  if (!user) return no\n  ${b}\n}\n`
      expect([b, judged(wrapped('{ permission: null, location: false }', b))]).toEqual([b, judged(legacy)])
    }
  })

  it('withAuth options count as the call they stand for, and the stronger of options and body wins', () => {
    const none = 'return ok()'
    expect(judged(wrapped("{ permission: null, location: 'param' }", none))).toEqual([['POST', 'membership']])
    expect(judged(wrapped("{ permission: 'whatsapp', location: 'param' }", none))).toEqual([['POST', 'whatsapp-permission']])
    expect(judged(wrapped("{ permission: null, location: 'param', roles: ADMIN_ROLES }", none))).toEqual([['POST', 'studio-admin']])
    expect(judged(wrapped("{ permission: null, location: 'param', roles: MANAGER_ROLES }", none))).toEqual([['POST', 'manager']])
    expect(judged(wrapped("{ permission: 'whatsapp', location: 'param', roles: MANAGER_ROLES }", none))).toEqual([['POST', 'manager-whatsapp']])
    expect(judged(wrapped('{ permission: null, location: false, master: true }', none))).toEqual([['POST', 'master']])
    expect(judged(wrapped("{ permission: null, location: true, master: false, allowWidgetToken: false, schema: s, locationParam: 'id', forbiddenMessage: 'No.' }", none))).toEqual([['POST', 'session-only']])
    // Body stronger than options, and options stronger than body.
    expect(judged(wrapped("{ permission: null, location: 'param' }", 'const g = guardMasterOrOwner(user, params.id)'))).toEqual([['POST', 'owner']])
    expect(judged(wrapped("{ permission: null, location: 'param', roles: ADMIN_ROLES }", 'const g = assertLocationAccess(user, params.id)'))).toEqual([['POST', 'studio-admin']])
    // The options are read as options, not as body text: a role constant there is no hasRoleAtLocation call.
    expect(handlers(wrapped("{ permission: null, location: false, roles: MANAGER_ROLES }", none))[0].body).not.toMatch(/MANAGER_ROLES/)
  })

  it('a wrapper the scan cannot read with confidence still fails as unjudgeable', () => {
    const bad = [
      wrapped('{ ...opts }', 'return ok()'),
      wrapped('OPTIONS', 'return ok()'),
      wrapped('{ permission }', 'return ok()'),
      wrapped("{ ['permission']: null }", 'return ok()'),
      wrapped("{ permission: 'studio_management', location: false }", 'return ok()'),
      wrapped('{ permission: KEY, location: false }', 'return ok()'),
      wrapped('{ permission: null, location: WHERE }', 'return ok()'),
      wrapped("{ permission: null, location: false, roles: ['owner'] }", 'return ok()'),
      wrapped('{ permission: null, location: false, roles: OWNER_ROLES }', 'return ok()'),
      wrapped('{ permission: null, location: false, allow: canEdit }', 'return ok()'),
      wrapped('{ permission: null, location: true, allowWidgetToken: true }', 'return ok()'),
      wrapped('{ permission: null, location: false, master: isMaster }', 'return ok()'),
      wrapped('{ permission: null, location: false, extra: 1 }', 'return ok()'),
      `${WRAP_IMPORTS}export const POST = withAuth({ permission: null, location: false }, handler)\n`,
      `${WRAP_IMPORTS}export const POST = withAuth({ permission: null, location: false })\n`,
      `${WRAP_IMPORTS}export const POST = withAuth({ permission: null, location: false }, async () => {}, extra)\n`,
      // withAuth from somewhere else, renamed, or not imported at all.
      "import { withAuth } from './my-wrapper'\nexport const POST = withAuth({ permission: null, location: false }, async () => {})\n",
      "import { other as withAuth } from '@/lib/with-auth'\nexport const POST = withAuth({ permission: null, location: false }, async () => {})\n",
      'export const POST = withAuth({ permission: null, location: false }, async () => {})\n',
      // A role constant that is not the one from @/lib/schemas.
      "import { withAuth } from '@/lib/with-auth'\nconst MANAGER_ROLES = ['staff']\nexport const POST = withAuth({ permission: null, location: false, roles: MANAGER_ROLES }, async () => {})\n",
      `${WRAP_IMPORTS}export const POST = otherWrapper({ permission: null, location: false }, async () => {})\n`,
    ]
    for (const src of bad) {
      expect([src, unjudgedExports(src)]).toEqual([src, ['POST']])
      expect([src, handlers(src)]).toEqual([src, []])
    }
    expect(unjudgedExports(wrapped('{ permission: null, location: false }', 'return ok()'))).toEqual([])
  })

  it('handlers() splits a file per exported handler', () => {
    const src = 'export async function GET() { a() }\nexport async function PUT() { guardMasterOrOwner(user, x) }\n'
    expect(handlers(src).map((h) => [h.method, classify(h.body)])).toEqual([['GET', 'no-session'], ['PUT', 'owner']])
  })

  it('every route file parses (an unparseable file would be scanned with its comments)', () => {
    const broken = FILES().filter((f) => parse(fs.readFileSync(f, 'utf8')).parseDiagnostics?.length).map(rel)
    expect(broken).toEqual([])
  })

  it('every mutation handler is in the table, with the gate the table says (exact)', () => {
    const got = actual()
    const want = Object.fromEntries(Object.entries(EXPECTED).map(([k, [gate]]) => [k, gate]))
    expect(got).toEqual(want)
  })

  it('no handler is exported in a shape the scan cannot judge', () => {
    const odd = FILES().flatMap((f) => unjudgedExports(fs.readFileSync(f, 'utf8')).map((m) => `${m} ${rel(f)}`))
    expect(odd).toEqual([])
  })

  it('what Meta shows on the number is master/owner', () => {
    const got = actual()
    for (const k of [
      'POST whatsapp/conversational-automation/route.js',
      'PUT whatsapp/card-sets/route.js',
    ]) expect([k, got[k]]).toEqual([k, 'owner'])
  })

  // WAORGNUMBER.1 (R8) — the number itself is the organisation's: every write
  // is org-admin, and the studio-level writes that used to do it are retired.
  it('adding, editing, removing and connecting a number is an organisation admin\'s', () => {
    const got = actual()
    for (const k of [
      'POST organizations/[id]/whatsapp/numbers/route.js',
      'PATCH organizations/[id]/whatsapp/numbers/[numberId]/route.js',
      'DELETE organizations/[id]/whatsapp/numbers/[numberId]/route.js',
      'POST organizations/[id]/whatsapp/embedded-signup/route.js',
    ]) expect([k, got[k]]).toEqual([k, 'org-admin'])
  })

  // WATPLROLE.1 — every template handler that changes what Meta holds or what
  // is sent decides with the resubmit rule: MANAGER_ROLES at the template's
  // (or, on create, the target) location. Header-media upload stays
  // membership: it changes nothing at Meta until a create or resubmit uses it.
  // GATES-3 (b) — and the `whatsapp` permission there (canManageWaTemplatesAt).
  it('template create, edit, delete and resubmit decide with the resubmit rule (MANAGER_ROLES and whatsapp at the location)', () => {
    const got = actual()
    for (const k of [
      'POST whatsapp/templates/route.js',
      'PUT whatsapp/templates/[id]/route.js',
      'DELETE whatsapp/templates/[id]/route.js',
      'POST whatsapp/templates/[id]/resubmit/route.js',
    ]) expect([k, got[k]]).toEqual([k, 'manager-whatsapp'])
  })

  it('every row carries a reason', () => {
    for (const [k, [, reason]] of Object.entries(EXPECTED)) expect([k, reason.length > 10]).toEqual([k, true])
  })
})

// INBOXPERM.1 — the GET handlers the table above skips (it covers mutations):
// the two inbox reads that were judged at the ACTIVE studio or by membership
// alone. Each runs on the service role, so the gate is in code: the inbox key
// (web or phone) anywhere before the read, then (list) membership and the key
// at ?location_id, or (media) membership of the message's studio and the key
// at that studio, all before any re-host or signing. Exact: a handler that
// changes its gate fails here until the table says so.
describe('WhatsApp inbox GET handlers — the inbox key is judged at the studio read (INBOXPERM.1)', () => {
  const READS = {
    'whatsapp/conversations/route.js': { kind: 'list' },
    'whatsapp/media/[messageId]/route.js': { kind: 'row', at: /requireWhatsAppInboxAt\(\s*user\s*,\s*message\.location_id\s*\)/ },
  }
  for (const [file, spec] of Object.entries(READS)) {
    const src = () => fs.readFileSync(path.join(API, file), 'utf8')
    it(`${file}: the any-studio key check, membership, then the key at the studio, web or phone`, () => {
      const code = blankNonCode(src())
      const gets = handlers(src()).filter((h) => h.method === 'GET')
      expect(gets).toHaveLength(1)
      expect(code).not.toMatch(/requireInboxPermission\s*\(/)
      expect(code).not.toMatch(/requireWebWhatsApp/)
      const anywhere = code.search(/requireWhatsAppInboxAnywhere\(\s*user\s*\)/)
      const member = code.search(/assertLocationAccess(Or404)?\(\s*user\s*,/)
      const at = code.search(spec.at || /requireWhatsAppInboxAt\(\s*user\s*,\s*locationId\s*\)/)
      expect(anywhere).toBeGreaterThan(-1)
      expect(member).toBeGreaterThan(anywhere)
      expect(at).toBeGreaterThan(member)
      if (spec.kind === 'row') {
        // Nothing is re-hosted or signed before the decision.
        expect(code.search(/ensureMediaRehosted\(/)).toBeGreaterThan(at)
        expect(code.search(/signedMediaUrl\(/)).toBeGreaterThan(at)
      } else {
        // The unscoped list covers only the studios holding the key.
        expect(code).toMatch(/inboxLocationIds\(\s*user\s*\)/)
        expect(code).not.toMatch(/getUserLocationIds\(/)
      }
    })
  }
})
