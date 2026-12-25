'use client'

// MIASETTINGS.2c / 3a — Messages: every customer-facing message Mia or the
// system sends, in the registry's groups (MESSAGE_GROUPS), each folded to a
// one-line preview and searchable. A group with nothing to show is left out:
// the WhatsApp booking form message is Hatch only at the studio, and so is
// the whole Payments at Hatch group (MIAHATCH.4). Placeholders are the code
// defaults. Search, "Changed only", group folds and row toggles sit outside
// the disabled fieldset, so a read-only viewer can browse; only an open row's
// field is disabled.

import { useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { INPUT } from '@/components/field-classes'
import { valueAt } from '@/lib/agent/settings-overrides'
import { fieldsFor, MESSAGE_GROUPS } from '../fields'
import { filterMessages } from '../messages-filter'
import MessageRow from '../components/MessageRow'
import { CARD, HINT } from '../components/look'

export default function MessagesSection({ agent, canEdit }) {
  const { settings, overridden, ctx, setField, sourceTag } = agent
  const [query, setQuery] = useState('')
  const [changedOnly, setChangedOnly] = useState(false)
  const [openRows, setOpenRows] = useState(() => new Set())
  const [foldedGroups, setFoldedGroups] = useState(() => new Set())

  const all = fieldsFor('studio', 'messages', ctx)
  const shown = filterMessages(all, { query, changedOnly, settings, overridden, ctx, keepIds: openRows })
  const groups = MESSAGE_GROUPS
    .map((g) => ({ ...g, fields: shown.filter((f) => f.group === g.key) }))
    .filter((g) => g.fields.length > 0)

  const flip = (setter, key) => setter((prev) => {
    const next = new Set(prev)
    if (next.has(key)) next.delete(key); else next.add(key)
    return next
  })

  return (
    <section className={`space-y-5 ${CARD}`}>
      <p className={HINT}>Leave a message blank to use the default shown.</p>
      <div className="flex flex-wrap items-center gap-4">
        <input type="search" aria-label="Search messages" placeholder="Search messages"
          className={`${INPUT} w-full sm:max-w-xs`} value={query} onChange={(e) => setQuery(e.target.value)} />
        <label className="flex min-h-[44px] items-center gap-2 text-sm text-un1t-text">
          <input type="checkbox" className="h-5 w-5 accent-un1t-accent" checked={changedOnly}
            onChange={(e) => setChangedOnly(e.target.checked)} />
          Changed only
        </label>
      </div>
      {groups.length === 0 && <p className={HINT}>No messages match.</p>}
      {groups.map((g) => {
        // Folding applies when the search is empty; a search shows every group's matches.
        const folded = !query.trim() && foldedGroups.has(g.key)
        return (
          <div key={g.key}
            data-testid={g.key === 'hatch-payments' ? 'hatch-copy-group' : `message-group-${g.key}`}>
            <button type="button" aria-expanded={!folded} onClick={() => flip(setFoldedGroups, g.key)}
              className="flex min-h-[44px] w-full items-center justify-between gap-3 rounded-lg text-left text-base font-semibold text-un1t-text focus-visible:outline focus-visible:outline-2 focus-visible:outline-un1t-accent">
              <span>{g.title} ({g.fields.length})</span>
              <ChevronDown size={18} aria-hidden="true" className={`shrink-0 text-un1t-subtle transition-transform ${folded ? '' : 'rotate-180'}`} />
            </button>
            {!folded && g.key === 'hatch-payments' && (
              <p className={`mb-1 max-w-prose ${HINT}`}>
                Messages customers get from Mia, and the two pages they land on after paying, at this studio.
              </p>
            )}
            {!folded && <div className="divide-y divide-un1t-border border-y border-un1t-border">{g.fields.map((f) => (
              <MessageRow key={f.id} field={f} ctx={ctx} value={valueAt(settings, f.paths[0])}
                tag={f.scope === 'both' ? sourceTag(f.paths) : undefined}
                open={openRows.has(f.id)} onToggle={() => flip(setOpenRows, f.id)}
                onChange={setField} disabled={!canEdit} />
            ))}</div>}
          </div>
        )
      })}
    </section>
  )
}
