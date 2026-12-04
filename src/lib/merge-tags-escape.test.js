// A contact's name, email and phone are what a person typed into a public
// form. Merged into an email's HTML body they are text, never markup; merged
// into a subject line or a plain-text body they go in as written. The REAL
// applyMergeTags runs throughout; only the Postmark send is stubbed.
import { describe, it, expect, vi, beforeEach } from 'vitest'

const sendTransactionalEmail = vi.fn(async () => ({ ok: true }))
vi.mock('@/lib/postmark', async (importOriginal) => ({
  ...(await importOriginal()),
  sendTransactionalEmail: (...a) => sendTransactionalEmail(...a),
}))
vi.mock('@/lib/wallet-enforcement', () => ({ logTransactionalWalletState: vi.fn() }))
vi.mock('@/lib/location-branding', () => ({
  getLocationBranding: vi.fn(async () => ({ companyName: 'Test Gym', shortName: 'TG', locationName: 'Test Studio' })),
}))

import { applyMergeTags } from '@/lib/postmark'
import { applyMergeTagsWithExtras, sendBookingConfirmation } from './booking-confirmations'
import { sendEmailReminder } from './event-reminders'
import { renderCampaignEmail } from './campaign-render'
import { applyEventMergeTags, applyEventMergeTagsHtml } from './event-email'

// A made-up name carrying markup, as a public form would store it.
const MARKUP_FIRST = '<a/href=https://example.invalid/x>Verify</a>'
const MARKUP_NAME = '<img src=https://example.invalid/p.gif> Test'
const MARKUP_CONTACT = {
  first_name: MARKUP_FIRST,
  last_name: '<b>Last</b>',
  name: MARKUP_NAME,
  email: 'a"b<c>@example.test',
  phone: '<i>087</i>',
}
// An ordinary name that happens to hold characters HTML treats specially.
const PAT = { first_name: "Pat & Jo", last_name: "O'Neill-Test", name: "Pat & Jo O'Neill-Test", email: 'pat@example.test', phone: '+353000000000' }

beforeEach(() => vi.clearAllMocks())

describe('applyMergeTags into an HTML body', () => {
  it('writes every person tag as text, never as markup', () => {
    const out = applyMergeTags(
      '<p>{{first_name}}|{{last_name}}|{{name}}|{{email}}|{{phone}}</p>', MARKUP_CONTACT,
    )
    expect(out).not.toContain('<a/href=')
    expect(out).not.toContain('<img')
    expect(out).not.toContain('<b>')
    expect(out).not.toContain('<i>')
    expect(out).toContain('&lt;a/href=https://example.invalid/x&gt;Verify&lt;/a&gt;')
    expect(out).toContain('&lt;img src=https://example.invalid/p.gif&gt; Test')
    expect(out).toContain('a&quot;b&lt;c&gt;@example.test')
  })

  it('escapes a first name taken from the full name when there is no first_name', () => {
    const out = applyMergeTags('<p>Hi {{first_name}}</p>', { name: '<u>Sam</u> Tester' })
    expect(out).toBe('<p>Hi &lt;u&gt;Sam&lt;/u&gt;</p>')
  })

  it('escapes the value in the {{tag|fallback}} form too, and leaves the fallback as the operator wrote it', () => {
    expect(applyMergeTags('<p>Hi {{first_name|there}}</p>', { first_name: '<s>x</s>' }))
      .toBe('<p>Hi &lt;s&gt;x&lt;/s&gt;</p>')
    expect(applyMergeTags('<p>Hi {{first_name|<em>there</em>}}</p>', { first_name: '' }))
      .toBe('<p>Hi <em>there</em></p>')
  })

  it('cannot break out of a quoted attribute', () => {
    const out = applyMergeTags('<img alt="{{name}}"><img alt=\'{{name}}\'>', { name: `x" onerror="1' y='2` })
    expect(out).not.toContain('" onerror="')
    expect(out).not.toContain("' y='")
  })

  it('an ordinary name reads the same once the mail client renders it', () => {
    expect(applyMergeTags('<p>Hi {{name}}</p>', PAT)).toBe('<p>Hi Pat &amp; Jo O&#039;Neill-Test</p>')
  })

  it('puts the HTML and links the system itself built in as built', () => {
    const extras = {
      unsubscribe_url: 'https://example.test/unsubscribe/tok?l=1&c=2',
      preference_url: 'https://example.test/preferences/tok',
      payment_cta: '<a href="https://pay.test/x">pay it now</a>',
      app_download_links: '<table><tr><td>Download</td></tr></table>',
      studio_logo: '<img src="https://cdn.test/logo.png" alt="">',
      trial_resume_url: 'https://example.test/trial?studio=a&amp;purchase=b',
    }
    const out = applyMergeTags(
      '<a href="{{unsubscribe_url}}">u</a>{{payment_cta}}{{app_download_links}}{{studio_logo}}<a href="{{trial_resume_url}}">t</a>',
      PAT, extras,
    )
    expect(out).toBe(
      '<a href="https://example.test/unsubscribe/tok?l=1&c=2">u</a>'
      + '<a href="https://pay.test/x">pay it now</a>'
      + '<table><tr><td>Download</td></tr></table>'
      + '<img src="https://cdn.test/logo.png" alt="">'
      + '<a href="https://example.test/trial?studio=a&amp;purchase=b">t</a>',
    )
  })
})

