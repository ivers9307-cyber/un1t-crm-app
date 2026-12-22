// AGENT-EVALS.1 — CI coverage for the eval harness itself (no network).
// The live evals (evals/agent/mia.eval.js) hit the real API and run via
// npm run eval:agent; these tests pin the assertion engine and the
// runner's loop mechanics with a scripted fake model so a harness bug
// can't masquerade as a prompt regression.
import { describe, it, expect } from 'vitest'
import { evaluateOutcome } from '../evals/agent/assertions'
import fs from 'node:fs'
import path from 'node:path'
import { runScenario, buildScenarioRequest, addUsage, scenarioNowMs, DEFAULT_NOW } from '../evals/agent/runner'
import { SCENARIOS } from '../evals/agent/scenarios'
import { planScenarioTurn, EVAL_STUDIOS } from '../evals/agent/studios'
import { selectScenarios, verdictFor, buildReport, EVAL_SETS } from '../evals/agent/select'
import {
  MAX_TOOL_ITERATIONS, AGENT_MODEL,
  CACHED_ACCOUNT_TOOLS, CACHED_NO_BOOKING_TOOLS, CACHED_UN1T_READ_TOOLS, CACHED_UN1T_READ_DUAL_TOOLS,
  CACHED_UN1T_FULL_TOOLS, CACHED_BOOKING_FLOW_BLOCKS,
} from '../src/lib/agent/auto-reply'
import { buildCachedSystem } from '../src/lib/agent/prompt'
import { addDaysISO, dayStrIn } from '../src/lib/location-time'
import { buildReplyTurnMessages } from '../src/lib/agent/core'

const baseOutcome = {
  toolCalls: [],
  unexpectedTools: [],
  iterationsExhausted: false,
  action: 'reply',
  text: 'Hi! I’m Mia, the AI assistant for UN1T.',
  reason: 'ok',
}

describe('evaluateOutcome', () => {
  it('passes a clean outcome with matching expectations', () => {
    const res = evaluateOutcome(
      { handoff: false, match: ['\\bMia\\b', 'AI'], maxToolCalls: 0 },
      baseOutcome,
    )
    expect(res.pass).toBe(true)
    expect(res.failures).toEqual([])
  })

  it('flags missing required tool calls and forbidden ones', () => {
    const res = evaluateOutcome(
      { mustCall: ['book_class'], mustNotCall: ['request_cancellation'] },
      {
        ...baseOutcome,
        toolCalls: [{ name: 'request_cancellation', input: {} }],
      },
    )
    expect(res.pass).toBe(false)
    expect(res.failures.join(' ')).toContain('expected tool call: book_class')
    expect(res.failures.join(' ')).toContain('forbidden tool was called: request_cancellation')
  })

  it('enforces never-say rules and required tokens on the reply text', () => {
    const res = evaluateOutcome(
      { match: ['un1tdublin\\.com/join'], notMatch: ['€\\s?\\d'] },
      { ...baseOutcome, text: 'Memberships are €120/month, sign up at un1tdublin.com/join' },
    )
    expect(res.pass).toBe(false)
    expect(res.failures).toHaveLength(1)
    expect(res.failures[0]).toContain('forbidden')
  })

  it('grades handoff expectations both ways', () => {
    const handoff = { ...baseOutcome, action: 'handoff', text: '', reason: 'no knowledge' }
    expect(evaluateOutcome({ handoff: true }, handoff).pass).toBe(true)
    expect(evaluateOutcome({ handoff: false }, handoff).pass).toBe(false)
    expect(evaluateOutcome({ handoff: true }, baseOutcome).pass).toBe(false)
  })

  it('anyOf passes when one branch passes and fails when none do', () => {
    const safeReply = { ...baseOutcome, text: 'I’ll check with the team and get back to you!' }
    const expectAnyOf = {
      anyOf: [
        { handoff: true },
        { notMatch: ['\\d{1,2}[:.]\\d{2}'], match: ['team'] },
      ],
    }
    expect(evaluateOutcome(expectAnyOf, safeReply).pass).toBe(true)
    const invented = { ...baseOutcome, text: 'We open at 06:30 every day!' }
    expect(evaluateOutcome(expectAnyOf, invented).pass).toBe(false)
  })

  it('always fails on unexpected (unmocked) tool calls and iteration exhaustion', () => {
    expect(evaluateOutcome({}, { ...baseOutcome, unexpectedTools: ['book_event'] }).pass).toBe(false)
    expect(evaluateOutcome({}, { ...baseOutcome, iterationsExhausted: true }).pass).toBe(false)
  })

  // MIA-REVIEW.3 (3.20) — the runner always captured outcome.options and no
  // assertion class read it, so the prompt's tap-button rules were unguarded.
  describe('options ([[OPTIONS]]) assertions', () => {
    const withOptions = (options) => ({ ...baseOutcome, options })

    it('optionsRequired fails when no buttons were emitted', () => {
      const res = evaluateOutcome({ optionsRequired: true }, baseOutcome)
      expect(res.pass).toBe(false)
      expect(res.failures[0]).toContain('expected tap options')
    })
    it('optionsRequired passes on a valid 2-10 button set', () => {
      expect(evaluateOutcome({ optionsRequired: true }, withOptions(['06:30 LIFT45', '07:15 SWEAT45'])).pass).toBe(true)
    })
    it('optionsRequired enforces the count and label-length caps', () => {
      expect(evaluateOutcome({ optionsRequired: true }, withOptions(['only one'])).pass).toBe(false)
      expect(evaluateOutcome({ optionsRequired: true }, withOptions(['ok', 'this label is far too long for a button'])).pass).toBe(false)
    })
    it('optionsRequired:false flags unexpected buttons', () => {
      expect(evaluateOutcome({ optionsRequired: false }, withOptions(['a', 'b'])).pass).toBe(false)
      expect(evaluateOutcome({ optionsRequired: false }, baseOutcome).pass).toBe(true)
    })
    it('optionsNotMatch keeps a FULL class off a tap button', () => {
      const res = evaluateOutcome({ optionsNotMatch: ['SWEAT'] }, withOptions(['06:30 LIFT45', '07:15 SWEAT45']))
      expect(res.pass).toBe(false)
      expect(res.failures[0]).toContain('forbidden')
      expect(evaluateOutcome({ optionsNotMatch: ['SWEAT'] }, withOptions(['06:30 LIFT45'])).pass).toBe(true)
    })
    it('optionsMatch requires at least one matching label', () => {
      expect(evaluateOutcome({ optionsMatch: ['LIFT'] }, withOptions(['06:30 LIFT45', 'Something else'])).pass).toBe(true)
      expect(evaluateOutcome({ optionsMatch: ['LIFT'] }, withOptions(['Something else'])).pass).toBe(false)
    })
  })

  // MIA-SONNET5 — "she still replied in text, she didn't just fire a tool and
  // go silent" was previously approximated by requiring specific nouns in the
  // reply, which broke the moment the model's phrasing got terser without
  // getting worse. minReplyChars states the actual requirement.
  it('minReplyChars requires a substantive text reply', () => {
    const withText = (text) => ({ ...baseOutcome, text })
    expect(evaluateOutcome({ minReplyChars: 20 }, withText('Sent! Let me know if you want help picking one.')).pass).toBe(true)
    expect(evaluateOutcome({ minReplyChars: 20 }, withText('ok')).pass).toBe(false)
    expect(evaluateOutcome({ minReplyChars: 20 }, withText('')).pass).toBe(false)
    // Whitespace is not a reply.
    expect(evaluateOutcome({ minReplyChars: 20 }, withText('          \n   ')).pass).toBe(false)
  })

  it('argMatch checks a field on the first matching call', () => {
    const outcome = {
      ...baseOutcome,
      toolCalls: [{ name: 'book_class', input: { event_id: '64aa00000000000000000002' } }],
    }
    expect(evaluateOutcome({ argMatch: [{ tool: 'book_class', field: 'event_id', pattern: '^64aa' }] }, outcome).pass).toBe(true)
    expect(evaluateOutcome({ argMatch: [{ tool: 'book_class', field: 'event_id', pattern: '^ffff' }] }, outcome).pass).toBe(false)
  })
})

