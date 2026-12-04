import { describe, it, expect } from 'vitest'
import { inferBarePhone, inferAll, isBareNoCountryCode } from './infer-bare-phone.js'
import { normaliseForZoom } from './normalise-phone.js'

const row = (over = {}) => ({ id: 'c1', first_name: 'Ada', last_name: 'Byron', email: 'ada@example.com', phone: null, ...over })

describe('isBareNoCountryCode — mirrors the ZOOMSYNC.2 reject', () => {
  it('claims the 8- and 10-digit bare shapes', () => {
    expect(isBareNoCountryCode('3475550193')).toBe(true) // 10, US missing +1
    expect(isBareNoCountryCode('6975550116')).toBe(true) // 10, the Greek row
    expect(isBareNoCountryCode('12345678')).toBe(true)   // 8
    expect(isBareNoCountryCode('347 555 0193')).toBe(true) // separators tolerated
  })

  it('leaves alone everything the normaliser can already map', () => {
    expect(isBareNoCountryCode('+13475550193')).toBe(false) // already E.164
    expect(isBareNoCountryCode('0871234567')).toBe(false)   // IE national, trunk zero
    expect(isBareNoCountryCode('871234567')).toBe(false)    // 9-digit bare → +353…
    expect(isBareNoCountryCode('353871234567')).toBe(false) // already country-coded
    expect(isBareNoCountryCode('07911123456')).toBe(false)  // UK national
    expect(isBareNoCountryCode('not a phone')).toBe(false)
    expect(isBareNoCountryCode(null)).toBe(false)
  })

  // The whole population this module exists for is, by definition, the set the
  // live normaliser refuses. If these ever disagree the triage is aimed at the
  // wrong rows.
  it('agrees with normaliseForZoom: in-scope ⇒ rejected', () => {
    for (const p of ['3475550193', '6975550116', '3125550116', '12345678', '31712345678'.slice(0, 10)]) {
      expect(isBareNoCountryCode(p)).toBe(true)
      expect(normaliseForZoom(p)).toBeNull()
    }
  })

  it('agrees with normaliseForZoom: out-of-scope ⇒ accepted', () => {
    for (const p of ['0871234567', '871234567', '+13475550193', '353871234567']) {
      expect(isBareNoCountryCode(p)).toBe(false)
      expect(normaliseForZoom(p)).not.toBeNull()
    }
  })
})

describe('derived — country code read off a number we already hold', () => {
  it('uses contacts.wa_phone when it ends with the stored digits', () => {
    const r = inferBarePhone(row({ phone: '3475550193', wa_phone: '+13475550193' }))
    expect(r.tier).toBe('derived')
    expect(r.e164).toBe('+13475550193')
    expect(r.reason).toMatch(/not guessed/)
  })

  it('falls back to a WhatsApp thread number', () => {
    const r = inferBarePhone(row({ phone: '3475550193' }), ['+13475550193'])
    expect(r.tier).toBe('derived')
    expect(r.e164).toBe('+13475550193')
    expect(r.evidence[0]).toMatch(/whatsapp_conversations/)
  })

  // The repair is the known-good number itself, so an odd-length remainder
  // still yields the right answer rather than an assembled prefix.
  it('returns the stored E.164 verbatim even when the remainder is not 1–3 digits', () => {
    const r = inferBarePhone(row({ phone: '71234567', wa_phone: '+353871234567' }))
    expect(r.tier).toBe('derived')
    expect(r.e164).toBe('+353871234567')
  })

  it('ignores a wa_phone that is a different number', () => {
    const r = inferBarePhone(row({ phone: '3475550193', wa_phone: '+353871234567' }))
    expect(r.tier).not.toBe('derived')
  })

  it('derivation beats shape — it never needs corroboration', () => {
    const r = inferBarePhone(row({ phone: '3475550193', email: 'ada@example.ie', wa_phone: '+13475550193' }))
    expect(r.tier).toBe('derived') // .ie email does not veto a number we hold
  })
})

