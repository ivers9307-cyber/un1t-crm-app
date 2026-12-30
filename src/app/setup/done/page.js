// ONEASK.1 — the end of the one step somebody was asked for. Reads nothing: by
// now they have no setup to load.
import { buttonClasses } from '@/components/ui'
import { WIDE } from '@/components/setup/parts'

export default function SetupDonePage() {
  return (
    <>
      <h1 className="text-[28px] font-bold leading-tight text-un1t-text">Thank you, that’s done</h1>
      <p className="mt-2 text-base text-un1t-subtle">There is nothing else we need from you.</p>
      {/* A full page load, so the staff pages see that it is done. */}
      <a href="/" className={buttonClasses({ size: 'lg', className: `mt-6 ${WIDE}` })}>Go to the CRM</a>
    </>
  )
}
