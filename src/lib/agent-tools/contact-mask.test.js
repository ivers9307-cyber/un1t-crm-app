import { describe, it, expect } from 'vitest'
import { agentContactName, agentPhone, maskContactForAgent } from './_contact-mask.js'

describe('MCPPHONEMASK.1 — what an agent sees of a phone number', () => {
  it('keeps only the last four digits of a phone', () => {
    expect(agentPhone('+353 87 123 4567')).toBe('•••• 4567')
    expect(agentPhone('353871234567')).toBe('•••• 4567')
    expect(agentPhone(null)).toBeNull()
    expect(agentPhone('')).toBeNull()
  })

  it('masks a name that is really a phone number and leaves a real name alone', () => {
    expect(agentContactName('353871234567')).toBe('•••• 4567')
    expect(agentContactName('+353 87 123 4567')).toBe('•••• 4567')
    expect(agentContactName('Jo Bloggs')).toBe('Jo Bloggs')
    expect(agentContactName('Jo 2')).toBe('Jo 2')
    expect(agentContactName(null)).toBeNull()
    expect(agentContactName(undefined)).toBeNull()
  })

  it('masks only the keys a contact row has, on a copy', () => {
    const row = { id: 'c1', name: '353871234567', email: 'jo@x.ie', phone: '+353871234567' }
    const masked = maskContactForAgent(row)
    expect(masked).toEqual({ id: 'c1', name: '•••• 4567', email: 'jo@x.ie', phone: '•••• 4567' })
    expect(row.phone).toBe('+353871234567')
    expect(maskContactForAgent({ id: 'c2', name: 'Jo' })).toEqual({ id: 'c2', name: 'Jo' })
    expect(maskContactForAgent({ id: 'c3', wa_phone: '353871234567', first_name: null })).toEqual({ id: 'c3', wa_phone: '•••• 4567', first_name: null })
    expect(maskContactForAgent(null)).toBeNull()
  })
})
