// ASSISTRETIRE.1 — the in-app staff assistant is retired, and with it the
// spend cap it had to itself (ASSISTCAP.1, mig 806).
//
// The two org_settings columns (assistant_hard_cap_cents,
// assistant_cap_notice_month) and the SQL function
// org_assistant_spend_month_cents stay on disk, marked deprecated by mig 908
// (ASSISTRETIRE.2), until a later migration drops them
// (tests/migration-806-assistant-cap.test.js still pins the migration).
// What this file pins is that the application no longer reads or writes any
// of the three, and that Mia's cap is unchanged: it still sums only its own
// function, which has always left the assistant's past usage out.

import { describe, it, expect, vi } from 'vitest'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import * as usageCaps from './usage-caps.js'

const SRC = path.resolve(__dirname, '..')
const RETIRED = /assistant_hard_cap_cents|assistant_cap_notice_month|org_assistant_spend_month_cents/

function sourceFiles(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name)
    if (statSync(full).isDirectory()) sourceFiles(full, out)
    else if (/\.(js|jsx)$/.test(name) && !/\.(test|spec)\.(js|jsx)$/.test(name)) out.push(full)
  }
  return out
}

/** A line that is only a comment: `// …`, or a line of a block comment. */
function isCommentLine(line) {
  return /^\s*(\/\/|\/\*|\*)/.test(line)
}

function stubDb({ aiCap = 5000, aiSpend = 0 } = {}) {
  const rpcCalls = []
  const selects = []
  const db = {
    from: vi.fn((table) => {
      if (table === 'locations') {
        return { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { organization_id: 'org-1' } }) }) }) }
      }
      if (table === 'org_settings') {
        return {
          select: (columns) => {
            selects.push(columns)
            return { eq: () => ({ maybeSingle: async () => ({ data: { ai_hard_cap_cents: aiCap, email_hard_cap_sends: null } }) }) }
          },
        }
      }
      throw new Error(`unexpected table ${table}`)
    }),
    rpc: vi.fn(async (fn, args) => {
      rpcCalls.push({ fn, args })
      if (fn === 'org_ai_spend_month_cents') return { data: aiSpend, error: null }
      return { data: null, error: { message: `unknown fn ${fn}` } }
    }),
  }
  return { db, rpcCalls, selects }
}

describe('the retired staff assistant has no spend cap in code', () => {
  it('usage-caps no longer exports a status for it', () => {
    expect(usageCaps.getAssistantCapStatus).toBeUndefined()
  })

  it('no source file reads or writes its columns or calls its spend function', () => {
    const offenders = []
    for (const file of sourceFiles(SRC)) {
      const lines = readFileSync(file, 'utf8').split('\n')
      lines.forEach((line, i) => {
        if (RETIRED.test(line) && !isCommentLine(line)) offenders.push(`${path.relative(SRC, file)}:${i + 1}`)
      })
    }
    expect(offenders).toEqual([])
  })

  it("Mia's cap reads only its own columns and its own spend function", async () => {
    const { db, rpcCalls, selects } = stubDb({ aiCap: 100, aiSpend: 100 })
    const res = await usageCaps.getAiCapStatus({ locationId: 'loc-1' }, { db })
    expect(res).toMatchObject({ capped: true, capCents: 100, spendCents: 100, organizationId: 'org-1' })
    expect(rpcCalls.map((c) => c.fn)).toEqual(['org_ai_spend_month_cents'])
    expect(selects.join(' ')).not.toMatch(RETIRED)
  })
})
