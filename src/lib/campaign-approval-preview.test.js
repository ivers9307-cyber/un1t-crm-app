// APPROVESEE.1 — the approve page shows the email as the real send renders it,
// without the test banner.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

vi.mock('@/lib/location-branding', () => ({ getLocationBranding: vi.fn(async () => ({ companyName: 'Test Co' })) }))
vi.mock('@/lib/campaign-web-view', async (importOriginal) => ({ ...(await importOriginal()), fetchLocationEmailCopy: vi.fn(async () => null) }))

import { loadApprovalPreview } from './campaign-approval-preview'
import { buildCampaignTestEmail } from './campaign-test-email'

const studio = { id: 's', name: 'Test Studio', timezone: 'Europe/Dublin' }
const user = { full_name: 'Pat Example', user: { email: 'pat@example.test' } }
const campaign = { id: 'c', subject: 'Hi {{first_name}}', html_content: '<html><body><p>Hello {{first_name}}</p></body></html>' }

beforeEach(() => { vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://crm.test') })
afterEach(() => { vi.unstubAllEnvs() })

describe('loadApprovalPreview', () => {
  it('is the email itself, filled in for the person approving, with no banner', async () => {
    const { subject, html } = await loadApprovalPreview({}, user, { campaign, studio })
    expect(subject).toBe('Hi Pat')
    expect(html).toContain('Hello Pat')
    expect(html).not.toContain('data-campaign-test-banner')
  })

  it('matches the body of the test email', async () => {
    const { html } = await loadApprovalPreview({}, user, { campaign, studio })
    const test = buildCampaignTestEmail({ campaign, studio, person: { name: 'Pat Example', email: 'pat@example.test' }, branding: { companyName: 'Test Co' }, approveUrl: 'https://crm.test/a', audienceEligible: 1, sendsAs: 'x', sendAtLabel: 'now', appUrl: 'https://crm.test' })
    const tail = html.slice(html.search(/<body[^>]*>/) + html.match(/<body[^>]*>/)[0].length)
    expect(test.html.endsWith(tail)).toBe(true)
  })
})