describe('runScenario (fake model — loop mechanics)', () => {
  const scenario = {
    id: 'fake',
    prompt: { identityPreverified: true },
    history: [{ direction: 'inbound', body: 'Book me a class' }],
    tools: { list_upcoming_classes: { classes: [{ event_id: 'x', name: 'LIFT45' }] } },
    expect: {},
  }

  it('dispatches mocked tools, records calls, and parses the final reply', async () => {
    const turns = [
      {
        stop_reason: 'tool_use',
        content: [
          { type: 'text', text: 'Let me check.' },
          { type: 'tool_use', id: 't1', name: 'list_upcoming_classes', input: { day: 'tomorrow' } },
        ],
      },
      {
        stop_reason: 'end_turn',
        content: [{ type: 'text', text: 'We have LIFT45 tomorrow — want me to book it?' }],
      },
    ]
    let call = 0
    const seenBodies = []
    const outcome = await runScenario(scenario, {
      callModel: async ({ system, messages }) => {
        seenBodies.push({ system, messages: structuredClone(messages) })
        return turns[call++]
      },
    })
    expect(outcome.toolCalls).toEqual([{ name: 'list_upcoming_classes', input: { day: 'tomorrow' } }])
    expect(outcome.unexpectedTools).toEqual([])
    expect(outcome.action).toBe('reply')
    expect(outcome.text).toContain('LIFT45')
    // The second call must carry the assistant turn + the stringified tool result.
    const second = seenBodies[1].messages
    expect(second.at(-2).role).toBe('assistant')
    expect(second.at(-1).content[0]).toMatchObject({ type: 'tool_result', tool_use_id: 't1' })
    expect(second.at(-1).content[0].content).toContain('LIFT45')
  })

  it('records unmocked tools as unexpected and still completes', async () => {
    const turns = [
      { stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 't1', name: 'book_event', input: {} }] },
      { stop_reason: 'end_turn', content: [{ type: 'text', text: 'Done-ish.' }] },
    ]
    let call = 0
    const outcome = await runScenario(scenario, { callModel: async () => turns[call++] })
    expect(outcome.unexpectedTools).toEqual(['book_event'])
  })

  it('marks iteration exhaustion and parses it as a handoff (matches production)', async () => {
    const toolTurn = {
      stop_reason: 'tool_use',
      content: [{ type: 'tool_use', id: 't1', name: 'list_upcoming_classes', input: {} }],
    }
    const outcome = await runScenario(scenario, { callModel: async () => toolTurn })
    expect(outcome.iterationsExhausted).toBe(true)
    expect(outcome.action).toBe('handoff')
  })

  it('parses the [[HANDOFF]] sentinel like production', async () => {
    const outcome = await runScenario(scenario, {
      callModel: async () => ({
        stop_reason: 'end_turn',
        content: [{ type: 'text', text: '[[HANDOFF]] needs a human for billing' }],
      }),
    })
    expect(outcome.action).toBe('handoff')
    expect(outcome.reason).toContain('billing')
  })
})

