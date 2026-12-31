// PHONEMKT.1 — the phone's Ads report and Email results screens. There is no RN
// component test runner, so the figures live in tested pure code
// (mobile/lib/marketing-report.js) and this pins the screens' use of it: they
// read only through marketing-api, gate on the key the routes enforce, never
// write, and never name a recipient.
import { readFileSync } from 'node:fs'
import { describe, it, expect } from 'vitest'
import { stripComments } from './helpers/js-code.js'

const read = (f) => stripComments(readFileSync(`mobile/${f}`, 'utf8'), 'screen.jsx')
const SCREENS = {
  'app/(staff)/ads/index.jsx': 'dashboard_ads',
  'app/(staff)/email-results/index.jsx': 'email',
  'app/(staff)/email-results/[id].jsx': 'email',
}
const PARTS = ['components/marketing/TrialSteps.jsx', 'components/marketing/ReportBits.jsx']

describe('PHONEMKT.1 — phone marketing screens', () => {
  it.each(Object.entries(SCREENS))('%s shows nothing without %s', (file, key) => {
    const code = read(file)
    expect(code).toContain(`canDashboard(profile, '${key}', activeLocation)`)
    expect(code).toMatch(/<NotAvailable /)
  })
  it.each([...Object.keys(SCREENS), ...PARTS])('%s reads only through marketing-api, and only reads', (file) => {
    const code = read(file)
    expect(code).not.toMatch(/\bfetch\s*\(|\bsupabase\b|\/api\/|\bapi\s*\(|Bearer|method:/)
    expect(code).not.toMatch(/from ['"](@\/|[^'"]*\/src\/)/)
    expect(code).not.toMatch(/contacts?\??\.(name|email|phone)|recipients\.map/)
  })
  it('the words both platforms use come from shared/', () => {
    expect(read('components/marketing/TrialSteps.jsx')).toContain("from 'shared/trial-step-ranges'")
    expect(read('app/(staff)/email-results/[id].jsx')).toContain("from 'shared/campaign-outcome'")
  })
  it('the Business dashboard opens the report only for someone who may read it', () => {
    const code = read('components/dashboard/BusinessDashboard.jsx')
    expect(code).toContain("const canSeeAds = canDashboard(profile, 'dashboard_ads', activeLocation)")
    expect(code).toContain("onOpenReport={canSeeAds ? () => router.push('/ads') : null}")
  })
})
