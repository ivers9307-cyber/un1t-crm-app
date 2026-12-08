// MIAEVALS.2 — the three pure functions the live turn and the eval runner
// share, so a replayed turn is the turn production sends: toolsForPlan,
// planPromptOptions and threadPromptOptions.
import { describe, it, expect } from 'vitest'
import {
  toolsForPlan, CACHED_ACCOUNT_TOOLS, CACHED_NO_BOOKING_TOOLS, CACHED_UN1T_READ_TOOLS,
  CACHED_UN1T_READ_DUAL_TOOLS, CACHED_UN1T_FULL_TOOLS, CACHED_BOOKING_FLOW_BLOCKS,
} from './auto-reply'
import { planPromptOptions, threadPromptOptions, promptOptionsForPlan } from './turn-studios'
import { providerFor } from '@/lib/membership/source'

describe('toolsForPlan', () => {
  it('is the cached array itself for each block', () => {
    expect(toolsForPlan({ block: 'glofox' })).toBe(CACHED_ACCOUNT_TOOLS)
    expect(toolsForPlan({ block: 'no_booking' })).toBe(CACHED_NO_BOOKING_TOOLS)
    expect(toolsForPlan({ block: 'un1t_read' })).toBe(CACHED_UN1T_READ_TOOLS)
    expect(toolsForPlan({ block: 'un1t_read_dual' })).toBe(CACHED_UN1T_READ_DUAL_TOOLS)
    expect(toolsForPlan({ block: 'un1t_full' })).toBe(CACHED_UN1T_FULL_TOOLS)
  })

  it('is the booking-form variant only when the form is offered, and only where one exists', () => {
    expect(toolsForPlan({ block: 'no_booking' }, { bookingFlow: true })).toBe(CACHED_BOOKING_FLOW_BLOCKS.no_booking)
    expect(toolsForPlan({ block: 'un1t_read' }, { bookingFlow: true })).toBe(CACHED_BOOKING_FLOW_BLOCKS.un1t_read)
    // No Glofox variant and no un1t_full one: the block itself.
    expect(toolsForPlan({ block: 'glofox' }, { bookingFlow: true })).toBe(CACHED_ACCOUNT_TOOLS)
    expect(toolsForPlan({ block: 'un1t_full' }, { bookingFlow: true })).toBe(CACHED_UN1T_FULL_TOOLS)
    // Anything but true is not an offer.
    expect(toolsForPlan({ block: 'no_booking' }, { bookingFlow: 'yes' })).toBe(CACHED_NO_BOOKING_TOOLS)
  })

  it('adds choose_studio after the block when the plan asks which studio', () => {
    const plan = { block: 'no_booking', studioChoices: [{ locationId: 'a', name: 'A' }, { locationId: 'b', name: 'B' }] }
    const tools = toolsForPlan(plan)
    expect(tools).not.toBe(CACHED_NO_BOOKING_TOOLS)
    expect(tools.slice(0, -1)).toEqual(CACHED_NO_BOOKING_TOOLS)
    expect(tools.at(-1).name).toBe('choose_studio')
  })
})

describe('planPromptOptions', () => {
  const un1tStudio = { locationId: 'h', name: 'Studio H', providerKey: 'un1t_online' }

  it('a un1t block names its studio, its variant and its link', () => {
    expect(planPromptOptions({ block: 'un1t_full', un1tStudio, multiStudio: false }, { bookingUrl: 'https://book.example.test/h', factsBlocks: ['F'] })).toEqual({
      membershipSource: { key: 'un1t_online', label: providerFor('un1t_online').label },
      un1tVariant: 'full',
      multiStudio: false,
      un1tStudioName: 'Studio H',
      bookingUrl: 'https://book.example.test/h',
      factsBlocks: ['F'],
    })
    const read = planPromptOptions({ block: 'un1t_read_dual', un1tStudio, multiStudio: true })
    expect(read).toMatchObject({ un1tVariant: 'read', multiStudio: true, bookingUrl: null, factsBlocks: [] })
    expect('trialUsedClassLine' in read).toBe(false)
  })

  it('carries the trial-used line only when there is one', () => {
    const opts = planPromptOptions({ block: 'un1t_full', un1tStudio }, { trialUsedClassLine: 'Booking form: …' })
    expect(opts.trialUsedClassLine).toBe('Booking form: …')
  })

  it('the Glofox block on another studio\'s thread books, with no link', () => {
    expect(planPromptOptions({ block: 'glofox' }, { bookingUrl: 'https://ignored.example.test', factsBlocks: ['F'] })).toEqual({
      membershipSource: { key: 'glofox', label: providerFor('glofox').label },
      bookings: true,
      bookingUrl: null,
      factsBlocks: ['F'],
    })
  })

  it('any other plan adds only its facts blocks', () => {
    expect(planPromptOptions({ block: 'no_booking' }, { factsBlocks: ['F'] })).toEqual({ factsBlocks: ['F'] })
    // A un1t block with no studio to name is not rendered as one.
    expect(planPromptOptions({ block: 'un1t_read', un1tStudio: null })).toEqual({ factsBlocks: [] })
  })

  it('promptOptionsForPlan returns exactly what it would build from the values it read', async () => {
    const plan = { block: 'un1t_read', un1tStudio, multiStudio: false, otherStudios: [] }
    const studios = { settings: async () => ({ booking_url: 'https://book.example.test/h' }) }
    expect(await promptOptionsForPlan(null, plan, studios, { channel: 'whatsapp' }))
      .toEqual(planPromptOptions(plan, { bookingUrl: 'https://book.example.test/h', factsBlocks: [] }))
  })
})

describe('threadPromptOptions', () => {
  it('a Glofox thread books in chat and carries no link', () => {
    expect(threadPromptOptions(providerFor('glofox'), { bookingUrl: 'https://book.example.test/s' })).toEqual({
      membershipSource: { key: 'glofox', label: providerFor('glofox').label },
      bookings: true,
      bookingUrl: null,
    })
  })

  it('a un1t.online thread never books through the Glofox tools, whatever its capability says', () => {
    const provider = { ...providerFor('un1t_online'), capabilities: { bookings: true } }
    expect(threadPromptOptions(provider, { bookingUrl: 'https://book.example.test/h' })).toEqual({
      membershipSource: { key: 'un1t_online', label: provider.label },
      bookings: false,
      bookingUrl: 'https://book.example.test/h',
    })
  })

  it('a studio with no link has none, never an empty string', () => {
    expect(threadPromptOptions(providerFor('un1t_online'), { bookingUrl: '' }).bookingUrl).toBeNull()
    expect(threadPromptOptions(providerFor('un1t_online')).bookingUrl).toBeNull()
  })
})
