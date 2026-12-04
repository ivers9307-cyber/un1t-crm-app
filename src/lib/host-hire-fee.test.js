import { describe, it, expect } from 'vitest'
import {
  HIRE_FEE_STATUSES, MAX_AUTO_ATTEMPTS, RETRY_GAP_MS, DUE_DAYS_BEFORE, DUE_LOCAL_TIME,
  STUCK_CHARGING_MS, HIRE_CONSENT_VERSION, WAIVABLE, RETRYABLE,
  resolveHireFeeCents, eventCarriesHireFee, hireFeeDueAtMs, classifyDecline,
  patchAfterAttempt, studioIsLockedForHost, feeStateLabel,
} from './host-hire-fee.js'
import { PLATFORM_TZ, zonedWallClockToInstant, formatInZone } from '@/lib/location-time'

const ZONE = PLATFORM_TZ
const NOW = Date.parse('2026-12-10T09:00:00Z')

describe('constants', () => {
  it('holds the agreed values', () => {
    expect(MAX_AUTO_ATTEMPTS).toBe(4)
    expect(RETRY_GAP_MS).toBe(3_600_000)
    expect(DUE_DAYS_BEFORE).toBe(2)
    expect(DUE_LOCAL_TIME).toBe('09:00')
    expect(STUCK_CHARGING_MS).toBe(900_000)
    expect(HIRE_CONSENT_VERSION).toBe('2026-12-v1')
    expect(WAIVABLE).toEqual(['pending', 'retry_scheduled', 'outstanding'])
    expect(RETRYABLE).toEqual(['outstanding'])
    expect(HIRE_FEE_STATUSES).toEqual(expect.arrayContaining(['pending', 'charging', 'charged', 'outstanding', 'waived', 'refunded', 'skipped', 'retry_scheduled']))
  })
})

describe('resolveHireFeeCents / eventCarriesHireFee', () => {
  it('uses the host default when the event has no override', () => {
    expect(resolveHireFeeCents({ venue_hire_fee_cents: null }, { venue_hire_fee_cents: 15000 })).toBe(15000)
    expect(resolveHireFeeCents({}, { venue_hire_fee_cents: 15000 })).toBe(15000)
  })
  it('an override of 0 wins and means no fee', () => {
    const event = { host_id: 'h', venue_location_id: 'l', held_offsite: false, venue_hire_fee_cents: 0 }
    expect(resolveHireFeeCents(event, { venue_hire_fee_cents: 15000 })).toBe(0)
    expect(eventCarriesHireFee(event, { venue_hire_fee_cents: 15000 })).toBe(false)
  })
  it('never returns a negative or non-numeric fee', () => {
    expect(resolveHireFeeCents({ venue_hire_fee_cents: -5 }, { venue_hire_fee_cents: 100 })).toBe(0)
    expect(resolveHireFeeCents({}, {})).toBe(0)
    expect(resolveHireFeeCents({}, null)).toBe(0)
  })
  it('carries a fee only with host, studio, not offsite and a fee above 0', () => {
    const host = { venue_hire_fee_cents: 15000 }
    const ok = { host_id: 'h', venue_location_id: 'l', held_offsite: false }
    expect(eventCarriesHireFee(ok, host)).toBe(true)
    expect(eventCarriesHireFee({ ...ok, held_offsite: true }, host)).toBe(false)
    expect(eventCarriesHireFee({ ...ok, venue_location_id: null }, host)).toBe(false)
    expect(eventCarriesHireFee({ ...ok, host_id: null }, host)).toBe(false)
    expect(eventCarriesHireFee(ok, { venue_hire_fee_cents: 0 })).toBe(false)
    expect(eventCarriesHireFee({ ...ok, venue_hire_fee_cents: 9000 }, { venue_hire_fee_cents: 0 })).toBe(true)
  })
})

