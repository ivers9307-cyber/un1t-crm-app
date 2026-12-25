'use client'

// LOOK.1: chooses the look for yourself, a few named people (LOOK.8), or
// everyone in an organisation.
// router.refresh() re-renders the root layout, so the new look shows at once.
import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { Button, Card, ConfirmDialog, PageHeader } from '@/components/ui'
import NoteStrip from '@/components/NoteStrip'
import PeopleLook from './PeopleLook'

const NAMES = { classic: 'Current look', green: 'Green look' }

async function save(body) {
  const res = await fetch('/api/admin/staff-look', {
    method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  })
  const json = await res.json().catch(() => null)
  if (!res.ok || !json?.success) throw new Error(json?.error || 'Could not save the look.')
}

export default function LookSwitch({ personal, look, organizations, people = [], viewingAs = false }) {
  const router = useRouter()
  const [refreshing, startTransition] = useTransition()
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [asking, setAsking] = useState(null)
  const busy = saving || refreshing

  const run = async (body) => {
    setSaving(true)
    setError('')
    try {
      await save(body)
      setAsking(null)
      startTransition(() => router.refresh())
      return true
    } catch (e) {
      setError(e.message)
      return false
    } finally {
      setSaving(false)
    }
  }

  return (
    <>
      <PageHeader title="Look of the CRM" context={`You are seeing the ${NAMES[look].toLowerCase()}`} />
      {error && !asking && <NoteStrip className="mb-4">{error}</NoteStrip>}
      <Card title="For you only" className="mb-4">
        <div className="flex flex-wrap gap-2" role="group" aria-label="Your look">
          {[['green', NAMES.green], ['classic', NAMES.classic], [null, 'Same as my company']].map(([value, label]) => (
            <Button
              key={label}
              variant={personal === value ? 'primary' : 'secondary'}
              aria-pressed={personal === value}
              disabled={busy || viewingAs}
              onClick={() => run({ scope: 'me', look: value })}
            >
              {label}
            </Button>
          ))}
        </div>
        {viewingAs && <p className="mt-2 text-sm text-un1t-subtle">Stop viewing as someone else to change this.</p>}
      </Card>
      <PeopleLook people={people} disabled={busy || viewingAs} onChange={(profileId, value) => run({ scope: 'person', profileId, look: value })} />
      <Card title="For everyone in a company" className="mb-8">
        {organizations == null ? (
          <p className="text-sm text-un1t-subtle">The companies could not be loaded. Reload the page to try again.</p>
        ) : (
          <ul className="divide-y divide-un1t-border">
            {organizations.map((org) => {
              const next = org.staff_look === 'green' ? 'classic' : 'green'
              return (
                <li key={org.id} className="flex flex-wrap items-center gap-3 py-2">
                  <span className="min-w-0 flex-1 text-sm text-un1t-text">
                    <span className="font-semibold">{org.name}</span>
                    <span className="block text-un1t-subtle">{NAMES[org.staff_look] || NAMES.classic}</span>
                  </span>
                  <Button variant="secondary" disabled={busy || viewingAs} onClick={() => { setError(''); setAsking({ org, next }) }}>
                    Change to {NAMES[next].toLowerCase()}
                  </Button>
                </li>
              )
            })}
          </ul>
        )}
      </Card>
      <ConfirmDialog
        open={!!asking}
        title={asking ? `Change ${asking.org.name}?` : ''}
        confirmLabel={asking ? `Use the ${NAMES[asking.next].toLowerCase()}` : 'Change the look'}
        busy={saving}
        error={asking ? error : ''}
        onConfirm={() => run({ scope: 'organization', organizationId: asking.org.id, look: asking.next })}
        onClose={() => setAsking(null)}
      >
        Everyone who works there will see it the next time a page loads, except people with a look of their own. You can change it back here.
      </ConfirmDialog>
    </>
  )
}
