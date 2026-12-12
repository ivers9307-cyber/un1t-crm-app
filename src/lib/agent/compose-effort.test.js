// MIA-HYGIENE.2 — completes EFFORT.1. The inbound reply path has set
// output_config.effort since #590, but the two PROACTIVE compose paths
// (followups nudges, approval suggestions) sent no output_config at all, so
// they ran at the Messages API default — `high`, the priciest and slowest
// setting — to write a 300-token nudge. These are short, scoped, latency-
// tolerant generations: `low` is the right floor.
//
// Neither compose path had ANY test coverage before this file; the request
// body was never asserted, which is how the omission survived #590.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const anthropicMessages = vi.fn()
vi.mock('@/lib/anthropic', () => ({ anthropicMessages }))

const { composeAgentText: composeFollowupText } = await import('./followups')
const { composeAgentText: composeSuggestionText } = await import('./approval-suggest')

const LOCATION = { id: 'loc-1', name: 'Stillorgan' }
const SETTINGS = { agent_name: 'Mia' }

function okReply(text = 'Hey, still keen on that class?') {
  return { res: { ok: true }, data: { content: [{ type: 'text', text }] } }
}

function bodyOfLastCall() {
  return anthropicMessages.mock.calls.at(-1)[0]
}

describe('proactive compose paths send an explicit effort', () => {
  beforeEach(() => {
    anthropicMessages.mockReset()
    anthropicMessages.mockResolvedValue(okReply())
    process.env.ANTHROPIC_API_KEY = 'test-key'
  })
  afterEach(() => {
    delete process.env.ANTHROPIC_API_KEY
  })

  it('followup nudges request effort low', async () => {
    const out = await composeFollowupText({
      location: LOCATION,
      settings: SETTINGS,
      historyRows: [],
      instruction: 'Nudge them about the class they asked about.',
      companyName: 'UN1T',
      knowledge: [],
    })
    expect(out.text).toBeTruthy()
    expect(bodyOfLastCall().output_config).toEqual({ effort: 'low' })
  })

  it('approval suggestions request effort low', async () => {
    const out = await composeSuggestionText(
      LOCATION,
      SETTINGS,
      [],
      'Suggest a short follow-up after the booking was approved.',
      'UN1T',
      undefined,
    )
    expect(out.text).toBeTruthy()
    expect(bodyOfLastCall().output_config).toEqual({ effort: 'low' })
  })

  // MIAVIEW.1 — both paths say who sent each studio message when the caller
  // names the channel its rows came from, and mark nothing when it does not.
  describe('who sent the studio\'s messages', () => {
    const ROWS = [
      { direction: 'inbound', body: 'is the 7pm on?' },
      { direction: 'outbound', source: 'api', sent_by: 'u1', body: 'Yes it is' },
      { direction: 'inbound', body: 'great' },
      { direction: 'outbound', source: 'api', broadcast_id: 'b1', body: 'Open week starts Monday' },
      { direction: 'inbound', body: 'ok' },
      { direction: 'outbound', source: 'agent', body: 'See you then.' },
    ]
    const studioLines = () => bodyOfLastCall().messages.filter((m) => m.role === 'assistant').map((m) => m.content)

    it('a follow-up marks them on WhatsApp', async () => {
      await composeFollowupText({ location: LOCATION, settings: SETTINGS, historyRows: ROWS, instruction: 'x', companyName: 'UN1T', knowledge: [], channel: 'whatsapp' })
      expect(studioLines()).toEqual(['[from the team] Yes it is', '[broadcast] Open week starts Monday', 'See you then.'])
    })

    it('an approval suggestion marks them on the request\'s own channel', async () => {
      await composeSuggestionText(LOCATION, SETTINGS, ROWS, 'x', 'UN1T', undefined, null, { channel: 'whatsapp' })
      expect(studioLines()).toEqual(['[from the team] Yes it is', '[broadcast] Open week starts Monday', 'See you then.'])
      await composeSuggestionText(LOCATION, SETTINGS, ROWS, 'x', 'UN1T', undefined, null, { channel: 'instagram' })
      expect(studioLines()).toEqual(['[from the team] Yes it is', '[from the team] Open week starts Monday', 'See you then.'])
    })

    it('a caller that names no channel marks nothing', async () => {
      await composeFollowupText({ location: LOCATION, settings: SETTINGS, historyRows: ROWS, instruction: 'x', companyName: 'UN1T', knowledge: [] })
      expect(studioLines()).toEqual(['Yes it is', 'Open week starts Monday', 'See you then.'])
      await composeSuggestionText(LOCATION, SETTINGS, ROWS, 'x', 'UN1T', undefined)
      expect(studioLines()).toEqual(['Yes it is', 'Open week starts Monday', 'See you then.'])
    })
  })

  // MIATRACE.1 — neither path's prompt is read again an hour later: a sweep's
  // next nudge follows within minutes or not at all (18 of 22 cache reads in
  // 60 days came inside five minutes), so the one-hour write price bought
  // nothing. Both ask for the five-minute cache.
  it('both paths write the five-minute cache, not the one-hour one', async () => {
    await composeFollowupText({
      location: LOCATION, settings: SETTINGS, historyRows: [],
      instruction: 'x', companyName: 'UN1T', knowledge: [],
    })
    expect(bodyOfLastCall().system[0].cache_control).toEqual({ type: 'ephemeral' })
    await composeSuggestionText(LOCATION, SETTINGS, [], 'x', 'UN1T', undefined)
    expect(bodyOfLastCall().system[0].cache_control).toEqual({ type: 'ephemeral' })
  })

  // MIA-SONNET5 — the cap moved 300 → 600 on both paths: Sonnet 5's tokenizer
  // adds ~31% and adaptive thinking shares the same ceiling, and a truncated
  // nudge would go out as a real customer message.
  it('keeps a shared token cap and the shared model on both paths', async () => {
    await composeFollowupText({
      location: LOCATION, settings: SETTINGS, historyRows: [],
      instruction: 'x', companyName: 'UN1T', knowledge: [],
    })
    const followupBody = bodyOfLastCall()
    await composeSuggestionText(LOCATION, SETTINGS, [], 'x', 'UN1T', undefined)
    const suggestionBody = bodyOfLastCall()

    expect(followupBody.max_tokens).toBe(600)
    expect(suggestionBody.max_tokens).toBe(600)
    expect(suggestionBody.model).toBe(followupBody.model)
    // Both proactive paths think adaptively, like the reply path.
    expect(followupBody.thinking).toEqual({ type: 'adaptive' })
    expect(suggestionBody.thinking).toEqual({ type: 'adaptive' })
  })
})