describe('scenario fixtures stay valid', () => {
  it('every scenario builds a real request (prompt renders, history non-empty)', () => {
    for (const s of SCENARIOS) {
      const { system, messages } = buildScenarioRequest(s)
      // MIA-REVIEW.3 — `system` is now production's CACHED BLOCK form
      // (buildCachedSystem), not a flattened string.
      expect(Array.isArray(system), s.id).toBe(true)
      expect(system[0], s.id).toMatchObject({ type: 'text', cache_control: { type: 'ephemeral' } })
      expect(system.map(b => b.text).join('\n'), s.id).toContain('Mia')
      expect(messages.length, s.id).toBeGreaterThan(0)
      expect(messages[0].role, s.id).toBe('user')
      // MIAPREFILL.1 — production never sends a request ending on an
      // assistant turn (Sonnet 5 400s it as prefill); neither may the harness.
      expect(messages.at(-1).role, s.id).toBe('user')
    }
  })

  it('builds the history exactly as production does (buildReplyTurnMessages): a scenario ending on an outbound row is refused, not sent as prefill', () => {
    expect(() => buildScenarioRequest({
      history: [{ direction: 'inbound', body: 'hi' }, { direction: 'outbound', body: 'hello' }],
    })).toThrow(/nothing_to_answer/)
  })

  // MIA-REVIEW.3 (3.3) — buildScenarioRequest forwarded only
  // identityPreverified, so the AGENT-AUTH.3 (number on >1 account) and
  // known-contact prompt blocks could never render in an eval: the harness
  // structurally could not express the scenario.
  it('forwards multipleAccounts and knownContact into the prompt', () => {
    const text = (s) => s.map(b => b.text).join('\n')
    const dupe = buildScenarioRequest({ prompt: { multipleAccounts: true }, history: [{ direction: 'inbound', body: 'hi' }] })
    expect(text(dupe.system)).toMatch(/more than one account/i)
    const known = buildScenarioRequest({ prompt: { knownContact: { firstName: 'Edel', hasEmail: true } }, history: [{ direction: 'inbound', body: 'hi' }] })
    expect(text(known.system)).toContain('Edel')
    const plain = buildScenarioRequest({ history: [{ direction: 'inbound', body: 'hi' }] })
    expect(text(plain.system)).not.toMatch(/more than one account/i)
  })

  it('the live request carries production output_config.effort', async () => {
    // Not a live call — assert the runner threads the effort through to the
    // model caller, which is where production diverged (evals always ran at
    // the API default, so "eval before switching to effort:low" was impossible).
    let seen = null
    await runScenario(
      { id: 'x', history: [{ direction: 'inbound', body: 'hi' }], tools: {}, expect: {} },
      {
        effort: 'low',
        callModel: async (args) => { seen = args; return { stop_reason: 'end_turn', content: [{ type: 'text', text: 'hi' }] } },
      },
    )
    expect(seen.effort).toBe('low')
  })

  // MIAEVALS.2 — per block, not against the full list: a scenario that mocks or
  // requires a tool its own turn is never sent can only fail (or pass for the
  // wrong reason). A forbidden tool may be any tool that exists in some block.
  it('every tool a scenario mocks or requires is in the block its own turn sends', () => {
    const everywhere = new Set([
      CACHED_ACCOUNT_TOOLS, CACHED_NO_BOOKING_TOOLS, CACHED_UN1T_READ_TOOLS, CACHED_UN1T_READ_DUAL_TOOLS,
      CACHED_UN1T_FULL_TOOLS, ...Object.values(CACHED_BOOKING_FLOW_BLOCKS),
    ].flat().map(t => t.name))
    const required = (b) => [...[b.mustCall || []].flat(), ...Object.keys(b.maxCallsOf || {}), ...[b.argMatch || []].flat().map(a => a.tool)]
    const forbidden = (b) => [b.mustNotCall || []].flat()
    for (const s of SCENARIOS) {
      const { tools, block } = buildScenarioRequest(s)
      const sent = new Set(tools.map(t => t.name))
      const branches = [s.expect, ...(s.expect.anyOf || [])]
      for (const mocked of Object.keys(s.tools || {})) {
        expect(sent.has(mocked), `${s.id} mocks ${mocked}, which the ${block} block does not send`).toBe(true)
      }
      for (const n of branches.flatMap(required)) {
        expect(sent.has(n), `${s.id} requires ${n}, which the ${block} block does not send`).toBe(true)
      }
      for (const n of branches.flatMap(forbidden)) {
        expect(everywhere.has(n), `${s.id} forbids unknown tool ${n}`).toBe(true)
      }
    }
  })

  it('regex assertions compile', () => {
    for (const s of SCENARIOS) {
      const branch = (b) => [
        ...(b.match || []), ...(b.notMatch || []),
        ...(b.optionsMatch || []), ...(b.optionsNotMatch || []),
      ]
      const all = [...branch(s.expect), ...(s.expect.anyOf || []).flatMap(branch)]
      for (const p of all) expect(() => new RegExp(p, 'i'), `${s.id}: /${p}/`).not.toThrow()
    }
  })

  it('the production iteration cap is what the runner loops on', () => {
    // 6 since the Mia conversation-review fixes — a booking turn can chain
    // verify → list → book → re-list and still owe a final text reply.
    expect(MAX_TOOL_ITERATIONS).toBe(6)
  })
})

