// APPROVESEE.1 — the email itself, for the approve page. The person pressing
// send sees what goes out, through the real send's own render
// (campaignAsPersonSees), with no test banner. Its links are placeholders.
// A render or read that fails throws: the page then offers no button, because
// an email nobody could see is never released from there.

import { campaignAsPersonSees } from '@/lib/campaign-test-email'
import { getLocationBranding } from '@/lib/location-branding'
import { fetchLocationEmailCopy } from '@/lib/campaign-web-view'
import { getAppUrl } from '@/lib/app-url'

/** @returns {Promise<{ subject: string, html: string }>} */
export async function loadApprovalPreview(db, user, { campaign, studio }) {
  const [branding, emailCopy] = await Promise.all([
    getLocationBranding(db, studio.id),
    fetchLocationEmailCopy(db, studio.id),
  ])
  const email = user?.user?.email || ''
  const { subject, html } = campaignAsPersonSees({
    campaign, studio, branding, emailCopy, appUrl: getAppUrl(),
    person: { name: user?.full_name || email.split('@')[0], email },
  })
  if (!html?.trim()) throw new Error('The campaign rendered to nothing')
  return { subject, html }
}
