// Pins the send-time component shapes for media-header templates —
// specifically the (#132012) regression: a media-header template MUST
// ship a matching header parameter, falling back to the URL persisted
// on the template row when the caller has no per-send override.
import { describe, it, expect } from 'vitest'
import { buildTemplateComponents, resolveTemplateVariableValues, renderTemplateBody } from './whatsapp.js'

const VIDEO_TEMPLATE = {
  name: 'consultation_booking',
  header_media_url: 'https://example.supabase.co/storage/v1/object/public/whatsapp-templates/loc/file.mp4',
  components: [
    { type: 'HEADER', format: 'VIDEO', example: { header_handle: ['4::abc'] } },
    { type: 'BODY', text: 'Hey {{1}}, welcome!' },
  ],
}

const contact = { first_name: 'Richard', name: 'Richard Ivers', wa_phone: '353870000000' }

describe('buildTemplateComponents — media headers', () => {
  it('falls back to template.header_media_url when no override is passed (the #132012 regression)', () => {
    const comps = buildTemplateComponents(VIDEO_TEMPLATE, contact, { 1: 'first_name' }, null)
    const header = comps.find(c => c.type === 'header')
    expect(header).toBeTruthy()
    expect(header.parameters).toEqual([
      { type: 'video', video: { link: VIDEO_TEMPLATE.header_media_url } },
    ])
  })

  it('a per-send override still wins over the template URL', () => {
    const override = 'https://example.com/other.mp4'
    const comps = buildTemplateComponents(VIDEO_TEMPLATE, contact, {}, override)
    const header = comps.find(c => c.type === 'header')
    expect(header.parameters[0].video.link).toBe(override)
  })

  it('emits no header component when neither override nor template URL exists', () => {
    const bare = { ...VIDEO_TEMPLATE, header_media_url: null }
    const comps = buildTemplateComponents(bare, contact, {}, null)
    expect(comps.find(c => c.type === 'header')).toBeUndefined()
  })

  it('TEXT headers never get a media parameter', () => {
    const textTpl = {
      header_media_url: 'https://example.com/ignored.mp4',
      components: [{ type: 'HEADER', format: 'TEXT', text: 'Hello' }],
    }
    const comps = buildTemplateComponents(textTpl, contact, {}, null)
    expect(comps.find(c => c.type === 'header')).toBeUndefined()
  })

  it('body variables resolve alongside the header fallback', () => {
    const comps = buildTemplateComponents(VIDEO_TEMPLATE, contact, { 1: 'first_name' }, null)
    const body = comps.find(c => c.type === 'body')
    expect(body.parameters).toEqual([{ type: 'text', text: 'Richard' }])
  })

  it('IMAGE headers use the image parameter type', () => {
    const imgTpl = {
      header_media_url: 'https://example.com/pic.jpg',
      components: [{ type: 'HEADER', format: 'IMAGE' }],
    }
    const comps = buildTemplateComponents(imgTpl, contact, {}, null)
    expect(comps[0].parameters[0]).toEqual({ type: 'image', image: { link: 'https://example.com/pic.jpg' } })
  })
})

import { substituteTemplateBody, parseConsentKeyword } from './whatsapp.js'

describe('renderTemplateBody / substituteTemplateBody', () => {
  it('renders the body text a contact actually receives', () => {
    expect(renderTemplateBody(VIDEO_TEMPLATE, contact, { 1: 'first_name' }))
      .toBe('Hey Richard, welcome!')
  })

  it('uses unmapped variables as literals and missing maps as blanks', () => {
    const tpl = { components: [{ type: 'BODY', text: 'Hi {{1}}, code {{2}}' }] }
    expect(renderTemplateBody(tpl, contact, { 1: 'first_name', 2: 'GYM20' }))
      .toBe('Hi Richard, code GYM20')
    expect(renderTemplateBody(tpl, contact, {})).toBe('Hi , code ')
  })

  it('returns null when the template has no BODY text', () => {
    expect(renderTemplateBody({ components: [] }, contact, {})).toBeNull()
    expect(substituteTemplateBody(null, ['x'])).toBeNull()
  })

  it('substitutes positionally and tolerates short value arrays', () => {
    expect(substituteTemplateBody('A {{1}} B {{2}}', ['one'])).toBe('A one B ')
  })
})