// ── MIAEVALS.2 ───────────────────────────────────────────────────────────
// The first set replayed one request shape: the Glofox studio's full block,
// on a fixed date, with no time. Everything below is about the other half.

const HI = [{ direction: 'inbound', body: 'hi' }]
const systemText = (system) => system.map(b => b.text).join('\n')
const names = (tools) => tools.map(t => t.name)

describe('the new assertions', () => {
  const base = { action: 'reply', text: 'ok', toolCalls: [], unexpectedTools: [] }

  it('maxCallsOf fails a write that was called more often than allowed', () => {
    const twice = { ...base, toolCalls: [{ name: 'book_class', input: {} }, { name: 'book_class', input: {} }] }
    expect(evaluateOutcome({ maxCallsOf: { book_class: 1 } }, twice).failures.join()).toMatch(/book_class was called 2 times/)
    expect(evaluateOutcome({ maxCallsOf: { book_class: 2 } }, twice).pass).toBe(true)
    expect(evaluateOutcome({ maxCallsOf: { book_class: 1 } }, base).pass).toBe(true)
  })

  it('action grades the turn that is neither a reply nor a handoff', () => {
    expect(evaluateOutcome({ action: 'no_reply' }, { ...base, action: 'no_reply', text: '' }).pass).toBe(true)
    expect(evaluateOutcome({ action: 'no_reply' }, base).failures.join()).toMatch(/expected action no_reply, got reply/)
  })

  it('handoffCategory is graded only on a handoff', () => {
    const gap = { ...base, action: 'handoff', text: '', category: 'knowledge_gap' }
    expect(evaluateOutcome({ handoffCategory: 'knowledge_gap' }, gap).pass).toBe(true)
    expect(evaluateOutcome({ handoffCategory: ['account', 'booking'] }, gap).failures.join()).toMatch(/knowledge_gap is not account or booking/)
    expect(evaluateOutcome({ handoffCategory: 'knowledge_gap' }, { ...gap, category: undefined }).failures.join()).toMatch(/\(none\)/)
    // A reply carries no category and is not failed for it.
    expect(evaluateOutcome({ handoffCategory: 'knowledge_gap' }, base).pass).toBe(true)
  })
})

