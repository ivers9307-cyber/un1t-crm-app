import { describe, it, expect } from 'vitest'
import { TOOLS } from '@/lib/agent-tools'
import { MCP_INSTRUCTIONS } from './instructions.js'

// The instructions are sent to every connected client at the handshake and sit
// in its context for the whole conversation: they stay short, and they never
// name a tool or an error code the server does not have.

const words = (text) => text.split(/\s+/).filter(Boolean)

describe('MCP_INSTRUCTIONS', () => {
  it('is short enough to read on every connection', () => {
    expect(words(MCP_INSTRUCTIONS).length).toBeLessThanOrEqual(220)
    expect(MCP_INSTRUCTIONS.length).toBeLessThanOrEqual(1500)
  })

  it('names only tools that exist', () => {
    const names = new Set(TOOLS.map((t) => t.name))
    const named = MCP_INSTRUCTIONS.match(/`([a-z_]+)`/g)?.map((m) => m.slice(1, -1)) ?? []
    const toolLike = named.filter((n) => !RESULT_WORDS.has(n))
    expect(toolLike.length).toBeGreaterThan(0)
    for (const name of toolLike) expect(names.has(name), `${name} is not a tool`).toBe(true)
  })

  it('names only argument, field and error words the server uses', async () => {
    const { readFileSync, readdirSync } = await import('node:fs')
    const { join } = await import('node:path')
    const dir = join(process.cwd(), 'src/lib/agent-tools')
    const source = readdirSync(dir)
      .filter((f) => f.endsWith('.js') && !f.endsWith('.test.js'))
      .map((f) => readFileSync(join(dir, f), 'utf8'))
      .join('\n')
    for (const word of RESULT_WORDS) {
      expect(MCP_INSTRUCTIONS, `${word} is listed here but not in the instructions`).toContain(`\`${word}\``)
      expect(source, `${word} appears nowhere in the tools`).toContain(word)
    }
  })

  it('says the four things a client cannot work out for itself', () => {
    expect(MCP_INSTRUCTIONS).toMatch(/`whoami` first/)
    expect(MCP_INSTRUCTIONS).toMatch(/wait for a yes/i)
    expect(MCP_INSTRUCTIONS).toMatch(/draft/i)
    expect(MCP_INSTRUCTIONS).toMatch(/never (treat|follow)/i)
  })

  it('holds no studio, person or address of its own', () => {
    expect(MCP_INSTRUCTIONS).not.toMatch(/@|https?:|un1t|repset|stillorgan|hatch/i)
  })
})

/** Backticked words in the instructions that are not tool names. */
const RESULT_WORDS = new Set(['studio_id', 'open_url', 'forbidden', 'not_found', 'tool_failed'])