describe('parseConsentKeyword', () => {
  it('matches stop keywords case/whitespace-insensitively', () => {
    for (const t of ['STOP', 'STOP ', ' stop ', 'Unsubscribe', 'unsubscribe', 'stopall', 'stop all', 'STOP ALL']) {
      expect(parseConsentKeyword(t)).toBe('stop')
    }
  })
  // STOPWORDS.1 (Richard, 30 Sep: "unsubscribe should be the used
  // terminology") — a member who texts just "cancel" is almost always talking
  // about a booking or a membership, not WhatsApp marketing. CANCEL/END/QUIT
  // are ordinary messages now; they reach Mia or staff like any other text.
  it('does NOT treat cancel / end / quit as an opt-out', () => {
    for (const t of ['cancel', 'end', 'quit', ' CANCEL ', 'Cancel', 'END', 'Quit']) {
      expect(parseConsentKeyword(t)).toBeNull()
    }
  })
  it('matches start keywords', () => {
    for (const t of ['START', ' start', 'unstop', 'Subscribe']) {
      expect(parseConsentKeyword(t)).toBe('start')
    }
  })
  it('ignores conversational mentions and non-text', () => {
    for (const t of ['please stop texting me', 'stop it', 'can I unsubscribe?', '', null, undefined]) {
      expect(parseConsentKeyword(t)).toBeNull()
    }
  })
})

describe('resolveTemplateVariableValues — location_name branding', () => {
  const tpl = { components: [{ type: 'BODY', text: 'Hi {{1}}, from {{2}}' }] }
  const contact = { first_name: 'Sam', name: 'Sam Lee' }

  it('resolves location_name from opts.companyName', () => {
    const vals = resolveTemplateVariableValues(tpl, contact, { 1: 'first_name', 2: 'location_name' }, { companyName: 'CCF Autos' })
    expect(vals[1]).toBe('CCF Autos')
  })

  // W1.S3 — the brand comes from getLocationBranding at the call site; with
  // no brand the studio's own label stands in, and nothing names a gym.
  it('falls back to opts.locationName, then empty, when no companyName is passed', () => {
    expect(resolveTemplateVariableValues(tpl, contact, { 1: 'first_name', 2: 'location_name' }, { locationName: 'Gym A North' })[1]).toBe('Gym A North')
    const bare = resolveTemplateVariableValues(tpl, contact, { 1: 'first_name', 2: 'location_name' })
    expect(bare[1]).toBe('')
    expect(bare.join(' ')).not.toMatch(/UN1T/)
  })

  it('offers company_name as the same brand email renders ({{company_name}})', () => {
    const opts = { companyName: 'Gym A', locationName: 'Gym A North' }
    expect(resolveTemplateVariableValues(tpl, contact, { 1: 'first_name', 2: 'company_name' }, opts)[1]).toBe('Gym A')
    expect(resolveTemplateVariableValues(tpl, contact, { 1: 'first_name', 2: 'company_name' }, { locationName: 'Gym A North' })[1]).toBe('Gym A North')
  })
})

// WA-TMPL-SEND.1 — the shared media-header builder. Extracted from
// buildTemplateComponents so the conversation send route can attach
// the header server-side (the inbox picker only collects body vars;
// a media-header template sent without its header param fails at
// Meta with the useless generic "unexpected error" — bit Richard
// live on 2026-06-12, same class as the 2026-06-11 broadcast bug).
import { headerComponentFor } from './whatsapp'

