// MCPAGENT.2 guard: the scheduled-agent door (src/lib/studio-agents/tool-door.js)
// keeps its own log, apart from the staff MCP server's. The MCP log is the only
// signal for whether a person has ever connected an agent, so scheduled runs
// must never write to it, and the MCP side must never write the runner's.
//
//  1. No file under src/lib/studio-agents/ names the MCP log table or imports
//     its writer (comments included: a mention is how a copy starts).
//  2. The runner's log table is written in tool-door.js and nowhere else in src/.
//  3. The tool registry and src/lib/mcp/ never name the runner's log table.
//
// A floor, not a proof: src/lib/studio-agents/tool-door.test.js is the second net.

import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { stripComments } from './helpers/js-code.js'

const ROOT = path.resolve(import.meta.dirname, '..')
const SRC = path.join(ROOT, 'src')
const AGENTS_DIR = path.join(SRC, 'lib/studio-agents')
const MCP_DIR = path.join(SRC, 'lib/mcp')
const DOOR = path.join(AGENTS_DIR, 'tool-door.js')
const REGISTRY = path.join(SRC, 'lib/agent-tools/registry.js')

const MCP_LOG_TABLE = 'mcp_tool_calls'
const AGENT_LOG_TABLE = 'agent_tool_calls'
// `@/lib/mcp/log`, or a relative path that ends in `mcp/log`, with or without `.js`.
const MCP_LOG_IMPORT = /(?:from|import)\s*\(?\s*(['"`])[^'"`]*\bmcp\/log(?:\.js)?\1/
// A write to the runner's log: `.from('agent_tool_calls')` whose chain inserts,
// upserts, updates or deletes before the next `.from(`.
const WRITE = /\.\s*(?:insert|upsert|update|delete)\s*\(/

function jsFiles(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) return entry.name === 'node_modules' ? [] : jsFiles(full)
    return /\.(?:js|jsx|mjs|ts|tsx)$/.test(entry.name) ? [full] : []
  })
}
const rel = (file) => path.relative(ROOT, file)
const read = (file) => readFileSync(file, 'utf8')

/** Whether `code` (comments stripped) writes to `table`. */
function writesTo(code, table) {
  const starts = [...code.matchAll(/\.from\(/g)].map((m) => m.index)
  return starts.some((at, i) => {
    const chain = code.slice(at, starts[i + 1] ?? code.length)
    const lit = /^\.from\(\s*(['"`])([\w.]+)\1\s*\)/.exec(chain)
    return lit?.[2] === table && WRITE.test(chain)
  })
}

describe('the scheduled-agent door keeps its own log', () => {
  const agentFiles = jsFiles(AGENTS_DIR)

  it('finds the files it polices', () => {
    expect(agentFiles).toContain(DOOR)
    expect(agentFiles.length).toBeGreaterThan(5)
    expect(jsFiles(MCP_DIR).length).toBeGreaterThan(2)
  })

  it('no studio-agents file names the MCP log table or imports its writer', () => {
    const offenders = agentFiles.filter((file) => {
      const text = read(file)
      return text.includes(MCP_LOG_TABLE) || MCP_LOG_IMPORT.test(text)
    })
    expect(offenders.map(rel)).toEqual([])
  })

  it('the door writes the runner\'s log', () => {
    expect(writesTo(stripComments(read(DOOR), DOOR), AGENT_LOG_TABLE)).toBe(true)
  })

  it('the runner\'s log is written only in tool-door.js', () => {
    const offenders = jsFiles(SRC)
      .filter((file) => file !== DOOR && !/\.test\.[jt]sx?$/.test(file))
      .filter((file) => {
        const text = read(file)
        return text.includes(AGENT_LOG_TABLE) && writesTo(stripComments(text, file), AGENT_LOG_TABLE)
      })
    expect(offenders.map(rel)).toEqual([])
  })

  it('the tool registry and src/lib/mcp never name the runner\'s log table', () => {
    const offenders = [REGISTRY, ...jsFiles(MCP_DIR)].filter((file) => read(file).includes(AGENT_LOG_TABLE))
    expect(offenders.map(rel)).toEqual([])
  })

  it('the checks catch what they are for', () => {
    expect(MCP_LOG_IMPORT.test("import { recordToolCall } from '@/lib/mcp/log'")).toBe(true)
    expect(MCP_LOG_IMPORT.test("const m = await import('../mcp/log.js')")).toBe(true)
    expect(MCP_LOG_IMPORT.test("import { logError } from '@/lib/log'")).toBe(false)
    expect(writesTo("await db.from('agent_tool_calls').insert(row)", AGENT_LOG_TABLE)).toBe(true)
    expect(writesTo("await db.from('agent_tool_calls').select('id').eq('run_id', id)", AGENT_LOG_TABLE)).toBe(false)
    expect(writesTo("await db.from('agent_runs').insert(row); db.from('agent_tool_calls').select('id')", AGENT_LOG_TABLE)).toBe(false)
  })
})
