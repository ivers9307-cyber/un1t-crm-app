// MIAMODEL.1: a thinking block is good only for the conversation it was made in.
import { describe, it, expect } from 'vitest'
import { prefixKey, dropThinkingBlocks, createPrefixWatch } from './thinking-prefix'

const SYSTEM = [{ type: 'text', text: 'You are the studio assistant.', cache_control: { type: 'ephemeral' } }]
const TOOL_A = { name: 'list_upcoming_classes', description: 'Lists classes.', input_schema: { type: 'object', properties: {} } }
const TOOL_B = { name: 'verify_identity', description: 'Checks who is writing.', input_schema: { type: 'object', properties: {} } }

const thinking = (signature = 'sig') => ({ type: 'thinking', thinking: '', signature })
const toolUse = (id = 't1', name = 'verify_identity') => ({ type: 'tool_use', id, name, input: {} })
const toolResult = (id = 't1') => ({ type: 'tool_result', tool_use_id: id, content: '{}' })

describe('prefixKey', () => {
  it('is the same for the same system prompt and tools', () => {
    expect(prefixKey(SYSTEM, [TOOL_A, TOOL_B])).toBe(prefixKey(structuredClone(SYSTEM), [structuredClone(TOOL_A), structuredClone(TOOL_B)]))
  })

  it('does not change when a cache mark is added, moved or removed', () => {
    const bare = [{ type: 'text', text: 'You are the studio assistant.' }]
    const markedTool = { ...TOOL_B, cache_control: { type: 'ephemeral' } }
    expect(prefixKey(SYSTEM, [TOOL_A, TOOL_B])).toBe(prefixKey(bare, [TOOL_A, markedTool]))
  })

  it('does not change when the same tools come in another order', () => {
    expect(prefixKey(SYSTEM, [TOOL_A, TOOL_B])).toBe(prefixKey(SYSTEM, [TOOL_B, TOOL_A]))
  })

  it('changes when a tool is added or taken away', () => {
    expect(prefixKey(SYSTEM, [TOOL_A])).not.toBe(prefixKey(SYSTEM, [TOOL_A, TOOL_B]))
  })

  it('changes when one word of a tool description changes', () => {
    expect(prefixKey(SYSTEM, [TOOL_A])).not.toBe(prefixKey(SYSTEM, [{ ...TOOL_A, description: 'Lists the classes.' }]))
  })

  it('changes when the system prompt changes', () => {
    expect(prefixKey(SYSTEM, [TOOL_A])).not.toBe(prefixKey([{ type: 'text', text: 'You are the studio assistant. Verified.' }], [TOOL_A]))
  })

  it('reads a missing system prompt or tool list as empty, not as an error', () => {
    expect(prefixKey(undefined, undefined)).toBe(prefixKey(null, []))
  })

  it('leaves what it is given untouched', () => {
    const tools = [TOOL_B, TOOL_A]
    prefixKey(SYSTEM, tools)
    expect(tools.map((t) => t.name)).toEqual(['verify_identity', 'list_upcoming_classes'])
    expect(SYSTEM[0].cache_control).toEqual({ type: 'ephemeral' })
  })
})

describe('dropThinkingBlocks', () => {
  it('takes every thinking block out of every assistant message and keeps the rest in order', () => {
    const messages = [
      { role: 'user', content: 'Can I book tomorrow?' },
      { role: 'assistant', content: [thinking('a'), { type: 'text', text: 'One moment.' }, toolUse('t1')] },
      { role: 'user', content: [toolResult('t1')] },
      { role: 'assistant', content: [{ type: 'redacted_thinking', data: 'x' }, toolUse('t2', 'list_upcoming_classes')] },
      { role: 'user', content: [toolResult('t2')] },
    ]
    expect(dropThinkingBlocks(messages)).toBe(2)
    expect(messages[1].content).toEqual([{ type: 'text', text: 'One moment.' }, toolUse('t1')])
    expect(messages[3].content).toEqual([toolUse('t2', 'list_upcoming_classes')])
  })

  it('never touches a user message, a tool result or a message that is plain text', () => {
    const messages = [
      { role: 'user', content: [{ type: 'text', text: 'thinking about it' }] },
      { role: 'assistant', content: 'Earlier reply, as text.' },
      { role: 'user', content: [toolResult('t1')] },
    ]
    const before = structuredClone(messages)
    expect(dropThinkingBlocks(messages)).toBe(0)
    expect(messages).toEqual(before)
  })

  it('leaves a message alone when nothing else would be left of it', () => {
    const messages = [{ role: 'assistant', content: [thinking('a')] }]
    expect(dropThinkingBlocks(messages)).toBe(0)
    expect(messages[0].content).toEqual([thinking('a')])
  })

  it('is nothing to do for an empty or missing list', () => {
    expect(dropThinkingBlocks([])).toBe(0)
    expect(dropThinkingBlocks(undefined)).toBe(0)
  })
})

