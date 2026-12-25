'use client'

// WAORGNUMBER.1 (Task 6, R8) — one studio's view of the ORGANISATION's WhatsApp
// numbers: each has a switch ("on at this studio") and, once on, a default
// radio. Numbers are added, edited and removed in the hub's WhatsApp numbers
// drawer (the organisation level); this only decides which of them THIS studio
// uses. Shared by the studio's WhatsApp tab and the Integrations Hub drawer.
//
//   GET/PUT /api/locations/[id]/whatsapp/numbers  (owner / manager / master at the studio)
//
// `numbers` is null until a read SUCCEEDS and goes back to null on a failed
// read (CHANNELREAD.1): no switches over a list we could not read.

import { useEffect, useState } from 'react'
import { Loading, Tag } from '@/components/ui'
import { useAsk } from '@/components/use-ask'
import { SwitchRow, NOTE_BOX } from '../../staff-form/parts'
import { ErrorNote, HINT, noAnswer } from '../integrations/parts'
import { NO_ACTIVE_NUMBER_NOTE } from '@/lib/whatsapp-number-copy'
import ReadFailedNote from '@/components/settings/ReadFailedNote'

export default function StudioWhatsAppNumbers({ locationId, canSwitch = false, canManageNumbers = false, onChanged }) {
  const [numbers, setNumbers] = useState(null)
  const [loading, setLoading] = useState(true)
  const [busyId, setBusyId] = useState(null)
  const [error, setError] = useState(null)
  const [ask, askDialog] = useAsk()

  async function load({ silent = false } = {}) {
    if (!silent) setLoading(true)
    try {
      const res = await fetch(`/api/locations/${locationId}/whatsapp/numbers`)
      const j = await res.json()
      if (!res.ok || !j.success || !Array.isArray(j.data?.numbers)) throw new Error(j.error || 'Failed to load numbers')
      setNumbers(j.data.numbers)
    } catch {
      setNumbers(null)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { load() }, [locationId]) // eslint-disable-line react-hooks/exhaustive-deps

  async function change(number, body, question) {
    if (question && !(await ask(question))) return
    setBusyId(number.id); setError(null)
    try {
      const res = await fetch(`/api/locations/${locationId}/whatsapp/numbers`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ numberId: number.id, ...body }),
      }).catch(noAnswer('No answer came back, so it is not known whether that change was saved. Reload the page to check.'))
      const j = await res.json()
      if (!res.ok || !j.success || !Array.isArray(j.data?.numbers)) throw new Error(j.error || 'Could not save that change')
      setNumbers(j.data.numbers)
      onChanged?.()
    } catch (e) {
      setError(e.message)
    } finally {
      setBusyId(null)
    }
  }

  function toggle(number, on) {
    const lastOn = !on && numbers.filter((n) => n.on).length === 1
    change(
      number,
      { on },
      lastOn ? {
        title: `Switch off "${number.label}"?`,
        body: 'It is the only number on at this studio, so this studio will stop sending and receiving WhatsApp until a number is switched on again.',
        confirmLabel: 'Switch off',
        danger: true,
      } : null,
    )
  }

  if (loading) {
    return <Loading inline />
  }
  if (numbers === null) {
    return <ReadFailedNote what="this location's WhatsApp numbers" onRetry={() => load({ silent: true })} />
  }

  const anyOn = numbers.some((n) => n.on && n.is_active)

  return (
    <div className="space-y-2">
      {numbers.length === 0 && (
        <div className={NOTE_BOX}>
          No numbers configured. {NO_ACTIVE_NUMBER_NOTE}{' '}
          {canManageNumbers
            ? 'Add a number on the WhatsApp numbers page to connect one. '
            : 'Ask an organisation admin to add one. '}
          Chat openers can only be saved once this location has its own number.
        </div>
      )}
      {numbers.length > 0 && !anyOn && (
        <div className={NOTE_BOX}>
          No number is switched on here. {NO_ACTIVE_NUMBER_NOTE}{' '}
          {canSwitch ? 'Switch one on below. ' : 'An owner or manager can switch one on. '}
          Chat openers can only be saved once this location has its own number.
        </div>
      )}
      {numbers.length > 0 && (
        <ul className="divide-y divide-un1t-border border-y border-un1t-border">
          {numbers.map((n) => {
            const busy = busyId === n.id
            return (
              <li key={n.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2">
                <div className="min-w-0 flex-[1_1_160px]">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="break-words text-sm font-medium text-un1t-text">{n.label}</span>
                    {!n.is_active && <Tag>Inactive</Tag>}
                  </div>
                  <div className={`break-words ${HINT}`}>{n.display_phone || n.id}</div>
                </div>
                <label className="inline-flex min-h-[44px] items-center gap-2 whitespace-nowrap text-sm text-un1t-text">
                  <input
                    type="radio"
                    name={`wa-default-${locationId}`}
                    aria-label={`Make ${n.label} the default at this studio`}
                    checked={n.is_default}
                    disabled={!canSwitch || busy || !n.on}
                    onChange={() => change(n, { on: true, isDefault: true })}
                    className="h-5 w-5 accent-un1t-accent"
                  />
                  Default
                </label>
                <SwitchRow
                  label="On here"
                  name={`Switch on ${n.label} at this studio`}
                  checked={n.on}
                  disabled={!canSwitch || busy}
                  onChange={(on) => toggle(n, on)}
                />
              </li>
            )
          })}
        </ul>
      )}
      <ErrorNote>{error}</ErrorNote>
      {numbers.length > 0 && (
        <p className={HINT}>
          The default is the number outbound sends from broadcasts, sequences and the inbox use at this studio.
        </p>
      )}
      {askDialog}
    </div>
  )
}
