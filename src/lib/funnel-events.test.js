import { describe, it, expect } from 'vitest'
import { parseFunnelEvent, VALID_STEPS, funnelDevice } from './funnel-events.js'

describe('parseFunnelEvent', () => {
  it('accepts a valid event and normalizes fields', () => {
    const out = parseFunnelEvent({
      step: 'path_class', session_id: 'abc', funnel: 'start',
      ad_external_id: '120248413617870055', utm_campaign: 'META_x', meta: { count: 3 },
    })
    expect(out).toMatchObject({
      step: 'path_class', session_id: 'abc', funnel: 'start',
      ad_external_id: '120248413617870055', ad_provider: 'meta', utm_campaign: 'META_x',
    })
    expect(out.meta).toEqual({ count: 3 })
  })

  it('TRIALLEAK.1: an unfilled Meta macro is stored as nothing, and names no ad', () => {
    const out = parseFunnelEvent({
      step: 'view', session_id: 's', ad_external_id: '{{ad.id}}', utm_campaign: 'real', utm_content: '%7B%7Bad.name%7D%7D', utm_term: '{{adset.id}}',
      meta: { utm_source: '{{site_source_name}}', utm_medium: 'paid', count: 1 },
    })
    expect(out).toMatchObject({ ad_external_id: null, ad_provider: null, utm_campaign: 'real', utm_content: null, utm_term: null })
    expect(out.meta).toEqual({ utm_medium: 'paid', count: 1 })
  })

  it('TRIALLEAK.1: a very long hostile value is capped to 200 before it is judged, quickly', () => {
    const hostile = '{'.repeat(2_000_000)
    const started = Date.now()
    const out = parseFunnelEvent({ step: 'view', session_id: 's', utm_term: hostile, ad_external_id: hostile, meta: { utm_source: hostile } })
    expect(Date.now() - started).toBeLessThan(500)
    expect(out.utm_term).toHaveLength(200)
    expect(out.ad_external_id).toHaveLength(200)
    expect(out.meta.utm_source).toHaveLength(200)
  })

  it('defaults funnel to start and infers ad_provider=meta from an ad id', () => {
    const out = parseFunnelEvent({ step: 'view', session_id: 's', ad_external_id: '9' })
    expect(out.funnel).toBe('start')
    expect(out.ad_provider).toBe('meta')
  })

  it('leaves ad_provider null when there is no ad id', () => {
    const out = parseFunnelEvent({ step: 'view', session_id: 's' })
    expect(out.ad_provider).toBeNull()
    expect(out.ad_external_id).toBeNull()
  })

  it('rejects an unknown step', () => {
    expect(parseFunnelEvent({ step: 'hacktheplanet', session_id: 's' })).toBeNull()
  })

  it('rejects a missing session_id', () => {
    expect(parseFunnelEvent({ step: 'view' })).toBeNull()
    expect(parseFunnelEvent({ step: 'view', session_id: '' })).toBeNull()
  })

  it('caps overlong strings and coerces non-object meta to {}', () => {
    const out = parseFunnelEvent({ step: 'view', session_id: 'x'.repeat(500), utm_content: 'y'.repeat(500), meta: 'nope' })
    expect(out.session_id.length).toBe(200)
    expect(out.utm_content.length).toBe(200)
    expect(out.meta).toEqual({})
  })

  it('exposes the valid step list', () => {
    expect(VALID_STEPS).toContain('booked_class')
    expect(VALID_STEPS).toContain('slots_view')
  })

  // TRIALSTEPS.1 — the paid trial card (funnel 'trial') saves the steps it
  // already reports to the Pixel, under the same names without `trial_`, and
  // one of its own: `picker_view`, a page that opened on the studio choice.
  const TRIAL_STEPS = [
    'view', 'picker_view', 'studio_chosen', 'class_chosen', 'class_skipped', 'checkout_view', 'hatch_redirect', 'paid',
    'refused', 'help_sent', 'checkout_resumed', 'copy_link', 'hatch_retry', 'hatch_retry_view',
  ]
  it.each(TRIAL_STEPS)('TRIALSTEPS.1: accepts the paid trial step %s', (step) => {
    const out = parseFunnelEvent({ funnel: 'trial', step, session_id: 's', meta: { studio: 'hatch' } })
    expect(out).toMatchObject({ funnel: 'trial', step, session_id: 's', meta: { studio: 'hatch' } })
  })

  it('TRIALSTEPS.1: the Pixel spelling of a step (trial_view) is not a step', () => {
    expect(parseFunnelEvent({ funnel: 'trial', step: 'trial_view', session_id: 's' })).toBeNull()
  })

  it('TRIALSTEPS.1: a parsed event has the same fields whatever else the body carried', () => {
    const out = parseFunnelEvent({
      funnel: 'trial', step: 'checkout_view', session_id: 's', meta: { studio: 'stillorgan' },
      first_name: 'Sam', email: 'sam@example.test', phone: '0871234567', ip: '203.0.113.9', purchase_id: 'p-1',
    })
    expect(Object.keys(out).sort()).toEqual(['ad_external_id', 'ad_provider', 'funnel', 'meta', 'session_id', 'step', 'utm_campaign', 'utm_content', 'utm_term'])
  })
})

describe('TRIALPHONE.1 — form_start and the device', () => {
  it('accepts form_start', () => {
    expect(parseFunnelEvent({ funnel: 'trial', step: 'form_start', session_id: 's' })?.step).toBe('form_start')
  })
  it('keeps a known device and drops anything else', () => {
    const meta = (device) => parseFunnelEvent({ step: 'view', session_id: 's', meta: { studio: 'hatch', device } }).meta
    expect(meta('phone')).toEqual({ studio: 'hatch', device: 'phone' })
    expect(meta('iPhone 17 Pro')).toEqual({ studio: 'hatch' })
  })
  it('reads the device off the width the page changes shape at', () => {
    expect([390, 639, 640, 1023, 1024].map((innerWidth) => funnelDevice({ innerWidth }))).toEqual(['phone', 'phone', 'tablet', 'tablet', 'computer'])
    expect(funnelDevice(undefined)).toBeUndefined()
  })
})