describe('headerComponentFor', () => {
  const videoTpl = [{ type: 'HEADER', format: 'VIDEO' }, { type: 'BODY', text: 'Hi {{1}}' }]

  it('builds the lowercase header parameter for media formats', () => {
    expect(headerComponentFor(videoTpl, 'https://x.test/v.mp4')).toEqual({
      type: 'header',
      parameters: [{ type: 'video', video: { link: 'https://x.test/v.mp4' } }],
    })
    expect(headerComponentFor([{ type: 'HEADER', format: 'IMAGE' }], 'https://x.test/i.jpg'))
      .toEqual({ type: 'header', parameters: [{ type: 'image', image: { link: 'https://x.test/i.jpg' } }] })
  })

  it('returns null without a media header or without a url', () => {
    expect(headerComponentFor(videoTpl, null)).toBe(null)
    expect(headerComponentFor([{ type: 'HEADER', format: 'TEXT', text: 'Hello' }], 'https://x.test/v.mp4')).toBe(null)
    expect(headerComponentFor([{ type: 'BODY', text: 'Hi' }], 'https://x.test/v.mp4')).toBe(null)
    expect(headerComponentFor(null, 'https://x.test/v.mp4')).toBe(null)
  })
})

describe('PAYLINK.6 — reserved payment names resolve from opts.payment, never the contact', () => {
  const PAY_TEMPLATE = {
    name: 'outstanding_payment_link_',
    components: [
      { type: 'BODY', text: 'Hi {{1}}, your membership payment of {{2}} did not go through.' },
      { type: 'BUTTONS', buttons: [{ type: 'URL', text: 'Pay now', url: 'https://pay.glofox.com/payment-collector/v2/#/i/{{1}}', example: ['abc'] }] },
    ],
  }
  const mapping = { '1': 'first_name', '2': 'pay_amount', url_button: 'pay_link_suffix' }
  const payment = { invoice_id: '0f187762-acc8-42d2-860c-43cbe1477df0', link: 'https://pay.glofox.com/payment-collector/v2/#/i/0f187762-acc8-42d2-860c-43cbe1477df0', link_suffix: '0f187762-acc8-42d2-860c-43cbe1477df0', amount: '€209' }

  it('fills {{2}} with the amount and the URL button with the link suffix (never the contact, never invoice_id)', () => {
    const c = buildTemplateComponents(PAY_TEMPLATE, { ...contact, pay_amount: 'SHOULD-NOT-LEAK', pay_link_suffix: 'NOPE' }, mapping, null, { payment: { ...payment, invoice_id: 'DIFFERENT' } })
    expect(c.find((x) => x.type === 'body').parameters.map((p) => p.text)).toEqual(['Richard', '€209'])
    expect(c.find((x) => x.type === 'button')).toEqual({ type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: '0f187762-acc8-42d2-860c-43cbe1477df0' }] })
  })

  it('with no payment both resolve empty: the amount becomes the blank placeholder and the button is omitted', () => {
    const c = buildTemplateComponents(PAY_TEMPLATE, contact, mapping, null, {})
    expect(c.find((x) => x.type === 'body').parameters.map((p) => p.text)).toEqual(['Richard', ' '])
    expect(c.find((x) => x.type === 'button')).toBeUndefined()
    expect(resolveTemplateVariableValues(PAY_TEMPLATE, contact, mapping, {})).toEqual(['Richard', ''])
  })

  it('renderTemplateBody persists the amount, so the inbox thread shows what was sent', () => {
    expect(renderTemplateBody(PAY_TEMPLATE, contact, mapping, { payment })).toBe('Hi Richard, your membership payment of €209 did not go through.')
  })
})