describe('hireFeeDueAtMs', () => {
  it('is 09:00 local two days before the race date', () => {
    expect(hireFeeDueAtMs('2026-12-12', ZONE)).toBe(zonedWallClockToInstant('2026-12-10', '09:00', ZONE))
  })
  it('stays 09:00 local across a spring clock change', () => {
    // Race on Tuesday 31 Mar 2026: due Sunday 29 Mar, the day the clocks go forward.
    const ms = hireFeeDueAtMs('2026-03-31', ZONE)
    expect(formatInZone(ms, ZONE, { hour: '2-digit', minute: '2-digit', hour12: false })).toBe('09:00')
    expect(formatInZone(ms, ZONE, { day: 'numeric', month: 'numeric' })).toBe('29/3')
    // Race on Tuesday 3 Mar is outside the change, still 09:00.
    const winter = hireFeeDueAtMs('2026-03-03', ZONE)
    expect(formatInZone(winter, ZONE, { hour: '2-digit', minute: '2-digit', hour12: false })).toBe('09:00')
  })
  it('is null for an unreadable date', () => {
    expect(hireFeeDueAtMs('nope', ZONE)).toBeNull()
  })
  // Literal UTC instants, worked by hand (not through the zone helper), for a
  // studio in Dublin: GMT (UTC+0) in winter, IST (UTC+1) in summer. In 2026
  // the clocks go forward at 01:00 UTC on Sun 29 Mar and back at 01:00 UTC on
  // Sun 25 Oct.
  describe('literal UTC instants in a Dublin studio', () => {
    const DUBLIN = 'Europe/Dublin'
    it.each([
      // Sat 12 Dec: due Thu 10 Dec 09:00 GMT = 09:00 UTC.
      ['2026-12-12', '2026-12-10T09:00:00.000Z'],
      // Tue 31 Mar: due Sun 29 Mar 09:00, eight hours after the spring change: 09:00 IST = 08:00 UTC.
      ['2026-03-31', '2026-03-29T08:00:00.000Z'],
      // Mon 30 Mar: due Sat 28 Mar 09:00, the day before the change: 09:00 GMT = 09:00 UTC.
      ['2026-03-30', '2026-03-28T09:00:00.000Z'],
      // Mon 26 Oct: due Sat 24 Oct 09:00, the day before the autumn change: still IST, 09:00 - 1 h = 08:00 UTC.
      ['2026-10-26', '2026-10-24T08:00:00.000Z'],
      // Tue 27 Oct: due Sun 25 Oct 09:00, eight hours after the clocks went back at 01:00 UTC: GMT, 09:00 - 0 h = 09:00 UTC.
      ['2026-10-27', '2026-10-25T09:00:00.000Z'],
    ])('race on %s is due at %s', (raceDate, dueIso) => {
      expect(new Date(hireFeeDueAtMs(raceDate, DUBLIN)).toISOString()).toBe(dueIso)
    })
  })
})

describe('classifyDecline', () => {
  it('maps Stripe codes', () => {
    expect(classifyDecline({ code: 'authentication_required' })).toBe('needs_action')
    expect(classifyDecline({ decline_code: 'authentication_required' })).toBe('needs_action')
    expect(classifyDecline({ decline_code: 'insufficient_funds' })).toBe('retry')
    expect(classifyDecline({ decline_code: 'stolen_card' })).toBe('hard')
    expect(classifyDecline({ code: 'expired_card' })).toBe('hard')
    for (const c of ['lost_card', 'pickup_card', 'restricted_card', 'do_not_try_again', 'revocation_of_authorization', 'revocation_of_all_authorizations', 'invalid_account', 'card_not_supported']) {
      expect(classifyDecline({ decline_code: c })).toBe('hard')
    }
  })
  it('retries anything unknown or missing', () => {
    expect(classifyDecline({})).toBe('retry')
    expect(classifyDecline(null)).toBe('retry')
    expect(classifyDecline({ code: 'card_declined' })).toBe('retry')
  })
})

