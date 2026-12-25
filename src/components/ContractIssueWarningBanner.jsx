'use client'

// CONTRACTS-EDIT.1 — surfaces the "contract issued but email could
// not be sent" warning that ContractIssueWizard's handleIssue used
// to silently drop after a successful issue (json.warning was read
// off the response and then thrown away). The wizard now stashes it
// in sessionStorage keyed by the just-created contract id before
// navigating here; this component reads + clears that key on mount
// and shows a dismissible banner when present. The server page
// renders it unconditionally — it renders null whenever no warning
// was stashed (the common case: email sent fine, or the page was
// opened directly rather than just after an issue).

import { useEffect, useState } from 'react'
import NoteStrip from './NoteStrip'

export default function ContractIssueWarningBanner({ contractId }) {
  const [warning, setWarning] = useState(null)

  useEffect(() => {
    if (!contractId) return
    const key = `contract-issue-warning:${contractId}`
    try {
      const stored = window.sessionStorage.getItem(key)
      if (stored) {
        setWarning(stored)
        window.sessionStorage.removeItem(key)
      }
    } catch {
      // Private-browsing modes can block storage — the banner just
      // never appears in that case; no functional loss otherwise.
    }
  }, [contractId])

  if (!warning) return null

  return (
    <NoteStrip tone="apricot" className="mb-4 print:hidden" onDismiss={() => setWarning(null)}>{warning}</NoteStrip>
  )
}
