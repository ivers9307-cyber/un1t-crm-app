import { describe, it, expect } from 'vitest'
import { defaultHoldingMessage, defaultWelcomeGreeting, DEFAULT_FLOW_BOOKING_ACK_TEXT, DEFAULT_FLOW_BOOKING_HOLDING_TEXT, DEFAULT_FLOW_BOOKING_DUPLICATE_TEXT } from './default-copy.js'

// W1.S3 — Mia's two code-default customer texts are functions of the brand.
describe('default-copy', () => {
  it('both defaults carry the brand they are given and never a literal gym', () => {
    expect(defaultHoldingMessage('Gym A')).toContain('One of the Gym A team')
    expect(defaultWelcomeGreeting({ agentName: 'Mia', brand: 'Gym A' })).toContain("I'm Mia, the studio's assistant at Gym A.")
    for (const t of [defaultHoldingMessage(), defaultHoldingMessage(null), defaultWelcomeGreeting(), defaultWelcomeGreeting({ brand: '  ' })]) {
      expect(t).not.toMatch(/UN1T/)
      expect(t).not.toMatch(/  /) // a missing brand leaves no double space behind
    }
  })

  it('HUMANIZE.1 — no em dash, no emoji in either default', () => {
    for (const t of [defaultHoldingMessage('Gym A'), defaultWelcomeGreeting({ agentName: 'Mia', brand: 'Gym A' })]) {
      expect(t).not.toMatch(/[—–]/)
      expect(t).not.toMatch(/\p{Extended_Pictographic}/u)
    }
  })

  it('trims the inputs', () => {
    expect(defaultWelcomeGreeting({ agentName: '  Ava ', brand: ' Gym A ' })).toContain("I'm Ava, the studio's assistant at Gym A.")
  })

  // FLOWACK.1 — the Flow booking texts never claim a booking and carry no em dash.
  it('the Flow acknowledgement and holding line', () => {
    expect(DEFAULT_FLOW_BOOKING_ACK_TEXT).toBe("Got it, we're booking your spot now. You'll get a confirmation shortly.")
    expect(DEFAULT_FLOW_BOOKING_HOLDING_TEXT).toBe('Thanks, the team is confirming your class and will be in touch shortly.')
    expect(DEFAULT_FLOW_BOOKING_DUPLICATE_TEXT).toBe("You've already asked for that class. You'll get a confirmation shortly.")
    for (const t of [DEFAULT_FLOW_BOOKING_ACK_TEXT, DEFAULT_FLOW_BOOKING_HOLDING_TEXT, DEFAULT_FLOW_BOOKING_DUPLICATE_TEXT]) {
      expect(t).not.toMatch(/[—–]/)
      expect(t).not.toMatch(/all set|you're booked|you are booked/i)
    }
  })
})

// MIACARE.1 — the sentence for a picture, file or other message she cannot open.
describe('defaultAttachmentHoldingMessage', () => {
  it('says she could not open it, that the team has it, and that a text works', async () => {
    const { defaultAttachmentHoldingMessage } = await import('./default-copy')
    const t = defaultAttachmentHoldingMessage('Gym A')
    expect(t).toBe("Thanks for sending that. I can't open that kind of message here, so I've passed it to the Gym A team and they'll get back to you shortly. If it's quicker, you can tell me in a text what you need.")
    expect(defaultAttachmentHoldingMessage('')).toContain("passed it to the team and they'll")
    expect(defaultAttachmentHoldingMessage(undefined)).not.toMatch(/UN1T|undefined|null/)
  })

  it('names no kind of attachment (a studio that reads voice notes would be told it cannot), and has no long dash or emoji', async () => {
    const { defaultAttachmentHoldingMessage } = await import('./default-copy')
    const t = defaultAttachmentHoldingMessage('Gym A')
    expect(t).not.toMatch(/picture|photo|image|voice|file|video/i)
    expect(t).not.toMatch(/[\u2013\u2014]/)
    expect(t).not.toMatch(/\p{Extended_Pictographic}/u)
  })
})
