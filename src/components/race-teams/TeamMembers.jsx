'use client'

import { useState } from 'react'
import { Trash2, Pencil } from 'lucide-react'
import { Button } from '@/components/ui'
import { INPUT } from '@/components/field-classes'
import { useAsk } from '@/components/use-ask'
import AnswerList from '@/components/AnswerList'

export function MemberRow({ member, onChanged, onError }) {
  const [editing, setEditing] = useState(false)
  const [name, setName] = useState(member.name)
  const [email, setEmail] = useState(member.email || '')
  const [busy, setBusy] = useState(false)
  const [ask, askDialog] = useAsk()

  async function save() {
    setBusy(true)
    try {
      const r = await fetch(`/api/team-members/${member.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: name.trim(), email: email.trim() || null }),
      })
      const j = await r.json()
      if (!r.ok || j.success === false) onError(j.error || 'Save failed')
      else { setEditing(false); onChanged() }
    } catch (e) {
      onError(e.message || 'Network error')
    } finally {
      setBusy(false)
    }
  }

  async function remove() {
    if (!(await ask({ title: `Remove ${member.name} from this team?`, confirmLabel: 'Remove them', cancelLabel: 'Keep them', danger: true }))) return
    setBusy(true)
    try {
      const r = await fetch(`/api/team-members/${member.id}`, { method: 'DELETE' })
      const j = await r.json()
      if (!r.ok || j.success === false) onError(j.error || 'Remove failed')
      else onChanged()
    } catch (e) {
      onError(e.message || 'Network error')
    } finally {
      setBusy(false)
    }
  }

  if (editing) {
    return (
      <div className="grid gap-2 py-1 sm:grid-cols-[1fr_1fr_auto] sm:items-center">
        <input
          type="text"
          aria-label="Name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          className={INPUT}
        />
        <input
          type="email"
          aria-label="Email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="email"
          className={INPUT}
        />
        <div className="flex items-center gap-1">
          <Button size="sm" className="max-md:h-11" onClick={save} loading={busy}>Save</Button>
          <Button variant="ghost" size="sm" className="max-md:h-11" onClick={() => { setEditing(false); setName(member.name); setEmail(member.email || '') }} disabled={busy}>Cancel</Button>
        </div>
      </div>
    )
  }

  return (
    <div className="flex items-start justify-between gap-2 text-sm">
      <div className="min-w-0 py-1">
        <p className="break-words">
          <span className={member.role === 'captain' ? 'font-semibold text-un1t-text' : 'text-un1t-text'}>{member.name}</span>
          <span className="text-un1t-subtle">
            {member.role === 'captain' && ' · Captain'}
            {member.is_member && ' · Member'}
            {member.email && ` · ${member.email}`}
          </span>
        </p>
        {/* QUESTIONS.1 — this person's answers. */}
        <AnswerList staff answers={member.answers_display} className="text-un1t-subtle" />
      </div>
      <div className="flex shrink-0 items-center">
        <Button variant="ghost" size="icon" icon={Pencil} className="max-md:h-11 max-md:w-11" onClick={() => setEditing(true)} title="Edit" aria-label={`Edit ${member.name}`} />
        <Button variant="ghost" size="icon" icon={Trash2} className="max-md:h-11 max-md:w-11" onClick={remove} disabled={busy} title="Remove" aria-label={`Remove ${member.name}`} />
      </div>
      {askDialog}
    </div>
  )
}

export function AddMemberRow({ teamId, onAdded, onCancel, onError }) {
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [busy, setBusy] = useState(false)

  async function save() {
    if (!name.trim()) return onError('Name is required.')
    setBusy(true)
    try {
      const r = await fetch(`/api/teams/${teamId}/members`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: name.trim(), email: email.trim() || null }),
      })
      const j = await r.json()
      if (!r.ok || j.success === false) onError(j.error || 'Add failed')
      else onAdded()
    } catch (e) {
      onError(e.message || 'Network error')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="grid gap-2 py-1 sm:grid-cols-[1fr_1fr_auto] sm:items-center">
      <input
        type="text"
        autoFocus
        placeholder="Member name *"
        value={name}
        onChange={(e) => setName(e.target.value)}
        className={INPUT}
      />
      <input
        type="email"
        placeholder="Email (optional)"
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        className={INPUT}
      />
      <div className="flex items-center gap-1">
        <Button size="sm" className="max-md:h-11" onClick={save} loading={busy}>Add</Button>
        <Button variant="ghost" size="sm" className="max-md:h-11" onClick={onCancel} disabled={busy}>Cancel</Button>
      </div>
    </div>
  )
}
