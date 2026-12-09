// MIAEVALS.2 — where a scenario's turn happens, and what that turn sends.
//
// The first eval set replayed one request shape only: the Glofox studio's
// full tool block. Half of Mia's turns are at the un1t.online studio, which
// sends different tools and a different prompt, and none of that was replayed.
//
// A scenario names its turn in plain terms (`turn`):
//
//   studio       the studio the WhatsApp thread belongs to. Default 'stillorgan'.
//   memberOf     the studios where the sender is an active member Mia may
//                answer for. Default [] (a lead, or nobody known).
//   chatActions  the un1t.online studio's "book and cancel in chat" switch
//                (un1t_chat_actions_enabled with writes_enabled). Default false.
//   bookingFlow  the studio's WhatsApp booking form is switched on. Default false.
//   channel      Default 'whatsapp'.
//
// From that, the plan, the tools and the prompt options come from the
// functions the live turn calls (planTurnTools, toolsForPlan,
// threadPromptOptions, planPromptOptions): nothing about a block is restated
// here, so a scenario cannot send a request production would not.

import { toolsForPlan } from '@/lib/agent/auto-reply'
import { planTurnTools, planPromptOptions, threadPromptOptions } from '@/lib/agent/turn-studios'
import { buildStudioFactsBlock } from '@/lib/agent/prompt'
import { providerFor } from '@/lib/membership/source'

// Made-up ids and a made-up booking link. The names are the two studios' own.
export const EVAL_STUDIOS = Object.freeze({
  stillorgan: Object.freeze({
    locationId: 'eval-loc-stillorgan',
    name: 'UN1T Stillorgan',
    providerKey: 'glofox',
    bookingUrl: null,
  }),
  hatch: Object.freeze({
    locationId: 'eval-loc-hatch',
    name: 'UN1T Hatch Street',
    providerKey: 'un1t_online',
    bookingUrl: 'https://book.example.test/hatch',
  }),
})

export const DEFAULT_STUDIO = 'stillorgan'

function studioOrThrow(key, scenarioId) {
  const studio = EVAL_STUDIOS[key]
  if (!studio) throw new Error(`scenario ${scenarioId || '(unnamed)'} names an unknown studio: ${key}`)
  return studio
}

// The member-studios row for a studio where the sender is an active member
// (member-studios.js builds the same shape from the mirror tables).
function memberStudioRow(studio) {
  const base = {
    locationId: studio.locationId,
    name: studio.name,
    providerKey: studio.providerKey,
    active: true,
    answerable: true,
    contactIds: ['eval-contact'],
  }
  return studio.providerKey === 'un1t_online'
    ? { ...base, un1tUserId: 'eval-un1t-user' }
    : { ...base, glofoxMemberId: 'eval-glofox-member', liveRelationship: true }
}

/**
 * The turn a scenario replays: its thread studio, its plan, the tools it sends
 * and the prompt options that depend on the plan.
 * @returns {{ thread: object, plan: object, tools: object[], promptOptions: object }}
 */
export function planScenarioTurn(scenario = {}) {
  const turn = scenario.turn || {}
  const thread = studioOrThrow(turn.studio || DEFAULT_STUDIO, scenario.id)
  const channel = turn.channel || 'whatsapp'
  const memberOf = Array.isArray(turn.memberOf) ? turn.memberOf : []
  const provider = providerFor(thread.providerKey)
  const plan = planTurnTools({
    memberStudios: memberOf.length
      ? { studios: memberOf.map((key) => memberStudioRow(studioOrThrow(key, scenario.id))), readFailed: false }
      : undefined,
    threadLocationId: thread.locationId,
    threadProvider: provider,
    channel,
    un1tWrites: turn.chatActions === true,
  })
  const bookingFlow = turn.bookingFlow === true
  const tools = toolsForPlan(plan, { bookingFlow })
  if (bookingFlow && !tools.some((t) => t.name === 'send_booking_flow')) {
    throw new Error(`scenario ${scenario.id || '(unnamed)'} asks for the booking form, which the ${plan.block} block never offers`)
  }
  const today = threadPromptOptions(provider, { bookingUrl: thread.bookingUrl })
  let planned = {}
  if (!plan.sameAsToday) {
    const un1t = plan.un1tStudio ? Object.values(EVAL_STUDIOS).find((s) => s.locationId === plan.un1tStudio.locationId) : null
    // One facts block for each answerable studio that is not the thread's, as
    // promptOptionsForPlan builds them (here with no address, offers or notes).
    const factsBlocks = plan.otherStudios.map((s) => {
      const other = Object.values(EVAL_STUDIOS).find((x) => x.locationId === s.locationId)
      return buildStudioFactsBlock({ studioName: s.name, bookingUrl: other?.bookingUrl || null })
    })
    planned = planPromptOptions(plan, { bookingUrl: un1t?.bookingUrl || null, factsBlocks })
  }
  return {
    thread,
    plan,
    tools,
    promptOptions: { ...today, ...planned, ...(bookingFlow ? { bookingFlow: true } : {}) },
  }
}
