// MIATRACE.1: what a tool was called with, as the decision log may keep it.
import { describe, it, expect } from 'vitest'
import { traceSafeInput, PERSONAL_INPUT_KEYS, FREE_TEXT_INPUT_KEYS, PLAIN_INPUT_KEYS, GIVEN } from './trace-input'
import {
  CACHED_ACCOUNT_TOOLS, CACHED_NO_BOOKING_TOOLS, CACHED_UN1T_READ_TOOLS, CACHED_UN1T_READ_DUAL_TOOLS,
  CACHED_UN1T_FULL_TOOLS, CACHED_BOOKING_FLOW_BLOCKS, toolsForPlan,
} from './auto-reply'

describe('traceSafeInput', () => {
  it('keeps what says which class, booking or date the call was about', () => {
    const input = { event_id: 'ev-1', class_name: 'STRENGTH', class_time: 'Wed 9 Dec, 07:00', starts_at: 1796799600 }
    expect(traceSafeInput(input)).toEqual(input)
  })

  it('replaces a person\'s own details with one fixed word', () => {
    expect(traceSafeInput({ email: 'ada@example.com', last_name: 'Lovelace' })).toEqual({ email: GIVEN, last_name: GIVEN })
    expect(traceSafeInput({ slot_id: 's1', name: 'Ada Lovelace', email: 'ada@example.com', phone: '+353 85 000 0000', confirmed_label: 'Thu 10 Dec, 10:00' }))
      .toEqual({ slot_id: 's1', name: GIVEN, email: GIVEN, phone: GIVEN, confirmed_label: 'Thu 10 Dec, 10:00' })
  })

  it('says a detail was given, not what it was, whatever its type', () => {
    expect(traceSafeInput({ email: 42, first_name: null })).toEqual({ email: GIVEN, first_name: GIVEN })
  })

  it('keeps the length of the customer\'s own words and none of the words', () => {
    expect(traceSafeInput({ reason: 'My knee is injured', start_date: '2026-12-10' }))
      .toEqual({ reason: '[text, 18 chars]', start_date: '2026-12-10' })
    expect(traceSafeInput({ note: 12 })).toEqual({ note: GIVEN })
  })

  it('hides a field nobody has classified: a new field is safe before it is thought about', () => {
    expect(traceSafeInput({ event_id: 'ev-1', passport_number: 'X123' })).toEqual({ event_id: 'ev-1', passport_number: GIVEN })
  })

  it('keeps the date a consultation listing was asked for, which a later booking is checked against', () => {
    expect(JSON.stringify(traceSafeInput({ date: '2026-12-10' }))).toBe('{"date":"2026-12-10"}')
  })

  it('is an empty object for anything that is not one', () => {
    expect(traceSafeInput(null)).toEqual({})
    expect(traceSafeInput(undefined)).toEqual({})
    expect(traceSafeInput('email')).toEqual({})
    expect(traceSafeInput(['a'])).toEqual({})
  })

  it('does not change what it is given', () => {
    const input = { email: 'ada@example.com' }
    traceSafeInput(input)
    expect(input).toEqual({ email: 'ada@example.com' })
  })

  it('no field is in two lists', () => {
    const all = [...PERSONAL_INPUT_KEYS, ...FREE_TEXT_INPUT_KEYS, ...PLAIN_INPUT_KEYS]
    expect(new Set(all).size).toBe(all.length)
  })
})

describe('every field of every tool the agent can be sent is classified', () => {
  const STUDIO_CHOICE_PLAN = { block: 'glofox', studioChoices: [{ name: 'One', locationId: 'l1' }, { name: 'Two', locationId: 'l2' }] }
  const blocks = [
    CACHED_ACCOUNT_TOOLS, CACHED_NO_BOOKING_TOOLS, CACHED_UN1T_READ_TOOLS, CACHED_UN1T_READ_DUAL_TOOLS,
    CACHED_UN1T_FULL_TOOLS, ...Object.values(CACHED_BOOKING_FLOW_BLOCKS), toolsForPlan(STUDIO_CHOICE_PLAN),
  ]
  const fields = new Map()
  for (const tool of blocks.flat()) {
    for (const key of Object.keys(tool?.input_schema?.properties || {})) {
      if (!fields.has(key)) fields.set(key, tool.name)
    }
  }

  it('finds the tools and their fields', () => {
    expect(blocks.flat().length).toBeGreaterThan(60)
    expect(fields.size).toBeGreaterThan(20)
    expect(fields.has('studio')).toBe(true)
  })

  it('a field in no list fails here: decide whether it is a person\'s detail, their words, or neither', () => {
    const known = new Set([...PERSONAL_INPUT_KEYS, ...FREE_TEXT_INPUT_KEYS, ...PLAIN_INPUT_KEYS])
    const unclassified = [...fields].filter(([key]) => !known.has(key)).map(([key, tool]) => `${tool}.${key}`)
    expect(unclassified).toEqual([])
  })

  it('the plain list names only fields some tool has', () => {
    expect([...PLAIN_INPUT_KEYS].filter((key) => !fields.has(key))).toEqual([])
  })
})