describe('applyMergeTags into a subject or plain text ({ html: false })', () => {
  it('writes the value exactly as stored', () => {
    expect(applyMergeTags('Hi {{name}} ({{first_name}})', PAT, {}, { html: false }))
      .toBe("Hi Pat & Jo O'Neill-Test (Pat & Jo)")
    expect(applyMergeTags('Hi {{first_name|there}}', PAT, {}, { html: false })).toBe('Hi Pat & Jo')
  })
})

describe('booking confirmation and reminder emails', () => {
  it('the audit shape: the wrapper escapes a name with markup in the body', () => {
    const out = applyMergeTagsWithExtras('<p>Hi {{first_name}}, {{name}}</p>', { first_name: MARKUP_FIRST, name: MARKUP_NAME }, {})
    expect(out).not.toContain('<a/href=')
    expect(out).not.toContain('<img')
    expect(out).toContain('&lt;a/href=')
    expect(out).toContain('&lt;img')
  })

  it('the wrapper leaves a subject as written', () => {
    expect(applyMergeTagsWithExtras('Booked, {{name}}: {{event_name}}', PAT, { event_name: 'Intro' }, { html: false }))
      .toBe("Booked, Pat & Jo O'Neill-Test: Intro")
  })

  const TPL = { subject: 'Booked, {{first_name}}', html_content: '<p>Hi {{first_name}}, see you {{event_time}}. {{name}}</p>' }
  function booking(contact) {
    return {
      id: 'b1', contact_id: contact ? 'c1' : null,
      customer_name: MARKUP_NAME, customer_email: 'new@example.test', customer_phone: null,
      booking_date: '2026-10-02', start_time: '17:00:00',
      event_types: {
        id: 'et1', name: 'Consultation', location_id: 'LOC',
        confirmation_enabled: true, confirmation_channels: ['email'],
        confirmation_email_template_id: 'tpl-1', confirmation_email_subject: null,
        confirmation_whatsapp_template_id: null,
      },
      contacts: contact,
    }
  }
  function makeDb(row) {
    return {
      from(table) {
        if (table === 'bookings') return { select: () => ({ eq: () => ({ single: async () => ({ data: row, error: null }) }) }) }
        if (table === 'email_templates') {
          // A confirmation reads its template by id at the booking type's own
          // studio (STUDIOGATE.1); a template asked for at another studio is
          // not found. The reminder still reads it by id alone.
          const filters = {}
          const query = {
            eq(column, value) { filters[column] = value; return query },
            single: async () => ('location_id' in filters && filters.location_id !== 'LOC'
              ? { data: null, error: { message: 'no rows' } }
              : { data: TPL, error: null }),
          }
          return { select: () => query }
        }
        throw new Error(`unexpected table ${table}`)
      },
    }
  }
  // The contact a public booking with a new email address creates: its name is
  // the visitor's own text.
  const NEW_CONTACT = {
    id: 'c1', first_name: MARKUP_FIRST, name: MARKUP_NAME, email: 'new@example.test',
    email_status: 'active', contact_preferences: [{ email_administrative: true }],
  }

  it('a confirmation sent to a contact whose name carries markup holds it as text', async () => {
    const r = await sendBookingConfirmation(makeDb(booking(NEW_CONTACT)), 'b1')
    expect(r.sent).toEqual(['email'])
    const sent = sendTransactionalEmail.mock.calls[0][0]
    expect(sent.htmlBody).not.toContain('<a/href=')
    expect(sent.htmlBody).not.toContain('<img')
    expect(sent.htmlBody).toContain('Hi &lt;a/href=https://example.invalid/x&gt;Verify&lt;/a&gt;, see you')
    // The subject is a header, not HTML: as written.
    expect(sent.subject).toBe(`Booked, ${MARKUP_FIRST}`)
  })

  it('the same holds when the booking has no contact row and the name comes off the booking', async () => {
    await sendBookingConfirmation(makeDb(booking(null)), 'b1')
    const sent = sendTransactionalEmail.mock.calls[0][0]
    expect(sent.htmlBody).not.toContain('<img')
    expect(sent.htmlBody).toContain('&lt;img src=https://example.invalid/p.gif&gt; Test')
  })

  it('a reminder email escapes the body and leaves the subject as written', async () => {
    const out = await sendEmailReminder(makeDb(null), booking({ ...NEW_CONTACT, ...PAT }), {
      eventName: 'Consultation', locationId: 'LOC', emailTemplateId: 'tpl-1', emailSubject: null,
    })
    expect(out).toEqual({ status: 'sent' })
    const sent = sendTransactionalEmail.mock.calls[0][0]
    expect(sent.subject).toBe('Booked, Pat & Jo')
    expect(sent.htmlBody).toContain('Hi Pat &amp; Jo, see you')
    expect(sent.htmlBody).toContain('Pat &amp; Jo O&#039;Neill-Test')
  })
})

