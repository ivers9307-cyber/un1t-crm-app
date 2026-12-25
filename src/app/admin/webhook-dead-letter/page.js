// /admin/webhook-dead-letter — triage surface for webhook_dead_letter
// (DEADLETTER-UI.1). The table existed since mig 315 and the JSON API since
// POSTMARK-DLQ.1, but nothing consumed it: rows carrying GDPR one-click
// unsubscribes, unroutable inbound mail and sent-but-unfiled ticket email sat
// invisible unless someone curled the API. This page is the missing consumer.
//
// Master-or-owner at the page level (mirrors the /api/admin/webhook-dead-letter
// auth check exactly — the /admin layout's relaxed gate is not enough here).
// Surfacing only: every action is an explicit human decision; nothing here
// processes payloads.

import { redirect } from 'next/navigation'
import { getCurrentUser } from '@/lib/auth'
import SettingsPage from '@/components/settings/SettingsPage'
import WebhookDeadLetterTable from '@/components/WebhookDeadLetterTable'

export const dynamic = 'force-dynamic'

export default async function WebhookDeadLetterPage() {
  const user = await getCurrentUser()
  if (!user) redirect('/login')
  if (user.profileRole !== 'master' && user.role !== 'owner') redirect('/')

  return (
    <SettingsPage
      wide
      title="Dead letters"
      context="Emails and updates that reached us but could not be filed. Nothing tries them again on its own: replay the ones that allow it, sort the rest out by hand, then mark them resolved."
    >
      <WebhookDeadLetterTable />
    </SettingsPage>
  )
}
