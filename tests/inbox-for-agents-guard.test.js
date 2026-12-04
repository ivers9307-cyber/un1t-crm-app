// MCPINBOX.1 guard: src/lib/inbox-for-agents.js is the ONE place the staff MCP
// tools read the message tables, on the service role (RLS fences nothing). It
// reads the module's source for the fence its header promises. A floor, not a
// proof: the tools' own test (src/lib/agent-tools/inbox-tools.test.js) is the
// second net.
//
//  1. Read only: no insert, update, upsert, delete or rpc.
//  2. No import of a send helper or a thread-state patch.
//  3. Every conversation read carries `.eq('location_id', …)` in its chain.
//  4. Every message read is by `.in('conversation_id', …)`; an Approvals read
//     carries that AND `.eq('location_id', …)`.
//  5. Only the tables it is meant to read, and no `*` select.
//  6. `contacts` appears only as the inbox list's embed, with no column
//     beyond id, name, first_name, wa_phone; `ig_user_id` and the
//     verification and media columns are never selected.

import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { stripComments } from './helpers/js-code.js'

const FILE = path.resolve(import.meta.dirname, '../src/lib/inbox-for-agents.js')
const code = stripComments(readFileSync(FILE, 'utf8'), FILE)

// Each read, as the text from its `.from(` to the next one: in this module a
// chain's filters always sit before the next read starts.
function fromChains(src) {
  const starts = [...src.matchAll(/\.from\(/g)].map((m) => m.index)
  return starts.map((at, i) => {
    const chain = src.slice(at, starts[i + 1] ?? src.length)
    const lit = /^\.from\(\s*(['"`])([\w.]+)\1\s*\)/.exec(chain)
    return { table: lit ? lit[2] : null, chain }
  })
}

// The same list as rule 7 of tests/agent-tools-guard.test.js.
const MESSAGING_IMPORT = /(?:from|import)\s*\(?\s*(['"`])(@\/lib\/(?:whatsapp|agent\/instagram|agent\/core|inbox-state))(?:\.js)?\1/g
const messagingImports = (src) => [...src.matchAll(MESSAGING_IMPORT)].map((m) => m[2])

const CONVERSATIONS = new Set(['whatsapp_conversations', 'instagram_conversations'])
const MESSAGES = new Set(['whatsapp_messages', 'instagram_messages'])
const ALLOWED = new Set([...CONVERSATIONS, ...MESSAGES, 'agent_membership_requests'])
const BY_LOCATION = /\.\s*eq\(\s*'location_id'/
const BY_CONVERSATION = /\.\s*in\(\s*'conversation_id'/

/** The module's reads: `{ table, chain }`, a table chosen by a `const table = ch === … ? 'a' : 'b'` expanded to both. */
function reads() {
  const out = []
  for (const c of fromChains(code)) {
    if (c.table) { out.push(c); continue }
    const viaVar = /^\.from\(\s*table\s*\)/.test(c.chain)
    const names = [...code.matchAll(/const table = [^\n]*?'(\w+)'\s*:\s*'(\w+)'/g)].flatMap((m) => [m[1], m[2]])
    if (!viaVar || names.length === 0) out.push({ table: null, chain: c.chain })
    else for (const table of new Set(names)) out.push({ table, chain: c.chain })
  }
  return out
}

describe('inbox-for-agents guard (MCPINBOX.1)', () => {
  it('finds the reads it is meant to police (not vacuous)', () => {
    const tables = new Set(reads().map((r) => r.table))
    for (const t of ALLOWED) expect(tables.has(t), t).toBe(true)
  })

  it('never writes and never calls a function', () => {
    expect(code.match(/\.\s*(?:insert|update|upsert|delete|rpc)\s*\(/g) || []).toEqual([])
  })

  it('imports no send helper and no thread-state patch', () => {
    expect(messagingImports(code)).toEqual([])
  })

  it('reads only the inbox tables, each by a literal name', () => {
    const bad = reads().filter((r) => !r.table || !ALLOWED.has(r.table)).map((r) => r.table ?? r.chain.slice(0, 60))
    expect(bad).toEqual([])
  })

  it('reads conversations by studio, and messages and requests by conversation ids', () => {
    const bad = []
    for (const { table, chain } of reads()) {
      if (CONVERSATIONS.has(table) && !BY_LOCATION.test(chain)) bad.push(`${table}: no .eq('location_id')`)
      if (MESSAGES.has(table) && !BY_CONVERSATION.test(chain)) bad.push(`${table}: no .in('conversation_id')`)
      if (table === 'agent_membership_requests' && !(BY_LOCATION.test(chain) && BY_CONVERSATION.test(chain))) {
        bad.push(`${table}: needs both filters`)
      }
    }
    expect(bad).toEqual([])
  })

  it('names its columns, and never the ones that must not leave', () => {
    expect(code.match(/\.\s*select\(\s*\)|\.\s*select\(\s*(['"`])\s*\*/g) || []).toEqual([])
    expect(code).not.toMatch(/['"`\s,(]\*\s*[,'"`)]/)
    for (const col of ['ig_user_id', 'agent_verified', 'studio_resolution', 'media_url', 'media_storage_path', 'error_message', 'template_variables']) {
      expect(code.includes(col), col).toBe(false)
    }
  })

  it('reads contacts only as the inbox list embed, with at most the four agreed columns', () => {
    const embeds = [...code.matchAll(/contacts(?:!\w+)?\(([^)]*)\)/g)]
    expect(embeds.length).toBeGreaterThan(0)
    for (const m of embeds) {
      expect(m[0].startsWith('contacts!contact_id(')).toBe(true)
      for (const col of m[1].split(',').map((s) => s.trim())) {
        expect(['id', 'name', 'first_name', 'wa_phone']).toContain(col)
      }
    }
    expect(code).not.toMatch(/\.from\(\s*['"`]contacts['"`]/)
  })
})