// TPLVARORDER.1 (C72) — broadcasts (sendBroadcast and the drip tick) and
// sequence steps (sendWhatsappStep) build their parameters and the logged body
// through buildTemplateComponents + renderTemplateBody. Meta fills a positional
// template BY NUMBER: parameter i is the value of the i-th distinct {{n}} in
// ascending order, and every occurrence of {{n}} shows that value. Mapping by
// order of APPEARANCE (occurrence i -> mapping key i+1) sent the wrong value
// for a template that repeats a variable or puts {{2}} before {{1}}.
describe('positional variables fill by NUMBER (TPLVARORDER.1)', () => {
  const tpl = { components: [{ type: 'BODY', text: 'Code {{2}} is yours, {{1}}. Use {{2}} at the desk.' }] }
  const mapping = { 1: 'first_name', 2: 'GYM20' }

  it('sends one parameter per distinct variable, in number order', () => {
    const body = buildTemplateComponents(tpl, contact, mapping, null, {}).find(c => c.type === 'body')
    expect(body.parameters).toEqual([
      { type: 'text', text: 'Richard' },
      { type: 'text', text: 'GYM20' },
    ])
  })

  it('resolveTemplateVariableValues returns one value per distinct variable', () => {
    expect(resolveTemplateVariableValues(tpl, contact, mapping, {})).toEqual(['Richard', 'GYM20'])
  })

  it('logs the body the customer reads, every occurrence filled by its number', () => {
    expect(renderTemplateBody(tpl, contact, mapping, {}))
      .toBe('Code GYM20 is yours, Richard. Use GYM20 at the desk.')
  })

  it('substituteTemplateBody fills by number too', () => {
    expect(substituteTemplateBody('{{2}} then {{1}} then {{2}}', ['one', 'two'])).toBe('two then one then two')
  })
})

// MCPWABROADCAST.2 — a typed value ({ text }) is sent as written and is never
// read as a contact column; the old "Pipeline Stage" choice no longer sends
// the words "pipeline_stage".
describe('typed variable values and the pipeline-stage variable', () => {
  const tpl = { components: [{ type: 'BODY', text: 'Hi {{1}}, see you {{2}}' }] }
  const contact = { id: 'c1', first_name: 'Aoife', name: 'Aoife Byrne', email: 'aoife@example.com', phone: '0871234567', pipeline_stage_slug: 'trial_done' }

  it('sends typed text as written, even when it is the name of a contact column', () => {
    expect(resolveTemplateVariableValues(tpl, contact, { 1: 'first_name', 2: { text: 'Saturday 7 December' } })).toEqual(['Aoife', 'Saturday 7 December'])
    expect(resolveTemplateVariableValues(tpl, contact, { 1: { text: 'email' }, 2: { text: 'first_name' } })).toEqual(['email', 'first_name'])
    // The same words as bare strings are read as fields: that is the difference.
    expect(resolveTemplateVariableValues(tpl, contact, { 1: 'email', 2: 'first_name' })).toEqual(['aoife@example.com', 'Aoife'])
    expect(renderTemplateBody(tpl, contact, { 1: 'first_name', 2: { text: 'tomorrow' } })).toBe('Hi Aoife, see you tomorrow')
  })

  it('carries typed text into the send parameters, and a typed link ending onto the button', () => {
    const withButton = { components: [{ type: 'BODY', text: 'Hi {{1}}' }, { type: 'BUTTONS', buttons: [{ type: 'URL', text: 'Book', url: 'https://x.ie/{{1}}' }] }] }
    const components = buildTemplateComponents(withButton, contact, { 1: { text: 'there' }, url_button: { text: 'email' } }, null)
    expect(components).toEqual([
      { type: 'body', parameters: [{ type: 'text', text: 'there' }] },
      { type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: 'email' }] },
    ])
    // A blank typed link ending is no value: the button parameter is left off (and the send is refused upstream).
    expect(buildTemplateComponents(withButton, contact, { 1: 'first_name', url_button: { text: ' ' } }, null)).toHaveLength(1)
  })

  it('reads the old Pipeline Stage choice as the stage, never as the words pipeline_stage', () => {
    expect(resolveTemplateVariableValues(tpl, contact, { 1: 'first_name', 2: 'pipeline_stage' })).toEqual(['Aoife', 'trial done'])
    expect(resolveTemplateVariableValues(tpl, { first_name: 'Sam' }, { 1: 'first_name', 2: 'pipeline_stage' })).toEqual(['Sam', ''])
  })

  it('still sends an unknown bare word as written, and a stored number as its text', () => {
    expect(resolveTemplateVariableValues(tpl, contact, { 1: 'GYM20', 2: 50 })).toEqual(['GYM20', '50'])
    expect(resolveTemplateVariableValues(tpl, contact, { 1: { nope: 1 }, 2: ['x'] })).toEqual(['', ''])
  })
})
