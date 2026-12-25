'use client'

// EVENTS-HOST.2 — event hosts list + create form. Client component that
// fetches the /api/hosts routes directly (session cookies ride along;
// standard { success, data?, error? } envelope). Built on the shared
// components/ui primitives (UI-FOUND.2).
//
// The status chip reuses hostCanTakePayments() from src/lib/event-hosts
// so "Ready to take payments" here means exactly what the checkout path
// enforces server-side.

import { useState, useEffect, useCallback } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { ChevronRight, Store, Plus } from 'lucide-react'
import { Button, Field, EmptyState, Loading, Tag } from '@/components/ui'
import FormSection from '@/components/FormSection'
import NoteStrip from '@/components/NoteStrip'
import LoadProblem from '@/components/maintenance/LoadProblem'
import { readProblem } from '@/components/money/answers'
import { LIST } from '@/components/requests/row-styles'
import { hostCanTakePayments, PROVIDER_STRIPE_CONNECT } from '@/lib/event-hosts'
import { PLATFORM_NAME } from '@/lib/brand-name'
import { euroInputToCents } from './host/values'
import { read, send, problem } from './host/requests'
import { ACTIONS, FULL } from './host/parts'

const PROVIDER_LABELS = {
  stripe_connect: 'Stripe Connect',
  revolut: 'Revolut',
}

function statusTag(host) {
  if (hostCanTakePayments(host)) return { label: 'Ready to take payments', tone: 'mint' }
  if (host.stripe_connected_account_id) return { label: 'Onboarding incomplete', tone: 'apricot' }
  return { label: 'Not connected', tone: 'neutral' }
}

export default function HostsManager() {
  const router = useRouter()
  const [hosts, setHosts] = useState([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState(null)

  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [feeEuros, setFeeEuros] = useState('')
  const [creating, setCreating] = useState(false)
  const [createError, setCreateError] = useState(null)

  const load = useCallback(async () => {
    setLoading(true)
    setLoadError(null)
    try {
      const data = await read('/api/hosts')
      setHosts(Array.isArray(data) ? data : [])
    } catch (e) {
      setLoadError(readProblem(e, 'the hosts'))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { load() }, [load])

  async function createHost(e) {
    e.preventDefault()
    if (!name.trim() || creating) return
    setCreating(true)
    setCreateError(null)
    try {
      const data = await send('/api/hosts', {
        body: {
          name: name.trim(),
          email: email.trim() || undefined,
          platform_fee_cents: euroInputToCents(feeEuros),
          // The whole point of this surface is Stripe Connect onboarding
          // for third-party payees, so new hosts are created as
          // stripe_connect and the detail page offers "Connect with Stripe".
          payment_provider: PROVIDER_STRIPE_CONNECT,
        },
      })
      // Land the operator on the new host's page — the natural next step
      // is "Connect with Stripe".
      if (data?.id) router.push(`/settings/hosts/${data.id}`)
      else await load()
    } catch (err) {
      setCreateError(problem(err, 'What you typed is still here. Reload the list to see whether the host is on it before creating it again.'))
      setCreating(false)
    }
  }

  const boxes = 'grid gap-4 sm:grid-cols-2'
  return (
    <div className="space-y-6">
      <FormSection
        title="New host"
        hint={`Add a third-party organiser. After creating, open the host to connect their Stripe account: their event tickets will settle to that account with ${PLATFORM_NAME}\u2019s booking fee kept per ticket.`}
      >
        <form onSubmit={createHost} className="space-y-4">
          <div className={boxes}>
            <Field id="host-name" label="Name" required>
              {(p) => <input {...p} value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Dublin Run Club" className={FULL} />}
            </Field>
            <Field id="host-email" label="Email" hint="Where Stripe sends onboarding and payout notices.">
              {(p) => (
                <input {...p} type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="organiser@example.com" className={FULL} />
              )}
            </Field>
            <Field
              id="host-fee"
              label="Booking fee per ticket (€)"
              hint={`${PLATFORM_NAME} keeps this on every ticket the host sells. Leave blank for no fee. e.g. 2.00`}
            >
              {(p) => (
                <input
                  {...p}
                  type="number"
                  min="0"
                  step="0.01"
                  inputMode="decimal"
                  value={feeEuros}
                  onChange={(e) => setFeeEuros(e.target.value)}
                  placeholder="0.00"
                  className={FULL}
                />
              )}
            </Field>
          </div>
          {createError && <NoteStrip>{createError}</NoteStrip>}
          <div className={ACTIONS}>
            <Button type="submit" icon={Plus} loading={creating} disabled={!name.trim()}>Create host</Button>
          </div>
        </form>
      </FormSection>

      <section className="space-y-3">
        <h2 className="text-base font-semibold text-un1t-text green:text-lg green:font-bold">Hosts</h2>
        {loading ? (
          <Loading label="Loading hosts…" />
        ) : loadError ? (
          <LoadProblem what="The hosts could not be loaded." detail={loadError} onRetry={load} />
        ) : hosts.length === 0 ? (
          <EmptyState
            icon={<Store size={24} />}
            title="No hosts yet"
            description="Create your first third-party event host above to start taking payments on their behalf."
          />
        ) : (
          <ul className={LIST}>
            {hosts.map((h) => {
              const status = statusTag(h)
              return (
                <li key={h.id}>
                  <Link href={`/settings/hosts/${h.id}`} className="flex min-h-[56px] items-center gap-3 py-3 hover:bg-un1t-surface">
                    <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-4 gap-y-1">
                      <span className="min-w-0 flex-[1_1_220px] break-words text-sm font-medium text-un1t-text green:text-[15px]">{h.name}</span>
                      <span className="text-sm text-un1t-subtle sm:w-32">{PROVIDER_LABELS[h.payment_provider] || h.payment_provider || '—'}</span>
                      <span className="sm:w-48"><Tag tone={status.tone}>{status.label}</Tag></span>
                    </span>
                    <ChevronRight size={16} className="shrink-0 text-un1t-subtle" aria-hidden="true" />
                  </Link>
                </li>
              )
            })}
          </ul>
        )}
      </section>
    </div>
  )
}
