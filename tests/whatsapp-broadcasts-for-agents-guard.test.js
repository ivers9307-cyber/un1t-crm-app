// MCPWABROADCAST.1 guard: src/lib/whatsapp-broadcasts-for-agents.js is the ONE
// place the staff MCP tools touch the WhatsApp template and broadcast tables,
// on the service role (RLS fences nothing). It reads the module's source for
// the fence its header promises. A floor, not a proof: the module's own test
// and src/lib/agent-tools/whatsapp-broadcast-tools.test.js are the second net.
//
//  1. Three writes only: one insert and two updates (the draft edit and the
//     discard). No delete, upsert or rpc.
//  2. No status but the literals 'draft' (the insert) and 'cancelled' (the
//     discard) is written, `scheduled_at` is only ever written as null, and
//     the edit's field list holds no status, no scheduled time and no
//     sign-off stamp an agent could set. The send time a person asked for
//     goes to `requested_send_at`, which nothing sends on.
//  3. Both updates are pinned to the id, the studio, `status = 'draft'` and
//     `paused_at IS NULL` in their own chains; the discard also to
//     `created_via = 'mcp'`, and the insert stamps `created_via: 'mcp'`.
//  4. From `@/lib/whatsapp` it imports exactly the audience builders, the
//     body renderer and one pure check. No send, claim, sign-off or
//     thread-state name appears anywhere in the file.
//  5. Only the three tables it is meant to touch, each by a literal name;
//     templates and broadcasts carry `.eq('location_id', …)` (the insert
//     stamps it), recipients are counted by `.eq('broadcast_id', …)`.
//  6. Named columns, no `*`, no `contacts` read, no token.

import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { stripComments } from './helpers/js-code.js'

const FILE = path.resolve(import.meta.dirname, '../src/lib/whatsapp-broadcasts-for-agents.js')
const code = stripComments(readFileSync(FILE, 'utf8'), FILE)