describe('patchAfterAttempt', () => {
  const declined = (extra = {}) => ({ kind: 'declined', class: 'retry', code: 'insufficient_funds', message: 'Card declined', ...extra })

  it('retries three times an hour apart, then goes outstanding', () => {
    const statuses = []
    for (let attempts = 0; attempts < 4; attempts++) {
      const p = patchAfterAttempt({ fee: { attempts }, outcome: declined(), nowMs: NOW })
      statuses.push(p.status)
      expect(p.attempts).toBe(attempts + 1)
      if (p.status === 'retry_scheduled') expect(Date.parse(p.next_attempt_at) - NOW).toBe(3_600_000)
    }
    expect(statuses).toEqual(['retry_scheduled', 'retry_scheduled', 'retry_scheduled', 'outstanding'])
  })
  it('records the failure and clears the claim on a decline', () => {
    const p = patchAfterAttempt({ fee: { attempts: 0 }, outcome: declined({ paymentIntentId: 'pi_1' }), nowMs: NOW })
    expect(p).toMatchObject({ failure_code: 'insufficient_funds', failure_message: 'Card declined', charge_started_at: null, stripe_payment_intent_id: 'pi_1' })
  })
  it('a hard decline is outstanding at once, with no next attempt', () => {
    const p = patchAfterAttempt({ fee: { attempts: 0 }, outcome: declined({ class: 'hard' }), nowMs: NOW })
    expect(p.status).toBe('outstanding')
    expect(p.attempts).toBe(1)
    expect(p.next_attempt_at).toBeNull()
  })
  it('needs_action is outstanding at once', () => {
    expect(patchAfterAttempt({ fee: { attempts: 1 }, outcome: declined({ class: 'needs_action' }), nowMs: NOW }).status).toBe('outstanding')
  })
  it('success is charged, auto by default, with the failure cleared', () => {
    const p = patchAfterAttempt({ fee: { attempts: 2, failure_code: 'x' }, outcome: { kind: 'succeeded', paymentIntentId: 'pi_9' }, nowMs: NOW })
    expect(p).toMatchObject({
      status: 'charged', paid_via: 'auto', stripe_payment_intent_id: 'pi_9',
      failure_code: null, failure_message: null, charge_started_at: null, next_attempt_at: null,
    })
    expect(p.charged_at).toBe(new Date(NOW).toISOString())
  })
  it('success carries host_paid through', () => {
    const p = patchAfterAttempt({ fee: { attempts: 0 }, outcome: { kind: 'succeeded', paymentIntentId: 'pi_9', paidVia: 'host_paid' }, nowMs: NOW })
    expect(p.paid_via).toBe('host_paid')
  })
  it('processing stays charging and keeps the claim time', () => {
    const p = patchAfterAttempt({ fee: { attempts: 0, charge_started_at: '2026-12-10T08:59:00.000Z' }, outcome: { kind: 'processing', paymentIntentId: 'pi_3' }, nowMs: NOW })
    expect(p.status).toBe('charging')
    expect(p.stripe_payment_intent_id).toBe('pi_3')
    expect(p).not.toHaveProperty('charge_started_at')
  })
})

describe('studioIsLockedForHost', () => {
  it('is locked once a fee row exists', () => {
    expect(studioIsLockedForHost({}, true)).toBe(true)
    expect(studioIsLockedForHost({}, false)).toBe(false)
  })
})

describe('feeStateLabel', () => {
  it('words each state', () => {
    const due = zonedWallClockToInstant('2026-12-10', '09:00', ZONE)
    const paid = zonedWallClockToInstant('2026-11-26', '10:00', ZONE)
    const iso = (ms) => new Date(ms).toISOString()
    for (const status of ['pending', 'retry_scheduled', 'charging']) {
      expect(feeStateLabel({ status, charge_due_at: iso(due) }, ZONE)).toBe('Due Thu 10 Dec')
    }
    expect(feeStateLabel({ status: 'charged', charged_at: iso(paid) }, ZONE)).toBe('Paid 26 Nov')
    expect(feeStateLabel({ status: 'outstanding' }, ZONE)).toBe('Could not be taken')
    expect(feeStateLabel({ status: 'waived' }, ZONE)).toBe('Waived')
    expect(feeStateLabel({ status: 'refunded' }, ZONE)).toBe('Refunded')
    expect(feeStateLabel({ status: 'skipped' }, ZONE)).toBe('Not charged')
  })
})
