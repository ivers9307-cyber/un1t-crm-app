'use client'

import { AlertCircle } from 'lucide-react'
import { staffingGapsHeadline, staffingGapsBreakdown } from '@/lib/roster-staffing'

// ROSTERVIS.1 — counts below-minimum shifts as well as empty ones.
export default function StaffingGapsBanner({ gaps }) {
  const tint = gaps.empty > 0 ? 'bg-tone-rose text-tone-rose-ink' : 'bg-tone-apricot text-tone-apricot-ink'
  return (
    <div data-testid="staffing-gaps-banner" className={`mb-4 flex items-start gap-3 rounded-xl px-4 py-3 text-sm ${tint}`}>
      <AlertCircle size={18} className="mt-px shrink-0" aria-hidden="true" />
      <div>
        <div className="font-semibold">{staffingGapsHeadline(gaps)}</div>
        <div className="mt-0.5">
          {staffingGapsBreakdown(gaps)}. Customers will be in the studio either way. Assign coaches or remove the shift.
        </div>
      </div>
    </div>
  )
}