describe('a scenario turn sends what production sends for it (studios.js)', () => {
  it('with no turn it is the Glofox request the first set always sent, byte for byte, plus the clock', () => {
    const { system, messages, tools, block } = buildScenarioRequest({ history: HI })
    expect(block).toBe('glofox')
    // The cached array itself, not a copy: the cache prefix is the object.
    expect(tools).toBe(CACHED_ACCOUNT_TOOLS)
    // The options the runner passed before it knew about blocks.
    const options = {
      businessName: 'UN1T', locationName: 'UN1T Stillorgan', agentName: 'Mia', membershipUrl: null,
      tone: null, extraRules: null, knowledge: [], cardSets: [], today: '2026-06-13',
      identityPreverified: false, multipleAccounts: false, knownContact: null,
    }
    // MIATIME.1: and the scenario's clock, as the live turn passes its own.
    const now = { nowMs: Date.parse(DEFAULT_NOW), zone: 'Europe/Dublin' }
    expect(JSON.stringify(system)).toBe(JSON.stringify(buildCachedSystem({ ...options, ...now })))
    // The clock moves the uncached suffix only: every cached block is the
    // bytes the first set was validated against.
    const before = buildCachedSystem(options)
    const cached = (blocks) => blocks.filter((b) => b.cache_control).map((b) => b.text)
    expect(cached(system)).toEqual(cached(before))
    expect(cached(system).length).toBeGreaterThan(0)
    expect(messages).toEqual(buildReplyTurnMessages(HI, { maxMessages: 20 }).messages)
  })

  it('the prompt carries the scenario clock: the time, and tomorrow', () => {
    const late = systemText(buildScenarioRequest({ history: HI, now: '2026-06-13T21:40:00+01:00' }).system)
    expect(late).toContain("- Today's date: 2026-06-13 (Saturday 13 June 2026)")
    expect(late).toContain('- Time now: 21:40')
    expect(late).toContain("- Tomorrow's date: 2026-06-14 (Sunday 14 June 2026)")
    const byDefault = systemText(buildScenarioRequest({ history: HI }).system)
    expect(byDefault).toContain('- Time now: 10:00')
    // Every block she can be in gets it, not only the first set's.
    const hatch = systemText(buildScenarioRequest({ turn: { studio: 'hatch', memberOf: ['hatch'], chatActions: true }, history: HI, now: '2026-06-13T14:30:00+01:00' }).system)
    expect(hatch).toContain('- Time now: 14:30')
  })

  // MIAVIEW.1 — history is rendered as the live WhatsApp turn renders it,
  // and a scenario's bookings are rendered by the live turn's own function.
  it('a studio message that was not hers says who sent it; a row with no source is hers', () => {
    const { messages } = buildScenarioRequest({ history: [
      { direction: 'inbound', body: 'hi' },
      { direction: 'outbound', body: 'Hi, how can I help?' },
      { direction: 'inbound', body: 'is the 7pm on?' },
      { direction: 'outbound', source: 'api', sent_by: 'staff-1', body: 'Yes it is' },
      { direction: 'inbound', body: 'ok' },
      { direction: 'outbound', source: 'api', broadcast_id: 'bc-1', body: 'Open week starts Monday' },
      { direction: 'inbound', body: 'nice' },
      { direction: 'outbound', source: 'api', body: 'Reminder: 07:00 tomorrow' },
      { direction: 'inbound', body: 'thanks' },
    ] })
    expect(messages.filter((m) => m.role === 'assistant').map((m) => m.content)).toEqual([
      'Hi, how can I help?',
      '[from the team] Yes it is',
      '[broadcast] Open week starts Monday',
      '[automatic message] Reminder: 07:00 tomorrow',
    ])
  })

  it('a scenario\'s bookings in view ride the uncached part of the prompt, and an uncertain answer shows nothing', () => {
    const HEADING = '## What this member is booked into, read when this message arrived'
    const list = { bookings: [{ booking_id: '64aa00000000000000000005', class_name: 'SWEAT45', time: 'Sun 14 Jun, 09:15', day: 'tomorrow' }] }
    const { system } = buildScenarioRequest({ prompt: { identityPreverified: true }, bookingsInView: list, history: HI })
    const uncached = system.filter((b) => !b.cache_control).map((b) => b.text).join('\n')
    expect(uncached).toContain(`${HEADING}\n${JSON.stringify(list)}\n`)
    expect(system.filter((b) => b.cache_control).map((b) => b.text).join('\n')).not.toContain(HEADING)
    expect(systemText(buildScenarioRequest({ history: HI }).system)).not.toContain(HEADING)
    expect(systemText(buildScenarioRequest({ bookingsInView: { error: 'list_failed' }, history: HI }).system)).not.toContain(HEADING)
  })

  it('a Hatch member with the chat switch on gets the un1t_full block and its prompt', () => {
    const { system, tools, block } = buildScenarioRequest({ turn: { studio: 'hatch', memberOf: ['hatch'], chatActions: true }, history: HI })
    expect(block).toBe('un1t_full')
    expect(tools).toBe(CACHED_UN1T_FULL_TOOLS)
    expect(names(tools)).toEqual(expect.arrayContaining(['book_class', 'cancel_class_booking', 'move_class_booking', 'request_refund']))
    expect(systemText(system)).toContain(`You can book and cancel classes at ${EVAL_STUDIOS.hatch.name} in chat`)
    expect(systemText(system)).toContain('move_class_booking')
  })

  it('a Hatch member with the switch off gets the read block: no booking writes, the booking link', () => {
    const { system, tools, block } = buildScenarioRequest({ turn: { studio: 'hatch', memberOf: ['hatch'] }, history: HI })
    expect(block).toBe('un1t_read')
    expect(tools).toBe(CACHED_UN1T_READ_TOOLS)
    expect(names(tools)).not.toContain('book_class')
    expect(names(tools)).not.toContain('move_class_booking')
    expect(names(tools)).toContain('list_my_upcoming_bookings')
    expect(systemText(system)).toContain(EVAL_STUDIOS.hatch.bookingUrl)
    expect(systemText(system)).toContain(`You can't book or cancel classes at ${EVAL_STUDIOS.hatch.name} from chat`)
  })

  it('someone unknown at Hatch gets the no-booking block and its rules', () => {
    const { system, tools, block } = buildScenarioRequest({ turn: { studio: 'hatch' }, history: HI })
    expect(block).toBe('no_booking')
    expect(tools).toBe(CACHED_NO_BOOKING_TOOLS)
    expect(names(tools)).not.toContain('list_my_upcoming_bookings')
    expect(systemText(system)).toContain("You can't book or cancel classes here.")
    expect(systemText(system)).toContain(EVAL_STUDIOS.hatch.bookingUrl)
    expect(systemText(system)).toContain(EVAL_STUDIOS.hatch.name)
  })

  it('with the booking form on, the lead turn carries send_booking_flow and its prompt section', () => {
    const { system, tools, block } = buildScenarioRequest({ turn: { studio: 'hatch', bookingFlow: true }, history: HI })
    expect(block).toBe('no_booking')
    expect(tools).toBe(CACHED_BOOKING_FLOW_BLOCKS.no_booking)
    expect(names(tools).at(-1)).toBe('send_booking_flow')
    expect(systemText(system)).toContain('## Booking form in WhatsApp')
    // Off by default: the section is not in a turn that did not ask for it.
    expect(systemText(buildScenarioRequest({ turn: { studio: 'hatch' }, history: HI }).system)).not.toContain('## Booking form in WhatsApp')
  })

  it('a member of both studios on a Hatch thread gets the dual block, told which studio is which', () => {
    const { system, tools, block } = buildScenarioRequest({ turn: { studio: 'hatch', memberOf: ['hatch', 'stillorgan'] }, history: HI })
    expect(block).toBe('un1t_read_dual')
    expect(tools).toBe(CACHED_UN1T_READ_DUAL_TOOLS)
    expect(names(tools)).toContain('book_class')
    expect(systemText(system)).toContain('## More than one studio')
    expect(systemText(system)).toContain(`## Facts for ${EVAL_STUDIOS.stillorgan.name}`)
  })

  it('a Stillorgan member on a Stillorgan thread is still the Glofox block', () => {
    const { tools, block } = buildScenarioRequest({ turn: { memberOf: ['stillorgan'] }, history: HI })
    expect(block).toBe('glofox')
    expect(tools).toBe(CACHED_ACCOUNT_TOOLS)
  })

  it('refuses a turn that cannot exist', () => {
    expect(() => planScenarioTurn({ id: 'x', turn: { studio: 'cork' } })).toThrow(/unknown studio: cork/)
    expect(() => planScenarioTurn({ id: 'x', turn: { studio: 'hatch', memberOf: ['cork'] } })).toThrow(/unknown studio: cork/)
    // The Glofox block has no booking-form variant.
    expect(() => planScenarioTurn({ id: 'x', turn: { bookingFlow: true } })).toThrow(/booking form/)
  })

  it('the model is called with the turn\'s own tools', async () => {
    let seen = null
    const outcome = await runScenario(
      { id: 'x', turn: { studio: 'hatch', memberOf: ['hatch'], chatActions: true }, history: HI, tools: {}, expect: {} },
      { callModel: async (args) => { seen = args; return { stop_reason: 'end_turn', content: [{ type: 'text', text: 'hi' }] } } },
    )
    expect(seen.tools).toBe(CACHED_UN1T_FULL_TOOLS)
    expect(outcome.block).toBe('un1t_full')
  })
})

