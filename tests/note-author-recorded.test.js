// NOTEAUTHOR.1 guard. public.notes.author (mig 909) says who wrote a contact
// note: 'staff', 'mia' or 'system'; NULL is "not recorded". The contact
// Timeline highlights in orange only the notes a person left
// (noteLeftByPerson, src/lib/note-author.js), so a writer that forgets the
// column leaves a silent hole: a staff note that never highlights, or a note
// code wrote that does, with nothing failing anywhere.
//
// Pinned here:
//   1. Every non-test file in src/, mobile/, shared/ and supabase/functions
//      that inserts or upserts into `notes` passes `author: NOTE_AUTHOR.<NAME>`
//      in the row, and the files that do are the known list below. A new
//      writer is added to that list on purpose, with its author decided: only
//      a door a signed-in person types into may say STAFF.
//   2. The CHECK the latest migration leaves on notes.author lists exactly
//      NOTE_AUTHOR's values, so the code can never write a value Postgres
//      refuses, and the database can never hold one the code does not know.
//   3. The column has no DEFAULT and is nullable. A default would stamp a
//      writer that forgot to say, and an unknown is never a guess.
//
// How a write is found: the TypeScript AST of the file's code (codeOf:
// comments, JSX text and regex bodies blanked) for
// `.from('notes').insert|upsert(arg)`; arg is followed through an object
// literal, an array literal and a const in the same file. A floor, not a
// proof: a builder held in a variable, or a row built in another file, is not
// seen. SQL is read through sqlCode (one quote- and $tag$-aware pass), never a
// regex comment strip.

import { describe, it, expect } from 'vitest'
import ts from 'typescript'
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs'
import path from 'node:path'
import { codeOf } from './helpers/js-code.js'
import { sqlCode } from './helpers/sql-code.js'
import { NOTE_AUTHOR } from '../src/lib/note-author.js'

const ROOT = path.resolve(import.meta.dirname, '..')
const MIGRATIONS = path.join(ROOT, 'supabase/migrations')
const SCAN_DIRS = ['src', 'mobile', 'shared', 'supabase/functions']
const SKIP_DIRS = new Set(['node_modules', 'ios', 'android', 'dist', 'build', '__tests__', '__mocks__'])
const rel = (f) => path.relative(ROOT, f).split(path.sep).join('/')

// The writers of `notes`, and who each one says wrote the note. Adding a file
// here is a decision, not a formality:
//   STAFF   only where a signed-in staff member typed the text themselves
//   MIA     the customer agent
//   SYSTEM  any other code
const WRITERS = {
  'src/app/api/contacts/[id]/notes/route.js': ['STAFF'],
  'src/lib/agent/booking-tools.js': ['MIA'],
  'src/lib/donation-payments.js': ['SYSTEM'],
  'src/lib/trial-purchase-processor.js': ['SYSTEM'],
}

// ── the authors written, from the code ───────────────────────────────────