describe('createPrefixWatch', () => {
  const history = () => ([
    { role: 'user', content: 'Am I booked in tomorrow?' },
    { role: 'assistant', content: [thinking('a'), toolUse('t1')] },
    { role: 'user', content: [toolResult('t1')] },
  ])

  it('drops nothing on the first request', () => {
    const watch = createPrefixWatch()
    const messages = history()
    expect(watch.beforeRequest({ system: SYSTEM, tools: [TOOL_A], messages })).toBe(0)
    expect(messages[1].content).toHaveLength(2)
  })

  it('drops nothing while the system prompt and tools stay as they were', () => {
    const watch = createPrefixWatch()
    const messages = history()
    watch.beforeRequest({ system: SYSTEM, tools: [TOOL_A, TOOL_B], messages: [messages[0]] })
    expect(watch.beforeRequest({ system: SYSTEM, tools: [TOOL_B, TOOL_A], messages })).toBe(0)
    expect(messages[1].content[0]).toEqual(thinking('a'))
  })

  it('drops the earlier thinking when the tools changed since the last request', () => {
    const watch = createPrefixWatch()
    const messages = history()
    watch.beforeRequest({ system: SYSTEM, tools: [TOOL_B], messages: [messages[0]] })
    expect(watch.beforeRequest({ system: SYSTEM, tools: [TOOL_A, TOOL_B], messages })).toBe(1)
    expect(messages[1].content).toEqual([toolUse('t1')])
  })

  it('drops the earlier thinking when the system prompt changed since the last request', () => {
    const watch = createPrefixWatch()
    const messages = history()
    watch.beforeRequest({ system: SYSTEM, tools: [TOOL_A], messages: [messages[0]] })
    const verified = [{ type: 'text', text: 'You are the studio assistant. The customer is verified.' }]
    expect(watch.beforeRequest({ system: verified, tools: [TOOL_A], messages })).toBe(1)
  })

  it('keeps thinking made after the change, and drops again only on another change', () => {
    const watch = createPrefixWatch()
    const messages = history()
    watch.beforeRequest({ system: SYSTEM, tools: [TOOL_B], messages: [messages[0]] })
    watch.beforeRequest({ system: SYSTEM, tools: [TOOL_A, TOOL_B], messages })
    messages.push({ role: 'assistant', content: [thinking('b'), toolUse('t2', 'list_upcoming_classes')] }, { role: 'user', content: [toolResult('t2')] })
    expect(watch.beforeRequest({ system: SYSTEM, tools: [TOOL_A, TOOL_B], messages })).toBe(0)
    expect(messages[3].content[0]).toEqual(thinking('b'))
    expect(watch.beforeRequest({ system: SYSTEM, tools: [TOOL_A], messages })).toBe(1)
    expect(messages[3].content).toEqual([toolUse('t2', 'list_upcoming_classes')])
  })

  it('each turn has its own watch: one turn never drops for another', () => {
    const first = createPrefixWatch()
    const second = createPrefixWatch()
    first.beforeRequest({ system: SYSTEM, tools: [TOOL_A], messages: [] })
    const messages = history()
    expect(second.beforeRequest({ system: SYSTEM, tools: [TOOL_B], messages })).toBe(0)
  })
})
