'use client'

// ONBOARD.8 — one line above the staff pages for somebody with setup still to
// do, a new person whose setup no longer holds the CRM back included. The server
// says when it starts (`remind`): two weeks after somebody who already worked
// here was asked. Asked for once per page load; finishing leads back through one.
import { useEffect, useState } from 'react'
import Link from 'next/link'
import { Button } from '@/components/ui'

// A contract has its own reminder (PendingContractsAlert), and the app asks for itself.
const REMINDED = ['details', 'policies', 'photo']

export default function SetupReminder() {
  const [step, setStep] = useState(null)
  useEffect(() => {
    let alive = true
    fetch('/api/me/setup')
      .then((r) => r.json())
      .then(({ data }) => { if (alive && data?.remind) setStep(data.steps.find((s) => s.state === 'todo' && REMINDED.includes(s.key)) || null) })
      .catch(() => {}) // a reminder is never worth an error on somebody's page
    return () => { alive = false }
  }, [])
  if (!step) return null
  return (
    <div className="flex items-center gap-3 bg-tone-apricot px-4 py-2 text-sm font-medium text-tone-apricot-ink">
      <span className="min-w-0 flex-1">Finish your setup. {step.label}: {step.words}</span>
      <Button as={Link} size="sm" href="/setup" className="shrink-0 max-md:min-h-[44px]">Open</Button>
    </div>
  )
}