const NOTES_TABLE = /\.from\(\s*['"`]notes['"`]\s*\)/
const CREATES = new Set(['insert', 'upsert'])
const isString = (n) => ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)
const propName = (n) => (n && (ts.isIdentifier(n) || isString(n)) ? n.text : null)
const unwrap = (n) => {
  while (n && (ts.isParenthesizedExpression(n) || ts.isAsExpression(n) || ts.isNonNullExpression(n))) n = n.expression
  return n
}

function parse(code, file) {
  const kinds = /\.[mc]?ts$/.test(file) ? [ts.ScriptKind.TS] : [ts.ScriptKind.TSX, ts.ScriptKind.JSX]
  let best = null
  for (const kind of kinds) {
    const sf = ts.createSourceFile(kind === ts.ScriptKind.JSX ? 'scan.jsx' : 'scan.tsx', code, ts.ScriptTarget.Latest, true, kind)
    if (!best || sf.parseDiagnostics.length < best.parseDiagnostics.length) best = sf
    if (!sf.parseDiagnostics.length) break
  }
  return best
}

function walkAst(node, fn) {
  fn(node)
  ts.forEachChild(node, (c) => walkAst(c, fn))
}

/**
 * Every row one file creates in `notes`, by what it says about the author.
 * @returns {{ authors: { name: string, line: number }[], unresolved: { line: number, text: string }[] }}
 *   authors: a row whose author is `NOTE_AUTHOR.<name>`; unresolved: a row
 *   with no author, an author that is not the constant, or a row the scanner
 *   cannot read.
 */
export function notesAuthorWrites(text, file = 'scan.js') {
  const out = { authors: [], unresolved: [] }
  if (!NOTES_TABLE.test(text)) return out
  const code = codeOf(text, file)
  if (!NOTES_TABLE.test(code)) return out
  const sf = parse(code, file)
  const line = (n) => sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1

  const decls = new Map() // const name → initializers in this file
  walkAst(sf, (n) => {
    if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer) {
      decls.set(n.name.text, [...(decls.get(n.name.text) || []), n.initializer])
    }
  })

  const author = (expr) => {
    const e = unwrap(expr)
    if (ts.isPropertyAccessExpression(e) && ts.isIdentifier(e.expression) && e.expression.text === 'NOTE_AUTHOR') {
      return void out.authors.push({ name: e.name.text, line: line(e) })
    }
    out.unresolved.push({ line: line(e), text: `author: ${e.getText(sf)}` })
  }

  const row = (expr, seen) => {
    const e = unwrap(expr)
    if (!e) return void out.unresolved.push({ line: 0, text: 'a write with no row' })
    if (ts.isObjectLiteralExpression(e)) {
      const prop = e.properties.find((p) => (ts.isPropertyAssignment(p) || ts.isShorthandPropertyAssignment(p)) && propName(p.name) === 'author')
      if (!prop) return void out.unresolved.push({ line: line(e), text: 'no author' })
      if (ts.isShorthandPropertyAssignment(prop)) return void out.unresolved.push({ line: line(prop), text: 'author: author' })
      return author(prop.initializer)
    }
    if (ts.isArrayLiteralExpression(e)) { for (const el of e.elements) row(el, seen); return }
    if (ts.isIdentifier(e) && decls.has(e.text) && !seen.has(e.text)) {
      seen.add(e.text)
      for (const init of decls.get(e.text)) row(init, seen)
      return
    }
    out.unresolved.push({ line: line(e), text: e.getText(sf).slice(0, 60) })
  }

  walkAst(sf, (n) => {
    if (!ts.isCallExpression(n) || !ts.isPropertyAccessExpression(n.expression) || n.expression.name.text !== 'from') return
    const table = n.arguments[0]
    if (!table || !isString(table) || table.text !== 'notes') return
    const access = n.parent
    if (!access || !ts.isPropertyAccessExpression(access) || access.expression !== n || !CREATES.has(access.name.text)) return
    const call = access.parent
    if (!call || !ts.isCallExpression(call) || call.expression !== access) return
    row(call.arguments[0], new Set())
  })
  return out
}

function walk(dir, out = []) {
  if (!existsSync(dir)) return out
  for (const name of readdirSync(dir)) {
    if (name.startsWith('.') || SKIP_DIRS.has(name)) continue
    const full = path.join(dir, name)
    if (statSync(full).isDirectory()) walk(full, out)
    else if (/\.(m?js|jsx|ts|tsx)$/.test(name) && !/\.(test|spec)\.(m?js|jsx|ts|tsx)$/.test(name) && !/test-helpers/.test(name)) out.push(full)
  }
  return out
}

function repoWrites() {
  const writers = {}
  const unresolved = []
  for (const dir of SCAN_DIRS) {
    for (const f of walk(path.join(ROOT, dir))) {
      const r = notesAuthorWrites(readFileSync(f, 'utf8'), f)
      if (r.authors.length) writers[rel(f)] = r.authors.map((a) => a.name)
      for (const u of r.unresolved) unresolved.push(`${rel(f)}:${u.line} ${u.text}`)
    }
  }
  return { writers, unresolved }
}

// ── the column, from the migrations ──────────────────────────────────────

