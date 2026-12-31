// PHONEMKT.1 — the active studio's sent marketing emails, newest first, each
// with how it did. Press one for all of its figures. Read-only. Gated on Email
// Marketing (`email`, the web key the routes enforce), not on the mail inbox.
import { useCallback, useState } from 'react'
import { useRouter } from 'expo-router'
import { useAuth } from '../../../lib/auth-context'
import { canDashboard } from '../../../lib/permissions'
import { fetchEmailResults } from '../../../lib/marketing-api'
import { emailStatusTag, emailSummary } from '../../../lib/marketing-report'
import { studioDateLabel } from '../../../lib/studio-zone'
import { useStudioZone } from '../../../lib/use-studio-zone'
import { useReport } from '../../../lib/use-report'
import Button from '../../../components/ui/Button'
import ListRow from '../../../components/ui/ListRow'
import Notice from '../../../components/ui/Notice'
import Tag from '../../../components/ui/Tag'
import { Loaded, NotAvailable, Quiet, ReportPage } from '../../../components/marketing/ReportBits'

const PAGE = 25

function EmailRow({ email, first, zone, onPress }) {
  const status = emailStatusTag(email.status)
  return (
    <ListRow
      first={first}
      onPress={onPress}
      title={email.name || 'Untitled'}
      detail={(
        <>
          <Quiet className="mt-0.5">{studioDateLabel(email.sent_at || email.created_at, zone)}</Quiet>
          <Quiet>{emailSummary(email)}</Quiet>
        </>
      )}
      tags={status || email.is_resend ? (
        <>
          {status ? <Tag tone={status.tone}>{status.label}</Tag> : null}
          {email.is_resend ? <Tag>Resend</Tag> : null}
        </>
      ) : null}
    />
  )
}

function EmailList({ locationId, studio, zone }) {
  const router = useRouter()
  const [limit, setLimit] = useState(PAGE)
  const load = useCallback(() => fetchEmailResults(locationId, limit), [locationId, limit])
  const report = useReport(load)
  return (
    <ReportPage onRefresh={report.reload}>
      <Loaded report={report}>
        {({ emails, more }) => (emails.length === 0 ? (
          <Quiet className="py-8 text-center">No marketing emails sent from {studio || 'this studio'} yet.</Quiet>
        ) : (
          <>
            {emails.some((e) => e.from_counters) ? (
              <Notice tone="apricot" className="mb-3">The live counts could not be read, so these are older stored totals. Pull down to try again.</Notice>
            ) : null}
            {emails.map((email, i) => (
              <EmailRow key={email.id} email={email} first={i === 0} zone={zone} onPress={() => router.push(`/email-results/${email.id}`)} />
            ))}
            {more ? <Button variant="secondary" label="Show more" onPress={() => setLimit(limit + PAGE)} className="mt-3" /> : null}
          </>
        ))}
      </Loaded>
    </ReportPage>
  )
}

export default function EmailResults() {
  const { profile, activeLocation } = useAuth()
  const zone = useStudioZone()
  if (!activeLocation?.id || !canDashboard(profile, 'email', activeLocation)) {
    return <NotAvailable what="Email results aren’t switched on" studio={activeLocation?.name} />
  }
  return <EmailList key={activeLocation.id} locationId={activeLocation.id} studio={activeLocation.name} zone={zone} />
}
