'use client'

// EQUIP-MAINT.1/2 — /maintenance tab shell. Due now runs real
// inspections (EQUIP-MAINT.2); Equipment + Types shipped in PR 1.
//
// Equipment + Types are setup surfaces (register, checklists,
// intervals, inspection weekday) and are only rendered when `canAdmin`
// — a plain equipment_inspect grant (the universal default) sees the
// Due tab only, with the setup tab pills never entering the DOM.
// `canAdmin` is resolved server-side in page.js via hasPermission();
// this component never re-derives it from the client. DueTab itself
// must stay ungated by canAdmin — it is the surface every
// equipment_inspect holder needs.

import { useState } from 'react'
import { PageHeader } from '@/components/ui'
import { chipClasses } from '@/components/field-classes'
import DueTab from './DueTab'
import TypesTab from './TypesTab'
import EquipmentTab from './EquipmentTab'
import LogTab from './LogTab'

export default function MaintenanceView({ canAdmin, timeZone }) {
  const TABS = [
    { key: 'due', label: 'Due' },
    ...(canAdmin ? [
      { key: 'equipment', label: 'Equipment' },
      { key: 'types', label: 'Types' },
      { key: 'log', label: 'Log' },
    ] : []),
  ]
  const [tab, setTab] = useState(canAdmin ? 'equipment' : 'due')

  return (
    <div className="max-w-6xl px-4 py-5 md:px-8">
      <PageHeader title="Maintenance" context="Equipment register, inspection checklists and schedules." />

      <div role="group" aria-label="Maintenance section" className="-mx-4 mb-4 flex gap-2 overflow-x-auto px-4 py-1 md:mx-0 md:flex-wrap md:px-0">
        {TABS.map((t) => (
          // type="button" is REQUIRED — a bare <button> defaults to
          // type="submit" and will submit any form it ends up inside.
          <button key={t.key} type="button" onClick={() => setTab(t.key)} aria-pressed={tab === t.key} className={chipClasses(tab === t.key)}>
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'due' && <DueTab />}
      {canAdmin && tab === 'equipment' && <EquipmentTab timeZone={timeZone} />}
      {canAdmin && tab === 'types' && <TypesTab />}
      {canAdmin && tab === 'log' && <LogTab />}
    </div>
  )
}
