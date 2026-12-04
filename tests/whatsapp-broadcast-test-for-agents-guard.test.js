// MCPWABROADCAST.2 guard: src/lib/whatsapp-broadcast-test-for-agents.js holds
// THE ONE SEND an agent tool can make: a test of a broadcast, to the signed-in
// person's own number. It reads the module's source for the fence its header
// promises, and the rest of the codebase for the two things that fence rests
// on. A floor, not a proof: the module's own test is the second net.
//
//  1. One send call in the file, `sendTemplateMessage`, and its recipient is
//     the variable read from the person's own row (`ownTestNumber(db, user.id)`).
//  2. No exported function takes a number, a phone, a contact or a recipient.
//  3. From `@/lib/whatsapp` it imports exactly the template builder and that
//     one send helper; no other send, no broadcast engine.
//  4. It reads one table, `staff_whatsapp_test_numbers`, by `profile_id`, and
//     writes nothing: no insert, update, upsert, delete or rpc of its own.
//  5. That table has ONE writer in the whole codebase: the signed-in account
//     route. No agent tool or agent module writes it.
//  6. The module has ONE importer outside tests: the test tool.

import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import path from 'node:path'
import { stripComments } from './helpers/js-code.js'

const ROOT = path.resolve(import.meta.dirname, '..')
const FILE = path.join(ROOT, 'src/lib/whatsapp-broadcast-test-for-agents.js')
const code = stripComments(readFileSync(FILE, 'utf8'), FILE)
const TABLE = 'staff_whatsapp_test_numbers'
const ACCOUNT_ROUTE = 'src/app/api/account/whatsapp-test-number/route.js'
const TOOL = 'src/lib/agent-tools/send-whatsapp-broadcast-test.js'

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name)
    if (statSync(full).isDirectory()) walk(full, out)
    else if (/\.(js|jsx|mjs)$/.test(name) && !/\.test\.(js|jsx)$/.test(name)) out.push(full)
  }
  return out
}
const rel = (f) => path.relative(ROOT, f).split(path.sep).join('/')
const sources = [...walk(path.join(ROOT, 'src')), ...walk(path.join(ROOT, 'shared'))]
  .map((f) => ({ file: rel(f), code: stripComments(readFileSync(f, 'utf8'), f) }))

describe('whatsapp-broadcast-test-for-agents guard (MCPWABROADCAST.2)', () => {
  it('makes exactly one send, to the number read from the person\'s own row', () => {
    const sends = [...code.matchAll(/\b(send\w+)\s*\(/g)].map((m) => m[1]).filter((n) => n !== 'sendBroadcastTestToSelf')
    expect(sends).toEqual(['sendTemplateMessage'])
    expect(code).toMatch(/await sendTemplateMessage\(number, template\.name, template\.language, components,/)
    const assigned = [...code.matchAll(/\b(?:const|let|var)\s+number\s*=\s*([^\n]+)/g)].map((m) => m[1].trim())
    expect(assigned).toEqual(['await ownTestNumber(db, user.id)'])
    // Never reassigned after that read.
    expect(code.match(/(?<!const )\bnumber\s*=(?![=>])/g) || []).toEqual([])
  })

  it('takes no number, phone, contact or recipient from its caller', () => {
    const signatures = [...code.matchAll(/export (?:async )?function \w+\(([^)]*)\)/g)].map((m) => m[1])
    expect(signatures).toEqual(['db, profileId', 'db, { studio, user, broadcast, template }'])
    for (const sig of signatures) expect(sig).not.toMatch(/phone|number|contact|recipient|\bto\b/i)
  })

  it('imports only the template builder and the one send helper from the send module', () => {
    const imports = [...code.matchAll(/import\s*\{([^}]*)\}\s*from\s*(['"`])@\/lib\/whatsapp(?:\.js)?\2/g)]
    expect(imports).toHaveLength(1)
    expect(imports[0][1].split(',').map((s) => s.trim()).filter(Boolean).sort()).toEqual(['buildTemplateComponents', 'sendTemplateMessage'])
    expect(code).not.toMatch(/\b(sendBroadcast|sendDripChunk|sendTextMessage|sendMediaMessage|claimBlastRecipient|claimDripRecipient|fetchAllWhatsAppAudience|buildWhatsAppAudience\w*|getOrCreateConversation|writeSignoffStamp)\b/)
  })

  it('reads one table by the person\'s id and writes nothing', () => {
    const tables = [...code.matchAll(/\.from\(\s*(['"`])([\w.]+)\1\s*\)/g)].map((m) => m[2])
    expect(tables).toEqual([TABLE])
    expect(code).toMatch(/\.from\('staff_whatsapp_test_numbers'\)\s*\.select\('wa_phone'\)\s*\.eq\('profile_id', profileId\)/)
    expect(code.match(/\.\s*(?:insert|update|upsert|delete|rpc)\s*\(/g) || []).toEqual([])
    expect(code).not.toMatch(/whatsapp_broadcasts|whatsapp_broadcast_recipients|whatsapp_messages|\bcontacts\b/)
  })

  it('returns the number only masked', () => {
    expect(code).toMatch(/return \{ sent_to: maskPhone\(number\) \}/)
    // The send function's only result is the masked number.
    const body = code.slice(code.indexOf('export async function sendBroadcastTestToSelf'))
    expect([...body.matchAll(/\n  return ([^\n]+)/g)].map((m) => m[1])).toEqual(['{ sent_to: maskPhone(number) }'])
  })

  it('the number table has one writer in the codebase: the signed-in account route', () => {
    const touching = sources.filter((s) => s.code.includes(TABLE)).map((s) => s.file).sort()
    expect(touching).toEqual([ACCOUNT_ROUTE, rel(FILE)].sort())
    const route = sources.find((s) => s.file === ACCOUNT_ROUTE).code
    expect(route).toMatch(/withAuth\(/)
    // Every write in the route is the caller's own row, and a "View as" or support session is refused.
    expect(route.match(/\.upsert\(\{ profile_id: user\.id,/g)).toHaveLength(1)
    expect(route.match(/\.delete\(\)\.eq\('profile_id', user\.id\)/g)).toHaveLength(1)
    expect(route.match(/if \(actingAsSomeoneElse\(user\)\) return notYours\(\)/g)).toHaveLength(2)
    expect(route).not.toMatch(/params|searchParams|profile_id: (?!user\.id)/)
  })

  it('has one importer: the test tool', () => {
    const importers = sources.filter((s) => /whatsapp-broadcast-test-for-agents/.test(s.code) && s.file !== rel(FILE)).map((s) => s.file)
    expect(importers).toEqual([TOOL])
  })
})