const DEFINE = /\bconstraint\s+"?notes_author_check"?\s+check\s*\(/gi
const DROP = /\bdrop\s+constraint\s+(?:if\s+exists\s+)?"?notes_author_check"?/gi

/** The body of the parenthesis opening at `open` (quote-aware). */
function parenBody(code, open) {
  let depth = 0
  for (let i = open; i < code.length; i++) {
    const c = code[i]
    if (c === "'") {
      i++
      while (i < code.length && !(code[i] === "'" && code[i + 1] !== "'")) i += code[i] === "'" ? 2 : 1
      continue
    }
    if (c === '(') depth++
    if (c === ')' && --depth === 0) return code.slice(open + 1, i)
  }
  throw new Error('unbalanced CHECK (')
}

/** The values an `author IN (…)` / `author = ANY (ARRAY[…])` CHECK allows. */
export function checkValues(body) {
  const shape = /^\s*\(*\s*author\s*\)*\s*(?:in\s*\(|=\s*any\s*\(\s*\(?\s*array\s*\[)/i
  if (!shape.test(body)) throw new Error(`notes_author_check has a shape this guard cannot read: ${body.trim()}`)
  return [...body.matchAll(/'((?:[^']|'')*)'/g)].map((m) => m[1].replaceAll("''", "'"))
}

/**
 * notes.author as the migrations leave it: the CHECK list of the last
 * migration that touches notes_author_check (values null when it drops the
 * constraint without re-adding it), and every statement that would give the
 * column a default or forbid NULL.
 *
 * @param {{ name: string, sql: string }[]} migrations  in apply order
 */
export function authorColumn(migrations) {
  let check = null
  const guesses = []
  for (const { name, sql } of migrations) {
    const code = sqlCode(sql)
    const events = [
      ...[...code.matchAll(DROP)].map((m) => ({ at: m.index, values: null })),
      ...[...code.matchAll(DEFINE)].map((m) => ({ at: m.index, values: checkValues(parenBody(code, m.index + m[0].length - 1)) })),
    ].sort((a, b) => a.at - b.at)
    for (const e of events) check = { file: name, values: e.values }
    // Statements on the notes table only: `author` is a common column name.
    for (const stmt of code.split(';')) {
      if (!/\balter\s+table\s+(?:only\s+)?(?:if\s+exists\s+)?(?:public\.)?"?notes"?\s/i.test(stmt)) continue
      const added = stmt.match(/\badd\s+column\s+(?:if\s+not\s+exists\s+)?"?author"?\s+([^,]*)/i)
      if (added && /\b(default|not\s+null)\b/i.test(added[1])) guesses.push(`${name}: ADD COLUMN author ${added[1].trim()}`)
      const altered = stmt.match(/\balter\s+column\s+"?author"?\s+set\s+(default|not\s+null)\b/i)
      if (altered) guesses.push(`${name}: ALTER COLUMN author SET ${altered[1].toUpperCase()}`)
    }
  }
  return { check, guesses }
}

const migrationOrder = (a, b) => (parseInt(a, 10) - parseInt(b, 10)) || a.localeCompare(b)

function repoMigrations() {
  return readdirSync(MIGRATIONS)
    .filter((f) => f.endsWith('.sql'))
    .sort(migrationOrder)
    .map((name) => ({ name, sql: readFileSync(path.join(MIGRATIONS, name), 'utf8') }))
}

// ── tests ────────────────────────────────────────────────────────────────

describe('the write scanner', () => {
  const scan = (code, file) => notesAuthorWrites(code, file)
  const names = (code, file) => scan(code, file).authors.map((a) => a.name)

  it('reads the author of an insert, an upsert, an array of rows and a const row', () => {
    expect(names("db.from('notes').insert({ contact_id: id, content, author: NOTE_AUTHOR.STAFF })")).toEqual(['STAFF'])
    expect(names("await db.from('notes').upsert({ content, author: NOTE_AUTHOR.MIA })")).toEqual(['MIA'])
    expect(names("db.from('notes').insert([{ author: NOTE_AUTHOR.SYSTEM }, { author: NOTE_AUTHOR.MIA }])")).toEqual(['SYSTEM', 'MIA'])
    expect(names("const row = { content, author: NOTE_AUTHOR.SYSTEM }\nawait db.from('notes').insert(row)")).toEqual(['SYSTEM'])
    expect(names("const { data } = await supabase\n  .from('notes')\n  .insert({ content, author: NOTE_AUTHOR.STAFF })\n  .select('*')\n  .single()")).toEqual(['STAFF'])
    expect(scan("db.from('notes').insert({ content, author: NOTE_AUTHOR.STAFF })").unresolved).toEqual([])
  })

  it('reports a row with no author', () => {
    const r = scan("db.from('notes').insert({ contact_id: id, content })")
    expect(r.authors).toEqual([])
    expect(r.unresolved).toEqual([{ line: 1, text: 'no author' }])
  })

  it('reports an author that is not the constant: a literal, a variable, a shorthand', () => {
    expect(scan("db.from('notes').insert({ content, author: 'staff' })").unresolved).toEqual([{ line: 1, text: "author: 'staff'" }])
    expect(scan("db.from('notes').insert({ content, author: body.author })").unresolved).toEqual([{ line: 1, text: 'author: body.author' }])
    expect(scan("db.from('notes').insert({ content, author })").unresolved).toEqual([{ line: 1, text: 'author: author' }])
  })

  it('reports a row it cannot read rather than passing it', () => {
    expect(scan("db.from('notes').insert(buildRow(input))").unresolved).toEqual([{ line: 1, text: 'buildRow(input)' }])
    expect(scan("db.from('notes').insert({ ...base, content })").unresolved).toEqual([{ line: 1, text: 'no author' }])
  })

  it('ignores reads, changes to a row, other tables and comments', () => {
    const none = { authors: [], unresolved: [] }
    expect(scan("db.from('notes').select('id, content, author').eq('contact_id', id)")).toEqual(none)
    expect(scan("db.from('notes').update({ contact_id: keepId }).eq('contact_id', mergeId)")).toEqual(none)
    expect(scan("db.from('notes').delete().eq('id', id)")).toEqual(none)
    expect(scan("db.from('car_notes').insert({ body })")).toEqual(none)
    expect(scan("// db.from('notes').insert({ content })\nconst x = 1")).toEqual(none)
  })
})

describe('the column reader', () => {
  const m909 = { name: '909_a.sql', sql: "ALTER TABLE public.notes ADD COLUMN IF NOT EXISTS author text;\nALTER TABLE public.notes ADD CONSTRAINT notes_author_check CHECK (author IN ('staff', 'mia', 'system'));" }

  it('reads the CHECK list, in both spellings', () => {
    expect(checkValues(" author IN ('staff', 'mia')")).toEqual(['staff', 'mia'])
    expect(checkValues("(author = ANY (ARRAY['staff'::text, 'mia'::text]))")).toEqual(['staff', 'mia'])
    expect(() => checkValues("author ~ '^s'")).toThrow(/cannot read/)
  })

  it('takes the latest migration, and sees a later drop without a re-add', () => {
    const wider = { name: '950_b.sql', sql: "-- ADD CONSTRAINT notes_author_check CHECK (author IN ('nope'))\nALTER TABLE public.notes DROP CONSTRAINT IF EXISTS notes_author_check;\nALTER TABLE public.notes ADD CONSTRAINT notes_author_check CHECK (author IN ('staff', 'mia', 'system', 'host'));" }
    const dropped = { name: '951_c.sql', sql: 'ALTER TABLE notes DROP CONSTRAINT notes_author_check;' }
    expect(authorColumn([m909]).check).toEqual({ file: '909_a.sql', values: ['staff', 'mia', 'system'] })
    expect(authorColumn([m909, wider]).check).toEqual({ file: '950_b.sql', values: ['staff', 'mia', 'system', 'host'] })
    expect(authorColumn([m909, wider, dropped]).check).toEqual({ file: '951_c.sql', values: null })
    expect(authorColumn([]).check).toBe(null)
  })

  it('sees a default or a NOT NULL on the column, on the notes table only', () => {
    expect(authorColumn([m909]).guesses).toEqual([])
    expect(authorColumn([{ name: 'x.sql', sql: "ALTER TABLE public.notes ADD COLUMN IF NOT EXISTS author text DEFAULT 'staff';" }]).guesses)
      .toEqual(["x.sql: ADD COLUMN author text DEFAULT 'staff'"])
    expect(authorColumn([{ name: 'x.sql', sql: 'ALTER TABLE notes ADD COLUMN author text NOT NULL;' }]).guesses)
      .toEqual(['x.sql: ADD COLUMN author text NOT NULL'])
    expect(authorColumn([{ name: 'y.sql', sql: "ALTER TABLE public.notes ALTER COLUMN author SET DEFAULT 'system';" }]).guesses)
      .toEqual(['y.sql: ALTER COLUMN author SET DEFAULT'])
    expect(authorColumn([{ name: 'z.sql', sql: "ALTER TABLE public.car_notes ADD COLUMN author text DEFAULT 'x';" }]).guesses).toEqual([])
  })
})

describe('every writer of notes says who wrote the note', () => {
  const { writers, unresolved } = repoWrites()

  it('the writers are the known ones, each with the author decided for it', () => {
    expect(writers, 'a file that creates rows in `notes` is missing from WRITERS, or one in WRITERS no longer writes. Decide who the new writer is (STAFF only where a signed-in person typed the note), then update WRITERS').toEqual(WRITERS)
  })

  it('every row created in notes names its author with NOTE_AUTHOR', () => {
    expect(unresolved, 'pass `author: NOTE_AUTHOR.<NAME>` in the row (src/lib/note-author.js), or teach this guard to read the row').toEqual([])
  })

  it('the authors written are ones NOTE_AUTHOR has', () => {
    const unknown = Object.entries(writers).flatMap(([f, list]) => list.filter((n) => !(n in NOTE_AUTHOR)).map((n) => `${f}: NOTE_AUTHOR.${n}`))
    expect(unknown).toEqual([])
  })
})

describe('notes.author in the database', () => {
  const { check, guesses } = authorColumn(repoMigrations())

  it('a migration defines the CHECK and the latest one still has it', () => {
    expect(check, 'no migration defines notes_author_check').not.toBe(null)
    expect(check.values, `${check?.file} drops notes_author_check without re-adding it: decide what author may hold, then update this guard`).not.toBe(null)
  })

  it('the CHECK lists exactly the authors the code can write', () => {
    expect([...(check?.values || [])].sort(), `notes_author_check (${check?.file}) and NOTE_AUTHOR (src/lib/note-author.js) must list the same values`).toEqual(Object.values(NOTE_AUTHOR).sort())
  })

  it('the column has no default and allows NULL: "not recorded" is never a guess', () => {
    expect(guesses).toEqual([])
  })
})