describe('campaign emails (renderCampaignEmail)', () => {
  const render = (contact) => renderCampaignEmail({
    campaign: { html_content: '<html><body><p>Hi {{first_name}}</p></body></html>', preview_text: 'For {{first_name}}' },
    subject: 'News for {{first_name}}',
    contact,
    extras: { location_name: 'Test Studio', company_name: 'Test Gym', unsubscribe_url: null, preference_url: null },
    broadcast: false,
  })

  it('escapes a name with markup in the body', () => {
    const { html } = render({ first_name: MARKUP_FIRST })
    expect(html).not.toContain('<a/href=')
    expect(html).toContain('<p>Hi &lt;a/href=https://example.invalid/x&gt;Verify&lt;/a&gt;</p>')
  })

  it('keeps the subject and the plain-text part as written, and escapes the preheader once', () => {
    const { html, text, subject } = render(PAT)
    expect(subject).toBe('News for Pat & Jo')
    expect(text).toContain('Hi Pat & Jo')
    expect(html).toContain('<p>Hi Pat &amp; Jo</p>')
    expect(html).toContain('>For Pat &amp; Jo&nbsp;')
    expect(html).not.toContain('&amp;amp;')
  })
})

describe('event emails already escape their own values', () => {
  it('the HTML merge escapes once, not twice', () => {
    expect(applyEventMergeTagsHtml('<p>{{name}} at {{event_name}}</p>', PAT, { event_name: 'A & B' }))
      .toBe('<p>Pat &amp; Jo O&#39;Neill-Test at A &amp; B</p>')
  })

  it('the subject merge writes the value as stored', () => {
    expect(applyEventMergeTags('{{name}}: {{event_name}}', PAT, { event_name: 'A & B' }))
      .toBe("Pat & Jo O'Neill-Test: A & B")
  })
})