describe('the Greek row that started ZOOMSYNC.2', () => {
  it('never reads 697 as a NANP area code', () => {
    const r = inferBarePhone(row({ phone: '6975550116' }))
    expect(r.e164).not.toBe('+16975550116')
    expect(r.evidence.some(e => e.includes('+1'))).toBe(false)
  })

  it('is corroborated to +30 by a .gr email', () => {
    const r = inferBarePhone(row({ phone: '6975550116', email: 'nikos@example.gr' }))
    expect(r.tier).toBe('corroborated')
    expect(r.e164).toBe('+306975550116')
  })

  it('stays ambiguous with nothing to corroborate it', () => {
    const r = inferBarePhone(row({ phone: '6975550116', email: 'nikos@example.com' }))
    expect(r.tier).toBe('ambiguous')
    expect(r.e164).toBeNull()
  })
})

describe('corroborated — shape plus an independent signal', () => {
  it('accepts an assigned NANP area code seconded by a .us email', () => {
    const r = inferBarePhone(row({ phone: '3125550116', email: 'ada@example.us' }))
    expect(r.tier).toBe('corroborated')
    expect(r.e164).toBe('+13125550116')
  })

  it.each(['312', '347', '317', '310'])('recognises sampled area code %s', code => {
    const digits = `${code}5550193`
    const r = inferBarePhone(row({ phone: digits, email: 'ada@example.us' }))
    expect(r.e164).toBe(`+1${digits}`)
  })
})

// Measured 2026-08-06: 7 of the 37 ten-digit rows are UK mobiles that lost
// their trunk zero, so "bare 10 digits ≈ North American" is wrong for a fifth
// of the population. Two of those seven also carry an assigned NANP area code.
describe('UK mobiles missing the trunk zero', () => {
  it.each(['7459000101', '7469000180', '7598000132', '7902000155', '7920000148'])(
    'reads %s as +44 when no NANP code competes', digits => {
      const r = inferBarePhone(row({ phone: digits, email: 'x@example.uk' }))
      expect(r.tier).toBe('corroborated')
      expect(r.e164).toBe(`+44${digits}`)
    },
  )

  // 730 (Illinois) and 740 (Ohio) ARE assigned NANP area codes, so on the area
  // code alone these look like UK/NANP collisions. They are not: a NANP central
  // office code cannot begin 0 or 1, and both carry one (a 0 opens each exchange). The
  // exchange test is what resolves them to a clean UK read — checking only the
  // area code would have left two repairable numbers sitting in `ambiguous`.
  it.each(['7300000140', '7400000122'])('resolves %s to UK — its NANP exchange is invalid', digits => {
    const r = inferBarePhone(row({ phone: digits, email: 'x@example.uk' }))
    expect(r.tier).toBe('corroborated')
    expect(r.e164).toBe(`+44${digits}`)
    expect(r.evidence.some(e => e.includes('+1'))).toBe(false)
  })

  // 70xx is UK personal numbering, not mobile — so this stays a clean NANP read.
  it('does not claim 7085550193, which is NANP 708 (Chicago)', () => {
    const r = inferBarePhone(row({ phone: '7085550193', email: 'x@example.us' }))
    expect(r.tier).toBe('corroborated')
    expect(r.e164).toBe('+17085550193')
  })
})

// Currency reflects the merchant, not the member: UN1T bills in EUR, so an EUR
// invoice says nothing about where a phone is registered.
describe('currency is not treated as a country signal', () => {
  it('ignores EUR rather than reading it as +353', () => {
    const r = inferBarePhone(row({ phone: '3475550193', lifetime_currency: 'EUR' }))
    expect(r.tier).toBe('ambiguous')
    expect(r.conflicts).toEqual([])
    expect(r.evidence.some(e => /currency/i.test(e))).toBe(false)
  })

  it('ignores USD too — it cannot corroborate on its own', () => {
    expect(inferBarePhone(row({ phone: '3125550116', lifetime_currency: 'USD' })).tier).toBe('ambiguous')
  })
})