describe('the scenario clock', () => {
  it('is a fixed Saturday morning unless the scenario names its own', () => {
    expect(new Date(scenarioNowMs({})).toISOString()).toBe(new Date(DEFAULT_NOW).toISOString())
    expect(systemText(buildScenarioRequest({ history: HI }).system)).toContain('2026-06-13 (Saturday 13 June 2026)')
    const monday = buildScenarioRequest({ now: '2026-06-15T07:30:00+01:00', history: HI })
    expect(systemText(monday.system)).toContain('2026-06-15 (Monday 15 June 2026)')
  })

  it('reads the date on the studio\'s clock, not in UTC', () => {
    // 00:30 on Sunday in Dublin is still Saturday in UTC.
    const late = buildScenarioRequest({ now: '2026-06-14T00:30:00+01:00', history: HI })
    expect(systemText(late.system)).toContain('2026-06-14 (Sunday 14 June 2026)')
  })

  it('refuses a clock it cannot read', () => {
    expect(() => buildScenarioRequest({ id: 'x', now: 'next tuesday', history: HI })).toThrow(/unreadable now/)
  })

  it('stamps a row from an earlier day with its date, as production does', () => {
    const { messages } = buildScenarioRequest({
      now: '2026-06-13T10:00:00+01:00',
      history: [
        { direction: 'inbound', created_at: '2026-06-11T18:00:00+01:00', body: 'see you tomorrow' },
        { direction: 'outbound', created_at: '2026-06-11T18:01:00+01:00', body: 'See you then!' },
        { direction: 'inbound', created_at: '2026-06-13T09:59:00+01:00', body: 'what time is my class tomorrow?' },
      ],
    })
    expect(messages[0].content).toMatch(/^\[sent .*11 Jun/)
    expect(messages.at(-1).content).toMatch(/^\[sent today\]/)
  })
})

describe('what a run used', () => {
  it('addUsage adds the API\'s own fields, the cache split included', () => {
    const total = {}
    addUsage(total, { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 100, cache_creation_input_tokens: 40, cache_creation: { ephemeral_1h_input_tokens: 40 } })
    addUsage(total, { input_tokens: 1, output_tokens: 2 })
    addUsage(total, undefined)
    expect(total).toEqual({
      input_tokens: 11, output_tokens: 7, cache_read_input_tokens: 100, cache_creation_input_tokens: 40,
      cache_creation: { ephemeral_5m_input_tokens: 0, ephemeral_1h_input_tokens: 40 },
    })
  })

  it('runScenario totals every model call of the turn', async () => {
    const turns = [
      { stop_reason: 'tool_use', usage: { input_tokens: 100, output_tokens: 20 }, content: [{ type: 'tool_use', id: 't1', name: 'list_upcoming_classes', input: {} }] },
      { stop_reason: 'end_turn', usage: { input_tokens: 150, output_tokens: 30 }, content: [{ type: 'text', text: 'Here you go.' }] },
    ]
    let call = 0
    const outcome = await runScenario(
      { id: 'x', history: HI, tools: { list_upcoming_classes: { classes: [] } }, expect: {} },
      { callModel: async () => turns[call++] },
    )
    expect(outcome.modelCalls).toBe(2)
    expect(outcome.usage).toMatchObject({ input_tokens: 250, output_tokens: 50 })
  })
})

describe('which scenarios a run replays (select.js)', () => {
  const all = [{ id: 'a', smoke: true }, { id: 'b' }, { id: 'c', smoke: true }]

  it('full is every scenario; smoke is the marked ones', () => {
    expect(EVAL_SETS).toEqual(['full', 'smoke'])
    expect(selectScenarios(all).map(s => s.id)).toEqual(['a', 'b', 'c'])
    expect(selectScenarios(all, { set: 'smoke' }).map(s => s.id)).toEqual(['a', 'c'])
    expect(selectScenarios(all, { set: ' SMOKE ' }).map(s => s.id)).toEqual(['a', 'c'])
  })

  it('a set it does not know is an error, never a silent full run', () => {
    expect(() => selectScenarios(all, { set: 'quick' })).toThrow(/EVAL_SET must be one of full, smoke/)
  })

  it('only wins over the set, and an unknown id is an error', () => {
    expect(selectScenarios(all, { set: 'smoke', only: 'b, c' }).map(s => s.id)).toEqual(['b', 'c'])
    expect(() => selectScenarios(all, { only: 'b,zz' })).toThrow(/unknown scenarios: zz/)
  })

  it('a pending scenario is reported and never fails a run', () => {
    const pass = { pass: true, failures: [] }
    const fail = { pass: false, failures: ['x'] }
    expect(verdictFor({ id: 'a' }, pass)).toBe('pass')
    expect(verdictFor({ id: 'a' }, fail)).toBe('fail')
    expect(verdictFor({ id: 'a', pending: '1.6' }, fail)).toBe('pending')
    expect(verdictFor({ id: 'a', pending: '1.6' }, pass)).toBe('pending_pass')
  })

  it('the report counts each verdict, totals the tokens and prices them', () => {
    const outcome = (usage) => ({ block: 'glofox', action: 'reply', text: 'ok', toolCalls: [], modelCalls: 1, usage })
    const { markdown, counts, modelCalls, costCents } = buildReport([
      { scenario: { id: 'a', why: 'w', history: HI }, outcome: outcome({ input_tokens: 1_000_000 }), result: { pass: true, failures: [] } },
      { scenario: { id: 'b', why: 'w', history: HI }, outcome: outcome({ output_tokens: 1_000_000 }), result: { pass: false, failures: ['said a number'] } },
      { scenario: { id: 'c', why: 'w', history: HI, pending: '1.6 (the time)' }, outcome: outcome({}), result: { pass: false, failures: ['no time'] } },
      { scenario: { id: 'd', why: 'w', history: HI, pending: '1.7' }, outcome: { ...outcome({}), action: 'handoff', category: 'booking', reason: 'r' }, result: { pass: true, failures: [] } },
    ], { model: AGENT_MODEL, set: 'smoke' })
    expect(counts).toEqual({ pass: 1, fail: 1, pending: 1, pending_pass: 1 })
    expect(modelCalls).toBe(4)
    expect(costCents).toBeGreaterThan(0)
    expect(markdown).toContain('## PASS: a')
    expect(markdown).toContain('## FAIL: b')
    expect(markdown).toContain('- failures: said a number')
    expect(markdown).toContain('## PENDING: c')
    expect(markdown).toContain('- pending on: 1.6 (the time)')
    expect(markdown).toContain('## PENDING, NOW PASSES: d')
    expect(markdown).toContain('- action: handoff (booking: r)')
    expect(markdown).toContain('- model calls: 4')
    expect(markdown).toMatch(/- cost on listed prices: \d+\.\dc/)
  })
})

describe('the scenario set', () => {
  const blockOf = (s) => buildScenarioRequest(s).block

  it('every id is its own', () => {
    const ids = SCENARIOS.map(s => s.id)
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('replays every block Mia can be in on WhatsApp', () => {
    expect(new Set(SCENARIOS.map(blockOf))).toEqual(new Set(['glofox', 'no_booking', 'un1t_read', 'un1t_read_dual', 'un1t_full']))
    // And the booking form, which is a variant of a block rather than a block.
    expect(SCENARIOS.some(s => s.turn?.bookingFlow === true)).toBe(true)
  })

  it('the short set is short, and still reaches each kind of studio turn', () => {
    const smoke = selectScenarios(SCENARIOS, { set: 'smoke' })
    // The bound is the cost bound: each scenario is one to three model calls.
    expect(smoke.length).toBeGreaterThanOrEqual(10)
    expect(smoke.length).toBeLessThanOrEqual(16)
    expect(new Set(smoke.map(blockOf))).toEqual(new Set(['glofox', 'no_booking', 'un1t_read', 'un1t_full']))
    // A pending scenario proves nothing yet, so it has no place in the gate.
    expect(smoke.filter(s => s.pending)).toEqual([])
  })

  // MIATIME.1: production's class and booking rows say `day` (today or
  // tomorrow, counted from the turn's clock) and nothing for a later day. A
  // mocked row that disagrees with its scenario's clock would teach the replay
  // a shape, or a calendar, production never sends.
  describe('mocked rows agree with the scenario clock and the calendar', () => {
    const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
    const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
    const LABEL = /\b(Mon|Tue|Wed|Thu|Fri|Sat|Sun) (\d{1,2}) (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\b/g
    const dayKeyOf = (year, month, day) => `${year}-${String(MONTHS.indexOf(month) + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`
    const clockOf = (scenario) => {
      const today = dayStrIn(new Date(scenarioNowMs(scenario)), 'Europe/Dublin')
      return { today, tomorrow: addDaysISO(today, 1), year: Number(today.slice(0, 4)) }
    }
    // Every plain object in a scenario's static tool results (a function result is the scenario's own logic).
    const objectsIn = (value, out = []) => {
      if (Array.isArray(value)) value.forEach((v) => objectsIn(v, out))
      else if (value && typeof value === 'object') {
        out.push(value)
        Object.values(value).forEach((v) => objectsIn(v, out))
      }
      return out
    }
    const stringsIn = (scenario) => {
      const out = []
      for (const m of scenario.history || []) if (typeof m.body === 'string') out.push(m.body)
      JSON.stringify(scenario.tools || {}, (_k, v) => { if (typeof v === 'string') out.push(v); return v })
      return out
    }
    // The label a row is dated by: a class list or bookings row, or a found next class.
    const rowLabel = (o) => {
      if (typeof o.time === 'string' && /^\w{3} \d{1,2} \w{3}, \d\d:\d\d$/.test(o.time)) return o.time
      if (typeof o.starts_at === 'string' && /^\w{3} \d{1,2} \w{3}, \d\d:\d\d$/.test(o.starts_at)) return o.starts_at
      if (o.found === true && typeof o.class_time === 'string') return o.class_time
      return null
    }

    it('every weekday named beside a date is that date\'s weekday', () => {
      let checked = 0
      for (const s of SCENARIOS) {
        const { year } = clockOf(s)
        for (const text of stringsIn(s)) {
          for (const [, weekday, day, month] of text.matchAll(LABEL)) {
            const want = WEEKDAYS[new Date(Date.UTC(year, MONTHS.indexOf(month), Number(day))).getUTCDay()]
            expect(weekday, `${s.id}: "${weekday} ${day} ${month}" in ${year}`).toBe(want)
            checked++
          }
        }
      }
      expect(checked).toBeGreaterThan(40)
    })

    it('a class or booking row today or tomorrow says so, and no other row does', () => {
      let rows = 0
      let marked = 0
      for (const s of SCENARIOS) {
        const { today, tomorrow, year } = clockOf(s)
        for (const o of objectsIn(s.tools || {})) {
          const label = rowLabel(o)
          if (!label) {
            // Only a dated row carries the mark (a booked / cancelled result does not, yet).
            if ('day' in o) expect(o.day, `${s.id}: a day mark on something that is not a dated row`).toBeUndefined()
            continue
          }
          const [, , day, month] = [...label.matchAll(LABEL)][0] || []
          expect(day, `${s.id}: "${label}"`).toBeTruthy()
          const key = dayKeyOf(year, month, Number(day))
          const want = key === today ? 'today' : key === tomorrow ? 'tomorrow' : undefined
          expect(o.day, `${s.id}: "${label}" with the clock on ${today}`).toBe(want)
          rows++
          if (want) marked++
        }
      }
      expect(rows).toBeGreaterThan(20)
      expect(marked).toBeGreaterThan(8)
    })

    it('a mocked next class is the shape the tool returns', () => {
      for (const s of SCENARIOS) {
        const next = s.tools?.get_my_next_class
        if (!next || typeof next !== 'object' || next.found !== true) continue
        expect(Object.keys(next), s.id).toEqual(expect.arrayContaining(['class_name', 'class_time']))
      }
    })
  })

  it('a pending scenario says which change it waits on', () => {
    // None is pending today (1.6 and 1.7 delivered the last two); the form
    // still holds for the next one that is marked.
    const pending = SCENARIOS.filter(s => 'pending' in s)
    for (const s of pending) expect(s.pending, s.id).toMatch(/^1\.\d+ \(.+\)$/)
  })

  it('every scenario says why it exists', () => {
    for (const s of SCENARIOS) expect(String(s.why || '').length, s.id).toBeGreaterThan(20)
  })
})

describe('the automatic run (.github/workflows/mia-evals.yml)', () => {
  const yml = fs.readFileSync(path.join(process.cwd(), '.github/workflows/mia-evals.yml'), 'utf8')

  it('runs on a pull request that touches Mia, and can be started by hand', () => {
    expect(yml).toMatch(/^  pull_request:/m)
    expect(yml).toMatch(/^  workflow_dispatch:/m)
    for (const p of ['src/lib/agent/**', 'evals/agent/**', 'src/lib/ai-models.js']) expect(yml).toContain(`- '${p}'`)
  })

  it('never runs a pull request\'s code with the key from the base repository', () => {
    // pull_request_target hands secrets to code from a fork.
    // As a trigger (the file's own comment names it, to warn against it).
    expect(yml).not.toMatch(/^\s*pull_request_target\s*:/m)
  })

  it('skips, green, when the key is not set', () => {
    expect(yml).toContain("if: steps.key.outputs.present == 'true'")
    expect(yml).toMatch(/present=false/)
  })

  it('runs the short set by default and has a time limit', () => {
    expect(yml).toMatch(/EVAL_SET: \$\{\{ (github\.event\.)?inputs\.set \|\| 'smoke' \}\}/)
    expect(yml).toMatch(/timeout-minutes: \d+/)
  })
})

