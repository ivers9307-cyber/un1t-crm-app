'use client'

// One line above the staff pages: a new person whose setup no longer holds the
// CRM back, or the one step an owner asked somebody for (ONEASK.1), which it
// opens directly. Read once per page load; finishing leads back through one.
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
      .then(({ data }) => {
        if (!alive || !data) return
        const next = data.steps.find((s) => s.state === 'todo' && (data.hereBefore || REMINDED.includes(s.key)))
        if (next) setStep({ ...next, asked: data.hereBefore })
      })
      .catch(() => {}) // a reminder is never worth an error on somebody's page
    return () => { alive = false }
  }, [])
  if (!step) return null
  return (
    <div className="flex items-center gap-3 bg-tone-apricot px-4 py-2 text-sm font-medium text-tone-apricot-ink">
      <span className="min-w-0 flex-1">{step.asked ? '' : 'Finish your setup. '}{step.label}: {step.words}</span>
      <Button as={Link} size="sm" href={step.asked ? `/setup/${step.key}` : '/setup'} className="shrink-0 max-md:min-h-[44px]">Open</Button>
    </div>
  )
}