describe('ambiguous — the safe default', () => {
  it('refuses a NANP shape with nothing behind it', () => {
    const r = inferBarePhone(row({ phone: '3475550193', email: 'ada@example.com' }))
    expect(r.tier).toBe('ambiguous')
    expect(r.e164).toBeNull()
    expect(r.reason).toMatch(/nothing independent corroborates/)
  })

  it('refuses when context contradicts the shape — the wrong-number failure mode', () => {
    const r = inferBarePhone(row({ phone: '3475550193', email: 'sean@example.ie' }))
    expect(r.tier).toBe('ambiguous')
    expect(r.e164).toBeNull()
    expect(r.conflicts[0]).toMatch(/\+353/)
  })

  it('refuses an unassigned area code with a mismatched TLD', () => {
    const r = inferBarePhone(row({ phone: '6975550116', email: 'x@example.us' }))
    expect(r.tier).toBe('ambiguous') // 697 unassigned ⇒ no +1 hypothesis; .us contradicts +30
  })

  it('refuses a shape no country claims', () => {
    expect(inferBarePhone(row({ phone: '22345678', email: 'x@example.ie' })).tier).toBe('ambiguous')
  })

  // The 8-digit bucket is mostly truncation damage, not a missing country code:
  // measured 2026-08-06, 4 of the 9 are Irish mobile prefixes (83/85/86/89) one
  // digit short of a complete number. A lost digit is unrecoverable.
  it.each(['83000139', '85000158', '86000107', '89000160'])(
    'leaves %s alone — an Irish mobile one digit short is not repairable', digits => {
      const r = inferBarePhone(row({ phone: digits, email: 'x@example.ie' }))
      expect(r.tier).toBe('ambiguous')
      expect(r.e164).toBeNull()
    },
  )
})

describe('8-digit Dublin landline shape', () => {
  it('is corroborated by a .ie email', () => {
    const r = inferBarePhone(row({ phone: '12345678', email: 'sean@example.ie' }))
    expect(r.tier).toBe('corroborated')
    expect(r.e164).toBe('+35312345678')
  })

  it('stays ambiguous on its own', () => {
    expect(inferBarePhone(row({ phone: '12345678' })).tier).toBe('ambiguous')
  })
})

describe('out-of-scope rows are passed over', () => {
  it.each([['+13475550193'], ['0871234567'], ['871234567'], [null], ['ada@example.com']])('%s', phone => {
    expect(inferBarePhone(row({ phone })).tier).toBe('out-of-scope')
  })
})

describe('inferAll', () => {
  it('classifies a batch and threads WhatsApp numbers by contact id', () => {
    const rows = [
      row({ id: 'a', phone: '3475550193' }),
      row({ id: 'b', phone: '6975550116', email: 'n@example.gr' }),
      row({ id: 'c', phone: '+353871234567' }),
    ]
    const out = inferAll(rows, { a: ['+13475550193'] })
    expect(out.map(o => o.tier)).toEqual(['derived', 'corroborated', 'out-of-scope'])
  })

  it('tolerates an empty input', () => {
    expect(inferAll(null)).toEqual([])
  })
})

// Nothing this module proposes may itself be un-syncable — a repair that the
// normaliser would reject again is not a repair.
describe('every proposal round-trips through normaliseForZoom', () => {
  it('holds for derived and corroborated rows', () => {
    const proposals = [
      inferBarePhone(row({ phone: '3475550193', wa_phone: '+13475550193' })),
      inferBarePhone(row({ phone: '6975550116', email: 'n@example.gr' })),
      inferBarePhone(row({ phone: '3125550116', email: 'x@example.us' })),
      inferBarePhone(row({ phone: '7459000101', email: 'x@example.uk' })),
      inferBarePhone(row({ phone: '12345678', email: 'sean@example.ie' })),
    ]
    for (const p of proposals) {
      expect(p.e164).not.toBeNull()
      expect(normaliseForZoom(p.e164)).toBe(p.e164)
    }
  })
})