// Each query, as the text from its `.from(` to the next one (or the end of
// its function): in this module a chain's filters sit before the next read.
function fromChains(src) {
  const starts = [...src.matchAll(/\.from\(/g)].map((m) => m.index)
  return starts.map((at, i) => {
    const rest = src.slice(at, starts[i + 1] ?? src.length)
    const end = rest.search(/\n}\n/)
    const chain = end === -1 ? rest : rest.slice(0, end)
    const lit = /^\.from\(\s*(['"`])([\w.]+)\1\s*\)/.exec(chain)
    return { table: lit ? lit[2] : null, chain }
  })
}

const ALLOWED_TABLES = new Set(['whatsapp_templates', 'whatsapp_broadcasts', 'whatsapp_broadcast_recipients'])
const FROM_WHATSAPP = ['broadcastQualityBlockError', 'buildWhatsAppAudienceAsync', 'computeWhatsAppReachabilitySummary', 'renderTemplateBody']
const SEND_SIDE = /\b(sendBroadcast|sendDripChunk|sendTemplateMessage|sendTextMessage|sendMediaMessage|sendInteractiveOptions|sendFlowMessage|sendCtaUrlMessage|sendMediaCarousel|claimBlastRecipient|claimDripRecipient|fetchAllWhatsAppAudience|writeSignoffStamp|routeSignoffFor|routeSignoffGate|stampMarketingTouch|blastAbortPatch|getOrCreateConversation|createTemplate|editTemplate|deleteTemplate)\b/g

const arrayLiteral = (name) => {
  const m = new RegExp(`const ${name} = \\[([^\\]]*)\\]`).exec(code)
  return m ? [...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]) : null
}

describe('whatsapp-broadcasts-for-agents guard (MCPWABROADCAST.1)', () => {
  const chains = fromChains(code)

  it('finds the queries it is meant to police (not vacuous)', () => {
    const tables = new Set(chains.map((c) => c.table))
    for (const t of ALLOWED_TABLES) expect(tables.has(t), t).toBe(true)
  })

  it('has exactly one insert and two updates, and no delete, upsert or rpc', () => {
    expect(code.match(/\.\s*insert\(/g)).toHaveLength(1)
    expect(code.match(/\.\s*update\(/g)).toHaveLength(2)
    expect(code.match(/\.\s*(?:delete|upsert|rpc)\s*\(/g) || []).toEqual([])
  })

  it("writes no status but 'draft' and the discard's 'cancelled', and a scheduled time only as null", () => {
    const statuses = [...code.matchAll(/(?<![\w$.'"`])status\s*:\s*([^,\n}]+)/g)].map((m) => m[1].trim())
    // The insert's row and the discard, and describeTemplate's read of a template's status.
    expect(statuses.filter((s) => /^['"`]/.test(s))).toEqual(["'draft'", "'cancelled'"])
    expect(statuses.filter((s) => !/^['"`]/.test(s))).toEqual(['template.status ?? null'])
    expect([...code.matchAll(/(?<![\w$.'"`])scheduled_at\s*:\s*([^,\n}]+)/g)].map((m) => m[1].trim())).toEqual(['null'])
    // The edit's patch never names a status or a send time at all, and its pace is only read (checked), never assigned.
    expect(code).not.toMatch(/patch\s*(?:\.\s*|\[\s*['"`])(?:status|scheduled_at|sent_at|paused_at)\b/)
    expect(code).not.toMatch(/patch\s*\.\s*delivery_mode\s*=(?!=)/)
    // A pace is draft content: a blast or a drip, started only by a person's Send.
    expect([...code.matchAll(/delivery_mode\s*:\s*(['"`])(\w+)\1/g)].map((m) => m[2]).sort()).toEqual(['blast', 'drip'])
    // The send time a person asked for is parked where nothing sends on it.
    expect(code).toMatch(/requested_send_at: requestedSendAt \?\? null/)
  })

  it('lets an edit change only the draft fields (no status, no scheduled time), and a sign-off only to nothing', () => {
    expect(arrayLiteral('EDITABLE_FIELDS')).toEqual([
      'name', 'template_id', 'variable_mapping', 'header_media_url', 'audience_filter', 'handle_replies_manually',
      'requested_send_at', 'delivery_mode', 'daily_cap', 'send_window_start', 'send_window_end', 'send_window_tz',
    ])
    const stamps = [...code.matchAll(/signed_off_(?:by|at)\s*:\s*([^,\n}]+)/g)].map((m) => m[1].trim())
    expect(stamps.length).toBeGreaterThan(0)
    expect(stamps.every((s) => s === 'null')).toBe(true)
  })

  it('pins both updates to the id, the studio, a draft and one not stopped part-way', () => {
    const updates = chains.filter((c) => /\.\s*update\(/.test(c.chain))
    expect(updates).toHaveLength(2)
    for (const u of updates) expect(u.table).toBe('whatsapp_broadcasts')
    const edit = updates.find((u) => /\.update\(patch\)/.test(u.chain))
    expect(edit.chain).toMatch(/\.update\(patch\)\s*\.eq\('id', broadcastId\)\s*\.eq\('location_id', locationId\)\s*\.eq\('status', 'draft'\)\s*\.is\('paused_at', null\)/)
  })

  it('discards only a draft an agent made: the write is pinned to created_via mcp, and sets nothing but cancelled', () => {
    const discard = chains.find((c) => /\.update\(\{ status: 'cancelled' \}\)/.test(c.chain))
    expect(discard).toBeTruthy()
    expect(discard.chain).toMatch(/\.update\(\{ status: 'cancelled' \}\)\s*\.eq\('id', broadcastId\)\s*\.eq\('location_id', locationId\)\s*\.eq\('status', 'draft'\)\s*\.eq\('created_via', 'mcp'\)\s*\.is\('paused_at', null\)/)
    // The marker is written once, by the insert, and never by an edit.
    expect([...code.matchAll(/created_via\s*:\s*(['"`])(\w+)\1/g)].map((m) => m[2])).toEqual(['mcp'])
    expect(arrayLiteral('EDITABLE_FIELDS')).not.toContain('created_via')
  })

  it('inserts only into whatsapp_broadcasts, stamped with the studio', () => {
    const insert = chains.filter((c) => /\.\s*insert\(/.test(c.chain))
    expect(insert).toHaveLength(1)
    expect(insert[0].table).toBe('whatsapp_broadcasts')
    expect(code).toMatch(/const row = \{\s*location_id: locationId,/)
  })

  it('imports only the audience builders, the renderer and one pure check from the send module', () => {
    const imports = [...code.matchAll(/import\s*\{([^}]*)\}\s*from\s*(['"`])@\/lib\/whatsapp(?:\.js)?\2/g)]
    expect(imports).toHaveLength(1)
    const names = imports[0][1].split(',').map((s) => s.trim()).filter(Boolean).sort()
    expect(names).toEqual(FROM_WHATSAPP)
    expect(code).not.toMatch(/import\s*\(\s*['"`]@\/lib\/whatsapp/)
    expect(code).not.toMatch(/import\s+\*\s+as\s+\w+\s+from\s*['"`]@\/lib\/whatsapp/)
  })

  it('names no send, claim, sign-off write or thread-state function, and no token', () => {
    expect([...code.matchAll(SEND_SIDE)].map((m) => m[1])).toEqual([])
    expect(code).not.toMatch(/@\/lib\/(?:agent\/instagram|agent\/core|inbox-state|push|postmark)/)
    expect(code).not.toMatch(/access_token|accessToken/)
  })

  it('touches only the three tables, each by a literal name', () => {
    const bad = chains.filter((c) => !c.table || !ALLOWED_TABLES.has(c.table)).map((c) => c.table ?? c.chain.slice(0, 60))
    expect(bad).toEqual([])
    expect(code).not.toMatch(/\.from\(\s*['"`]contacts['"`]/)
  })

  it('reads templates and broadcasts by studio, and recipients by a broadcast id', () => {
    const bad = []
    for (const { table, chain } of chains) {
      const isInsert = /\.\s*insert\(/.test(chain)
      if ((table === 'whatsapp_templates' || table === 'whatsapp_broadcasts') && !isInsert && !/\.\s*eq\(\s*'location_id'/.test(chain)) {
        bad.push(`${table}: no .eq('location_id')`)
      }
      if (table === 'whatsapp_broadcast_recipients' && !/\.\s*eq\(\s*'broadcast_id'/.test(chain)) bad.push(`${table}: no .eq('broadcast_id')`)
      if (table === 'whatsapp_broadcast_recipients' && !/head:\s*true/.test(chain)) bad.push(`${table}: not a head count`)
    }
    expect(bad).toEqual([])
  })

  it('names its columns, and a sample carries no id, email or whole number', () => {
    expect(code.match(/\.\s*select\(\s*\)|\.\s*select\(\s*(['"`])\s*\*/g) || []).toEqual([])
    const sampleCols = /const SAMPLE_COLS = '([^']+)'/.exec(code)[1].split(',').map((s) => s.trim())
    expect(sampleCols).toEqual(['id', 'name', 'first_name', 'wa_phone', 'pipeline_stage_slug'])
    // The one use of the number column is through the mask.
    expect(code.match(/\bwa_phone\b/g)).toHaveLength(2)
    expect(code).toMatch(/phone: maskPhone\(r\.wa_phone\)/)
  })
})
